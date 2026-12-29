// Offline: node --experimental-strip-types tests/overviewTracking.browser.mjs [--webkit]
// Optional STORE_DIR, INDEX_HTML and SCREENSHOT_DIR select isolated publications and builds.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const engine=process.argv.includes('--webkit')?webkit:chromium
const publication=publicationAt(process.env.STORE_DIR || 'public/store')
const market=JSON.parse(publication.raw.market)
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const site='https://example.test/tidal-macro/'
const output=process.env.SCREENSHOT_DIR
if (output) mkdirSync(output,{recursive:true})
console.log(engine.name(),createHash('sha256').update(html).digest('hex'),market.asOf)

async function fits(page,selector) {
  const overflows=await page.locator('html,'+selector).evaluateAll(nodes=>nodes.flatMap(el=>{
    const {x,right,width}=el.getBoundingClientRect()
    if (!width || !el.clientWidth) return []
    if (x < -1 || right>innerWidth+1 || el.scrollWidth>el.clientWidth+2)
      return [[el.className || el.tagName,x,right,el.scrollWidth,el.clientWidth]]
    return []
  }))
  assert.deepEqual(overflows,[])
}

async function layout(page,press) {
  await page.locator('.homeDerivatives').waitFor()
  const metrics=await page.evaluate(()=>{
    const box=s=>document.querySelector(s).getBoundingClientRect()
    const etf=box('.etfPanel'),risk=box('.homeDerivatives'),logic=box('.dash .logic')
    const dash=box('.dash.homeOverview'),feed=box('.dash .feed'),fed=box('.homeFed'),agenda=box('.dash .agenda')
    const spare=s=>{
      const panel=document.querySelector(s)
      const bottom=Math.max(...[...panel.children].map(n=>n.getBoundingClientRect().bottom))
      return panel.getBoundingClientRect().bottom-bottom
    }
    return {sideBySide:etf.right<=risk.left || risk.right<=etf.left,
      riskGap:logic.top-risk.bottom,etfGap:risk.top-etf.bottom,
      balance:Math.abs(etf.bottom-risk.bottom),
      feedInset:Math.max(Math.abs(feed.left-dash.left),Math.abs(feed.right-dash.right)),
      feedGap:Math.min(agenda.top,fed.top)-feed.bottom,
      pairGap:etf.top-Math.max(agenda.bottom,fed.bottom),
      agendaBesideFed:agenda.right<=fed.left || fed.right<=agenda.left,
      agendaBalance:Math.abs(agenda.bottom-fed.bottom),agendaGap:fed.top-agenda.bottom,
      pads:['.homeDerivatives','.etfPanel','.dash .feed','.dash .agenda','.homeFed','.logic'].map(spare)}
  })
  console.log('layout',metrics)
  const desktop=page.viewportSize().width>1000
  assert.equal(metrics.sideBySide,desktop)
  assert(metrics.riskGap>=0 && metrics.riskGap<=40)
  assert(desktop?metrics.balance<=40:metrics.etfGap>=0 && metrics.etfGap<=40)
  assert(metrics.feedInset<=2,'News must span the full overview')
  for(const gap of [metrics.feedGap,metrics.pairGap]) assert(gap>=0 && gap<=40,'Gap between overview rows: '+gap)
  assert.equal(metrics.agendaBesideFed,desktop)
  assert(desktop?metrics.agendaBalance<=96:metrics.agendaGap>=0 && metrics.agendaGap<=40)
  assert(Math.max(...metrics.pads)<130,'Large empty area inside a panel')
  const summary=page.locator('.dash .signals>details>summary')
  await press(summary)
  await page.locator('.signals .signalState').first().waitFor()
  const expandedGap=await page.evaluate(()=>document.querySelector('.dash .logic').getBoundingClientRect().top-
    document.querySelector('.homeDerivatives').getBoundingClientRect().bottom)
  assert(Math.abs(expandedGap-metrics.riskGap)<=1,'Expanding rules reopened the derivatives gap')
  await press(summary)
  await fits(page,'.brief,.observation,.homeDerivatives,.etfPanel,.dash,.homeFed,.logic,.factor,.signals')
}

const normalized=text=>text.replaceAll(',','').replaceAll('−','-')
async function verifyPoint(slider,series,date) {
  const text=normalized(await slider.getAttribute('aria-valuetext'))
  const point=series.points.find(([d])=>d===date)
  assert(point && text.includes(date),text+' vs '+date)
  assert(text.includes(point[1].toFixed(series.unit==='百万美元'?1:series.source.endsWith('DX-Y.NYB')?3:2)),text+' vs '+point[1])
}

async function spot(page,key,press,shot) {
  const symbol=key.toUpperCase()
  const trigger=page.locator('[data-return="spot:'+symbol+'-USDT"]')
  await trigger.getByText('12,345.67').waitFor()
  await press(trigger)
  const dialog=page.getByRole('dialog')
  const trend=dialog.locator('.spotTrend[data-series="'+key+'"]')
  await trend.waitFor()
  const today=publication.meta.built.slice(0,10)
  const [date,price]=market.series[key].points.filter(([day])=>day<today).at(-1)
  assert.equal(await trend.getAttribute('data-through'),date)
  assert.equal(await trend.locator('svg circle').count(),30)
  const text=normalized(await trend.innerText())
  assert(text.includes(symbol+'/USD') && text.includes(price.toFixed(2)+' USD') && text.includes('Yahoo Finance'),text)
  assert(!text.includes('USDT') && !text.includes('12345.67'))
  assert.equal(normalized(await dialog.locator('.spotPrice').innerText()),'12345.67 USDT')
  assert(await dialog.getByRole('button',{name:'查看 USD 日线'}).isVisible())
  await fits(page,'.spotTrend,.spotDialog,.spotPrice')
  await shot(key)
  await press(dialog.getByRole('button',{name:'关闭',exact:true}))
  await trigger.and(page.locator(':focus')).waitFor()
}

async function history(page,key,press,shot,unverified=false) {
  const link=page.locator('#brief-'+(unverified?'history-':'')+key)
  const href=await link.getAttribute('href')
  const params=new URLSearchParams(href.split('?')[1])
  const series=market.series[key]
  const [lastDate,lastValue]=series.points.at(-1)
  if (unverified) {
    assert.equal(params.get('history'),'verified')
    assert(!params.has('observed') && !params.has('hash'))
    for (const selector of ['#unavailable-brief-vix','.dash .logic']) {
      const text=await page.locator(selector).innerText()
      assert(!text.includes(lastValue.toFixed(2)),text)
    }
  } else {
    assert.equal(params.get('snapshot'),market.asOf)
    assert.equal(params.get('observed'),lastDate)
    assert.match(params.get('hash'),/^[a-f0-9]{64}$/)
  }
  await press(link)
  const chart=page.locator('.evidence .snapshotHistory[data-series="'+key+'"]')
  const slider=chart.getByRole('slider')
  await slider.waitFor()
  assert.equal(new URL(page.url()).hash,href)
  assert(await page.locator('.evidence h2:focus').isVisible())
  const through=await chart.getAttribute('data-through')
  assert.equal(through,series.points.at(unverified?-2:-1)[0])
  const count=async()=>Number(await chart.getAttribute('data-count'))
  const initial=await count()
  assert(initial>20)
  const kind=await chart.getAttribute('data-kind')
  const from=await chart.getAttribute('data-from')
  const bars=series.ohlc?.filter(([day])=>day>=from && day<=through)
  assert.equal(kind,key==='etf'?'flow':bars?.length>=2?'candle':'line')
  await fits(page,'.evidence,.snapshotHistory,.snapshotReadout,.snapshotHistory button')
  // Park the pointer outside the interactive plot before keyboard inspection.
  await page.mouse.move(1,1)
  await slider.press('End')
  await verifyPoint(slider,series,through)
  const toggle=async label=>{
    const button=chart.getByRole('button',{name:label,exact:true})
    await press(button)
    assert.equal(await button.getAttribute('aria-pressed'),'true')
  }
  if (kind==='candle') {
    const readout=normalized(await chart.locator('.snapshotReadout').innerText())
    for (const value of bars.at(-1).slice(1)) assert(readout.includes(value.toFixed(key==='usd'?3:2)),readout)
    await toggle('折线')
    assert.equal(await chart.getAttribute('data-kind'),'line')
    await toggle('日K')
    assert.equal(await chart.getAttribute('data-kind'),'candle')
  }
  await page.mouse.move(1,1)
  await slider.press('End')
  await slider.press('ArrowLeft')
  await verifyPoint(slider,series,series.points.at(unverified?-3:-2)[0])
  await press(slider)
  const picked=(await slider.getAttribute('aria-valuetext')).match(/\d{4}-\d{2}-\d{2}/)?.[0]
  assert(picked>await chart.getAttribute('data-from') && picked<through)
  await verifyPoint(slider,series,picked)
  if (['nasdaq','etf','vix'].includes(key)) await shot(key)
  await toggle('1个月')
  assert(await count()<initial)
  await toggle('1年')
  assert(await count()>initial)
  await toggle('全部')
  assert(await count()>initial)
  await page.mouse.move(1,1)
  await slider.press('Home')
  await verifyPoint(slider,series,await chart.getAttribute('data-from'))
  await toggle('3个月')
  assert.equal(await count(),initial)
  console.log(key,kind,initial,through,picked)
  if (key==='nasdaq') await page.goBack()
  else await press(page.locator('.evidence a[href^="#home"]'))
  await page.locator('#brief-'+(unverified?'history-':'')+key+':focus').waitFor()
}

async function tracking(page,data,press,shot) {
  const panel=page.locator('.nvdaPanel')
  const select=panel.getByRole('combobox',{name:'美股交易日'})
  await press(panel.locator('.nvdaToggle'))
  await select.waitFor()
  const dates=await select.locator('option').evaluateAll(options=>options.map(o=>o.value))
  const sessions=data.nvda.points.slice(-11).map(([date])=>date).reverse()
  assert.deepEqual(dates,sessions.slice(0,10))
  const method=panel.locator('.nvdaMarket details')
  const strengths=[],verdicts=[]
  const hasNews=!!JSON.parse(publication.raw.news).nvda?.items?.length
  const prices=['nvda','soxx','nasdaq'].map(key=>new Map(data[key]?.points))
  for (const [index,date] of dates.entries()) {
    await select.selectOption(date)
    const previous=sessions[index+1]
    const [stock,sector,indexMove]=prices.map(points=>
      (points.get(date)-points.get(previous))/points.get(previous)*100)
    const changes=[stock,stock-sector,stock-indexMove]
    const expected=changes.some(Number.isNaN)?'证据不足':changes.every(v=>v>0)?'走强':
      changes.every(v=>v<0)?'走弱':changes.some(v=>v<0)&&changes.some(v=>v>0)?'分化':'持平'
    strengths.push(expected)
    const verdict=await panel.locator('.nvdaVerdict').innerText()
    verdicts.push(verdict)
    assert.match(verdict,/^(利多|利空|分歧|中性|证据不足)$/)
    if (!hasNews) assert.equal(verdict,'证据不足',date)
    assert.equal(await panel.locator('.nvdaStrength').innerText(),expected,date)
    assert.equal(await panel.locator('.nvdaTrend b').innerText(),prices[0].get(date).toFixed(2))
    const facts=await panel.locator('.nvdaFacts dd').allInnerTexts()
    assert.equal(facts.length,3)
    changes.forEach((v,i)=>assert(normalized(facts[i]).includes(Number.isNaN(v)?'缺测':v.toFixed(2)),date+' '+facts))
    const counter=await panel.locator('.nvdaMarket').innerText()
    assert.match(counter,/相反证据.+/)
    if (expected==='分化') assert.match(counter,/相反证据.*(下跌|跑输)/)
    assert.equal(await panel.getByRole('button',{name:'记录 NVDA 判断'}).isDisabled(),verdict==='证据不足')
    assert(await panel.locator('.nvdaTrend svg').isVisible())
    await fits(page,'.nvdaPanel,.nvdaSummary,.nvdaFacts,.nvdaFacts dd,.nvdaHead,.nvdaPanel select,.nvdaFoot')
  }
  console.log(data===market.series?'NVDA':'NVDA (simulated gap)',strengths.join(' '),'events',verdicts.join(' '))
  await press(method.locator('summary'))
  const source=await method.innerText()
  assert(source.includes(sessions[10]) && source.includes(dates[9]) && source.includes('Yahoo Finance'))
  await shot('nvda')
  return verdicts
}

const browser=await engine.launch({executablePath:engine===webkit?process.env.WEBKIT_PATH:process.env.CHROMIUM_PATH})
try {
  for (const width of [1440,390]) {
    const mobile=width===390
    const page=await browser.newPage({viewport:{width,height:mobile?844:900},hasTouch:mobile,isMobile:mobile,
      locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
    const press=locator=>mobile?locator.tap():locator.click()
    const shot=async name=>{
      if (output) await page.screenshot({path:join(output,engine.name()+'-'+width+'-'+name+'.png'),fullPage:true})
    }
    const fixture=storeFixture(publication)
    const errors=[]
    page.on('pageerror',error=>{console.error(error.message);errors.push(error.message)})
    page.on('console',message=>{if (message.type()==='error') errors.push(message.text())})
    page.setDefaultTimeout(10000)
    await page.clock.setFixedTime(new Date(publication.meta.built))
    await page.context().routeWebSocket('**/*',ws=>{errors.push('Unexpected websocket');ws.close()})
    await page.context().route('**/*',route=>{
      const url=route.request().url()
      if (url===site) return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      const key=url.startsWith(site) && /^store\/(market|news|calendar|report|version)\.json(?:\?|$)/.exec(url.slice(site.length))?.[1]
      if (key) return fixture.fulfill(route,key)
      if (/^https:\/\/www\.okx\.com\/api\/v5\/market\/ticker\?instId=(BTC|ETH)-USDT$/.test(url)) {
        const instId=new URL(url).searchParams.get('instId')
        return route.fulfill({json:{code:'0',data:[{instId,instType:'SPOT',ts:Date.parse(publication.meta.built)-5000,last:'12345.67'}]}})
      }
      errors.push('Unexpected request '+new URL(url).origin)
      return route.abort()
    })
    await page.goto(site+'#home')
    await page.locator('.top .status[data-state=synced]').waitFor()
    await layout(page,press)
    await shot('home')
    for (const key of ['btc','eth']) await spot(page,key,press,shot)
    await press(page.locator('.boardMarkets'))
    await page.waitForURL(url=>url.hash.startsWith('#asset/desk-us10y'))
    await page.goBack()
    await page.locator('.boardMarkets:focus').waitFor()
    for (const key of ['nasdaq','spx','us2y','real','usd','etf']) await history(page,key,press,shot)
    const verified=await page.locator('#brief-vix').count()
    await history(page,'vix',press,shot,!verified)
    await press(page.locator(mobile?'.siteQuick':'.side').getByRole('button',{name:mobile?'跟踪':'研究跟踪',exact:true}))
    const verdicts=await tracking(page,market.series,press,shot)

    // Simulate a withdrawn VIX close and a missing sector session only in this browser.
    const altered=structuredClone(market)
    const {vix,nvda}=altered.series
    vix.asOf=vix.points.at(-1)[0]+'T16:00:00Z'
    const missing=nvda.points.at(-4)[0]
    if (!altered.series.soxx) {
      altered.series.soxx={...nvda,name:'iShares 半导体 ETF SOXX',source:'Yahoo Finance · SOXX',
        url:'https://finance.yahoo.com/quote/SOXX/',points:nvda.points.map(([date])=>[date,100])}
    }
    const sector=altered.series.soxx
    sector.points=sector.points.filter(([d])=>d!==missing)
    fixture.set('market',altered)
    await page.reload()
    await page.locator('.top .status[data-state=synced]').waitFor()
    assert.deepEqual(await tracking(page,altered.series,press,()=>{}),verdicts,'SOXX gap changed event verdicts')
    await page.goto(site+'#home')
    await history(page,'vix',press,()=>{},true)
    const vixTile=page.locator('.tileOpen[data-asset=vix]')
    if (await vixTile.count()) assert.match(await vixTile.innerText(),/待核实/)
    assert.deepEqual(errors,[])
    await page.context().close()
    console.log(width,'passed')
  }
} finally {
  await browser.close()
}

// node tests/globalMarkets.browser.mjs [--webkit]
// TIDAL_NAV_STORE can supply another offline publication for the main path.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium,webkit} from 'playwright'
import {readFrozenMarket,frozenMarketDecodedSHA256} from './frozenMarketFixture.mjs'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const base='https://example.test/tidal-macro/'
const html=readFileSync('public/index.html')
const pub=publicationAt(process.env.TIDAL_NAV_STORE || 'public/store')
// Pin the December spread / FX controls even if public/store itself is replaced.
// Serve the independently decoded market with a new, internally hashed marker.
const frozen=readFrozenMarket(html.toString())
const marketBytes=Buffer.from(JSON.stringify(frozen))
assert.equal(createHash('sha256').update(marketBytes).digest('hex'),frozenMarketDecodedSHA256)
// The embedded calendar is later than market.asOf. Never regress its checked time.
const controlTime=new Date(Date.parse(frozen.asOf)+2*3600000).toISOString()
const sample=Buffer.from(JSON.stringify({checked:controlTime,items:[{title:'离线对照',iso:frozen.asOf}],sources:{}}))
const bundled={meta:{built:controlTime},raw:{market:marketBytes,news:sample,calendar:sample,report:Buffer.from('{"reports":[]}')}}
const groups={us10y:['us2y','us10y','real','curve'],usd:['usd','usdjpy','usdcny'],
  gold:['gold','silver','copper'],oil:['oil','brent']}
const units={us2y:'%',us10y:'%',real:'%',curve:' bp',usd:' 点',usdjpy:' 日元/美元',usdcny:' 人民币/美元',
  gold:' 美元/盎司',silver:' 美元/盎司',copper:' 美元/磅',oil:' 美元/桶',brent:' 美元/桶'}
const number=(v,d=2)=>v.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})
const level=(id,v)=>number(v,({curve:0,usd:3,usdjpy:3,usdcny:4,silver:3,copper:4})[id])+units[id]
const bj=t=>new Date(Date.parse(t)+8*3600000).toISOString().slice(0,19).replace('T',' ')
const late=s=>Date.parse(s.asOf)>Date.parse(s.retrievedAt)
const day=86400000
// Derive expected dates and changes directly from the published observations.
function windowPoints(series,id,days) {
  const s=series[id],first=Date.parse(s.asOf.slice(0,10))-days*day
  return (late(s)?s.points.slice(0,-1):s.points).filter(([d])=>Date.parse(d)>=first)
}
function move(id,from,to) {
  const rate=groups.us10y.includes(id)
  const value=rate ? (to-from)*(id==='curve'?1:100) : (to-from)*100/from
  return (value>0?'+':'')+number(value)+(rate?' bp':'%')
}

async function check(browser,width,height) {
  const touch=width<768
  const page=await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch,
    serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(7000)
  let market=JSON.parse(pub.raw.market),series=market.series
  let now=Date.parse(pub.meta.built)+1000
  let fixture=storeFixture(pub)
  await page.clock.setFixedTime(new Date(now))
  await page.route('**/*',route=>{
    const url=route.request().url()
    if (url===base) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
    const name=url.startsWith(base) && /\/store\/(market|news|calendar|report|version)\.json/.exec(url)?.[1]
    return name ? fixture.fulfill(route,name) : route.abort()
  })
  const find=selector=>page.locator(selector)
  const button=name=>page.getByRole('button',{name,exact:true})
  const press=el=>touch ? el.tap() : el.press('Enter')
  const path=()=>new URL(page.url()).hash.split('?')[0]
  const params=()=>new URLSearchParams(page.url().split('?')[1])
  const back=find('.viewport>.contextReturn')
  const row=id=>find('.globalRows [data-series="'+id+'"]')
  const instrument=id=>find('.globalInstruments [data-desk="'+id+'"]')
  const range=days=>find('.globalRanges [data-days="'+days+'"]')
  const plot=find('.globalPlot[role=slider]'),trace=find('.globalTrace')
  const cross=find('[data-return="desk:cross"]'),full=find('[data-return="desk:series"]')
  const read=find('.globalCheck'),price=find('.globalValue strong')
  const open=async hash=>{
    await page.goto(base+'#'+hash)
    await find('.status[data-state=synced]').first().waitFor()
  }
  async function focused(el) {
    await el.and(find(':focus')).waitFor()
    assert(await el.evaluate(async node=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      const r=node.getBoundingClientRect()
      return node===document.activeElement && node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    }),String(el))
  }
  async function desk(id) {
    await find('.globalMarkets[data-series="'+id+'"] .globalQuote').waitFor()
    assert.equal(path(),'#asset/desk-'+id)
    assert.equal(await instrument(id).getAttribute('aria-current'),'page')
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(
      'html,.globalGroups,.globalBoard,.globalTrend,.globalSide,.globalRows,.globalCheck,.globalRanges,.globalSource')]
      .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className || el.tagName)),[],id)
  }
  async function checkPlot(id,days) {
    const points=windowPoints(series,id,days)
    await range(days).and(find('[aria-pressed=true]')).waitFor()
    assert.equal(params().get('on'),null)
    assert.equal(await plot.getAttribute('aria-valuemax'),String(points.length))
    assert.deepEqual(await trace.locator('.globalDates time.edge').allTextContents(),[points[0][0],points.at(-1)[0]])
    assert.equal(await trace.locator('.globalDates time.middle').innerText(),points[Math.round((points.length-1)/2)][0])
    const line=await trace.locator('path[stroke]').getAttribute('d')
    assert.equal(line.match(/[ML]/g).length,points.length)
    assert.doesNotMatch(line,/NaN|Infinity/)
    assert.equal(await read.locator('strong').textContent(),level(id,points.at(-1)[1]))
    assert(await button('复位').isDisabled())
    return points
  }
  // Use raw timestamps, never the rendered warning, to choose the expected branch.
  function blocked(id) {
    const s=series[id]
    if (s.cached) return '沿用缓存'
    if (now-Date.parse(s.retrievedAt)>2*day) return '采集已过期'
    if (!groups.us10y.includes(id)) return now-Date.parse(s.asOf)>=day ? '较早观测' : ''
    // Weekdays at 17:00 New York, including holidays under the conservative policy.
    const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short',timeStyle:'short'}).format(now)
    let cutoff=Date.parse(ny.slice(0,10))
    if (ny.slice(-5)<'17:00') cutoff-=day
    while ([0,6].includes(new Date(cutoff).getUTCDay())) cutoff-=day
    return Date.parse(s.points.at(-1)[0])<cutoff ? '较早观测' : ''
  }
  async function comparison(ids,from,to) {
    assert.equal(await find('.globalCompare>p').textContent(),from+' → '+to)
    for (const id of ids) {
      const s=series[id],values=new Map(s.points)
      if (late(s) || !values.has(from) || !values.has(to)) {
        assert.equal(await row(id).locator('.globalMove').count(),0,id)
        assert.match(await row(id).innerText(),/缺测|待核实/)
      } else if (blocked(id)) {
        assert.equal(await row(id).locator('.globalMove').count(),0,id)
        assert((await row(id).innerText()).includes(blocked(id)),id)
      } else {
        assert.equal(await row(id).locator('.globalMove b').innerText(),move(id,values.get(from),values.get(to)),id)
      }
    }
  }
  async function verify(group,id) {
    await desk(id)
    const s=series[id],[date,value]=s.points.at(-1),[prior,before]=s.points.at(-2)
    const points=await checkPlot(id,90)
    assert.equal(await find('.globalTitle h2').innerText(),s.name)
    assert.equal(await find('.globalGroups [aria-current=page]').getAttribute('data-desk'),group)
    assert.deepEqual(await find('.globalRows [data-series]').evaluateAll(rows=>rows.map(r=>r.dataset.series)),groups[group])
    const source=find('.globalSource')
    assert.equal(await source.locator('a').first().getAttribute('href'),s.url)
    assert((await source.textContent()).includes(s.delay))
    assert.deepEqual(await source.locator('dd').allTextContents(),[
      s.asOf.length===10 ? s.asOf+' · 仅观测日' : bj(s.asOf),bj(s.retrievedAt),bj(market.asOf)])
    const quote=await find('.globalQuote').innerText()
    assert(quote.includes(s.source) && quote.includes(date))
    if (late(s)) {
      assert.match(quote,/时点待核实/)
      assert.equal(await price.innerText(),'—')
      assert.equal(await find('.globalMove').count(),0)
      assert(await cross.isDisabled())
    } else {
      assert.equal(await price.innerText(),level(id,value))
      if (group!=='us10y') assert.match(quote,/未确认收盘/)
      if (group==='gold' || group==='oil') assert.match(quote,/未确认结算/)
      const issue=blocked(id)
      if (issue) {
        const reason=s.cached ? prior+' 沿用缓存 · '+date+' 沿用缓存' : issue
        assert.equal(await find('.globalBasis span').last().innerText(),'变化 — · '+reason,id)
        assert((await find('.globalStatus').innerText()).includes(issue),id)
        assert.doesNotMatch(quote,/较上次观测/)
        assert.equal(await find('.globalMove').count(),0,id)
        assert(await cross.isDisabled(),id)
      } else {
        assert(quote.includes(prior) && quote.includes(level(id,before)),quote)
        assert.equal(await find('.globalValue .globalMove b').last().innerText(),move(id,before,value),id)
        await comparison(groups[group],points[0][0],date)
      }
    }
  }

  await open('home')
  await find('.brief .globalGroups').waitFor()
  assert.equal(await find('.brief .globalGroups a').count(),4)
  for (const [group,ids] of Object.entries(groups)) {
    const link=find('.brief .globalGroups [data-desk="'+group+'"]')
    await press(link)
    await verify(group,group)
    for (const id of ids.filter(id=>id!==group)) {
      await press(instrument(id))
      await verify(group,id)
      await page.goBack()
      await focused(instrument(id))
      await desk(group)
    }
    await press(back)
    await focused(link)
  }
  console.log(width,'Home, 12 instruments, sources, adjacent moves, exact dates and return focus')

  const citation=find('#brief-us2y')
  await press(citation)
  await find('.evidence h2').filter({hasText:'首页快照'}).waitFor()
  assert.equal(path(),'#asset/us2y')
  assert.equal(params().get('snapshot'),market.asOf)
  assert.match(params().get('hash'),/^[a-f0-9]{64}$/)
  assert.equal(await find('.globalMarkets').count(),0)
  await page.goBack()
  await focused(citation)
  // Exercise both branches regardless of the age of the supplied publication.
  await page.goto('about:blank')
  fixture=storeFixture(bundled)
  market=frozen
  series=market.series
  const clock=Date.parse(bundled.meta.built)+1000
  now=clock+day
  await page.clock.setFixedTime(new Date(now))
  await open('asset/desk-gold')
  assert.equal(blocked('gold'),'较早观测')
  await verify('gold','gold')
  await page.goto('about:blank')
  now=clock
  await page.clock.setFixedTime(new Date(now))
  await open('home')
  if (touch) await press(button('打开菜单'))
  await press(button('全球市场'))
  assert.equal(blocked('us10y'),'')
  await verify('us10y','us10y')
  await press(find('.globalGroups [data-desk=gold]'))
  assert.equal(blocked('gold'),'')
  await verify('gold','gold')
  console.log(width,'fresh rates and gold, earlier gold suppresses changes and cross')
  for (const days of [1825,1095,365,90,30,7]) {
    await press(range(days))
    await checkPlot('gold',days)
    assert.equal(params().get('days'),String(days))
  }
  const points=windowPoints(series,'gold',7)
  const [date,value]=points.at(-2)
  if (touch) {
    await trace.scrollIntoViewIfNeeded()
    const box=await trace.locator('svg').boundingBox()
    await page.touchscreen.tap(box.x+box.width*(points.length-2)/(points.length-1),box.y+box.height/2)
  } else {
    await plot.press('ArrowLeft')
    await focused(plot)
    assert(await plot.evaluate(el=>getComputedStyle(el).outlineStyle!=='none'))
  }
  async function selected() {
    await read.locator('small').filter({hasText:date}).waitFor()
    assert.equal(params().get('on'),date)
    assert.equal(await read.locator('strong').innerText(),level('gold',value))
    assert.equal(await price.innerText(),level('gold',points.at(-1)[1]))
    assert.equal(await plot.getAttribute('aria-valuetext'),date+' · '+level('gold',value))
    await comparison(groups.gold,points[0][0],date)
  }
  await selected()
  await page.reload()
  await desk('gold')
  await selected()
  await press(cross)
  await find('.compare .chartLock [data-locked=true]').waitFor()
  assert.equal(path(),'#cross/usd')
  assert.equal(params().get('assets'),'gold,usd')
  assert.equal(params().get('through'),date)
  assert.equal(params().get('on'),null)
  assert((await find('.compare .chartBasis').innerText()).includes(points[0][0]+' 至 '+date))
  await press(back)
  await focused(cross)
  await selected()
  await press(full)
  await find('.assetReading[data-observation=gold]').waitFor()
  assert.equal(path(),'#asset/gold')
  assert.equal(params().get('on'),null)
  await press(find('.historyReadings summary'))
  await find('.historyExact').waitFor()
  await find('.historyLookup input').fill(date)
  await press(find('.historyLookup button'))
  assert.equal(await find('.historyExact time').innerText(),date)
  assert.equal(await find('.historyExact strong').innerText(),value.toLocaleString('en-US',{maximumFractionDigits:8})+' USD/盎司')
  await page.goBack()
  await focused(full)
  await selected()
  await page.goForward()
  await find('.assetReading[data-observation=gold]').waitFor()
  await press(back)
  await focused(full)
  await press(range(90))
  await checkPlot('gold',90)
  await press(button('上一观测日'))
  assert.equal(params().get('on'),date)
  await press(row('copper').locator('a'))
  await desk('copper')
  await checkPlot('copper',90)
  console.log(width,'menu, six windows, pinned',date,'reload, locked cross, full history, reset and Back/Forward')

  await open('asset/desk-us10y?on=2026-02-30')
  await find('.globalWarning[role=status]').waitFor()
  assert(await cross.isDisabled())
  if (touch) {
    // WebKit can replay a mouse move at the previous tap after a hash
    // change. Reproduce the move over the scale before tapping Reset.
    const scale=await find('.globalScale').boundingBox()
    await page.mouse.move(scale.x+scale.width/2,scale.y+scale.height/2)
  }
  await press(button('复位'))
  await checkPlot('us10y',90)
  await press(full)
  await find('.assetReading[data-observation=us10y]').waitFor()
  assert.equal(path(),'#asset/us10y')
  await press(find('[data-return="asset:desk"]'))
  await desk('us10y')
  for (const key of ['desk-unknown','desk-us10y?hash=bad']) {
    await open('asset/'+key)
    await find('.evidence h2').filter({hasText:'不可用'}).waitFor()
    assert.equal(await find('.globalMarkets,.assetReading').count(),0)
  }

  // The frozen publication includes both a falling spread (15 → 14 bp)
  // and mismatched FX dates. A second offline publication cannot mask either.
  await page.goto('about:blank')
  fixture=storeFixture(bundled)
  await page.clock.setFixedTime(new Date(clock))
  await open('asset/curve')
  const legacy=find('.assetReading[data-observation=curve]')
  assert.equal(await legacy.locator('p b').innerText(),'-1.00 bp')
  assert.match(await legacy.innerText(),/2026-12-10 → 2026-12-11/)
  const link=find('[data-return="asset:desk"]')
  await press(link)
  await desk('curve')
  assert.equal(await price.innerText(),'14 bp')
  assert.equal(await find('.globalValue .globalMove b').innerText(),'-1.00 bp')
  await press(range(1825))
  assert(await trace.locator('line[data-zero]').evaluate(el=>
    el.getBoundingClientRect().width>100 && getComputedStyle(el).stroke!=='none'))
  assert.equal(await find('.globalScale [data-zero]').innerText(),'0')
  await press(back)
  await focused(link)
  await open('asset/desk-curve?days=1825&on=2024-09-05')
  await desk('curve')
  assert.equal(await read.locator('strong').innerText(),'-2 bp')
  assert.equal(await price.innerText(),'14 bp')
  await open('asset/desk-usdcny?days=7')
  await desk('usdcny')
  assert.equal(await find('.globalCompare>p').textContent(),'2026-12-07 → 2026-12-12')
  for (const id of ['usd','usdjpy']) {
    assert.match(await row(id).innerText(),/2026-12-12 缺测.*末日 2026-12-11/)
    assert.equal(await row(id).locator('.globalMove').count(),0)
  }
  await press(range(90))
  assert.equal(await find('.globalCompare>p').textContent(),'2026-09-13 → 2026-12-12')
  assert.match(await row('usd').innerText(),/2026-09-13 缺测.*2026-12-12 缺测.*末日 2026-12-11/)
  assert.equal(await row('usd').locator('.globalMove').count(),0)

  // P3-129-Q1. Request the legacy URL directly as well as checking the
  // disabled desk actions. A rejected identity must never expose a CSV.
  const forged=JSON.parse(bundled.raw.market)
  forged.series.silver=structuredClone(forged.series.copper)
  forged.series.usdcny.url=forged.series.usdjpy.url
  forged.series.copper.points.at(-1)[1]=-1
  forged.series.curve.points.at(-1)[1]=1000
  await page.goto('about:blank')
  fixture.set('market',forged)
  for (const id of ['silver','usdcny','copper','curve']) {
    await open('asset/desk-'+id)
    await desk(id)
    assert.equal(await price.innerText(),'—',id)
    assert(await full.isDisabled() && await cross.isDisabled(),id)
    await open('asset/'+id)
    await page.getByText(/暂停展示与导出完整序列/).waitFor()
    assert.equal(path(),'#asset/'+id)
    assert.equal(await find('.assetReading,.historyExact').count(),0,id)
    assert.equal(await button('导出历史 CSV').count(),0,id)
    if (id==='silver') {
      const body=await find('.viewport').innerText()
      assert.match(body,/白银期货/)
      assert.doesNotMatch(body,/铜期货|USD\/磅|HG=F/)
    }
  }

  // P3-129-Q2. Only 12/10 is wrong. Recomputing 10Y minus 2Y on the
  // other five common dates gives [22,22,18,14,14] bp, mean 18.
  const interior=JSON.parse(bundled.raw.market)
  interior.series.curve.points.at(-2)[1]=1000
  await page.goto('about:blank')
  fixture.set('market',interior)
  await open('asset/desk-curve?days=7')
  await desk('curve')
  assert.equal(await price.innerText(),'14 bp')
  assert.equal(await plot.getAttribute('aria-valuemax'),'5')
  assert.match(await find('.globalHint').innerText(),/断线/)
  assert(await full.isDisabled())
  async function cleanCross() {
    const daily=find('.compare .dailyReader')
    await daily.locator('summary').waitFor()
    assert.equal(params().get('assets'),'curve,usd')
    assert.match(await find('.compare .chartBasis').innerText(),/5 个共同观测日/)
    if (!await daily.evaluate(el=>el.open)) await press(daily.locator('summary'))
    const slider=daily.getByRole('slider')
    await slider.press('Home')
    for (const [i,d] of ['04','07','08','09','11'].entries()) {
      if (i) await slider.press('ArrowRight')
      assert.equal(await daily.locator('time').innerText(),'2026-12-'+d)
      assert.equal(await daily.locator('.readerData b').first().innerText(),
        ['+1.118σ','+1.118σ','0.000σ','-1.118σ','-1.118σ'][i])
    }
  }
  if (await cross.isEnabled()) {
    await press(cross)
    await cleanCross()
  }
  await open('cross?days=7&assets=curve%2Cusd')
  await cleanCross()
  console.log(width,'Q1 rejected identity, source, price and spread exports, Q2 filtered dates and scores')

  const altered=JSON.parse(bundled.raw.market)
  altered.series.us2y.points.pop()
  altered.series.gold.points.at(-2)[1]=null
  altered.errors.us='failed'
  await page.goto('about:blank')
  fixture.set('market',altered)
  await open('asset/desk-curve')
  await desk('curve')
  assert.equal(await price.innerText(),'—')
  assert.match(await find('.globalQuote').innerText(),/同日收益率/)
  assert(await cross.isDisabled())
  await open('asset/desk-gold')
  await desk('gold')
  assert.equal(await find('.globalValue .globalMove').count(),0)
  assert.match(await find('.globalHint').innerText(),/断线/)
  assert.equal((await trace.locator('path[stroke]').getAttribute('d')).match(/M/g).length,2)
  await open('asset/desk-usd')
  await desk('usd')
  assert.match(await find('.globalStatus').innerText(),/缓存/)
  assert.equal(await find('.globalMove').count(),0)
  await page.clock.setFixedTime(new Date(clock+3*day))
  await page.goto('about:blank')
  await open('asset/desk-oil')
  await desk('oil')
  assert.match(await find('.globalStatus').innerText(),/过期/)
  assert.equal(await find('.globalMove').count(),0)
  assert(await plot.isVisible())
  assert.deepEqual(errors,[])
  console.log(width,'legacy bp, evidence, invalid links, mismatched dates, missing observations, cache, stale data')
  await page.close()
}

const engine=process.argv.includes('--webkit') ? webkit : chromium
const browser=await engine.launch({executablePath:engine===chromium ? process.env.CHROMIUM_PATH : process.env.WEBKIT_PATH})
console.log(engine.name(),createHash('sha256').update(html).digest('hex'),pub.meta.hash)
try {
  for (const [width,height] of [[390,844],[1440,900],[320,700]]) await check(browser,width,height)
} finally {await browser.close()}

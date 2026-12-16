import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {bjTime} from '../ui/freshness.js'
import {change,signed,last} from '../lib/research.ts'

// Measure the native focus destination. Playwright's actionability/scroll
// helpers must not move a hidden target into view before this check.
async function focused(control) {
  const result=await control.evaluate(async el=>{
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    const box=el.getBoundingClientRect()
    const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)
    const top=document.querySelector('header.top').getBoundingClientRect().bottom
    const strip=el.closest('.rp-layout nav')?.getBoundingClientRect()
    const horizontal=box.left>=(strip?.left || 0) && box.right<=(strip?.right || innerWidth)
    return {active:document.activeElement===el,visible:horizontal && box.top>=top && box.bottom<=innerHeight,
      hit:el.contains(hit),top:box.top,bottom:box.bottom,overflow:document.documentElement.scrollWidth-innerWidth}
  })
  assert(result.active && result.visible && result.hit && result.overflow<=0,control+' '+JSON.stringify(result))
}

export async function checkEvidence(browser,base,market,reports,clock) {
  const page=await browser.newPage({viewport:{width:320,height:280},isMobile:true,hasTouch:true,
    timezoneId:browser.browserType().name()==='webkit'?'Asia/Tokyo':'America/New_York'})
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  let editions=reports,current=market
  const seed=reports.at(-1), latest=reports[0]
  const archive=page.getByLabel('历史日报')
  const detail=page.locator('.evidence')
  const heading=detail.locator('h2')
  const params=()=>new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  const gap=async type=>{
    await heading.filter({hasText:type+'不可用'}).waitFor()
    assert.equal(await page.locator('.rp-hero,.rp-quotes,.evidence dl,.dataTable').count(),0)
    await focused(heading)
  }
  try {
    const bytes=async name=>{
      const response=await fetch(new URL('store/'+name+'.json',base))
      assert(response.ok,name)
      return Buffer.from(await response.arrayBuffer())
    }
    const [originalMarket,news,calendar,versionBytes]=await Promise.all(['market','news','calendar','version'].map(bytes))
    const marker=JSON.parse(versionBytes)
    const sha=raw=>createHash('sha256').update(raw).digest('hex')
    const json=value=>Buffer.from(JSON.stringify(value))
    const response=(route,body)=>route.fulfill({contentType:'application/json; charset=utf-8',body})
    const mockArchive=async(target,replaceMarket)=>{
      await target.route('**/store/report.json',route=>editions?response(route,json({reports:editions})):route.abort())
      if (replaceMarket) await target.route('**/store/market.json',route=>response(route,json(current)))
      await target.route('**/store/version.json',route=>{
        const parts={market:replaceMarket?json(current):originalMarket,news,calendar}
        const report=json({reports:editions || reports})
        return route.fulfill({json:{...marker,hash:sha(Buffer.concat([...Object.values(parts),report])),
          files:Object.fromEntries(Object.entries(parts).map(([key,raw])=>[key,sha(raw)])),reportHash:sha(report)}})
      })
    }
    await page.clock.install({time:new Date(clock)})
    await page.route('https://**/*',r=>r.abort())
    // Keep tickers offline without making WebKit report CORS page errors.
    await page.route('https://www.okx.com/**',r=>r.fulfill({
      status:503,headers:{'Access-Control-Allow-Origin':'*'},body:''
    }))
    await mockArchive(page,true)
    await page.goto(base+'#report?days=30&assets=btc,gold,vix&hidden=gold')
    await archive.selectOption(seed.day)
    await page.waitForURL('**/#report/'+seed.day+'?*')
    await page.reload()
    await page.getByText(seed.theme,{exact:true}).waitFor()
    const permalink=page.locator('.rp-asof a')
    await permalink.tap()
    await page.waitForURL(/issued=/)
    const issueUrl=page.url()
    assert.equal(params().get('issued'),seed.created)
    assert.equal(await archive.inputValue(),seed.day)
    assert.equal(await page.locator('.rp-quotes a').count(),seed.metrics.length)
    assert.equal(await page.locator('#rp-block-5 [data-evidence]').count(),0)
    const ref=page.locator('#rp-block-0 .rp-links [data-evidence]').filter({hasText:'纳斯达克综合'})
    await ref.press('Enter')
    await focused(heading)
    const price=seed.metrics.find(m=>m.key==='nasdaq')
    const saved=page.url()
    assert.equal(params().get('metric'),'nasdaq')
    assert.equal(params().get('observed'),price.date)
    assert.equal(params().get('issued'),seed.created)
    assert.equal(params().get('hidden'),'gold')
    await page.reload()
    const text=await detail.innerText()
    for (const value of [seed.day,price.date,price.source,price.value,price.move,bjTime(price.asOf),bjTime(seed.created)]) {
      assert(text.includes(value),value+' missing from '+text)
    }
    assert.equal(await detail.locator('a[target=_blank]').getAttribute('href'),price.url)
    assert.equal(await page.locator('a[href*="#asset/"]').count(),0)
    await page.goBack()
    await focused(ref)
    await page.goForward()
    await focused(heading)
    await detail.locator('a[href^="#report/"]').press('Enter')
    await focused(ref)
    // An independently shared citation has no source occurrence to restore.
    const direct=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
    try {
      await mockArchive(direct,false)
      await direct.goto(saved)
      await direct.locator('.evidence a[href^="#report/"]').press('Enter')
      await focused(direct.locator('#quote-2'))
    } finally {await direct.close()}
    const cpi=page.locator('.rp-links [href^="#replay/nov26"]')
    await cpi.press('Enter')
    await page.getByRole('button',{name:'揭晓实际结果与行情'}).waitFor()
    assert.equal(await page.locator('.outcome,.candleEvents').count(),0)
    await page.goBack()
    await focused(cpi)
    assert.equal(await archive.inputValue(),seed.day)
    await archive.selectOption(latest.day)
    await page.locator('.rp-hero h2').filter({hasText:latest.theme}).waitFor()
    assert.equal(params().has('issued'),false)
    assert.equal(params().has('metric'),false)
    const toc=page.locator('.rp-layout nav button')
    await toc.first().focus()
    for (const key of ['Tab','Shift+Tab']) {
      for (let i=1;i<=6;i++) {
        await page.keyboard.press(key)
        await focused(toc.nth(key==='Tab'?i:6-i))
      }
    }
    const quotes=page.locator('.rp-quotes a')
    await quotes.first().focus()
    for (const index of [1,2,3,4,5,6,7]) {
      await page.keyboard.press('Tab')
      await focused(quotes.nth(index))
    }
    for (const index of [6,5,4,3,2,1,0]) {
      await page.keyboard.press('Shift+Tab')
      await focused(quotes.nth(index))
    }
    await page.keyboard.press('Enter')
    await focused(heading)
    assert((await detail.innerText()).includes(latest.metrics[0].value))

    // Simulate the producer replacing today's edition on the next poll.
    editions=[{...latest,created:new Date(Date.parse(latest.created)+1000).toISOString()},seed]
    await page.clock.fastForward(301000)
    await gap('日报存档')
    await archive.selectOption(seed.day)
    await page.locator('.rp-quotes').waitFor()
    const partial=structuredClone(seed)
    partial.metrics.find(m=>m.key==='nasdaq').url=''
    editions=[partial]
    await page.reload()
    await page.locator('.rp-quotes').getByText(/缺少可回溯依据/).waitFor()
    assert.equal(await ref.count(),0)
    await page.goto(saved)
    await gap('日报存档')
    editions=[latest]
    await page.reload()
    await gap('日报存档')
    editions=null
    await page.goto(base+'#report/'+latest.day)
    await page.reload()
    await gap('日报存档')
    assert.match(await page.locator('.rp-notice').innerText(),/内嵌存档/)

    await page.goto(base+'#home?days=30&assets=btc,gold,vix&hidden=gold')
    for (const key of ['etf','real','vix','nasdaq']) {
      const item=market.series[key]
      const link=page.locator('#brief-'+key)
      await page.waitForFunction(({key,snapshot})=>{
        const href=document.getElementById('brief-'+key)?.hash
        return href && new URLSearchParams(href.split('?')[1]).get('snapshot')===snapshot
      },{key,snapshot:market.asOf})
      await link.press('Enter')
      await focused(heading)
      assert.equal(params().get('observed'),item.points.at(-1)[0])
      assert.equal(params().get('hidden'),'gold')
      const reading=await detail.innerText()
      for (const value of [item.name,item.source,bjTime(item.retrievedAt),bjTime(market.asOf),
        key==='etf'?signed(last(item),1,' 百万美元'):change(item)]) assert(reading.includes(value),value)
      if (key==='etf') assert.doesNotMatch(reading,/相邻变动/)
      else assert(reading.includes(item.points.at(-2)[0]))
      if (key==='nasdaq') {
        await page.reload()
        await heading.filter({hasText:item.name}).waitFor()
        await focused(heading)
        current={...market,asOf:new Date(clock+30000).toISOString()}
        await page.getByRole('button',{name:'同步缓存'}).click()
        await gap('快照依据')
      }
      if (key==='etf') await detail.locator('a[href^="#home"]').press('Enter')
      else await page.goBack()
      await focused(link)
    }
    // A correction can preserve every timestamp, including the issue's
    // creation time. Exercise the actual stored links, not regenerated URLs.
    const open=async (url,waitFor)=>{
      await page.goto(url)
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      await waitFor.waitFor()
    }
    const invalidPins=async (url,type)=>{
      const [path,query]=url.split('?')
      const fields=new URLSearchParams(query)
      const hash=fields.get('hash')
      assert.match(hash,/^[a-f0-9]{64}$/)
      fields.delete('hash')
      for (const broken of [path+'?'+fields,url.replace(hash,hash.toUpperCase()),
        url.replace(hash,hash.slice(0,63)),url+'&hash='+hash]) {
        await open(broken,heading)
        await gap(type)
        await open(url,detail.locator('strong'))
      }
    }
    editions=reports
    await page.goto(saved)
    await page.reload()
    await detail.locator('strong').waitFor()
    await invalidPins(saved,'日报存档')
    const amended=structuredClone(seed)
    amended.metrics.find(m=>m.key==='nasdaq').value='25,000.00'
    editions=[amended]
    await page.reload()
    await gap('日报存档')
    await open(issueUrl,heading)
    await gap('日报存档')
    const dated=base+'#report/'+seed.day
    await open(dated,page.locator('#quote-2 strong'))
    assert.equal(await page.locator('#quote-2 strong').innerText(),'25,000.00')
    const digestOf=href=>new URLSearchParams(href.split('?')[1]).get('hash')
    assert.notEqual(digestOf(await permalink.getAttribute('href')),digestOf(issueUrl))
    const revised=await page.locator('#quote-2').getAttribute('href')
    await open(base+revised,detail.locator('strong'))
    assert.match(await detail.innerText(),/25,000\.00/)
    const wrong=structuredClone(seed)
    Object.assign(wrong.metrics.find(m=>m.key==='us10y'),{name:'美国2年期国债收益率',value:'4.74%'})
    editions=[wrong]
    await page.goto(dated)
    await page.reload()
    const mismatched=page.locator('.rp-quotes>*').filter({hasText:'美国2年期'})
    assert.match(await mismatched.innerText(),/缺少可回溯依据/)
    assert.equal(await mismatched.getAttribute('href'),null)

    const sync=async()=>{
      await page.getByRole('button',{name:'同步缓存'}).click()
      await page.locator('.toast').filter({hasText:'已读取最新'}).waitFor()
      await page.clock.fastForward(3500)
    }
    current=structuredClone(market)
    await page.goto('about:blank')
    await page.goto(base+'#home')
    await sync()
    const nasdaq=page.locator('#brief-nasdaq')
    const oldReal=await page.locator('#brief-real').getAttribute('href')
    await nasdaq.click()
    await detail.locator('strong').waitFor()
    const pinned=page.url()
    assert.equal(params().get('snapshot'),market.asOf)
    await invalidPins(pinned,'快照依据')
    current.series.nasdaq.points.at(-1)[1]=25000
    current.series.real.name='美国5年期实际收益率'
    await sync()
    await gap('快照依据')
    await page.reload()
    await gap('快照依据')
    await open(base+oldReal,heading)
    await gap('快照依据')
    await page.goto(base+'#home')
    await sync()
    assert.equal(await page.locator('#brief-real').count(),0)
    await nasdaq.click()
    assert.notEqual(page.url(),pinned)
    assert.match(await detail.innerText(),/25,000\.00/)

    // Even the next day, a 01:39 ET reading does not prove a final flow.
    await page.clock.setSystemTime(new Date('2026-12-16T07:00:00Z'))
    current.asOf='2026-12-15T06:39:00Z'
    const etf=current.series.etf
    Object.assign(etf,{retrievedAt:current.asOf,asOf:'2026-12-15'})
    etf.points.at(-1)[0]=etf.asOf
    await page.goto('about:blank')
    await page.goto(base+'#home')
    const flow=page.locator('.brief .observation[data-series=etf]')
    await flow.filter({hasText:'披露时间待核实'}).waitFor()
    assert.doesNotMatch(await flow.innerText(),/已披露交易日|日终净流量/)
    assert.equal(await flow.getAttribute('href'),null)
    etf.cached=true
    etf.points.at(-1)[0]=etf.asOf='2026-12-14'
    await sync()
    await page.locator('#brief-etf').click()
    const flowText=await detail.innerText()
    for (const label of ['已披露交易日','2026-12-14','缓存']) assert(flowText.includes(label))
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320×280 OK · archived issues, source links, snapshot rollover, keyboard Back, content revisions, tenors and ETF cutoff')
  } finally { await page.close() }
}

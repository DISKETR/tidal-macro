import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'
import {bjTime} from '../ui/freshness.js'
import {issueRecord} from '../ui/evidence.js'
import {readFileSync} from 'node:fs'
import seed from '../public/store/report.json' with {type:'json'}
import market from '../public/store/market.json' with {type:'json'}
import news from '../public/store/news.json' with {type:'json'}
import calendar from '../public/store/calendar.json' with {type:'json'}

// One page at a time. No live rate-limit probing: all requests are fulfilled
// from fixtures in memory. The four market releases only change batch clocks.
const base='http://127.0.0.1:37665/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const start=Date.parse('2026-12-16T03:00:00Z')
const time=i=>new Date(start+(i-1)*60000).toISOString()
const authentic=process.env.TIDAL_NAV_STORE?
  JSON.parse(readFileSync(process.env.TIDAL_NAV_STORE+'/report.json')):seed
const a=authentic.reports[0],b=authentic.reports.find(row=>row.day!==a.day)
const expected=issueRecord(a)
assert(expected,'the original stored issue must keep its exact identity')
const sha=raw=>createHash('sha256').update(raw).digest('hex')
const retryAt=text=>{
  const match=/最早可于 (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) 北京时间/.exec(text)
  assert(match,text)
  return Date.parse(match[1]+'T'+match[2]+'+08:00')
}
function release(batch,issue) {
  const stamp=time(batch)
  const raw=Object.fromEntries(Object.entries({
    market:{...market,asOf:stamp},news:{...news,checked:stamp},report:issue,
    calendar:{...calendar,checked:time(0),items:calendar.items.map((item,i)=>i===0 ?
      {...item,title:item.title+' (fixture '+batch+')'}:item)},
  }).map(([key,value])=>[key,JSON.stringify(value,null,2)+'\n']))
  const hash=createHash('sha256')
  for (const key of ['market','news','calendar','report']) hash.update(raw[key])
  const version={hash:hash.digest('hex'),built:stamp,marketAt:stamp,newsAt:stamp,
    files:Object.fromEntries(['market','news','calendar'].map(k=>[k,sha(raw[k])])),
    reportHash:sha(raw.report)}
  return {...raw,version:JSON.stringify(version)}
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
try {
  for (const width of [1440,390]) {
    const mobile=width===390
    const page=await browser.newPage({viewport:{width,height:850},hasTouch:mobile,isMobile:mobile,
      locale:'zh-CN',timezoneId:'Asia/Shanghai'})
    const errors=[],calls=[]
    page.setDefaultTimeout(12000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.install({time:new Date(start)})
    let issue={reports:authentic.reports},batch=0,fault='',staleCalendar,lateNews
    let packet=release(batch,issue)
    const revise=()=>{packet=release(batch,issue)}
    await page.route('**/*',route=>{
      const resource=route.request().url()
      if (resource===base) return route.fulfill({path:'public/index.html',contentType:'text/html; charset=utf-8'})
      if (!resource.startsWith(base+'store/')) return route.abort()
      const file=resource.split('/').pop().split('.')[0]
      calls.push(file)
      if (file==='news' && lateNews) return lateNews.promise.then(()=>
        route.fulfill({status:429,headers:{'Retry-After':'300'},body:''}))
      if (file===fault) return route.fulfill({status:429,headers:{'Retry-After':'180'},body:''})
      return route.fulfill({body:file==='calendar' && staleCalendar ? staleCalendar:packet[file],
        headers:{Date:new Date(Math.max(start,Date.parse(time(batch)))).toUTCString()},contentType:'application/json; charset=utf-8'})
    })
    const fire=locator=>mobile?locator.tap():locator.press('Enter')
    const button=name=>page.getByRole('button',{name,exact:true})
    const sync=()=>fire(button('同步缓存'))
    const open=async name=>{
      const menu=button('打开菜单')
      if (await menu.isVisible()) await fire(menu)
      await fire(page.locator('.side').getByRole('button',{name,exact:true}))
    }
    const check=async()=>{
      assert.deepEqual(errors,[])
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    }
    const marker=i=>page.locator('.conditions .head small').filter({hasText:bjTime(time(i))})
    const notice=page.locator('.store-notice')
    await page.goto(base+'#home'+query)
    await marker(batch).waitFor()
    staleCalendar=packet.calendar
    batch++
    revise()
    await sync()
    await notice.filter({hasText:'发布内容未通过一致性核对'}).waitFor()
    await marker(batch-1).waitFor()
    assert.equal(await marker(batch).count(),0)
    staleCalendar=null
    await sync()
    await marker(batch).waitFor()
    assert.equal(await notice.count(),0)
    for (const key of ['version','market','news','calendar']) {
      fault=key
      lateNews=key==='market'?Promise.withResolvers():undefined
      const newsStarted=lateNews?page.waitForRequest(base+'store/news.json'):null
      batch++
      revise()
      const before=calls.length
      await sync()
      await notice.filter({hasText:'429'}).waitFor()
      await marker(batch-1).waitFor()
      assert((await notice.innerText()).includes(bjTime(time(batch-1))))
      assert.match(await page.locator('.top .status').innerText(),/本地快照/)
      assert.equal(page.url(),base+'#home'+query)
      if (key==='version') assert.deepEqual(calls.slice(before),['version'])
      assert(calls.slice(before).includes(key))
      await check()
      if (lateNews) {
        // Another already in-flight slice answers after the first notice.
        // The new cutoff must appear without an extra request or new batch.
        await newsStarted
        const initial=await notice.innerText(),started=calls.length
        lateNews.resolve()
        await page.waitForFunction(old=>{
          const shown=document.querySelector('.store-notice')?.textContent
          return shown && shown!==old
        },initial)
        const extended=await notice.innerText()
        assert(retryAt(extended)>=retryAt(initial)+120000,extended)
        assert(extended.includes(bjTime(time(batch-1))))
        assert.equal(calls.length,started)
        lateNews=undefined
      }
      fault=''
      const blocked=calls.length
      await page.clock.fastForward(63000)
      await sync()
      await page.locator('.toast').filter({hasText:'429'}).waitFor()
      assert.equal(calls.length,blocked,'no scheduled or manual request before Retry-After')
      await page.clock.fastForward(125000)
      if (newsStarted) {
        assert.equal(calls.length,blocked,'the first time passed, but the second 429 still blocks new requests')
        await marker(batch-1).waitFor()
        await page.clock.fastForward(125000)
      }
      await marker(batch).waitFor()
      await page.locator('.top .status[data-state=synced]').waitFor()
      assert.equal(await notice.count(),0)
      assert.equal(calls.filter(k=>k===key).length>0,true)
    }
    await open('每日研报')
    const permalink=page.locator('.rp-asof a')
    await fire(permalink)
    await page.waitForURL(new RegExp('hash='+expected.hash))
    const pinned=page.url()
    const spx=page.locator('#quote-3')
    await fire(spx)
    const detail=page.locator('.evidence')
    await detail.getByRole('heading',{name:/标普 500/}).waitFor()
    const spxUrl=page.url()
    const reading=a.metrics.find(m=>m.key==='spx')
    // Keep the original dated issue without inventing a parallel version.
    if (b) issue={reports:issue.reports.map(row=>row===b?{...b,note:b.note+' 夹具未改原签发稿'}:row)}
    else issue={reports:[a]}
    revise()
    fault='report'
    await page.clock.fastForward(301000)
    await page.locator('.rp-notice').filter({hasText:'429'}).waitFor()
    assert((await detail.innerText()).includes(reading.value))
    assert.equal(page.url(),spxUrl)
    await fire(detail.locator('a[href^="#report/"]'))
    await page.waitForURL(pinned)
    await button('导出 Markdown').waitFor()
    assert(await spx.evaluate(el=>el===document.activeElement))
    const held=calls.length
    await open('市场总览')
    await page.goBack()
    await page.waitForURL(pinned)
    await page.locator('.rp-notice').filter({hasText:'429'}).waitFor()
    await button('导出 Markdown').waitFor()
    assert.equal(calls.length,held,'module remount must keep the last archive without another request')
    await check()
    fault=''
    await page.clock.fastForward(185000)
    await sync()
    await button('导出 Markdown').waitFor()
    await page.locator('.rp-notice').filter({hasText:/429|校验失败/}).waitFor({state:'hidden'})
    assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('hash'),expected.hash)
    assert.equal(page.url(),pinned)
    assert((await spx.innerText()).includes(reading.value))
    await check()
    console.log(width+'px · 5/5 injected endpoint 429s and a later extension, same-time calendar mismatch, whole-batch recovery, S&P return and report remount; requests='+calls.length)
    await page.close()
  }
} finally {await browser.close()}

import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {dailyRequest} from './dailyRequest.mjs'

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const site='https://disketr.github.io/tidal-macro/',repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const seed=JSON.parse(read('content/stock-iex-start.json')),html=read('public/index.html')
const generatedAt='2026-12-19T12:01:18.686Z',symbol='AAPL',tradeDate='2026-12-18',previousDate='2026-12-17'
const daily={version:1,source:'alpaca',feed:'sip',adjustment:'raw',currency:'USD',timeframe:'1Day',generatedAt,
  rows:Object.fromEntries(Object.keys(seed).map(id=>[id,id===symbol?
    {symbol,tradeDate,previousDate,previousClose:328.73,open:331.72,high:338.8,low:326.33,close:337.76,volume:146214938}:null]))}
const sessions={version:1,symbol,tradeDate,previousDate,generatedAt,previousClose:328.73,reference:null,
  nightStart:'2026-12-18T01:00:00.000Z',preStart:'2026-12-18T09:00:00.000Z',open:'2026-12-18T14:30:00.000Z',
  close:'2026-12-18T21:00:00.000Z',end:'2026-12-19T01:00:00.000Z',through:'2026-12-19T01:00:00.000Z',
  sessions:{overnight:[],pre:[],regular:[{time:'2026-12-18T20:59:00.000Z',open:337.24,high:338.29,low:336.26,close:338.03,volume:1701074}],
    post:[{time:'2026-12-19T00:59:00.000Z',open:338.625,high:338.625,low:338.625,close:338.625,volume:169}]}}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE})
try{
  for(const width of [320,390,1440])for(const phase of ['closed','post','empty']){
    const post=phase==='post'
    const snapshot=structuredClone(sessions)
    if(post){
      snapshot.generatedAt='2026-12-18T22:00:00.000Z'
      snapshot.through='2026-12-18T21:44:00.000Z'
      snapshot.sessions.post[0].time='2026-12-18T21:43:00.000Z'
    }
    if(phase==='empty')snapshot.sessions.post=[]
    const ctx=await browser.newContext({viewport:{width,height:880},isMobile:width<600,hasTouch:width<600,serviceWorkers:'block'})
    const errors=[]
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url()),path=url.origin+url.pathname
      const send=o=>route.fulfill({json:o,headers:{'access-control-allow-origin':'*'}})
      if(path===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      if(path.startsWith(site+'store/')&&/\/(market|news|report|calendar|version)\.json$/.test(path))return send(JSON.parse(read('public/'+path.slice(site.length))))
      if(dailyRequest(route))return send({...daily,generatedAt:snapshot.generatedAt})
      if(path===repo+'public-iex-v1/AAPL.json')return send(seed.AAPL)
      if(path===repo+'public-sessions-v1/AAPL.json')return send(snapshot)
      if(path===repo+'public-iex-v1/directory-v2.json')return route.fulfill({status:503})
      errors.push(path)
      return route.abort()
    })
    const page=await ctx.newPage()
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(7000)
    await page.clock.setFixedTime(new Date(post?'2026-12-18T22:01:00Z':'2026-12-20T16:00:00Z'))
    if(phase!=='closed'){
      await page.goto(site+'#market-stock?symbol=AAPL')
      const detail=page.locator('.iex-public-detail')
      await detail.locator('.stock-stamp[data-quote-source="SIP"][data-quote-session="'+(post?'post':'regular')+'"]').waitFor()
      const expected=post?'338.625':'337.76'
      const ref=detail.locator('button.quote-close')
      await ref.locator('[data-reference-price]').filter({hasText:post?'337.76':'—'}).waitFor()
      assert.equal(await detail.locator('.quote-last').innerText(),expected)
      assert.equal(await detail.locator('[data-quote-menu]').innerText(),'最新价格')
      assert.equal(await ref.locator('[data-reference-label]').innerText(),post?'收盘':'盘后')
      assert.equal(await ref.locator('[data-reference-change]').count(),0)
      assert.doesNotMatch(await detail.innerText(),/SIP 日线收盘待核实/)
      await detail.locator('[data-latest-price="'+expected+'"]').waitFor()
      await ref.click()
      assert.match(await detail.locator('[data-reference-info]').innerText(),post?/SIP 常规日线收盘.*328.73/:/暂无可核实的同日 SIP 盘后成交/)
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,phase,expected}))
      await ctx.close()
      continue
    }
    await page.goto(site+'#stocks')
    const row=page.locator('[data-stock-code="AAPL"]')
    await row.locator('.mb-last b').filter({hasText:'337.76'}).waitFor()
    assert.equal(await row.locator('.mb-move b').innerText(),'+2.75%')
    assert.equal(await row.locator('.mb-move small').innerText(),'+9.03')
    await row.locator('.stock-dir-open').click()
    const detail=page.locator('.iex-public-detail'),quote=detail.locator('.stock-quote')
    const reference=quote.locator('button.quote-close')
    await reference.locator('[data-reference-price]').filter({hasText:'338.625'}).waitFor()
    const trigger=quote.locator('[data-quote-menu]')
    assert.equal(await trigger.innerText(),'最新价格')
    await trigger.click()
    const chosen=quote.locator('[data-price-sheet] [aria-pressed="true"]')
    assert.equal(await chosen.innerText(),'最新价格')
    await chosen.click()
    assert.equal(await quote.locator('.quote-last').innerText(),'337.76')
    assert.equal(await quote.locator('[data-reference-label]').innerText(),'盘后')
    assert.equal(await quote.locator('[data-reference-price]').innerText(),'338.625')
    assert.equal(await quote.locator('[data-reference-change]').innerText(),'+0.26%')
    assert.equal((await quote.innerText()).match(/盘后/g)?.length,1)
    assert.doesNotMatch(await quote.innerText(),/昨收/)
    assert(await reference.evaluate(el=>{
      const dl=el.closest('.stock-quote').querySelector('dl').getBoundingClientRect()
      return el.getBoundingClientRect().right<=dl.left&&el.scrollWidth<=el.clientWidth+1
    }))
    assert.equal((await quote.locator('.watch-change').innerText()).replace(/\s/g,''),'+9.03+2.75%')
    assert.match(await quote.innerText(),/146,214,938/)
    await reference.click()
    const info=quote.locator('[data-reference-info]')
    await info.waitFor()
    assert.match(await info.innerText(),/SIP 盘后.*19:59.*338.625.*延迟.*337.76.*\+0.87.*\+0.26%.*上一交易日.*328.73/)
    const rect=await info.boundingBox()
    assert(rect.x>=0&&rect.x+rect.width<=width&&rect.y>=0&&rect.y+rect.height<=880)
    await page.keyboard.press('Escape')
    await info.waitFor({state:'hidden'})
    assert(await reference.evaluate(el=>el===document.activeElement))
    await detail.locator('[data-latest-price="337.76"]').waitFor()
    assert.ok(await quote.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({width,quote:await quote.innerText()}))
    await ctx.close()
  }
}finally{await browser.close()}

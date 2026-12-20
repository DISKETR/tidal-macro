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
  for(const width of [320,390,1440]){
    const ctx=await browser.newContext({viewport:{width,height:880},isMobile:width<600,hasTouch:width<600,serviceWorkers:'block'})
    const errors=[]
    await ctx.route('**/*',route=>{
      const url=new URL(route.request().url()),path=url.origin+url.pathname
      const send=o=>route.fulfill({json:o,headers:{'access-control-allow-origin':'*'}})
      if(path===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      if(path.startsWith(site+'store/')&&/\/(market|news|report|calendar|version)\.json$/.test(path))return send(JSON.parse(read('public/'+path.slice(site.length))))
      if(dailyRequest(route))return send(daily)
      if(path===repo+'public-iex-v1/AAPL.json')return send(seed.AAPL)
      if(path===repo+'public-sessions-v1/AAPL.json')return send(sessions)
      if(path===repo+'public-iex-v1/directory-v2.json')return route.fulfill({status:503})
      errors.push(path)
      return route.abort()
    })
    const page=await ctx.newPage()
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(7000)
    await page.clock.setFixedTime(new Date('2026-12-20T16:00:00Z'))
    await page.goto(site+'#stocks')
    const row=page.locator('[data-stock-code="AAPL"]')
    await row.locator('.mb-last b').filter({hasText:'337.76'}).waitFor()
    assert.equal(await row.locator('.mb-move b').innerText(),'+2.75%')
    assert.equal(await row.locator('.mb-move small').innerText(),'+9.03')
    await row.locator('.stock-dir-open').click()
    const detail=page.locator('.iex-public-detail'),quote=detail.locator('.stock-quote')
    await quote.locator('[data-post-price="338.625"]').waitFor()
    assert.equal(await quote.locator('[data-quote-menu]').innerText(),'常规收盘')
    assert.equal(await quote.locator('.quote-last').innerText(),'337.76')
    assert.equal(await quote.locator('[data-reference-price]').innerText(),'328.73')
    assert.equal((await quote.locator('.watch-change').innerText()).replace(/\s/g,''),'+9.03+2.75%')
    assert.match(await quote.innerText(),/146,214,938/)
    assert.match(await quote.locator('[data-post-price]').innerText(),/338.625 USD.*\+0.865|338.625 USD.*\+0.87/s)
    assert.match(await quote.locator('[data-post-price]').innerText(),/\+0.26%.*19:59/s)
    await detail.locator('[data-latest-price="337.76"]').waitFor()
    assert.ok(await quote.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({width,quote:await quote.innerText()}))
    await ctx.close()
  }
}finally{await browser.close()}

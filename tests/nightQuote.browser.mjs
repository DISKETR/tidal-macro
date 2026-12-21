import {sessionRequest} from './sessionRequest.mjs'
// Offline release UI. TIDAL_NIGHT_FIXTURE may point to the public 2026-12-21 05:13 UTC sample.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {dailyRequest} from './dailyRequest.mjs'

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const site='https://disketr.github.io/tidal-macro/',repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const seed=JSON.parse(read('content/stock-iex-start.json')),html=read('public/index.html')
const folder=process.env.TIDAL_NIGHT_FIXTURE
const fixture=(file,fallback)=>folder?JSON.parse(readFileSync(join(folder,file),'utf8')):fallback
const generatedAt='2026-12-21T05:13:54.266Z',tradeDate='2026-12-21',previousDate='2026-12-18'
const rows=f=>Object.fromEntries(Object.keys(seed).map(s=>[s,f(s)]))
const daily=fixture('daily.json',{version:1,source:'alpaca',feed:'sip',adjustment:'raw',currency:'USD',timeframe:'1Day',
  generatedAt,rows:rows(symbol=>({symbol,tradeDate:previousDate,previousDate:'2026-12-17',open:331.72,high:338.8,
    low:326.33,close:337.76,volume:146214938,previousClose:328.73}))})
const hour={generatedAt,tradeDate,previousDate,previousClose:337.76,nightStart:'2026-12-21T01:00:00.000Z',
  preStart:'2026-12-21T09:00:00.000Z',through:'2026-12-21T04:57:00.000Z'}
const bar={time:'2026-12-21T04:56:00.000Z',open:337.95,high:338.6,low:336.57,volume:14648}
const night=fixture('night.json',{version:1,source:'alpaca',feed:'boats',timeframe:'1Min',
  rows:rows(symbol=>({symbol,...hour,overnight:symbol==='AAPL'?{...bar,price:336.57}:null,
    previousPost:{price:338.625,time:'2026-12-19T00:59:00.000Z',volume:169}}))})
const sessions=fixture('AAPL.json',{version:1,symbol:'AAPL',...hour,reference:null,
  open:'2026-12-21T14:30:00.000Z',close:'2026-12-21T21:00:00.000Z',end:'2026-12-22T01:00:00.000Z',
  sessions:{overnight:[{...bar,close:336.57}],pre:[],regular:[],post:[]}})
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE})
try{
  for(const width of [320,390,1440])for(const scenario of ['trade','empty','missing','noBasis']){
    const mobile=width<650,errors=[],packet=structuredClone(night)
    if(scenario==='empty')packet.rows.AAPL.overnight=null
    if(scenario==='noBasis')Object.assign(packet.rows.AAPL,{previousClose:null,previousPost:null})
    const ctx=await browser.newContext({viewport:{width,height:880},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
    let manual=false
    await ctx.route('**/*',async route=>{
      const url=new URL(route.request().url()),path=url.origin+url.pathname
      const send=json=>route.fulfill({json,headers:{'access-control-allow-origin':'*'}})
      const absent=()=>route.fulfill({status:404,headers:{'access-control-allow-origin':'*'}})
      if(path===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      if(path.startsWith(site+'store/')&&/\/(market|news|report|calendar|version)\.json$/.test(path))return send(JSON.parse(read('public/'+path.slice(site.length))))
      if(dailyRequest(route))return scenario==='missing'?absent():send(path.endsWith('/night.json')?packet:daily)
      if(path===repo+'public-iex-v1/AAPL.json')return send(seed.AAPL)
      if(path===repo+'public-iex-v1/directory-v2.json')return route.fulfill({status:503})
      if(await sessionRequest(route,['AAPL'],manual?['AAPL']:[])){
        if(!manual)return absent()
        if(path.endsWith('/AAPL.json'))return send(sessions)
        return folder?send(fixture('AAPL.previous.json')):absent()
      }
      errors.push(path)
      return route.abort()
    })
    const page=await ctx.newPage()
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(6500)
    await page.clock.setFixedTime(new Date('2026-12-21T05:16:30Z'))
    await page.goto(site+'#stocks')
    const row=page.locator('[data-stock-code="AAPL"]')
    const price=scenario==='empty'?'337.76':scenario==='missing'?'—':'336.57'
    const change={trade:'-0.35%',empty:'+2.75%',missing:'—',noBasis:'—'}[scenario]
    const press=button=>mobile?button.tap():button.click()
    const detail=page.locator('.iex-public-detail'),quote=detail.locator('.stock-quote')
    async function menu(){
      const trigger=quote.locator('[data-quote-menu]')
      assert.equal(await trigger.innerText(),'最新价格')
      await press(trigger)
      const selected=quote.locator('[data-price-sheet] [aria-pressed="true"]')
      assert.equal(await selected.innerText(),'最新价格')
      await press(selected)
    }
    try{
      await row.locator('.mb-last b').filter({hasText:price}).waitFor()
      assert.equal(await row.locator('.mb-move b').innerText(),change)
      if(scenario==='trade')assert.match(await row.innerText(),/夜盘 23:56/)
      if(scenario==='empty')assert.match(await row.innerText(),/12-18 收盘/)
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      await press(row.locator('.stock-dir-open'))
      await detail.locator('.quote-last').filter({hasText:price}).waitFor()
      await menu()
      assert.equal(await detail.locator('.quote-last').innerText(),price)
      assert.equal(await quote.locator('.quote-reference').count(),scenario==='missing'?0:1)
      if(scenario==='empty'){
        assert.equal(await quote.locator('[data-reference-label]').innerText(),'盘后')
        assert.equal(await quote.locator('[data-reference-price]').innerText(),'338.625')
        assert.equal(await quote.locator('[data-reference-change]').innerText(),'+0.26%')
      }
      const stamp=await detail.locator('.stock-stamp').innerText()
      if(scenario==='empty')assert.match(stamp,/夜盘暂无成交.*2026-12-18 SIP 常规收盘/s)
      else if(scenario==='missing'){
        assert.match(stamp,/待核实/)
        assert.equal(await detail.locator('[data-latest-price]').count(),0)
      }else{
        assert.match(stamp,/夜盘分钟价.*23:56.*BOATS 延迟至少 15 分钟.*图表 IEX/s)
        assert.equal(await quote.locator('[data-session-volume]').innerText(),'14,648')
        assert.equal(await quote.locator('[data-reference-label]').innerText(),'盘后')
        assert.equal(await quote.locator('[data-reference-price]').innerText(),scenario==='trade'?'338.625':'—')
        assert.equal((await quote.locator('.watch-change').innerText()).replace(/\s/g,''),scenario==='trade'?'-1.19-0.35%':'—')
      }
      if(scenario!=='missing')await detail.locator('[data-latest-price="'+price+'"]').waitFor()
      assert(await quote.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      if(scenario==='trade'){
        manual=true
        for(const id of ['overnight','regular']){
          await press(detail.locator('[data-chart-menu]'))
          await press(detail.locator('[data-session="'+id+'"]:visible'))
          await page.locator('[data-active-session="'+id+'"] .quote-last').filter({hasText:price}).waitFor()
          await menu()
          await page.locator('.desk-id [data-market-phase="overnight"]').waitFor()
        }
        await detail.locator('[data-latest-price="'+price+'"]').waitFor()
      }
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,scenario,price,change,manual}))
    }catch(error){
      console.error({width,scenario,errors,row:await row.allInnerTexts(),quote:await quote.allInnerTexts(),stamp:await detail.locator('.stock-stamp').allInnerTexts()})
      throw error
    }finally{await ctx.close()}
  }
}finally{await browser.close()}

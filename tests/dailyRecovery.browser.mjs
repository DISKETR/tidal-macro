// Offline production routes. The two snapshots deliberately disagree about
// the price, session, baseline and volume of the same NVDA trading day.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {branch,site,sampleArchive} from './fullHistoryFixture.mjs'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json'))
const repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const root=repo+'public-sessions-v1/',url=root+'daily.json'
const symbol='NVDA',tradeDate='2026-12-18',previousDate='2026-12-17'
const generatedAt='2026-12-19T12:01:00.000Z',now=Date.parse('2026-12-20T16:00:00.000Z')
const version='?v='+Math.floor(now/300000),manual='?v='+now
const daily={version:1,source:'alpaca',feed:'sip',adjustment:'raw',currency:'USD',timeframe:'1Day',generatedAt,
  rows:Object.fromEntries(Object.keys(seed).map(id=>[id,id===symbol?
    {symbol,tradeDate,previousDate,previousClose:135,open:137,high:145,low:132,close:142.25,volume:215001235}:null]))}
const today={version:1,symbol,tradeDate,previousDate,generatedAt,previousClose:135,reference:null,
  nightStart:'2026-12-18T01:00:00.000Z',preStart:'2026-12-18T09:00:00.000Z',open:'2026-12-18T14:30:00.000Z',
  close:'2026-12-18T21:00:00.000Z',end:'2026-12-19T01:00:00.000Z',through:'2026-12-19T01:00:00.000Z',
  sessions:{overnight:[],pre:[],regular:[{time:'2026-12-18T20:59:00.000Z',open:138,high:146,low:131,close:143,volume:1345}],
    post:[{time:'2026-12-19T00:59:00.000Z',open:144,high:144,low:144,close:144,volume:22}]}}
const history=sampleArchive()
const bars=[11,14,15,16,17,18].map(i=>({time:'2026-12-'+i+'T05:00:00Z',open:125,high:149,low:120,close:125+i,volume:250+i}))
const year={version:1,symbol,generatedAt,windows:{'1W':null,'5Y':null,ALL:null,'1Y':{
  symbol,range:'1Y',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'1Day',sessionFilter:'provider_bar',
  requestedStart:'2025-12-18T05:00:00Z',requestedEnd:generatedAt,fetchedThrough:generatedAt,asOf:generatedAt,
  tradingDate:null,coverageStatus:'provider',refreshError:null,isCached:false,isPartial:false,historyIntegrityPending:false,
  historyIntegrityAt:null,historyAffectedTradingDates:[],historyPendingTradingDates:[],sparse:true,postCloseReconciled:false,
  bars,dailyObservedAfterNyDay:Object.fromEntries(bars.map(b=>[b.time,generatedAt]))}}}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,requests=[],errors=[],archives=[]
    const ctx=await browser.newContext({viewport:{width,height:900},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce'})
    let packet=daily,fail=false,transport=false,denied=false
    const headers={'access-control-allow-origin':'*'}
    await ctx.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),path=u.origin+u.pathname
      const h=await req.allHeaders()
      if(req.method()!=='GET'||req.postData()||h.cookie||h.authorization||path.startsWith(repo)&&h.referer)
        errors.push('Unexpected request metadata')
      const send=json=>route.fulfill({json,headers})
      const unavailable=()=>route.fulfill({status:503,headers})
      if(path===site)return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      if(path.startsWith(site+'store/')&&/\/(market|news|report|calendar|version)\.json$/.test(path))
        return send(JSON.parse(read('public/'+path.slice(site.length))))
      if(path===url){
        requests.push(u.search)
        if(denied)return route.fulfill({status:403,headers})
        if(transport&&u.search)return route.abort('failed')
        return fail||u.search?unavailable():send(packet)
      }
      if(path===repo+'public-iex-v1/directory-v2.json'||path===root+symbol+'.previous.json')return unavailable()
      if(path===repo+'public-iex-v1/'+symbol+'.json')return send(seed.NVDA)
      if(path===root+symbol+'.json')return send(today)
      if(req.url()===repo+'public-history-v1/'+symbol+'.json?v='+Math.floor(now/900000))return send(year)
      if(req.url()===branch+symbol+'.json'){
        archives.push(symbol)
        return route.fulfill({body:history.get(req.url()),headers})
      }
      errors.push(req.url())
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{errors.push('WebSocket');ws.close()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(5500)
    await p.clock.setFixedTime(new Date(now))
    p.on('pageerror',error=>errors.push(error.message))
    const board=p.locator('.market-board'),row=board.locator('[data-stock-code="NVDA"]'),detail=p.locator('.iex-public-detail')
    const press=el=>mobile?el.tap():el.click()
    const refresh=()=>press(board.getByRole('button',{name:'刷新行情',exact:true}))
    const retry=()=>press(detail.getByRole('button',{name:'重试 SIP 日线',exact:true}))
    async function verifyPrice(source,price,volume){
      await detail.locator('.stock-stamp[data-quote-source="'+source+'"]').waitFor()
      assert.equal(await detail.locator('.quote-last').innerText(),price)
      assert.equal(await detail.locator('.stock-quote dd').last().innerText(),volume)
      assert.match(await detail.locator('.stock-quote dt').last().innerText(),new RegExp(source+' 日量'))
      await detail.locator('[data-latest-price="'+price+'"]').waitFor()
    }
    try{
      await p.goto(site+'#stocks')
      await row.locator('.mb-last[data-quote-source="SIP"]').waitFor()
      assert.equal(await row.locator('.mb-last b').innerText(),'142.25')
      assert.match(await row.locator('.mb-vol').getAttribute('title'),/SIP.*215,001,235/)
      assert.deepEqual(requests,[version,''])
      fail=true
      await refresh()
      await board.locator('[data-daily-state="offline"]').waitFor()
      assert.equal(await row.locator('.mb-last b').innerText(),'142.25')
      assert.match(await board.innerText(),/保留.*SIP.*收盘/)
      fail=false
      await refresh()
      await board.locator('[data-daily-state="ready"]').waitFor()
      assert.deepEqual(requests,[version,'',manual,'',manual,''])
      fail=true
      await press(row.locator('.stock-dir-open'))
      await detail.locator('[data-daily-state="offline"]').waitFor()
      const settled=()=>verifyPrice('SIP','142.25','215,001,235')
      await settled()
      fail=false
      packet={...daily,generatedAt:'2026-12-19T12:00:00.000Z'}
      packet.rows={...daily.rows,NVDA:{...daily.rows.NVDA,close:139}}
      await retry()
      await detail.locator('[data-daily-state="older"]').waitFor()
      await settled()
      packet={...packet,generatedAt}
      await retry()
      await detail.locator('[data-daily-state="invalid"]').waitFor()
      await settled()
      packet={...daily,generatedAt:'2026-12-19T12:02:00.000Z',rows:{...daily.rows,NVDA:null}}
      await retry()
      await verifyPrice('IEX','141.03','6,941,335')
      assert.match(await detail.locator('.stock-stamp').innerText(),/盘后.*IEX/s)
      packet=daily
      await retry()
      await detail.locator('[data-daily-state="older"]').waitFor()
      await verifyPrice('IEX','141.03','6,941,335')
      transport=true
      packet={...daily,generatedAt:'2026-12-19T12:03:00.000Z'}
      await p.evaluate(()=>window.dispatchEvent(new Event('online')))
      await detail.locator('[data-daily-state="ready"]').waitFor()
      await settled()
      await press(detail.locator('[data-grain="1Day"]'))
      await detail.locator('[data-day-gap]').waitFor()
      assert.equal(await detail.getAttribute('data-iex-bars'),'1')
      assert.match(await detail.locator('[data-day-gap]').innerText(),/仅.*1 根/)
      assert.deepEqual(archives,[])
      await press(detail.getByRole('button',{name:'查看全时段历史',exact:true}))
      await p.locator('[data-full-state="ready"][data-full-window="daily"]').waitFor()
      assert.equal(await detail.getAttribute('data-iex-bars'),'14')
      assert.equal(await detail.locator('[data-market-candle]').count(),14)
      assert.equal(await detail.locator('.quote-last').innerText(),'142.25')
      assert.deepEqual(archives,['NVDA'])
      await press(detail.locator('[data-full-history]'))
      await press(detail.getByRole('button',{name:'切到 IEX 日K',exact:true}))
      await p.locator('[data-active-session="regular"][data-iex-mode="1Day"][data-iex-range="1Y"][data-history-state="ready"]').waitFor()
      assert.equal(await detail.getAttribute('data-iex-bars'),'6')
      assert.equal(await detail.locator('[data-market-candle]').count(),6)
      assert.match(await detail.locator('.stock-stamp').innerText(),/SIP 日线.*图表价量来自 IEX/)
      assert.equal(await detail.locator('.quote-last').innerText(),'142.25')
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      assert.deepEqual(requests,[version,'',manual,'',manual,'',version,'',manual,'',manual,'',manual,'',manual,'',manual,''])
      // After a hard reload only the clock and digest remain. A conflicting
      // file at that clock cannot be admitted, even through the fallback URL.
      const stored=await p.evaluate(()=>sessionStorage.getItem('tidal.stock.daily.v1'))
      assert.doesNotMatch(stored,/142\.25|215001235/)
      packet={...packet,rows:{...daily.rows,NVDA:{...daily.rows.NVDA,volume:77}}}
      await p.reload()
      await detail.locator('[data-daily-state="invalid"]').waitFor()
      await verifyPrice('IEX','141.03','6,941,335')
      denied=true
      await retry()
      await detail.locator('[data-daily-state="missing"]').waitFor()
      assert.deepEqual(requests.slice(18),[version,'',manual])
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,requests:requests.length,retained:true,withdrawn:true,reconnected:true,days:14,iexDays:6,conflictAfterReload:true}))
    }catch(error){
      console.error({width,requests,errors,board:await row.allInnerTexts(),stamp:await detail.locator('.stock-stamp').allInnerTexts()})
      throw error
    }finally{await ctx.close()}
  }
}finally{await browser.close()}

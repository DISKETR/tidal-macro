// All responses below are local synthetic fixtures. No market provider or user settings are accessed.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {chooseStockPeriod} from './watchPeriodDriver.mjs'

const html=readFileSync(process.env.TIDAL_VOLUME_SCOPE_HTML||'public/index.html','utf8')
const day='2026-12-17',prior='2026-12-16',nextDay='2026-12-18'
const source={source:'alpaca',feed:'iex',currency:'USD'}
const volText='IEX 日累计快照（股）', symbol='NVDA'
const at=(d,t)=>d+'T'+t+':00.000000Z'
const initial=()=>({...source,symbol,price:101.25,previousClose:100,baselineDate:prior,tradingDate:day,
  eventTime:at(day,'14:15'),receivedAt:at(day,'14:16'),session:'pre',marketNow:'pre',volume:31_234_567})
const dailyDates=['01','02','03','04','07','08','09','10','11','14','15']
let active=false,rest,misScoped=false,reads=[],quoteGate=null
function history(range){
  const minute=range==='1D'||range==='1W', step=range==='1D'?1:5, multiplier=range==='1D'?1:range==='1W'?2:3
  const start=Date.parse(at(day,'14:30'))
  const bars=dailyDates.map((date,i)=>({time:minute?new Date(start+i*step*60_000).toISOString():
    at('2026-12-'+date,'05:00'),open:100,high:103,low:99,close:101,volume:100*multiplier*(i+1)}))
  const after=Object.fromEntries(bars.map(b=>[b.time,new Date(Date.parse(b.time)+35*3600_000).toISOString()]))
  return {symbol,range,...source,timeframe:minute?(step===1?'1Min':'5Min'):'1Day',adjustment:'raw',
    sessionFilter:minute&&!(misScoped&&range==='1W')?'regular':'provider_bar',coverageStatus:'provider',
    tradingDate:minute?day:null,requestedStart:bars[0].time,requestedEnd:at(day,'21:00'),
    fetchedThrough:at(day,'20:59'),asOf:at(day,'22:00'),isPartial:false,historyIntegrityPending:false,
    historyAffectedTradingDates:[],historyPendingTradingDates:[],dailyObservedAfterNyDay:minute?null:after,bars}
}
const server=createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost'), p=u.pathname
  res.setHeader('Date',new Date('2026-12-18T15:10:00Z').toUTCString())
  if(p==='/tidal-macro/'){
    res.setHeader('Content-Type','text/html; charset=utf-8')
    return res.end(active?html.replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>'):html)
  }
  if(/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(p)){
    res.setHeader('Content-Type','application/json')
    return res.end(readFileSync('public/store/'+p.split('/').at(-1)))
  }
  if(!p.startsWith('/api/v1/')){res.statusCode=404;return res.end()}
  reads.push(p+u.search)
  if(!active){res.statusCode=403;return res.end()}
  if(p.endsWith('/quotes')&&quoteGate)await quoteGate
  if(res.destroyed)return
  const body=p.endsWith('/watchlist')?{version:1,symbols:[symbol]}:p.endsWith('/quotes')?{items:rest==null?[]:[rest]}:
    p.endsWith('/bars')?history(u.searchParams.get('range')):{}
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify(body))
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const origin='http://127.0.0.1:'+server.address().port, base=origin+'/tidal-macro/'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
try {
  for(const width of (process.env.TIDAL_VOLUME_SCOPE_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650, ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
    let releaseQuote=()=>{}
    try{
      active=false;reads=[];rest=null;misScoped=false
      await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
      let ws,seq,subscribed=false,sockets=0
      const push=async(session,time,changes={},tradingDate=day)=>{
        for(let n=0;!subscribed&&n<120;n++)await new Promise(resolve=>setTimeout(resolve,20))
        assert(subscribed)
        ws.send(JSON.stringify({type:'trade',seq:++seq,epoch:1,...source,symbol,price:101.25,session,marketNow:session,
          eventTime:at(tradingDate,time),receivedAt:at(tradingDate,time),tradingDate,...changes}))
      }
      await ctx.routeWebSocket('**/ws/v1/quotes',connection=>{
        sockets++;ws=connection;seq=2;subscribed=false
        connection.onMessage(raw=>{
          const m=JSON.parse(raw)
          if(m.type==='subscribe'){
            ws.send(JSON.stringify({type:'status',stream:'live',seq:1,epoch:1}))
            ws.send(JSON.stringify({type:'ack',requestId:m.requestId,active:m.symbols,seq:2,epoch:1}))
            subscribed=true
          }
        })
      })
      const page=await ctx.newPage(),errors=[]
      page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message))
      const activate=el=>mobile?el.tap():el.click()
      const exactText=async(loc,text)=>await loc.filter({hasText:new RegExp('^'+text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')}).waitFor()
      for(const route of ['#watchlist','#stock?symbol='+symbol]){
        await page.goto('about:blank');await page.goto(base+route)
        await page.getByText(/此公开页面不连接行情服务/).waitFor()
        assert.equal(await page.getByText(volText,{exact:true}).count(),0)
        assert.equal(sockets,0);assert.deepEqual(reads,[])
      }
      active=true
      quoteGate=new Promise(resolve=>{releaseQuote=resolve})
      await page.reload()
      const volumeRow=page.locator('.watch-market-stats dl>div').filter({has:page.getByText(volText,{exact:true})})
      const value=volumeRow.locator('dd'), label=volumeRow.locator('dt')
      const price=page.locator('.watch-hero-price'),obs=page.locator('.watch-market-observation')
      const phase=page.locator('.watch-market-quote > small').first()
      const scope=page.locator('.watch-market-scope'), scopeToggle=scope.locator(':scope > summary')
      const quotePath=u=>new URL(u).pathname==='/api/v1/quotes'
      const guardChecks=[]
      const assertNoKnownVolume=async(stage)=>{
        await exactText(value,'—')
        const title=await label.getAttribute('title')
        await activate(scopeToggle)
        const text=await scope.innerText()
        await activate(scopeToggle)
        const falselyDated=text.split('\n').filter(line=>/股数快照对应美东交易日|undefined/.test(line))
        guardChecks.push({stage,title,falselyDated,ok:title==='IEX 日累计快照暂无已核股数。'&&falselyDated.length===0})
      }
      // Observe the first paint before an actual intentionally held quote response, then after a never-traded empty result.
      await obs.filter({hasText:'未取得可核实的 IEX 成交'}).waitFor()
      await assertNoKnownVolume('cold-before-quote')
      const emptyReply=page.waitForResponse(r=>quotePath(r.url()))
      quoteGate=null;releaseQuote()
      assert.deepEqual(await (await emptyReply).json(),{items:[]})
      await page.waitForFunction(()=>document.querySelector('.watch-market-price-meta small:last-child')?.textContent==='行情源已连接')
      await assertNoKnownVolume('never-traded-rest-empty')
      // A priced, dated but wrong-provider item reached the UI; the day-volume row must still reject all evidence.
      await push('post','22:03',{source:'finnhub',feed:'foreign',price:804.10,volume:9_654_321})
      await phase.filter({hasText:'盘后'}).waitFor()
      await obs.filter({hasText:'未取得可核实的 IEX 成交'}).waitFor()
      assert.equal((await price.innerText()).trim(),'—')
      await assertNoKnownVolume('wrong-provider-with-day-and-volume')
      rest=initial()
      await activate(page.getByRole('button',{name:'重新同步',exact:true}))
      await exactText(value,'31,234,567');await exactText(price,'101.25 USD')
      assert.match(await phase.innerText(),/盘前/)
      const initialLabel=await label.getAttribute('title')
      assert.match(initialLabel,/对应美东 2026-12-17.*股数快照时刻未提供/)
      assert.doesNotMatch(initialLabel,/\d{2}:\d{2}/)
      const firstStamp=await obs.innerText()
      await activate(scope.locator(':scope > summary'))
      assert.match(await scope.innerText(),/未拆分盘前、常规、盘后，不是滚动 24 小时或全市场成交量/)
      assert.match(await scope.innerText(),/股数快照对应美东交易日 2026-12-17/)
      await activate(scope.locator(':scope > summary'))

      const summary=page.locator('.watch-market-indicators')
      const chart=page.locator('.watch-market-volume-key')
      const volumeMeans=async(five,ten)=>{
        assert.equal(await chart.locator('[data-volume-average="5"]').getAttribute('title'),five+' 股')
        assert.equal(await chart.locator('[data-volume-average="10"]').getAttribute('title'),ten+' 股')
      }
      await summary.getByText('IEX 常规 1 分钟 · 量（股） · 均5/10按根数',{exact:true}).waitFor()
      await volumeMeans('900','650')
      const range=n=>chooseStockPeriod(page,n,activate)
      await range('1W');await summary.getByText('IEX 常规 5 分钟 · 量（股） · 均5/10按根数',{exact:true}).waitFor()
      await volumeMeans('1,800','1,300')
      await range('1M');await summary.getByText('IEX 供方日K · 量（股） · 均5/10按根数',{exact:true}).waitFor()
      await volumeMeans('2,700','1,950')
      const coverage=page.locator('.watch-market-coverage')
      await activate(coverage.locator(':scope > summary'))
      assert.match(await coverage.innerText(),/按供方规则聚合，未另筛常规时段/)
      assert.match(await coverage.innerText(),/不代表连续交易日/)
      await activate(coverage.locator(':scope > summary'))
      misScoped=true;await range('1W')
      await page.getByRole('region',{name:'美股图表周期'}).getByRole('status').filter({hasText:'来源或粒度不符'}).waitFor()
      assert.equal(await page.locator('.watch-market-chart').count(),0)
      assert.equal(await summary.getByText(/IEX 常规 5 分钟/).count(),0)
      misScoped=false;await range('1D')

      await push('regular','15:10')
      await phase.filter({hasText:'常规时段'}).waitFor()
      await exactText(value,'31,234,567')
      const regularStamp=await obs.innerText()
      assert.notEqual(regularStamp,firstStamp)
      assert.equal(await label.getAttribute('title'),initialLabel)

      // Same price and same latest trade time; another provider daily snapshot may carry a different day quantity.
      rest={...initial(),session:'regular',marketNow:'regular',eventTime:at(day,'15:10'),receivedAt:at(day,'15:14'),volume:39_876_542}
      await activate(page.getByRole('button',{name:'重新同步',exact:true}))
      await exactText(value,'39,876,542');await exactText(price,'101.25 USD')
      assert.equal(await obs.innerText(),regularStamp)
      assert.equal(await label.getAttribute('title'),initialLabel)

      await push('post','22:20')
      await phase.filter({hasText:'盘后'}).waitFor()
      await exactText(value,'39,876,542')
      await push('post','22:21',{isStale:true})
      await obs.filter({hasText:'较早成交'}).waitFor()
      await exactText(value,'39,876,542')
      assert.equal(await label.getAttribute('title'),initialLabel)
      const layout=await volumeRow.evaluate(el=>{
        const dt=el.querySelector('dt'),dd=el.querySelector('dd'), a=dt.getBoundingClientRect(), b=dd.getBoundingClientRect()
        const chars=document.createRange();chars.selectNodeContents(dd)
        return {noHorizontalOverflow:document.documentElement.scrollWidth<=innerWidth,
          disjoint:a.right<=b.left+1,inViewport:b.right<=innerWidth&&a.left>=0,
          ddLines:chars.getClientRects().length,ddWidth:Math.round(b.width)}
      })
      assert(layout.noHorizontalOverflow&&layout.disjoint&&layout.inViewport&&layout.ddLines===1,JSON.stringify(layout))
      await push('pre','13:00',{},nextDay)
      await phase.filter({hasText:'盘前'}).waitFor()
      await exactText(value,'—')
      assert.match(await label.getAttribute('title'),/暂无已核股数/)
      await push('pre','13:01',{volume:null},nextDay);await exactText(value,'—')
      await push('pre','13:02',{volume:0},nextDay);await exactText(value,'0')
      assert.match(await label.getAttribute('title'),/2026-12-18/)
      assert.doesNotMatch(await label.getAttribute('title'),/\d{2}:\d{2}/)
      await activate(scopeToggle)
      assert.match(await scope.innerText(),/股数快照对应美东交易日 2026-12-18/)
      await activate(scopeToggle)
      await push('pre','13:03',{volume:-1},nextDay)
      await obs.filter({hasText:'08:03:00'}).waitFor()
      await assertNoKnownVolume('negative-share-count')
      await push('regular','14:30',{tradingDate:'2026-02-30',volume:456},nextDay)
      await phase.filter({hasText:'常规时段'}).waitFor()
      await obs.filter({hasText:'未取得可核实的 IEX 成交'}).waitFor()
      await assertNoKnownVolume('invalid-supplied-date')
      await push('pre','14:31',{tradingDate:day,volume:678},nextDay)
      await phase.filter({hasText:'盘前'}).waitFor()
      await obs.filter({hasText:'未取得可核实的 IEX 成交'}).waitFor()
      await assertNoKnownVolume('valid-iso-but-not-ny-trade-date')
      // Confirm actual revocation hides a previously verified, nonzero snapshot.
      await push('regular','14:32',{volume:876},nextDay)
      await exactText(value,'876')
      rest=null
      await push('regular','14:33',{invalidateQuote:true,quoteRevision:1,volume:12_345_678},nextDay)
      await obs.filter({hasText:'原成交已撤销'}).waitFor()
      await assertNoKnownVolume('revoked-after-valid-volume')
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,privateSynthetic:true,publicREST:0,publicWS:0,samePriceDifferentVolume:true,priceClockIndependent:true,
        dateSafe:true,preRegularPost:true,retainedStaleSameDay:true,missingNotZero:true,regularGrains:[1,5],dayBuckets:true,
        means:[[900,650],[1800,1300],[2700,1950]],layout,guardChecks}))
      assert.deepEqual(guardChecks.filter(x=>!x.ok),[])
    } finally {quoteGate=null;releaseQuote();await ctx.close()}
  }
} finally {await browser.close();await new Promise(resolve=>server.close(resolve))}

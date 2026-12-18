// Deterministic private stock quotes and minute data for browser interaction only.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {chooseStockPeriod,actualCandleMode} from './watchPeriodDriver.mjs'
const index=readFileSync('public/index.html','utf8'),day='2026-12-17',before='2026-12-16'
let enabled=false,reads=[],stage=0
const minute=n=>day+'T14:'+n+':00.000000Z'
const bar=(t,c,vol=1501)=>({time:minute(t),open:c-1,high:c+2,low:c-3,close:c,volume:vol})
const when=minute(31),last='2026-12-17T21:20:00.000000Z'
const provider={source:'alpaca',feed:'iex',venue:'IEXG',currency:'USD'}
const heldAt=day+'T22:00:00.000100Z',checkedAt=day+'T22:11:00.000200Z'
const session=(px,eventTime,slot)=>({...provider,basis:'observed_iex_trade',price:px,session:slot,tradingDate:day,eventTime,
    baselinePrice:100,baselineDate:slot==='post'?day:before,baselineTime:(slot==='post'?day:before)+'T20:59:00Z',
    baselineKind:'iex_reconciled_last_regular_minute',change:px-100,changePercent:px-100,comparisonUnavailableReason:null})
const quote=id=>({...provider,symbol:id,price:id==='NVDA'?102:211,previousClose:id==='NVDA'?100:220,baselineDate:before,tradingDate:day,eventTime:last,receivedAt:last,
  session:'post',marketNow:'post',name:id==='NVDA'?'Fixture NVIDIA Test Equity':'Fixture Tesla Test Equity',exchange:'NASDAQ',
  open:99,high:104,low:98,volume:70190,isCached:id==='TSLA',isStale:id==='TSLA',sessionProvider:'alpaca',sessionFeed:'iex',sessionVenue:'IEXG',sessionZone:'America/New_York',
  sessionDate:day,sessionDateBasis:'current_session',sessionQuotesAt:last,sessionQuoteStatus:{pre:'no_observed_iex_trade',regular:'observed',post:'observed'},
  sessionQuotes:{pre:null,regular:session(100,day+'T20:59:00Z','regular'),post:session(102,last,'post')}})
const periods=['1D','1W','1M','3M','6M','YTD','1Y','5Y','ALL']
const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost'),p=u.pathname
  if(p==='/tidal-macro/'){res.setHeader('content-type','text/html; charset=utf-8');return res.end(enabled?index.replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>'):index)}
  if(/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(p)){res.setHeader('content-type','application/json');return res.end(readFileSync('public/store/'+p.split('/').at(-1)))}
  if(!p.startsWith('/api/v1/')){res.statusCode=404;return res.end()}
  reads.push(p+u.search)
  let value={}
  if(p.endsWith('/watchlist'))value={version:1,symbols:['NVDA','TSLA']}
  if(p.endsWith('/quotes'))value={items:u.searchParams.get('symbols').split(',').map(quote)}
  if(p.endsWith('/profile'))value={symbol:p.split('/').at(-2),source:'finnhub',profile:{name:'Fixture Tesla Test Equity Incorporated'}}
  if(p.endsWith('/bars')){
    const symbol=p.split('/').at(-2),range=u.searchParams.get('range'),nv=symbol==='NVDA'
    const mode=range==='1D'&&nv?stage:0, weekly=range==='1W', regular=range==='1D'||weekly
    const td=mode===3?'2026-12-18':day
    let rows=mode===1?[]:[bar(30,nv?99:210),bar(31,nv?(mode===2?100.125:101.125):211.125,7337),bar(32,nv?103:213)]
    if(mode===3)rows=[{time:td+'T14:32:00.000000Z',open:104,high:106,low:103,close:105,volume:1328}]
    if(weekly)rows=rows.map((b,i)=>({...b,time:bar(30+i*5,b.close).time}))
    if(!regular)rows=rows.map((b,i)=>({...b,time:'2026-12-0'+(i+1)+'T05:00:00Z'}))
    value={...provider,symbol,range,bars:rows,adjustment:'raw',timeframe:range==='1D'?'1Min':weekly?'5Min':range==='5Y'?'1Week':range==='ALL'?'1Month':'1Day',
      sessionFilter:regular?'regular':'provider_bar',tradingDate:td,requestedStart:range==='1D'?td+'T14:30:00Z':weekly?'2026-12-11T05:00:00Z':'2016-01-01T05:00:00Z',
      requestedEnd:td+'T21:00:00Z',fetchedThrough:td+'T21:00:00Z',isPartial:false,coverageStatus:'provider',
      historyIntegrityPending:mode===1,historyAffectedTradingDates:mode===1||mode===2?[day]:[],historyPendingTradingDates:mode===1?[day]:[],
      historyIntegrityAt:mode===1||mode===2?heldAt:null,asOf:mode===2?checkedAt:mode===1?day+'T22:04:00Z':td+'T21:30:00Z',
      refreshError:mode===1?'history_trade_reverification_pending':null}
  }
  res.setHeader('content-type','application/json');res.end(JSON.stringify(value))
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const origin='http://127.0.0.1:'+server.address().port+'/tidal-macro/'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
try{for(const width of [390,1440]){
  enabled=false;reads=[];stage=0;let socket,sockets=0;const errors=[]
  const mobile=width===390,page=await browser.newPage({viewport:{width,height:width===390?844:960},hasTouch:mobile,isMobile:mobile});page.setDefaultTimeout(8500)
  page.on('pageerror',e=>errors.push(e.message))
  await page.routeWebSocket('**/ws/v1/quotes',ws=>{socket=ws;sockets++;ws.onMessage(s=>{const m=JSON.parse(s);if(m.type==='subscribe'){ws.send(JSON.stringify({type:'status',stream:'live',epoch:1,seq:1}));ws.send(JSON.stringify({type:'ack',requestId:m.requestId,active:m.symbols,epoch:1,seq:2}))}})})
  const go=id=>page.goto(origin+'#stock?symbol='+id),plot=page.locator('.watch-market-plot svg'),d=page.getByLabel('K线数据')
  await go('NVDA');await page.getByText(/此公开页面不连接行情服务/).waitFor();assert.deepEqual(reads,[]);assert.equal(sockets,0);assert.equal(await page.locator('.watch-macro-notice').count(),0)
  enabled=true;await page.goto(origin+'#watchlist');await page.reload();const row=page.getByRole('button',{name:'查看 NVDA 详情'})
  await row.click();await page.waitForURL('**/#stock?symbol=NVDA');await page.locator('.watch-hero-price').filter({hasText:'102.00 USD'}).waitFor()
  await page.getByLabel('变动',{exact:true}).filter({hasText:'+2.00 USD / +2.00%'}).waitFor()
  await page.getByRole('heading',{name:'NVDA',exact:true}).waitFor()
  await page.getByText('Fixture NVIDIA Test Equity',{exact:true}).waitFor()
  await page.getByText(/上市地 NASDAQ.*Alpaca IEX/).waitFor()
  await page.getByRole('heading',{name:'盘前',exact:true}).waitFor();await page.getByText('未记录到该时段的 IEX 成交',{exact:true}).waitFor()
  assert.equal(await page.getByText(/NVDAUSDT|标记价格|杠杆/).count(),0)
  assert.equal(await page.getByRole('button',{name:/^(下单|交易|买入|卖出)$/}).count(),0)
  const bounds=await page.locator('.watch-market-detail').evaluate(el=>({client:el.clientWidth,scroll:el.scrollWidth}))
  assert(bounds.scroll<=bounds.client+1,JSON.stringify(bounds))
  await plot.waitFor();await actualCandleMode(page,mobile?el=>el.tap():el=>el.click())
  const lead=await page.locator('.watch-market-title').boundingBox(),hero=await page.locator('.watch-market-hero').boundingBox(),period=await page.locator('.wp-primary').boundingBox(),plotBox=await plot.boundingBox()
  const viewport=await page.evaluate(()=>innerHeight)
  assert((width>=1000?Math.abs(lead.y-hero.y)<3&&hero.x>=lead.x+lead.width-1:lead.y<hero.y)&&hero.y<period.y&&period.y<viewport,JSON.stringify({lead,hero,period,viewport}))
  assert(plotBox.y+plotBox.height/2<=viewport,JSON.stringify({plotBox,viewport}))
  const visibleCandles=await plot.locator('[data-market-candle]').evaluateAll(xs=>xs.filter(el=>{
    const r=el.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth
  }).length)
  assert(visibleCandles>=2,{visibleCandles})
  assert.equal(await plot.getAttribute('aria-describedby'),'watch-market-chart-help')
  await page.locator('.watch-market-scope > summary').click();await page.getByText(/不是滚动 24 小时/).waitFor()
  await page.locator('.watch-market-scope > summary').click()
  console.log(JSON.stringify({width,heroTop:Math.round(hero.y),periodTop:Math.round(period.y),plotTop:Math.round(plotBox.y),height:viewport,plotHeight:Math.round(plotBox.height),visibleCandles}))
  for(let i=0;i<periods.length;i++){
    const want=periods[i]
    if(i>0){const r=page.waitForResponse(r=>r.url().includes('NVDA/bars?range='+want));await chooseStockPeriod(page,want,mobile?el=>el.tap():el=>el.click());await r}
    else assert(reads.some(x=>x.includes('NVDA/bars?range=1D')))
    await plot.waitFor()
  }
  await chooseStockPeriod(page,'1D',mobile?el=>el.tap():el=>el.click());await plot.waitFor();await actualCandleMode(page,mobile?el=>el.tap():el=>el.click())
  await d.locator('strong').filter({hasText:'最新图点'}).waitFor({state:'attached'})
  assert.equal(await plot.locator('[data-market-candle]').count(),3)
  assert.equal(await plot.locator('[data-market-volume]').count(),3)
  await plot.scrollIntoViewIfNeeded();const box=await plot.boundingBox(),px={x:box.x+box.width*.5,y:box.y+box.height*.34}
  if(mobile)await page.touchscreen.tap(px.x,px.y)
  else {await page.mouse.move(px.x,px.y);await plot.locator('[data-crosshair]').waitFor();await page.mouse.click(px.x,px.y);await page.mouse.move(1,1)}
  await d.getByText('101.125',{exact:true}).waitFor();assert.equal(await d.getAttribute('data-point-time'),when);assert.equal(await d.getAttribute('data-picked'),'true')
  for(const t of ['100.125','103.125','98.125','7,337'])await d.getByText(t,{exact:true}).waitFor()
  assert.equal(await d.locator('dd').nth(3).textContent(),'101.125')
  await plot.focus();await page.keyboard.press('Home')
  assert.equal(await d.locator('dd').nth(3).textContent(),'99')
  await page.locator('.watch-hero-price').filter({hasText:'102.00 USD'}).waitFor()
  await page.keyboard.press('ArrowRight')
  assert.equal(await d.getAttribute('data-point-time'),when)
  assert.equal(await d.locator('dd').nth(3).textContent(),'101.125')
  await page.locator('.watch-hero-price').filter({hasText:'102.00 USD'}).waitFor()
  const push=(seq,m)=>socket.send(JSON.stringify({epoch:1,seq,...m}))
  push(100,{type:'bar',symbol:'NVDA',source:'alpaca',feed:'iex',session:'regular',tradingDate:day,bar:bar(33,104)})
  await page.waitForFunction(()=>document.querySelectorAll('.watch-market-chart [data-market-volume]').length===4)
  assert.equal(await d.getAttribute('data-point-time'),when)
  await page.getByRole('button',{name:/返回自选列表/}).click();await row.waitFor();await row.click();await plot.waitFor();await actualCandleMode(page,mobile?el=>el.tap():el=>el.click())
  await d.getByText('101.125',{exact:true}).waitFor();assert.equal(await d.getAttribute('data-point-time'),when)
  stage=1;push(200,{type:'history-invalidate',symbol:'NVDA',source:'alpaca',feed:'iex',sessionFilter:'regular',affectedTradingDate:day,historyIntegrityAt:heldAt})
  await page.getByText(/受影响时段暂不显示/).waitFor();await plot.waitFor({state:'hidden'})
  await page.locator('.watch-hero-price').filter({hasText:'102.00 USD'}).waitFor()
  stage=2;await page.getByRole('button',{name:'重新同步',exact:true}).click()
  await plot.waitFor();await d.getByText(/所选时间桶已暂不可用/).waitFor()
  assert.equal(await d.getByText('100.125',{exact:true}).count(),0)
  await plot.focus();await page.keyboard.press('End');await page.keyboard.press('ArrowLeft')
  await d.getByText('100.125',{exact:true}).waitFor();assert.equal(await d.getAttribute('data-point-time'),when)
  // The next trading day's live window can still have valid rows while a prior point is no longer in it.
  push(300,{type:'bar',symbol:'NVDA',source:'alpaca',feed:'iex',session:'regular',tradingDate:'2026-12-18',
    bar:{time:'2026-12-18T14:32:00.000000Z',open:104,high:106,low:103,close:105,volume:1328}})
  // The stream alone must not replace a narrowly fenced older history window.
  await new Promise(resolve=>setTimeout(resolve,50))
  assert.equal(await d.getAttribute('data-point-time'),when)
  assert.equal(await plot.locator('[data-bucket-time="2026-12-18T14:32:00.000000Z"]').count(),0)
  const fresh=page.waitForResponse(r=>r.url().includes('NVDA/bars?range=1D'))
  stage=3;await page.getByRole('button',{name:'重新同步',exact:true}).click();await fresh
  await d.getByText(/所选时间桶已暂不可用/).waitFor();await plot.waitFor()
  assert.equal(await plot.locator('[data-market-candle]').count(),1)
  assert.equal(await d.getByText('105',{exact:true}).count(),0)
  await plot.focus();await page.keyboard.press('Home')
  await d.getByText('105',{exact:true}).waitFor()
  const chosenDate=await d.getAttribute('data-point-time')
  push(330,{type:'trade',...provider,symbol:'NVDA',currency:'USD',price:106.125,previousClose:104,
    baselineDate:'2026-12-17',eventTime:'2026-12-18T14:35:00.000000Z',receivedAt:'2026-12-18T14:35:01.000000Z',
    session:'regular',marketNow:'regular',tradingDate:'2026-12-18'})
  await page.locator('.watch-hero-price').filter({hasText:'106.125 USD'}).waitFor()
  assert.equal(await d.getAttribute('data-point-time'),chosenDate)
  assert.equal(await d.locator('dd').nth(3).textContent(),'105')
  await page.getByRole('button',{name:/返回自选列表/}).click();await page.getByRole('button',{name:'查看 TSLA 详情'}).click()
  await page.locator('.watch-hero-price').filter({hasText:'211.00 USD'}).waitFor()
  await page.getByText(/缓存成交/).waitFor();await plot.waitFor();assert.equal(await d.getAttribute('data-picked'),'false')
  const info=page.getByRole('navigation',{name:'个股详情章节'}).getByRole('button',{name:'信息',exact:true})
  await info.focus();await page.keyboard.press('Enter')
  const company=page.getByRole('region',{name:'公司信息'})
  await company.getByRole('heading',{name:'公司资料',exact:true}).waitFor()
  await company.getByText('Fixture Tesla Test Equity Incorporated',{exact:true}).waitFor()
  assert.equal(await info.getAttribute('aria-current'),'true')
  assert(await company.getByText('Fixture Tesla Test Equity Incorporated',{exact:true}).evaluate(e=>e.scrollWidth<=e.clientWidth+1))
  assert.deepEqual(errors,[])
  console.log(width+'px: private NVDA/TSLA; period routing, OHLCV, aligned volume, touch/cursor, append/return retention, scoped withdrawal/restoration, visible cache, full company name reached by keyboard, zero public probes')
  await page.close()
}}finally{await browser.close();await new Promise(r=>server.close(r))}

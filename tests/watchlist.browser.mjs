// Credential-free deterministic integration; all market data here is synthetic.
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {chooseStockPeriod} from './watchPeriodDriver.mjs'
const html=readFileSync('public/index.html','utf8'),bracket='<meta name="tidal-watchlist-mode" content="private-v1">'
let privatePage=false,list,conflict,requests=[],sends=0,withSessions=false,historyCase=false,holdHistory=null,histStage=0
const sessionSample={sessionQuotesAt:'2020-01-02T21:01:00.000100Z',sessionDate:"2020-01-02",sessionDateBasis:"previous_calendar_session",sessionProvider:"alpaca",sessionFeed:"iex",sessionVenue:"IEXG",sessionZone:"America/New_York",sessionQuotes:{pre:null,regular:null,post:{session:"post",tradingDate:"2020-01-02",price:91,eventTime:"2020-01-02T21:00:05Z",basis:"observed_iex_trade",source:"alpaca",feed:"iex",currency:"USD",venue:"IEXG",baselinePrice:90,baselineDate:"2020-01-02",baselineTime:"2020-01-02T20:59:00Z",baselineKind:"iex_reconciled_last_regular_minute",comparisonUnavailableReason:null,change:1,changePercent:100/90}},sessionQuoteStatus:{pre:"no_observed_iex_trade",regular:"no_observed_iex_trade",post:"observed"}}
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://local'),path=url.pathname
  const json=(body,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body))}
  if(path==='/tidal-macro/'){res.setHeader('content-type','text/html; charset=utf-8');res.end(privatePage?html.replace('</head>',bracket+'</head>'):html);return}
  if(/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(path)){res.setHeader('content-type','application/json');res.end(readFileSync(join('public/store',path.split('/').at(-1))));return}
  if(!path.startsWith('/api/v1/'))return json({},404)
  requests.push(req.method+' '+url.pathname+url.search)
  if(path.endsWith('/watchlist')){
   if(req.method==='GET')return json(list)
   const chunks=[];for await(const x of req)chunks.push(x);const value=JSON.parse(Buffer.concat(chunks))
   if(conflict){conflict=false;list={version:list.version+1,symbols:['ZZ','AA']};return json({error:'version_conflict',...list},409)}
   if(value.version!==list.version)return json({error:'version_conflict',...list},409)
   list={version:list.version+1,symbols:value.symbols};return json(list)
  }
  if(path.endsWith('/quotes'))return json({items:url.searchParams.get('symbols').split(',').map(symbol=>({symbol,price:91,previousClose:100,eventTime:'2020-01-02T21:00:05Z',receivedAt:'2020-01-02T21:00:06Z',currency:'USD',source:'alpaca',session:'post',tradingDate:'2020-01-02',marketNow:'post',baselineDate:'2019-12-31',regularClose:90,regularCloseDate:'2020-01-02',...(withSessions?sessionSample:{}),regularCloseBasis:'iex_last_regular_minute',regularCloseReconciled:true,regularCloseAsOf:'2020-01-02T21:00:00Z',regularClosePriceTime:'2020-01-02T20:59:00Z',feed:'iex',open:100,high:102,low:90,volume:1200}))})
  if(historyCase&&path.endsWith('/bars')&&url.searchParams.get('range')==='1D'){
    if(histStage===1)await new Promise(r=>{holdHistory=r})
    if(histStage===5)return json({symbol:path.split('/').at(-2),range:'1D',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'1Min',sessionFilter:'regular',tradingDate:'2020-01-03',coverageStatus:'provider',
      requestedStart:'2020-01-03T14:30:00Z',requestedEnd:'2020-01-03T16:01:00Z',fetchedThrough:'2020-01-03T16:01:00Z',asOf:'2020-01-03T16:01:01Z',
      historyPendingTradingDates:[],historyAffectedTradingDates:[],isPartial:false,historyIntegrityPending:false,bars:[{time:'2020-01-03T15:10:00Z',close:103}]})
    if(histStage===4)return json({symbol:path.split('/').at(-2),range:'1D',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'1Min',sessionFilter:'regular',tradingDate:'2020-01-02',coverageStatus:'provider',postCloseReconciled:true,requestedStart:'2020-01-02T14:30:00Z',requestedEnd:'2020-01-02T21:00:00Z',fetchedThrough:'2020-01-02T21:00:00Z',historyPendingTradingDates:[],historyAffectedTradingDates:['2020-01-02'],historyIntegrityAt:'2020-01-02T21:15:00.000400Z',asOf:'2020-01-02T21:16:00Z',isPartial:false,historyIntegrityPending:false,bars:[{time:'2020-01-02T20:58:00Z',close:98},{time:'2020-01-02T20:59:00Z',close:99}]})
    const hour='2020-01-02T';return json({symbol:path.split('/').at(-2),source:'alpaca',feed:'iex',range:'1D',timeframe:'1Min',sessionFilter:'regular',tradingDate:'2020-01-02',coverageStatus:'provider',adjustment:'raw',requestedStart:hour+'14:30:00Z',requestedEnd:hour+'21:00:00Z',fetchedThrough:hour+'21:00:00Z',refreshError:histStage===3?'history_original_minute_unverified':null,historyPendingTradingDates:histStage===3?['2020-01-02']:[],asOf:histStage>=2?hour+'21:15:00.000300Z':hour+'21:00:01Z',historyIntegrityAt:histStage===3?hour+'21:15:00.000400Z':histStage===2?hour+'21:15:00.000200Z':null,historyAffectedTradingDates:histStage>=2?['2020-01-02']:[],historyIntegrityPending:histStage===3,isPartial:histStage===3,bars:[{time:hour+'20:59:00Z',open:97,high:101,low:96,close:histStage===2?99:100,volume:55}]})
  }
  if(path.endsWith('/bars')){
   const range=url.searchParams.get('range'),symbol=path.split('/').at(-2),all=range==='ALL',weekly=range==='1W'
   // Explicit real API raw source metadata; older cached rows still have no new per-row proof.
   if(all)return json({symbol,range,source:'alpaca',feed:'iex',coverageStatus:'provider',adjustment:'raw',sessionFilter:'provider_bar',timeframe:'1Month',
    requestedStart:'2016-01-01T05:00:00Z',requestedEnd:'2024-06-15T21:00:00Z',fetchedThrough:'2024-06-15T21:00:00Z',asOf:'2024-06-15T21:00:01Z',
    bars:[{time:'2017-12-01T05:00:00Z',close:90},{time:'2024-05-01T04:00:00Z',close:93}]})
   return json({symbol,range,source:'alpaca',feed:'iex',adjustment:'raw',coverageStatus:'cached_on_error',isPartial:true,sparse:true,
    timeframe:weekly?'5Min':'1Min',sessionFilter:'regular',tradingDate:'2020-01-02',
    requestedStart:weekly?'2019-12-27T05:00:00Z':'2020-01-02T14:30:00Z',requestedEnd:'2020-01-02T21:00:00Z',
    fetchedThrough:'2020-01-02T21:00:00Z',asOf:'2020-01-02T21:00:01Z',
    bars:[0,1,2].map(v=>({time:'2020-01-02T16:'+String(v*(weekly?5:1)).padStart(2,'0')+':00Z',open:90,low:89,high:93,close:90+v,volume:100}))})
  }
  if(path.endsWith('/search'))return json({items:[{symbol:'BB',name:'Fixture B',market:'US',exchange:'Test'}]})
  if(path.endsWith('/profile'))return json({source:'finnhub',profile:{name:'Fixture A',currency:'USD',marketCapUnit:'million',marketCapitalization:10}})
  if(path.endsWith('/news'))return json({items:[]})
  return json({},404)
})
let browser
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port+'/tidal-macro/'
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
 for(const width of [320,390,768,1440]){
  const page=await browser.newPage({viewport:{width,height:850},isMobile:width<500,hasTouch:width<500})
  page.setDefaultTimeout(7000)
  let currentSocket
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  privatePage=false;requests=[];sends=0;withSessions=false;historyCase=false;holdHistory=null;histStage=0
  assert(!html.includes(bracket));assert(html.includes('<meta name="tidal-watchlist-ui" content="1">'))
  await page.routeWebSocket('**/ws/v1/quotes',ws=>{sends++;currentSocket=ws;ws.onMessage(raw=>{const msg=JSON.parse(raw);if(msg.type==='subscribe'){ws.send(JSON.stringify({type:'status',stream:'live',seq:1,epoch:1}));ws.send(JSON.stringify({type:'ack',requestId:msg.requestId,active:msg.symbols,seq:2,epoch:1}));}})})
  await page.goto(origin+'#watchlist');await page.getByText('此公开页面不连接行情服务。',{exact:false}).waitFor()
  await page.getByRole('button',{name:'返回市场总览'}).click();await page.waitForURL('**/#home');assert.equal(requests.length,0);assert.equal(sends,0)
  privatePage=true;list={version:1,symbols:['AA']};conflict=false
  await page.goto(origin+'#home');await page.reload();await page.locator('header.top h1').waitFor();assert.equal(requests.length,0)
  if(width<1131)await page.getByRole('button',{name:'打开菜单'}).click()
  await page.getByRole('navigation',{name:'主要导航'}).getByRole('button',{name:'自选股',exact:true}).click()
  await page.getByRole('button',{name:'查看 AA 详情'}).waitFor();await page.getByText('91.00',{exact:true}).first().waitFor()
  await page.getByRole('button',{name:'AA 切换涨跌幅或涨跌额'}).click();await page.getByText('-9.00',{exact:true}).waitFor()
  await page.getByText('推送已确认',{exact:true}).waitFor()
  currentSocket.send(JSON.stringify({type:'trade',symbol:'AA',source:'alpaca',feed:'iex',currency:'USD',price:105,previousClose:100,eventTime:'2020-01-02T21:03:01Z',receivedAt:'2020-01-02T21:03:02Z',session:'post',tradingDate:'2020-01-02',epoch:1,seq:3}))
  await page.getByText('105.00',{exact:true}).waitFor()
  const push=(seq,item)=>currentSocket.send(JSON.stringify({type:'snapshot',epoch:1,seq,items:[{symbol:'AA',...item}]}))
  push(4,{invalidateQuote:true,quoteRevision:1,error:'provider_cancel'})
  await page.getByText('原成交已撤销 · 等待核验',{exact:true}).waitFor()
  assert.equal(await page.getByText('105.00',{exact:true}).count(),0)
  const clean={source:'alpaca',feed:'iex',currency:'USD',quoteRevision:2,quoteIntegrity:'verified',price:88.25,eventTime:'2020-01-02T15:58:00Z'}
  push(5,{...clean,quoteRevision:0,price:105});push(6,{...clean,quoteRevision:1,price:105})
  push(7,clean);await page.getByText('88.25',{exact:true}).waitFor()
  push(8,{invalidateQuote:true,quoteRevision:1});assert.equal(await page.getByText('原成交已撤销 · 等待核验').count(),0)
  currentSocket.send(JSON.stringify({type:'status',stream:'offline',epoch:1,seq:9}))
  currentSocket.send(JSON.stringify({type:'ack',active:[],pending:['AA'],epoch:1,seq:10}))
  await page.getByText('私人行情 · 行情源离线',{exact:true}).waitFor()
  assert.equal(await page.getByText('推送已确认',{exact:true}).count(),0)
  await page.getByRole('button',{name:'查看 AA 详情'}).click();await page.waitForURL('**/#stock?symbol=AA')
  await page.getByRole('heading',{name:'盘后成交'}).waitFor()
  await page.getByText(/相比同日 IEX 常规收盘参考/).waitFor()
  await page.getByRole('button',{name:'从自选移除',exact:true}).click()
  await page.getByRole('button',{name:'加入自选',exact:true}).click()
  await page.getByRole('button',{name:'从自选移除',exact:true}).waitFor()
  await page.getByLabel('涨跌配色',{exact:true}).selectOption('red-up');assert.equal(await page.locator('.watch').getAttribute('data-watch-colors'),'red-up')
  await page.reload();await page.getByRole('heading',{name:'盘后成交'}).waitFor();assert.equal(await page.getByLabel('涨跌配色',{exact:true}).inputValue(),'red-up')
  await page.getByLabel('涨跌配色',{exact:true}).selectOption('green-up')
  const showCoverage=async()=>{
   const detail=page.locator('.watch-market-coverage');await detail.waitFor()
   if(!await detail.evaluate(el=>el.open))await detail.locator('summary').click()
   await detail.getByText(/alpaca \/ iex \/ raw/).waitFor()
  }
  await chooseStockPeriod(page,'1W');await showCoverage();await page.getByRole('button',{name:'切换为折线',exact:true}).click();assert.equal(await page.locator('.watch-market-plot svg path[stroke]').first().getAttribute('stroke'),'var(--watch-up)');await page.getByRole('button',{name:'切换为K线',exact:true}).click()
  const svg=page.locator('.watch-section .watch-chart svg')
  await svg.scrollIntoViewIfNeeded()
  const box=await svg.boundingBox(),loc={x:box.x+box.width*.45,y:box.y+box.height*.42}
  const marked=async flag=>page.waitForFunction(want=>(document.querySelector('.watch-market-readout')?.dataset.picked==='true')===want,flag)
  if(width<500){const chrome=await page.context().newCDPSession(page)
    await chrome.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[loc]});await marked(true)
    await new Promise(resolve=>setTimeout(resolve,550)) // #75 holds for 500ms before a tap preview becomes a saved cursor.
    await chrome.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...loc,x:loc.x+29}]});await marked(true);await chrome.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await marked(true);await chrome.detach();await svg.focus();await page.keyboard.press('Escape');await marked(false)
  }else{
    await page.mouse.move(loc.x,loc.y);await marked(true);await page.mouse.move(1,1);await marked(false)
  }
  await svg.focus();await page.keyboard.press('ArrowLeft');await marked(true);await page.keyboard.press('Escape');await marked(false)
  console.log(width+'px: actual '+(width<500?'emulated held touch/release':'mouse hover/leave')+' plus keyboard point/Escape passed')
  await chooseStockPeriod(page,'ALL');await showCoverage();await page.getByText(/2017-12-01 至 2024-05-01/).waitFor()
  const coverage=await page.getByLabel('历史覆盖').innerText();assert(coverage.includes('月线 2 根')&&coverage.includes('不代表上市以来')&&coverage.includes('未按常规盘另行筛选')&&coverage.includes('未复权'))
  await chooseStockPeriod(page,'1W')
  await page.getByRole('button',{name:'公司资料与新闻'}).click();await page.getByText('Fixture A').waitFor();await page.getByText('市值币种与单位未经来源核实，暂不展示',{exact:true}).waitFor();assert.equal(await page.getByText('10 百万 USD',{exact:true}).count(),0);await page.getByText(/未能刷新，显示缓存/).waitFor()
  await page.getByRole('button',{name:'返回自选列表',exact:false}).click();await page.getByRole('button',{name:'查看 AA 详情'}).waitFor()
  await page.getByRole('button',{name:'管理自选',exact:true}).click();await page.getByRole('searchbox').fill('BB');await page.getByRole('button',{name:/BB Fixture B/}).click()
  await page.getByRole('button',{name:'上移 BB'}).click();await page.getByRole('button',{name:'保存列表'}).click();await page.getByRole('button',{name:'查看 BB 详情'}).waitFor();assert.deepEqual(list,{version:4,symbols:['BB','AA']})
  await page.getByRole('button',{name:'管理自选',exact:true}).click();await page.getByRole('button',{name:'移除 AA'}).click();conflict=true;await page.getByRole('button',{name:'保存列表'}).click();await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('button',{name:'保存列表'}).isDisabled(),true)
  await page.getByRole('button',{name:'放弃草稿，载入其他设备的版本'}).click();await page.getByRole('button',{name:'取消'}).click();await page.getByRole('button',{name:'查看 ZZ 详情'}).waitFor()
  assert.equal(await page.evaluate(()=>document.querySelector('.watch').scrollWidth<=document.querySelector('.watch').clientWidth+1),true)
  list={version:10,symbols:Array.from({length:41},(_,i)=>'F'+i)}
  await page.getByRole('button',{name:'重新同步',exact:true}).click()
  const deep=page.getByRole('button',{name:'查看 F39 详情'})
  await deep.scrollIntoViewIfNeeded();await deep.focus()
  const pos=await deep.evaluate(el=>el.getBoundingClientRect().top)
  if(width===320||width===768)await deep.click();else await page.keyboard.press('Enter')
  await page.waitForURL('**/#stock?symbol=F39');await page.getByRole('button',{name:'返回自选列表',exact:false}).click()
  await page.waitForFunction(before=>{const el=document.activeElement;return el?.dataset.return==='watch-F39'&&Math.abs(el.getBoundingClientRect().top-before)<15},pos)
  await deep.click();await page.waitForURL('**/#stock?symbol=F39')
  conflict=true;await page.getByRole('button',{name:'从自选移除',exact:true}).click();await page.getByRole('alert').waitFor()
  assert.equal(await page.getByRole('button',{name:'从自选移除',exact:true}).isDisabled(),true)
  await page.getByRole('button',{name:'同步最新列表后重试'}).click();await page.getByRole('button',{name:'加入自选',exact:true}).waitFor()
  assert.deepEqual(list.symbols,['ZZ','AA']);assert(page.url().endsWith('#stock?symbol=F39'))
  historyCase=true;await chooseStockPeriod(page,'1W')
  await showCoverage()
  await chooseStockPeriod(page,'1D');await showCoverage();await page.getByText(/来源已返回/).waitFor()
  const priceText=await page.locator('.watch-hero-price').innerText()
  const calls=()=>requests.filter(x=>x.includes('F39/bars?range=1D')).length,beforeCalls=calls()
  const notice=(symbol,date,seq,ts='2020-01-02T21:15:00.000200Z')=>currentSocket.send(JSON.stringify({type:'history-invalidate',epoch:1,seq,symbol,source:'alpaca',feed:'iex',sessionFilter:'regular',affectedTradingDate:date,historyIntegrityAt:ts}))
  notice('AA','2020-01-02',90);notice('F39','2019-12-31',91)
  currentSocket.send(JSON.stringify({type:'status',stream:'offline',epoch:1,seq:92}))
  await page.getByLabel('报价时间与状态').getByText('行情源离线',{exact:true}).waitFor();assert.equal(calls(),beforeCalls)
  histStage=1;notice('F39','2020-01-02',93)
  await page.getByText(/受影响时段暂不显示/).waitFor();await page.getByText('此区间暂无可用走势',{exact:true}).waitFor()
  assert.equal(await page.locator('.watch-hero-price').innerText(),priceText)
  for(let n=0;n<100&&typeof holdHistory!=='function';n++)await new Promise(r=>setTimeout(r,20));assert.equal(typeof holdHistory,'function');assert.equal(calls(),beforeCalls+1)
  histStage=2;holdHistory();await showCoverage();await page.getByText(/来源已返回/).waitFor()
  await page.locator('.watch-section .watch-chart svg').focus();await page.keyboard.press('ArrowLeft')
  await page.getByLabel('K线数据').locator('dd').nth(3).filter({hasText:/^99$/}).waitFor();assert.equal(await page.locator('.watch-hero-price').innerText(),priceText)
  histStage=3;notice('F39','2020-01-02',94,'2020-01-02T21:15:00.000400Z')
  await page.getByText(/来源不能证实原成交分钟/).waitFor();await page.getByText('此区间暂无可用走势',{exact:true}).waitFor()
  assert.equal(await page.locator('.watch-hero-price').innerText(),priceText)
  // A new trading day is never plotted under the previous REST coverage window.
  histStage=4;await chooseStockPeriod(page,'1W')
  await chooseStockPeriod(page,'1D')
  await showCoverage()
  const scoped=page.getByLabel('历史覆盖').filter({hasText:/历史接口数据（不含实时追加）：1分钟线 2 根.*2020-01-02 至 2020-01-02/})
  await scoped.waitFor()
  const plot=page.locator('.watch-section .watch-chart svg')
  await plot.focus();await page.keyboard.press('Escape')
  currentSocket.send(JSON.stringify({type:'bar',symbol:'F39',source:'alpaca',feed:'iex',session:'regular',tradingDate:'2020-01-03',bar:{time:'2020-01-03T15:10:00Z',close:103},epoch:1,seq:95}))
  const sample=page.getByLabel('K线数据')
  await new Promise(r=>setTimeout(r,50))
  assert.equal(await scoped.isVisible(),true)
  assert.equal(await sample.locator('dd').nth(3).innerText(),'99')
  assert.equal(await sample.filter({hasText:/2020[\/]01[\/]03/}).count(),0)
  const fresh=page.waitForResponse(r=>r.url().includes('F39/bars?range=1D'))
  histStage=5;await page.getByRole('button',{name:'重新同步',exact:true}).click();await fresh
  await sample.filter({hasText:/2020[\/]01[\/]03/}).locator('dd').nth(3).filter({hasText:/^103$/}).waitFor({state:'attached'})
  await showCoverage() // legitimate REST remounts this disclosure; read its actual updated result.
  await page.getByLabel('历史覆盖').filter({hasText:/2020-01-03 至 2020-01-03/}).waitFor()
  if(await page.getByRole('button',{name:'切换为折线',exact:true}).isVisible())await page.getByRole('button',{name:'切换为折线',exact:true}).click()
  await plot.focus();await page.keyboard.press('ArrowLeft');await sample.locator('dd').nth(3).filter({hasText:/^103$/}).waitFor()
  assert.equal(await plot.locator('path').count(),1);assert.match(await plot.locator('path').getAttribute('d'),/^M[^L]+$/)
  histStage=2;withSessions=true;await page.getByRole('button',{name:'重新同步',exact:true}).click()
  const panel=page.locator('.watch-session-day');await panel.getByRole('heading',{name:'分时段成交'}).waitFor()
  await panel.getByText(/最近已开始的交易日：2020-01-02/).waitFor()
  assert.equal(await panel.getByText('未记录到该时段的 IEX 成交',{exact:true}).count(),2)
  await panel.getByText(/90.00 USD.*1.11%/).waitFor()
  assert.equal(await page.getByRole('heading',{name:'盘后成交',exact:true}).count(),0)
  const phasePayload=(seq,x)=>currentSocket.send(JSON.stringify({type:'snapshot',seq,epoch:1,items:[{symbol:'F39',...x}]}))
  const hold={...sessionSample,sessionQuotesAt:'2020-01-02T21:01:00.000200Z',sessionQuoteStatus:{...sessionSample.sessionQuoteStatus,post:'trade_reverification_pending'},sessionQuotes:{...sessionSample.sessionQuotes,post:null}}
  phasePayload(900,hold);await panel.getByText('原成交已撤销，等待来源复核',{exact:true}).waitFor()
  phasePayload(901,sessionSample);phasePayload(902,{...hold,sessionQuotesAt:'2020-01-02T21:01:00.000250Z'})
  assert.equal(await panel.getByText(/90.00 USD.*1.11%/).count(),0)
  phasePayload(903,{...sessionSample,sessionQuotesAt:'2020-01-02T21:01:00.000300Z'})
  await panel.getByText(/90.00 USD.*1.11%/).waitFor()
  assert(requests.some(x=>x.includes('range=1W')));assert(sends>0);assert.deepEqual(errors,[])
  console.log(width+'px: private list/detail/chart/return/edit/conflict; public routes made no private requests');await page.close()
 }
}finally{await browser?.close();await new Promise(r=>server.close(r))}

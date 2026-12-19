// Real Chromium on the generated UI, synthetic read-only IEX-shaped fixtures.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {chooseStockPeriod,actualCandleMode} from './watchPeriodDriver.mjs'
const fixtureStore=process.env.TIDAL_VISUAL_STORE||'public/store',healthy=process.env.TIDAL_VISUAL_HEALTHY==='true',fixtureCache=process.env.TIDAL_VISUAL_CACHE==='true'
const fixtureFailure=process.env.TIDAL_VISUAL_FAILURE==='true',fixtureSuffix=(healthy?'healthy-':'')+(fixtureFailure?'failed-':fixtureCache?'cached-':'')
const fixtureBuilt=Date.parse(JSON.parse(readFileSync(join(fixtureStore,'version.json'))).built)+1000
const html=readFileSync('public/index.html','utf8'),day='2026-12-01',before='2026-11-30'
const t=i=>new Date(Date.parse(day+'T14:30:00Z')+60_000*i).toISOString()
const rnd=(n)=>Math.round(n*1000)/1000
const bars=Array.from({length:36},(_,i)=>{
 const close=rnd(142-i*.56+5.1*Math.sin(i*.51)+2.7*Math.cos(i*1.26)+(i>26?(i-26)*.68:0))
 const open=rnd(i===0?145:142-(i-1)*.56+5.1*Math.sin((i-1)*.51)+2.7*Math.cos((i-1)*1.26)+(i>27?(i-27)*.68:0))
 return {time:t(i),open,high:rnd(Math.max(open,close)+.4+(i%5)*.41),low:rnd(Math.min(open,close)-.5-(i%4)*.33),close,volume:Math.round(560+210*(i%6)+3400*(i%8===5?1:.15)+i*17)}
})
const quote={symbol:'NVDA',source:'alpaca',feed:'iex',venue:'IEXG',currency:'USD',price:130.42,change:3.87,changePercent:3.06,
  previousClose:126.55,baselineDate:before,tradingDate:day,eventTime:day+'T21:28:35.000000Z',receivedAt:day+'T21:28:35.000000Z',
  name:'NVIDIA · 演示标的',exchange:'NASDAQ',high:147.83,low:120.72,open:141.7,volume:132400,session:'post',marketNow:'post',
  isCached:fixtureCache||fixtureFailure,isStale:fixtureCache||fixtureFailure,...(fixtureFailure?{error:'provider_unavailable'}:{})}
const gate=()=>{let release;const promise=new Promise(r=>{release=r});return {promise,release}}
let enabled=false,quoteAvailable=true,requests=[],symbols=['NVDA'],version=1,cold=null
const srv=createServer(async(req,res)=>{
 const u=new URL(req.url,'http://x'),p=u.pathname
 if(p==='/tidal-macro/'){res.setHeader('content-type','text/html; charset=utf-8');return res.end(enabled?html.replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>'):html)}
 if(healthy)res.setHeader('Date',new Date(fixtureBuilt).toUTCString())
 if(/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(p)){
  if(cold){await cold.macro.promise;if(p.endsWith('/version.json')){res.statusCode=503;return res.end()}}
  res.setHeader('content-type','application/json');return res.end(readFileSync(join(fixtureStore,p.split('/').at(-1))))
 }
 if(!p.startsWith('/api/v1/')){res.statusCode=404;return res.end()}
 requests.push({method:req.method,path:p})
 let response={}
 if(p.endsWith('/watchlist')){
  if(req.method==='PUT'){let body='';for await(const chunk of req)body+=chunk;const x=JSON.parse(body);assert.equal(x.version,version);symbols=x.symbols;version++}
  response={version,symbols}
 }
 if(p.endsWith('/quotes')){
  if(cold)await cold.quotes.promise
  const selected=cold?u.searchParams.get('symbols')?.split(',')||[]:['NVDA']
  response={items:quoteAvailable?selected.map(symbol=>symbol==='TSLA'?{...quote,symbol,name:'Tesla · 演示标的'}:quote):[]}
 }
 if(p.endsWith('/bars')){
  if(cold)await (p.includes('/TSLA/')&&++cold.tslaReads>1?cold.detailBars:cold.bars).promise
  const range=u.searchParams.get('range')
  // 1M deliberately lacks timeframe: the frontend must not derive it
  // from the requested range. The remaining fixtures use declared buckets.
  const timeframe=({'1D':'1Min','1W':'5Min','1M':undefined,'5Y':'1Week','ALL':'1Month'})[range]
  const wireBars=range==='1W'?bars.map((b,i)=>({...b,time:new Date(Date.parse(t(0))+i*600000).toISOString()})):
    range==='ALL'||range==='5Y'?bars.slice(0,2).map((b,i)=>({...b,time:'2026-'+(i?'11':'10')+'-0'+(range==='5Y'?'5':'1')+(range==='5Y'&&i?'T05:00:00Z':'T04:00:00Z')})):bars
  response={symbol:cold?p.split('/').at(-2):'NVDA',source:'alpaca',feed:'iex',range,bars:wireBars,adjustment:'raw',timeframe:range==='1M'?undefined:timeframe||'1Day',sessionFilter:range==='1D'||range==='1W'?'regular':'provider_bar',
    tradingDate:day,requestedStart:range==='ALL'||range==='5Y'?'2016-01-01T05:00:00Z':t(0),requestedEnd:day+'T21:00:00.000Z',fetchedThrough:day+'T21:00:00.000Z',asOf:day+'T21:24:00.000Z',
    isPartial:false,coverageStatus:'provider',historyIntegrityPending:false,historyPendingTradingDates:[],historyAffectedTradingDates:[]}
 }
 res.setHeader('content-type','application/json');res.end(JSON.stringify(response))
})
await new Promise(r=>srv.listen(0,'127.0.0.1',r))
const base='http://127.0.0.1:'+srv.address().port+'/tidal-macro/'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const mobile390={viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'zh-CN'}
const localOnly=(p)=>p.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:')?r.continue():r.abort())
const contrastBaseline=process.env.TIDAL_VISUAL_CONTRAST_BASELINE==='true'
async function smallTextContrast(p,width){
 const desktop=width>=1000
 const peek=()=>p.evaluate(()=>{
  const rgb=value=>value.match(/\d+(?:\.\d+)?/g).map(Number)
  const luminance=rgb=>[.2126,.7152,.0722].reduce((sum,k,i)=>{
   const f=rgb[i]/255
   return sum+k*(f<=.04045?f/12.92:((f+.055)/1.055)**2.4)
  },0)
  function measure(selector){
   const e=document.querySelector(selector),cs=getComputedStyle(e)
   const layers=[]
   for(let n=e;n;n=n.parentElement){
    const bg=rgb(getComputedStyle(n).backgroundColor)
    if((bg[3]??1)>0)layers.push(bg)
    if((bg[3]??1)===1)break
   }
   const background=layers.reverse().reduce((b,a)=>a.slice(0,3).map((v,i)=>v*(a[3]??1)+b[i]*(1-(a[3]??1))),[255,255,255])
   const color=rgb(cs.color),f=luminance(color),b=luminance(background)
   return {text:e.textContent.trim(),color,background,hasSolidOwnBackground:(rgb(cs.backgroundColor)[3]??1)===1,size:Number.parseFloat(cs.fontSize),
      ratio:(Math.max(f,b)+.05)/(Math.min(f,b)+.05)}
  }
  const fills=s=>[...document.querySelectorAll(s)].map(e=>getComputedStyle(e).fill)
  const line=s=>getComputedStyle(document.querySelector(s)).stroke
  return {policy:document.querySelector('.watch-private-detail').dataset.watchColors,
   quote:measure('.watch-market-quote .watch-change'),range:measure('.watch-market-performance .watch-change'),
   fast:measure('.watch-market-legends [data-average="5"]'),slow:measure('.watch-market-legends [data-average="20"]'),
   volumeAxis:measure('.watch-market-volaxis'),
   volumeLabel:measure(document.querySelector('.watch-volume-label')?'.watch-market-volume-key>span:first-child .watch-volume-label':'.watch-market-volume-key>span:first-child'),
   volumeValue:measure(document.querySelector('.watch-volume-value')?'.watch-market-volume-key>span:first-child .watch-volume-value':'.watch-market-volume-key>span:first-child'),
   candles:fills('[data-market-candle] rect'),volumes:fills('[data-market-volume]'),
   lines:[line('[data-market-sma="5"] path'),line('[data-market-sma="20"] path')]}
 })
 const select=p.getByRole('combobox',{name:'涨跌配色'})
 const root=p.locator('.watch-private-detail')
 await select.evaluate(e=>{window.visualToneActions=[];e.addEventListener('change',ev=>window.visualToneActions.push([ev.target.value,ev.isTrusted]))})
 async function choose(key,keyboard){
   await select.focus()
   if(desktop&&process.platform==='darwin'){
     // macOS native menus ignore End/Home in headless mode. Exercise real
     // keyboard typeahead instead, retaining the trusted-change assertion.
     const cdp=await p.context().newCDPSession(p)
     try{
       if(key==='green-up')await p.waitForTimeout(1050)
       await cdp.send('Input.dispatchKeyEvent',{type:'char',text:key==='red-up'?'红':'绿'})
     }finally{await cdp.detach()}
   }else await p.keyboard.press(keyboard)
   await p.waitForFunction(k=>document.querySelector('.watch-private-detail')?.dataset.watchColors===k,key)
 }
 const regular=await peek()
 await choose('red-up','End')
 const reversed=await peek()
 assert.deepEqual(await p.evaluate(()=>window.visualToneActions),[['red-up',true]])
 const chartGreen='rgb(46, 189, 133)',chartRed='rgb(246, 70, 93)'
 const volumeGreen=contrastBaseline?'rgb(45, 187, 131)':chartGreen,volumeRed=contrastBaseline?'rgb(230, 65, 87)':chartRed
 assert.equal(await root.getAttribute('data-watch-colors'),'red-up')
 assert.deepEqual([...new Set(regular.candles)].sort(),[chartRed,chartGreen])
 assert.deepEqual([...new Set(regular.volumes)].sort(),[volumeRed,volumeGreen])
 assert.deepEqual(regular.lines,['rgb(240, 185, 11)','rgb(232, 64, 181)'])
 assert.deepEqual(reversed.lines,regular.lines)
 assert.deepEqual(reversed.candles,regular.candles.map(c=>c===chartGreen?chartRed:chartGreen))
 assert.deepEqual(reversed.volumes,regular.volumes.map(c=>c===volumeGreen?volumeRed:volumeGreen))
 const summary=({policy,quote,range,fast,slow,volumeAxis,volumeLabel,volumeValue})=>({policy,quote,range,fast,slow,volumeAxis,volumeLabel,volumeValue})
 for(const sample of [regular,reversed]){
   assert(sample.quote.text.startsWith('+')&&sample.range.text.startsWith('-'))
   for(const text of [sample.quote,sample.range,sample.fast,sample.slow])assert(text.size<18)
   for(const text of [sample.quote,sample.range,sample.fast,sample.slow])assert.deepEqual(text.background,desktop?[24,26,32]:[32,38,48])
 }
 if(contrastBaseline){
   assert(regular.range.ratio<4.5&&reversed.quote.ratio<4.5&&regular.slow.ratio<4.5)
 }else{
   for(const sample of [regular,reversed])for(const text of [sample.quote,sample.range,sample.fast,sample.slow,sample.volumeAxis,sample.volumeLabel,sample.volumeValue])assert(text.ratio>=4.5,JSON.stringify({width,policy:sample.policy,text}))
   assert(regular.slow.hasSolidOwnBackground&&reversed.slow.hasSolidOwnBackground)
   assert.deepEqual(regular.range.color,desktop?[246,70,93]:[252,76,97]);assert.deepEqual(reversed.quote.color,regular.range.color)
   assert.deepEqual(regular.slow.color,desktop?[232,64,181]:[239,73,188]);assert.deepEqual(regular.quote.color,[46,189,133]);assert.deepEqual(reversed.range.color,regular.quote.color)
 }
 await p.emulateMedia({contrast:'more'})
 const accessible=await peek()
 if(!contrastBaseline){
  assert.deepEqual(accessible.lines,reversed.lines);assert.deepEqual(accessible.candles,reversed.candles);assert.deepEqual(accessible.volumes,reversed.volumes)
  for(const text of [accessible.quote,accessible.range,accessible.fast,accessible.slow]){
   assert.deepEqual(text.color,[234,236,239]);assert(text.ratio>=4.5)
  }
 }
 await p.emulateMedia({contrast:'no-preference'})
 await choose('green-up','Home')
 await p.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0)})
 console.log(JSON.stringify({width,kind:contrastBaseline?'reference-text-before-fix-not-accepted':'actual-small-text-contrast',
    normal:summary(regular),reversed:summary(reversed),enhanced:summary(accessible),exactChartColorsPreserved:true}))
}
async function themeProof(ctx,p,width){
 const selectors={
  background:'.watch-private-detail',ticker:'.watch-market-identity h2',company:'.watch-market-name',
  phase:'.watch-market-phase i',tabOn:'.watch-market-tabs [aria-current="true"]',tabOff:'.watch-market-tabs button:not([aria-current])',
  price:'.watch-hero-price',observation:'.watch-market-observation',statLabel:'.watch-market-stats dt',statValue:'.watch-market-stats dd',
  periods:'.wp-primary',periodOn:'.wp-primary [aria-pressed="true"]',axis:'[data-price-tick]',
  grid:'.watch-market-grid',crosshair:'[data-crosshair] line',fast:'[data-average="5"]',slow:'[data-average="20"]',
  candle:'[data-market-candle] rect',volume:'[data-market-volume]',hint:'.watch-market-readout[data-picked="true"]',
  hintValue:'.watch-market-readout[data-picked="true"] dd',priceChip:'.watch-market-price-chip',timeChip:'.watch-market-picked-time'
 }
 const render=await p.evaluate(async (selectors)=>{
   await document.fonts.ready
   const sample={}
   for(const [k,s] of Object.entries(selectors)){
    const e=document.querySelector(s);if(!e)continue
    const cs=getComputedStyle(e),r=e.getBoundingClientRect()
    sample[k]={color:cs.color,background:cs.backgroundColor,fill:cs.fill,stroke:cs.stroke,opacity:cs.opacity,
     border:cs.borderBottomColor,font:cs.fontFamily,size:cs.fontSize,weight:cs.fontWeight,lineHeight:cs.lineHeight,
     letters:cs.letterSpacing,width:r.width,height:r.height,x:r.x,y:r.y+scrollY}
    if(k==='tabOn')sample[k].underline=getComputedStyle(e,'::after').backgroundColor
    if(k==='price'){
     const g=document.createElement('canvas').getContext('2d')
     g.font=cs.fontWeight+' '+cs.fontSize+' '+cs.fontFamily;g.letterSpacing=cs.letterSpacing
     const m=g.measureText('135.93')
     sample[k].calibration135_93={advance:m.width,inkHeight:m.actualBoundingBoxAscent+m.actualBoundingBoxDescent,
      inkWidth:m.actualBoundingBoxLeft+m.actualBoundingBoxRight}
    }
   }
   sample.volumes=[...new Set([...document.querySelectorAll('[data-market-volume]')].map(e=>getComputedStyle(e).fill))]
   return sample
 },selectors)
 if(process.env.TIDAL_VISUAL_STYLE){
  const cdp=await ctx.newCDPSession(p)
  try{
   await cdp.send('DOM.enable');await cdp.send('CSS.enable')
   const {root}=await cdp.send('DOM.getDocument')
   for(const k of ['ticker','company','tabOn','price','observation','statLabel','statValue','axis','hintValue']){
    const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector:selectors[k]})
    if(nodeId)render[k].actualFonts=(await cdp.send('CSS.getPlatformFontsForNode',{nodeId})).fonts
   }
  }finally{await cdp.detach()}
  const dir=process.env.TIDAL_VISUAL_STYLE;mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,'style-'+width+'-'+fixtureSuffix+'fixture.json'),JSON.stringify(render,null,2)+'\n')
 }
 return render
}
const coldGates=()=>({macro:gate(),quotes:gate(),bars:gate(),detailBars:gate(),tslaReads:0})
async function coldTsla(){
 // This list lives on the private service, not browser storage. All attempts
 // start in separate untouched contexts, with the same pre-existing list.
 enabled=false;requests=[];quoteAvailable=true;symbols=['NVDA','TSLA'];version=7
 cold=coldGates();cold.macro.release()
 let sockets=0
 const pub=await browser.newContext(mobile390)
 try{
  const p=await pub.newPage()
  await localOnly(p);await p.routeWebSocket('**/ws/v1/quotes',()=>{sockets++})
  for(const hash of ['#watchlist','#stock?symbol=TSLA']){
   await p.goto(base+hash);await p.getByText(/此公开页面不连接行情服务/).waitFor()
   await p.locator('.viewport > p.store-notice').waitFor()
   assert.equal(await p.locator('.watch-list-macro').count(),0)
   await p.waitForLoadState('networkidle')
  }
  assert.deepEqual(requests,[]);assert.equal(sockets,0)
 }finally{await pub.close();cold=null}
 for(const phase of ['pending','visible','macro-between-touch-events','quote-and-stream-between-touch-events','mini-between-touch-events']){
  const ctx=await browser.newContext(mobile390)
  enabled=true;requests=[];cold=coldGates()
  try{
   await ctx.addInitScript(()=>{
    window.initialStockTouch=[]
    for(const part of ['pointerdown','pointerup','pointercancel','click'])document.addEventListener(part,e=>{
     const current=e.target.closest?.('button')
     window.initialStockTouch.push({part,touch:e.pointerType==='touch',trusted:e.isTrusted,button:current?.dataset.return||null,
      top:current?.getBoundingClientRect().top??null,notice:!!document.querySelector('.watch-list-macro'),hash:location.hash})
    },true)
   })
   const p=await ctx.newPage();p.setDefaultTimeout(9000);await localOnly(p)
   if(healthy)await p.clock.setFixedTime(new Date(fixtureBuilt))
   let announceStream
   await p.routeWebSocket('**/ws/v1/quotes',ws=>{announceStream=()=>{
    ws.send(JSON.stringify({type:'status',stream:'live',epoch:1,seq:1}))
   }}) // All other scenarios keep the streaming quote state cold through the first touch.
   const mini=p.waitForRequest(r=>new URL(r.url()).pathname==='/api/v1/stocks/TSLA/bars')
   const quote=p.waitForRequest(r=>new URL(r.url()).pathname==='/api/v1/quotes')
   await p.goto(base+'#watchlist');await Promise.all([mini,quote])
   const row=p.getByRole('button',{name:'查看 TSLA 详情'}),notice=p.locator('.watch-list-macro')
   if(phase==='visible'){cold.macro.release();await notice.waitFor()}
   assert.equal(await row.count(),1)
   assert.deepEqual(await p.evaluate(()=>({hash:location.hash,spot:!!history.state?.tidalSpot,scrolled:window.scrollY})),{hash:'#watchlist',spot:false,scrolled:0})
   const b=await row.boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2
   assert(await row.evaluate((e,{x,y})=>e.contains(document.elementFromPoint(x,y)),{x,y}),'hit stock, not adjacent percentage toggle or sticky bar')
   if(phase.endsWith('between-touch-events')){
    const touch=await ctx.newCDPSession(p)
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1,radiusX:2,radiusY:2,force:.7}]})
    await p.waitForFunction(()=>initialStockTouch.some(e=>e.part==='pointerdown'&&e.touch&&e.button==='watch-TSLA'))
    if(phase.startsWith('macro')){
     cold.macro.release();await notice.getByText(/^宏观快照：/).waitFor()
     assert.equal(await notice.getAttribute('role'),'status')
     assert((await notice.boundingBox()).y>b.y+b.height,'late macro notice belongs below the visible rows')
    }else if(phase.startsWith('quote')){
     await p.waitForFunction(()=>!!document.querySelector('.watch-meta')&&!document.querySelector('.watch-meta').textContent.includes('行情源已连接'))
     assert.equal(typeof announceStream,'function')
     cold.quotes.release();announceStream()
     await p.getByText('私人行情 · 行情源已连接',{exact:true}).waitFor()
     await row.getByText('130.42',{exact:true}).waitFor()
    }else{
     cold.bars.release()
     await row.locator('.watch-mini svg').waitFor()
    }
    const settled=await row.boundingBox()
    assert(Math.abs(settled.y-b.y)<=1,JSON.stringify({phase,b,settled}))
    assert(await row.evaluate((e,{x,y})=>e.contains(document.elementFromPoint(x,y)),{x,y}),'asynchronous changes must not retarget the first press')
    await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await touch.detach()
   }else await p.touchscreen.tap(x,y)
   try{await p.waitForURL(u=>u.hash==='#stock?symbol=TSLA')}catch(e){
    throw Error(phase+' first touch: '+JSON.stringify(await p.evaluate(()=>({hash:location.hash,events:initialStockTouch}))),{cause:e})
   }
   const trace=await p.evaluate(()=>initialStockTouch)
   assert(trace.some(e=>e.part==='pointerdown'&&e.trusted&&e.touch&&e.button==='watch-TSLA'),JSON.stringify({phase,trace}))
   assert.equal(trace.filter(e=>e.part==='click'&&e.trusted&&e.button==='watch-TSLA').length,1,JSON.stringify({phase,trace}))
   const plot=p.locator('.watch-market-plot')
   assert.equal(await plot.locator('[data-market-candle]').count(),0,'route cannot depend on any history response')
   cold.macro.release();cold.bars.release();cold.detailBars.release();cold.quotes.release()
   await p.locator('.watch-hero-price').getByText('USD').waitFor()
   await plot.locator('svg').waitFor();await actualCandleMode(p,el=>el.tap())
   await plot.locator('[data-market-candle]').nth(35).waitFor()
   const g=await plot.boundingBox()
   await p.touchscreen.tap(g.x+g.width*.55,g.y+g.height*.32)
   await plot.getByLabel('K线数据').waitFor()
   const back=p.getByRole('button',{name:'返回自选列表'}),k=await back.boundingBox()
   await p.touchscreen.tap(k.x+k.width/2,k.y+k.height/2)
   await p.waitForURL(u=>u.hash==='#watchlist');await row.waitFor()
   if(phase.startsWith('macro')){
    const toggle=p.getByRole('button',{name:'TSLA 切换涨跌幅或涨跌额'}),other=p.getByRole('button',{name:'查看 NVDA 详情'})
    await toggle.getByText(/%/).waitFor()
    const a=await toggle.boundingBox()
    await p.touchscreen.tap(a.x+a.width/2,a.y+a.height/2)
    await toggle.getByText('+3.87',{exact:true}).waitFor()
    assert.equal(new URL(p.url()).hash,'#watchlist')
    const n=await other.boundingBox()
    await p.touchscreen.tap(n.x+n.width/2,n.y+n.height/2)
    await p.waitForURL(u=>u.hash==='#stock?symbol=NVDA')
   }
   assert.deepEqual(symbols,['NVDA','TSLA']);assert.equal(version,7)
   assert.equal(requests.filter(r=>r.method==='PUT').length,0,'touch and return cannot write watchlist')
   console.log(JSON.stringify({mobileColdTouch:phase,exactHashBeforeData:true,firstTouchClicks:1,privateCandles:36,returnToPersistedList:true,publicREST:0,publicWS:0}))
  }finally{
   for(const latch of Object.values(cold))latch?.release?.()
   await ctx.close();cold=null
  }
 }
}
try{
 const widths=(process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)
 if(widths.includes(390))await coldTsla()
 for(const width of (process.env.TIDAL_VISUAL_COLD_ONLY==='true'?[]:widths)){
  enabled=false;quoteAvailable=true;requests=[];symbols=['NVDA'];version=1;let sockets=0
  const mobile=width<600,height=mobile?844:960
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:mobile,isMobile:mobile,locale:'zh-CN'}),p=await ctx.newPage()
  p.setDefaultTimeout(9000)
  if(healthy)await p.clock.setFixedTime(new Date(fixtureBuilt))
  await p.route('**/*',async r=>r.request().url().startsWith('http://127.0.0.1:')?r.continue():r.abort())
  let outgoing
  await p.routeWebSocket('**/ws/v1/quotes',ws=>{sockets++;outgoing=ws;ws.onMessage(raw=>{
   const msg=JSON.parse(raw);if(msg.type==='subscribe'){ws.send(JSON.stringify({type:'status',stream:'live',epoch:1,seq:1}));ws.send(JSON.stringify({type:'ack',requestId:msg.requestId,active:msg.symbols,epoch:1,seq:2}))}
  })})
  await p.goto(base+'#stock?symbol=NVDA');await p.getByText(/此公开页面不连接行情服务/).waitFor();assert.deepEqual(requests,[]);assert.equal(sockets,0)
  enabled=true;await p.reload();
  const plot=p.locator('.watch-market-plot'),svg=plot.getByRole('img')
  const price=p.locator('.watch-hero-price'),stats=p.getByLabel('日度指标'),modes=p.getByRole('group',{name:'采样粒度',exact:true})
  const act=el=>mobile?el.tap():el.click()
  await price.getByText('USD').waitFor();await svg.waitFor();await actualCandleMode(p,act)
  const startScroll=await p.evaluate(()=>scrollY)
  const [a,b,c,d,e]=await Promise.all([p.locator('.watch-market-title').boundingBox(),p.locator('.watch-market-tabs').boundingBox(),
    p.locator('.watch-market-hero').boundingBox(),modes.boundingBox(),plot.boundingBox()])
  if(width>=1000){
   assert(c.x>=a.x+a.width-1&&Math.abs(a.y-c.y)<3,JSON.stringify({width,a,b,c}))
   assert(c.y+c.height<=b.y+2&&b.y<d.y&&d.y<e.y&&e.y<=300,JSON.stringify({width,a,b,c,d,e}))
   assert(await p.getByRole('button',{name:'返回自选列表'}).evaluate(e=>e.getBoundingClientRect().height)>=44)
   assert(await p.getByLabel('报价时间与状态').getByText(/Alpaca IEX/).isVisible())
  }else assert(a.y<b.y&&b.y<c.y&&c.y<d.y&&d.y<e.y)
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  assert.equal(await stats.getByText('132,400',{exact:true}).count(),1)
  assert(e.y+e.height*.77<height,JSON.stringify({width,e,height}));if(mobile)assert(a.y<=20&&e.x<=1&&e.width>=width-1&&e.y<(width===390?318:325),JSON.stringify({width,a,b,c,d,e}))
  console.log(JSON.stringify({preflight:width,a,b,c,d,e,notices:await p.locator('.viewport > .watch-macro-notice').evaluateAll(items=>items.map(el=>el.getBoundingClientRect().height))}))
  for(const n of [5,20])assert.equal(await svg.locator('[data-market-sma="'+n+'"] path').count(),1)
  assert.equal(await svg.locator('[data-market-candle]').count(),36)
  assert.equal(await svg.locator('[data-market-volume]').count(),36)
  // The separate volume-average traces must equal the actual completed share
  // buckets; do not manufacture either metric for a longer/provider range.
  for(const n of [5,10]){
    assert.equal(await svg.locator('[data-watch-volume-mean="'+n+'"] path').count(),1)
    const avg=bars.slice(-n).reduce((a,b)=>a+b.volume/n,0).toLocaleString('en-US',{maximumFractionDigits:1})
    assert.equal(await plot.locator('[data-volume-average="'+n+'"]').textContent(),contrastBaseline?'均'+n+': '+avg:'MA('+n+') '+avg)
  }
  await p.getByLabel('本图首末已核收盘').getByText(/%/).waitFor()
  const bucket=p.locator('.watch-market-bucket')
  await bucket.getByText('单个交易日 · 每根1分钟',{exact:true}).waitFor()
  const pick=async()=>{
   if(mobile){const box=await svg.boundingBox();await p.touchscreen.tap(box.x+box.width*.88,box.y+box.height*.36)}
   else {await svg.focus();await p.keyboard.press('End');await p.keyboard.press('ArrowLeft')}
  }
  await pick()
  const datum=p.getByLabel('K线数据')
  await p.locator('[data-crosshair]').waitFor()
  const picked=await datum.getAttribute('data-point-time'),bar=bars.find(x=>x.time===picked)
  assert(bar);assert.equal(await datum.locator('dd').nth(3).innerText(),bar.close.toLocaleString('en-US',{maximumFractionDigits:20}))
  const ff=await datum.boundingBox(),pl=await plot.boundingBox()
  assert(Math.abs(pl.y+(await p.evaluate(()=>scrollY))-e.y-startScroll)<1&&ff.y>=pl.y&&ff.y<pl.y+80&&ff.x>=pl.x&&ff.x<pl.x+20,JSON.stringify({width,pl,e,ff}))
  assert.equal(await datum.locator('time').getAttribute('datetime'),picked)
  assert.match(await datum.locator('time').getAttribute('title'),/美东$/)
  const dot=await plot.locator('.watch-market-cross-dot').boundingBox(), wx=await svg.locator('[data-crosshair] line').first().evaluate(e=>e.getBoundingClientRect().x)
  assert(dot&&Math.abs(dot.x+dot.width/2-wx)<1)
  assert.equal(await datum.getByLabel('本桶收盘价相对本桶开盘价').locator('.watch-per-bar-percent').textContent(),
    ((bar.close/bar.open-1)*100>0?'+':'')+((bar.close/bar.open-1)*100).toFixed(2)+'%')
  if(width===390){
    const x=await svg.boundingBox()
    assert(ff.width<135&&e.width-x.width>=64,JSON.stringify({ff,e,x}))
  }
  const theme=await themeProof(ctx,p,width)
  for(const [key,property,value] of [
   ['background','background',width>=1000?'rgb(24, 26, 32)':'rgb(32, 38, 48)'],['ticker','color','rgb(234, 236, 239)'],
   ['price','color','rgb(234, 236, 239)'],['tabOn','underline','rgb(252, 213, 53)'],
   ['tabOff','color','rgb(146, 154, 165)'],['observation','color','rgb(146, 154, 165)'],
   ['statLabel','color','rgb(146, 154, 165)'],['statValue','color','rgb(234, 236, 239)'],
   ['axis','color','rgb(146, 154, 165)'],['grid','stroke','rgb(51, 59, 71)'],
   ['fast','color','rgb(240, 185, 11)'],['slow','color',contrastBaseline||width>=1000?'rgb(232, 64, 181)':'rgb(239, 73, 188)'],
   ['priceChip','background','rgb(224, 226, 229)']
  ])assert.equal(theme[key]?.[property],value,key+' '+property)
  // Chromium serializes compositor alpha at 8-bit precision (e.g. 229/255).
  const hint=theme.hint.background.match(/^rgba\(40, 48, 60, ([0-9.]+)\)$/)
  assert(hint&&Math.abs(Number(hint[1])-.9)<.005,theme.hint.background)
  assert.deepEqual(theme.volumes.sort(),contrastBaseline?['rgb(230, 65, 87)','rgb(45, 187, 131)']:['rgb(246, 70, 93)','rgb(46, 189, 133)'])
 if(!contrastBaseline)assert.deepEqual([theme.periodOn.size,theme.periodOn.weight,theme.periodOn.lineHeight],['12px','500','18px'])
  assert(theme.tabOn.height>=44&&theme.periodOn.height>=44)
  if(width===390){
   assert(Number.parseFloat(theme.price.size)>=25&&Number.parseFloat(theme.price.size)<=27)
   assert.equal(theme.tabOn.weight,'500')
   assert.equal(theme.hintValue.lineHeight,'14px')
  }
  if(width>=1000){
    assert.deepEqual([theme.ticker.size,theme.ticker.weight,theme.price.size,theme.price.weight,theme.statLabel.size],
      ['20px','500','22px','500','12px'])
    console.log(JSON.stringify({width,desktopCompact:true,alignedRow:[a.y,c.y],quoteBeforeTabs:b.y,
      toolbar:d.y,plotY:e.y,priceSize:theme.price.size,tickerSize:theme.ticker.size,sortedBySource:true}))
  }
  if(width===390||width===1440){
   await p.emulateMedia({contrast:'more'})
   assert.equal(await p.locator('[data-average="20"]').evaluate(e=>getComputedStyle(e).color),'rgb(234, 236, 239)')
   await p.emulateMedia({contrast:'no-preference',forcedColors:'active'})
   await p.locator('.watch-market-mode').focus()
   await p.keyboard.press('Tab')
   const focus=await svg.evaluate(e=>({own:e===document.activeElement,ring:e.matches(':focus-visible'),outline:getComputedStyle(e).outlineStyle}))
   assert.deepEqual(focus,{own:true,ring:true,outline:'solid'})
   console.log(JSON.stringify({width,kind:'separate-accessibility-state',contrastMoreReadable:true,forcedColorsNativeTab:focus}))
   await p.emulateMedia({forcedColors:'none'})
  }
  const observation=p.locator('.watch-market-observation')
  assert.match(await observation.innerText(),/2026\/12\/01.+16:28:35 美东/)
  const status=observation.locator('.watch-market-observation-state')
  if(fixtureFailure||fixtureCache){
   const wrap=await status.evaluate(e=>{
    const r=e.closest('small').getBoundingClientRect()
    return [...e.querySelectorAll('.watch-market-observation-phrase')].map(s=>{
     const range=document.createRange();range.selectNodeContents(s)
     const rects=[...range.getClientRects()]
     return {text:s.textContent.replace(/\s/g,' '),rows:new Set(rects.map(b=>Math.round(b.y))).size,
       fits:rects.every(b=>b.left>=r.left-1&&b.right<=r.right+1)}
    })
   })
   assert.deepEqual(wrap,fixtureFailure?
    [{text:'· 刷新失败，',rows:1,fits:true},{text:'显示最后已知成交',rows:1,fits:true}]:
    [{text:'· 缓存成交',rows:1,fits:true}],JSON.stringify({width,wrap}))
   console.log(JSON.stringify({width,quoteState:fixtureFailure?'failed-with-last-quote':'cached',fullEasternTime:true,displayPhrases:wrap}))
  }else assert.equal(await status.count(),0,'normal quote must not acquire an invented delay/error badge')
  if(process.env.TIDAL_VISUAL_SCREEN&&width!==320){
   mkdirSync(process.env.TIDAL_VISUAL_SCREEN,{recursive:true})
   await p.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0)})
   // Screenshot badge is not shipped or rendered on normal pages.
   await p.evaluate(()=>{const b=document.createElement('div');b.textContent='合成演示 · 非实时行情';Object.assign(b.style,{position:'fixed',right:'7px',bottom:'7px',zIndex:10000,font:'700 12px system-ui',background:'#fcd535',color:'#202630',padding:'5px 8px',borderRadius:'5px'});document.body.append(b)})
   await p.screenshot({path:join(process.env.TIDAL_VISUAL_SCREEN,'stock-'+width+'-'+fixtureSuffix+'fixture.png')})
  }
  await smallTextContrast(p,width)
  let allPeriodGestures='visible on desktop'
  if(mobile){
   const track=modes,more=track.getByRole('button',{name:'更多▾',exact:true})
   const menu=p.getByRole('group',{name:'更多采样粒度',exact:true})
   const route=()=>p.getByRole('combobox',{name:'回看范围'})
   const all=menu.getByRole('button',{name:'月K',exact:true}),prev=menu.getByRole('button',{name:'周K',exact:true})
   const stable=await p.evaluate(()=>scrollY)
   await more.tap();await all.waitFor();assert.equal(await more.getAttribute('aria-expanded'),'true')
   const b=await all.boundingBox()
   assert(b.x>=0&&b.x+b.width<=width&&b.width>=44&&b.height>=44,JSON.stringify(b))
   assert(Math.abs(await p.evaluate(()=>scrollY)-stable)<=2)
   await prev.focus();await p.keyboard.press('Tab')
   assert(await all.evaluate(e=>document.activeElement===e))
   const request=p.waitForResponse(r=>r.url().includes('/bars?range=ALL'))
   await p.touchscreen.tap(b.x+b.width/2,b.y+b.height/2);await request
   assert.equal(await route().inputValue(),'ALL');assert.equal(await more.getAttribute('aria-expanded'),'false')
   assert(await more.evaluate(e=>document.activeElement===e))
   await bucket.getByText('2016 年起可用记录 · 每根1月',{exact:true}).waitFor()
   const back=p.waitForResponse(r=>r.url().includes('/bars?range=1D'))
   await chooseStockPeriod(p,'1D',act);await back;await svg.waitFor();await actualCandleMode(p,act)
   assert.equal(await datum.getAttribute('data-point-time'),picked)
   allPeriodGestures='native More tap, Tab to month K and return to the original 1-minute point'

  }
  const requestsBefore=requests.length
  await p.getByRole('button',{name:'SMA 20',exact:true}).click();assert.equal(await svg.locator('[data-market-sma="20"]').count(),0)
  assert.equal(requests.length,requestsBefore)
  await p.getByRole('button',{name:'切换为折线'}).click();assert.equal(await svg.locator('[data-market-candle]').count(),0)
  await bucket.getByText('单个交易日 · 每点1分钟',{exact:true}).waitFor()
  await p.getByRole('button',{name:'切换为K线'}).click();assert.equal(await svg.locator('[data-market-candle]').count(),36)
  assert.equal(await datum.getAttribute('data-point-time'),picked)
  if(width===390){
   for(const [range,declared] of [
    ['1W','近 7 天 · 每根5分钟'],['1M',null],['1D','单个交易日 · 每根1分钟']
   ]){
    const returned=p.waitForResponse(r=>r.url().includes('/bars?range='+range))
    await chooseStockPeriod(p,range,act);await returned
    if(!declared){
      await p.getByRole('region',{name:'美股图表周期'}).getByRole('status').filter({hasText:'来源或粒度不符'}).waitFor()
      assert.equal(await svg.count(),0) // no original close fabricated as daily bars
    }else{
      await svg.waitFor();if(range==='1D')await actualCandleMode(p,act)
      await bucket.getByText(declared,{exact:true}).waitFor()
      assert.equal(await svg.locator('[data-watch-volume-mean] path').count(),range==='1D'?2:0)
    }
   }
  }
  await p.getByRole('button',{name:'从自选移除'}).click();await p.getByRole('button',{name:'加入自选'}).waitFor()
  assert.equal(await p.getByRole('button',{name:'加入自选'}).getAttribute('aria-pressed'),'false')
  await p.getByRole('navigation',{name:'个股详情章节'}).getByRole('button',{name:'来源',exact:true}).click()
  await p.getByText(/Alpaca IEX 是单一交易所/).waitFor()
  assert.equal(await p.locator('.viewport > .watch-macro-notice').count(),0)
  const localMacro=p.locator('.watch-market-scope details.watch-macro-notice')
  if(healthy)assert.equal(await localMacro.count(),0,'fresh macro should not invent a warning')
  else {
   await localMacro.locator('summary').click()
   assert((await localMacro.locator('p').innerText()).trim().length>8)
   assert(await localMacro.locator('summary').isVisible())
  }
  assert.equal(await p.getByRole('navigation',{name:'个股详情章节'}).getByRole('button',{name:'来源',exact:true}).getAttribute('aria-current'),'true')
  // Quote and both moving averages are for the same explicitly selected raw bucket.
  await svg.focus();await p.keyboard.press('Home')
  assert.equal(await plot.locator('[data-volume-average="5"]').textContent(),contrastBaseline?'均5: —':'MA(5) —')
  assert.equal(await plot.locator('[data-average="5"]').textContent(),'SMA(5): —')
  for(let i=1;i<8;i++)await p.keyboard.press('ArrowRight')
  const historicMean=bars.slice(3,8).reduce((a,b)=>a+b.volume/5,0).toLocaleString('en-US',{maximumFractionDigits:1})
  assert.equal(await datum.getAttribute('data-point-time'),bars[7].time)
  assert.equal(await plot.locator('[data-volume-average="5"]').textContent(),contrastBaseline?'均5: '+historicMean:'MA(5) '+historicMean)
  assert.equal(await plot.locator('[data-volume-average="10"]').textContent(),contrastBaseline?'均10: —':'MA(10) —')
  // Sweep every priced candle, positive or negative, including both edges.
  // Price-chip overlap is a measured DOM issue, not just a text snapshot.
  await svg.focus();await p.keyboard.press('Home')
  for(let i=0;i<bars.length;i++){
   const at=bars[i].time
   await p.waitForFunction(t=>document.querySelector('[data-point-time]')?.dataset.pointTime===t,at)
   const info=await plot.evaluate(el=>{
    const chip=el.querySelector('.watch-market-price-chip')?.getBoundingClientRect()
    const tick=[...el.querySelectorAll('[data-price-tick]')].map(t=>t.getBoundingClientRect())
    return {chip:!!chip,visible:tick.length,overlap:chip?tick.some(t=>Math.max(t.left,chip.left)<Math.min(t.right,chip.right)&&Math.max(t.top,chip.top)<Math.min(t.bottom,chip.bottom)):true}
   })
   assert(info.chip&&!info.overlap&&info.visible>=3,JSON.stringify({width,i,info}))
   await p.keyboard.press('ArrowRight')
  }
  await p.keyboard.press('Escape');assert.equal(await plot.locator('.watch-market-price-chip').count(),0)
  assert.equal(await plot.locator('[data-price-tick]').count(),5)
  await p.getByRole('button',{name:'返回自选列表'}).click();await p.getByRole('heading',{name:'我的自选'}).waitFor()
  if(width===390&&!healthy){
   quoteAvailable=false;await p.goto(base+'#stock?symbol=NVDA');await p.reload()
   await p.getByRole('navigation',{name:'个股详情章节'}).getByRole('button',{name:'分时',exact:true}).click()
   await p.getByLabel('分时',{exact:true}).getByText('暂未取得可核实的分时成交。',{exact:true}).waitFor()
  }
  console.log(JSON.stringify({width,height,headerY:Math.round(a.y),tabsY:Math.round(b.y),quoteY:Math.round(c.y),periodY:Math.round(d.y),plotY:Math.round(e.y),plotWidth:Math.round(e.width),plotHeight:Math.round(e.height),
    visibleCandles:36,plotTooltip:true,volumeShared:true,rightAxisSweep:36,absentPhaseSlotsExplicit:true,sma:2,noHorizontalScroll:true,publicProbes:0,allPeriodGestures,controls:'native zoom-range / SMA / chart-mode / source / star / back'}))
  await ctx.close()
 }
}finally{await browser.close();await new Promise(r=>srv.close(r))}

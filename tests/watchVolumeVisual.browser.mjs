// Generated app and native Chromium input against only local synthetic equity fixtures.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {chooseStockPeriod,actualCandleMode} from './watchPeriodDriver.mjs'

const store=process.env.TIDAL_VISUAL_STORE||'public/store'
const html=readFileSync('public/index.html','utf8')
const output=process.env.TIDAL_VOLUME_VISUAL_OUT
const built=Date.parse(JSON.parse(readFileSync(join(store,'version.json'))).built)+1000
const quoteDay='2026-12-17',quoteTime=quoteDay+'T19:58:19.000Z',provisionalTime=quoteDay+'T19:58:00.000Z'
const t=d=>'2026-'+d+'T05:00:00.000000Z'
const rows=[
 ['11-30',100,102,12000],['12-01',104,103,14500],['12-02',104,104,336450],['12-03',107,107,62000],
 ['12-04',108,108,9000],['12-07',111,110,40250],['12-08',110,112,177250],['12-09',113,113,11250],
 ['12-10',114,114,15000],['12-11',115,115,10350],['12-14',116,119,54000],
 ['12-15',null,120,21500],['12-16',121,123,0],['12-17',124,123,null]
].map(([day,open,close,volume])=>({time:t(day),open,
 high:open===null?null:Math.max(open,close)+1,low:open===null?null:Math.min(open,close)-1,close,volume}))
const changed=fn=>rows.map((b,i)=>({...b,volume:fn(b,i)}))
const variants={mixed:rows,zero:changed(()=>0),missing:changed(()=>null),tiny:changed((_,i)=>i===2?3:0),
 huge:changed((_,i)=>i===2?7.1e18:0)}
const modes={up:'rgb(46, 189, 133)',down:'rgb(246, 70, 93)'}
const forced='active'
const shareFmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:1})
const localClose='2026-12-18T23:00:00.000Z',end='2026-12-18T21:00:00.000Z'
let privateMode=false,variant='mixed',calls=[]
const quote={symbol:'NVDA',name:'NVIDIA · 合成测试',source:'alpaca',feed:'iex',venue:'IEXG',currency:'USD',exchange:'NASDAQ',
 price:135.93,previousClose:112,baselineDate:'2026-12-16',tradingDate:quoteDay,eventTime:quoteTime,receivedAt:quoteTime,
 session:'regular',marketNow:'regular',volume:350000,high:136.85,low:119.81,open:121}
function barsBody(range){
 const minute=range==='1D'
 const bars=minute?rows.slice(0,6).map((b,i)=>({...b,time:quoteDay+'T14:'+String(i+30)+':00.000Z'})):variants[variant]
 const proof=Object.fromEntries(bars.map(b=>[b.time,new Date(Date.parse(b.time)+35*3_600_000).toISOString()]))
 return {symbol:'NVDA',source:'alpaca',feed:'iex',range,bars,adjustment:'raw',timeframe:minute?'1Min':'1Day',sessionFilter:minute?'regular':'provider_bar',
  tradingDate:quoteDay,requestedStart:bars[0].time,requestedEnd:minute?quoteDay+'T21:00:00.000Z':end,
  fetchedThrough:minute?quoteDay+'T19:58:20.000Z':end,asOf:minute?quoteDay+'T19:58:20.000Z':localClose,
  isPartial:false,coverageStatus:'provider',historyIntegrityPending:false,historyPendingTradingDates:[],historyAffectedTradingDates:[],
  dailyObservedAfterNyDay:minute?null:proof}
}
const server=createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost'),path=u.pathname
 res.setHeader('Date',new Date(built).toUTCString())
 if(path==='/tidal-macro/'){
  res.setHeader('Content-Type','text/html; charset=utf-8')
  return res.end(privateMode?html.replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>'):html)
 }
 if(/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(path)){
  res.setHeader('Content-Type','application/json')
  return res.end(readFileSync(join(store,path.split('/').at(-1))))
 }
 if(!path.startsWith('/api/v1/')){res.statusCode=404;return res.end()}
 calls.push(path)
 const body=path.endsWith('/watchlist')?{version:1,symbols:['NVDA']}:path.endsWith('/quotes')?{items:[quote]}:
   path.endsWith('/bars')?barsBody(u.searchParams.get('range')):{}
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify(body))
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const origin='http://127.0.0.1:'+server.address().port,entry=origin+'/tidal-macro/#stock?symbol=NVDA'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const near=(a,b,tolerance=.03125)=>assert(Math.abs(a-b)<=tolerance,JSON.stringify({a,b,tolerance}))
const bucket=(svg,kind,time)=>svg.locator('[data-market-'+kind+'][data-bucket-time="'+time+'"]')
const colors=style=>style.match(/\d+(?:\.\d+)?/g).map(Number).slice(0,3)
const luminance=rgb=>rgb.map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
 .reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0)
const contrast=(ink,bg)=>{const x=luminance(colors(ink)),y=luminance(colors(bg));return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
try{
 for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
  const mobile=width<650
  privateMode=false;variant='mixed';calls=[]
  const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},hasTouch:mobile,isMobile:mobile,locale:'zh-CN',serviceWorkers:'block'})
  const foreignFonts=[]
  await ctx.route('**/*',r=>{
   if(r.request().url().startsWith(origin+'/'))return r.continue()
   if(r.request().resourceType()==='font')foreignFonts.push(r.request().url())
   return r.abort()
  })
  let sockets=0
  await ctx.routeWebSocket('**/ws/v1/quotes',ws=>{sockets++;ws.onMessage(()=>{})})
  const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(7200);page.on('pageerror',e=>errors.push(e.message))
  await page.clock.setFixedTime(new Date(built))
  await page.goto(entry)
  await page.getByText(/此公开页面不连接行情服务/).waitFor()
  assert.deepEqual(calls,[]);assert.equal(sockets,0)
  privateMode=true
  const plot=page.locator('.watch-market-plot'),svg=plot.getByRole('img')
  const period=page.getByRole('group',{name:'采样粒度',exact:true}).getByRole('button',{name:'1天',exact:true})
  const barLocator=svg.locator('[data-market-volume]'),candleLocator=svg.locator('[data-market-candle] rect'),tick=plot.locator('[data-volume-tick]')
  const readout=page.getByLabel('K线数据'), key=plot.getByRole('group',{name:'成交量与已核实成交量均线（股）'})
  const activate=async b=>{if(mobile)await b.tap();else await b.click()}
  async function openVariant(name){
   variant=name;await page.reload()
   await page.locator('.watch-hero-price').getByText('USD').waitFor()
   await chooseStockPeriod(page,'3M',activate)
   await page.locator('.watch-market-bucket').getByText('近 93 天 · 每根1日',{exact:true}).waitFor()
   await bucket(svg,'candle',rows[0].time).waitFor()
   assert.equal(await candleLocator.count(),rows.length-1)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
   assert(await period.evaluate(el=>el.getBoundingClientRect().height>=44))
  }
  const sample=()=>barLocator.evaluateAll(els=>els.map(el=>{
   const r=el.getBoundingClientRect(),cs=getComputedStyle(el)
   return {time:el.dataset.bucketTime,direction:el.dataset.volumeDirection,x:+el.getAttribute('x'),y:+el.getAttribute('y'),
    w:+el.getAttribute('width'),h:+el.getAttribute('height'),bottom:r.bottom,fill:cs.fill,stroke:cs.stroke,dash:cs.strokeDasharray}
  }))
  async function scale(max,texts){
   const labels=await tick.evaluateAll(nodes=>nodes.map(el=>({v:+el.dataset.volumeTick,title:el.title,text:el.textContent,box:el.getBoundingClientRect().toJSON()})))
   assert.deepEqual(labels.map(({text})=>text),texts)
   const svgBox=await svg.boundingBox(),axis=await plot.locator('.watch-market-axis').boundingBox(),total=367,volumeHeight=55
   for(const {v,box:r,title} of labels){
    const y=v===0?r.bottom:r.y+r.height/2
    near(y,svgBox.y+svgBox.height*(total-volumeHeight*(max>0?v/max:0))/total)
    assert(r.left>=axis.x&&r.right<=axis.x+axis.width&&r.height>=12,JSON.stringify({width,v,r,axis}))
    assert(Number.isInteger(v));assert.equal(title,shareFmt(v)+' 股')
   }
   for(let i=1;i<labels.length;i++)assert(labels[i-1].box.bottom<labels[i].box.top,JSON.stringify({width,labels}))
   assert.equal(await svg.locator('.watch-market-volume-guide').count(),max>0?labels.length:0)
   return labels.map(({text,box})=>({text,top:box.top,bottom:box.bottom,width:box.width}))
  }
  async function select(i,expected,{pointer=false}={}){
   const b=rows[i]
   if(pointer){
    const node=bucket(svg,'candle',b.time).locator('rect'),c=await node.boundingBox(),r=await svg.boundingBox()
    if(mobile)await page.touchscreen.tap(c.x+c.width/2,r.y+r.height/3)
    else await page.mouse.click(c.x+c.width/2,r.y+r.height/3)
   }else{
    await svg.focus();await page.keyboard.press('Home')
    for(let j=0;j<i;j++)await page.keyboard.press('ArrowRight')
   }
   await readout.and(page.locator('[data-point-time="'+b.time+'"]')).waitFor()
   assert.equal(await readout.locator('dt').nth(4).textContent(),'股数')
   assert.equal(await readout.locator('dd').nth(4).textContent(),expected)
   const cross=await svg.locator('[data-crosshair] line').first().getAttribute('x1')
   const center=8+(Date.parse(b.time)-Date.parse(rows[0].time))/(Date.parse(rows.at(-1).time)-Date.parse(rows[0].time))*625
   near(+cross,center,1e-7)
   assert.match(await page.locator('.watch-hero-price').innerText(),/135\.93.*USD/)
  }
  await openVariant('mixed')
  const truth=rows.filter(b=>b.volume>0),boxes=await sample(),peak=336450,volumeHeight=55,total=367
  assert.equal(boxes.length,truth.length)
  const colorProof=async(reversed=false)=>{
   const a=await sample()
   for(let i=0;i<truth.length;i++){
    const b=truth[i],r=a[i],direction=b.open==null?'unclassified':b.close>=b.open?'up':'down'
    assert.equal(r.time,b.time);assert.equal(r.direction,direction)
    if(direction==='unclassified'){
     assert.equal(r.fill,'none');assert.notEqual(r.stroke,'none');assert.notEqual(r.dash,'none')
     assert.equal(await bucket(svg,'candle',b.time).count(),0)
    }else{
     assert.equal(r.fill,modes[reversed?(direction==='up'?'down':'up'):direction])
     const c=await bucket(svg,'candle',b.time).locator('rect').evaluate(el=>+el.getAttribute('x')+ +el.getAttribute('width')/2)
     near(r.x+r.w/2,c,1e-7)
    }
    near(r.y+r.h,total,1e-7);near(r.h/volumeHeight,b.volume/peak,1e-7)
    near(r.bottom,(await svg.boundingBox()).y+(await svg.boundingBox()).height)
   }
   return a
  }
  assert.equal(truth.filter(b=>b.open===b.close).length,6)
  await colorProof()
  const ticks=await scale(peak,['300K','150K','0'])
  const flatCandle=bucket(svg,'candle',rows[2].time).locator('rect')
  const flatFill=await flatCandle.evaluate(el=>getComputedStyle(el).fill)
  assert(!Object.values(modes).includes(flatFill),'Do not convert the underlying flat price candle to volume convention.')
  const tip=await svg.getAttribute('aria-describedby')
  assert.match(await page.locator('#'+tip).textContent(),/收盘高于或等于开盘用上涨色，低于开盘用下跌色；这不表示买卖成交方向/)
  assert(await page.getByText('空心量柱：股数有效，开高低收不完整，未判方向。',{exact:true}).isVisible())
  await select(10,'54,000',{pointer:true})
  const endpoints=rows.slice(0,11).map(b=>b.volume)
  const latestMeans=[5,10].map(n=>endpoints.slice(-n).reduce((s,v)=>s+v,0)/n)
  for(const [i,n] of [5,10].entries())assert.equal(await key.locator('[data-volume-average="'+n+'"]').getAttribute('title'),shareFmt(latestMeans[i])+' 股')
  const legendPlot=await svg.boundingBox()
  const legend=await key.evaluate(k=>({bg:getComputedStyle(k).backgroundColor,colors:[...k.children].map(e=>{
   const [label,value]=e.children,[lb,vb]=[label.getBoundingClientRect(),value.getBoundingClientRect()]
   return {key:label.textContent,value:value.textContent,label:getComputedStyle(label).color,ink:getComputedStyle(value).color,
    left:lb.left,right:vb.right,top:lb.top,bottom:lb.bottom}
  })}))
  assert.deepEqual(legend.colors.map(({key})=>key),['VOL（股）','MA(5)','MA(10)'])
  for(const l of legend.colors){
   assert(contrast(l.label,legend.bg)>=4.5&&contrast(l.ink,legend.bg)>=4.5&&contrast(l.ink,legend.bg)>contrast(l.label,legend.bg),JSON.stringify({width,l,bg:legend.bg,labelRatio:contrast(l.label,legend.bg),valueRatio:contrast(l.ink,legend.bg)}))
   assert(l.left>=0&&l.right<=width)
   near(l.top,legend.colors[0].top)
   assert(l.bottom<=boxes.reduce((best,b)=>Math.min(best,legendPlot.y+legendPlot.height-b.h/total*legendPlot.height),Infinity)+.5)
  }
  if(output)await plot.screenshot({path:join(output,'legend-mixed-'+width+'.png'),animations:'disabled'})
  await select(2,'336,450');await select(11,'21,500')
  assert.match(await readout.innerText(),/缺少完整 OHLC，未绘制蜡烛。股数仍可核对，这根量柱未判方向/)
  await select(12,'0');await select(13,'—')
  const policy=page.getByRole('combobox',{name:'涨跌配色'})
  // Desktop Chromium on macOS does not commit the last select option with End.
  await policy.selectOption('red-up')
  await page.waitForFunction(()=>document.querySelector('.watch-private-detail')?.dataset.watchColors==='red-up')
  await colorProof(true);assert.equal(await flatCandle.evaluate(el=>getComputedStyle(el).fill),flatFill)
  await select(11,'21,500')
  await page.emulateMedia({forcedColors:forced})
  const a=await sample(),unclassified=a.find(b=>b.direction==='unclassified'),classed=a.filter(b=>b.direction!=='unclassified')
  assert.equal(new Set(classed.map(b=>b.fill)).size,1)
  assert.equal(unclassified.fill,'none');assert.equal(unclassified.stroke,classed[0].fill)
  assert.notEqual(classed[0].fill,'none')
  assert.deepEqual(await svg.locator('.watch-market-volume-guide').evaluateAll(nodes=>[...new Set(nodes.map(el=>getComputedStyle(el).stroke))]),[classed[0].fill])
  assert.equal(await readout.locator('dd').nth(4).textContent(),'21,500')
  if(output)await plot.screenshot({path:join(output,'forced-mixed-'+width+'.png'),animations:'disabled'})
  await svg.focus();await page.keyboard.press('Escape')
  assert.equal(await svg.locator('[data-crosshair]').count(),0)
  await page.emulateMedia({forcedColors:'none'})

  await openVariant('zero')
  assert.equal(await barLocator.count(),0);await scale(0,['0']);await select(12,'0')
  await openVariant('missing')
  assert(await key.getByText('暂无已核股数',{exact:true}).isVisible())
  assert.equal(await barLocator.count(),0);await scale(0,[]);await select(12,'—')
  await openVariant('tiny')
  assert.equal(await barLocator.count(),1);await scale(3,['2','0']);await select(2,'3')
  await openVariant('huge')
  assert.equal(await barLocator.count(),1);await scale(7.1e18,['7e18','35e17','0']);await select(2,shareFmt(7.1e18))
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
  await chooseStockPeriod(page,'1D',activate);await svg.waitFor();await actualCandleMode(page,activate)
  await page.locator('.watch-market-bucket').getByText('单个交易日 · 每根1分钟',{exact:true}).waitFor()
  await svg.focus();await page.keyboard.press('End')
  await readout.and(page.locator('[data-point-time="'+provisionalTime+'"]')).waitFor()
  assert.equal(await bucket(svg,'volume',provisionalTime).count(),0)
  assert.equal(await readout.locator('dd').nth(4).textContent(),'—')
  assert.match(await readout.innerText(),/最近成交暂记；未形成正式分钟线，无开高低量/)
  assert.deepEqual(errors,[]);assert.deepEqual(foreignFonts,[])
  const receipt={width,synthetic:true,bars:boxes.length,flatBars:6,flatPriceCandle:flatFill,
    zeroAnchor:true,exactProportionalHeight:true,colorsReversible:true,unclassifiedKnownShareHollow:true,forcedColors:true,
    distinctZeroMissingProvisional:true,tinyAndHugeTicks:true,exactShareReadout:true,focusAndPointer:true,crosshairAligned:true,
    publicApi:0,publicWebSocket:0,externalFonts:0,legend,latestMeans,ticks,shortBar:boxes[0].h,peakBar:boxes[2].h}
  if(output)writeFileSync(join(output,'volume-'+width+'.json'),JSON.stringify(receipt,null,2)+'\n')
  console.log(JSON.stringify(receipt))
  await ctx.close()
 }
}finally{await browser.close();server.close()}

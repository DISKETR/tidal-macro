// Generated UI in Chromium: no provider requests; deliberate synthetic USD equity candles with share volume.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {chromium} from 'playwright'

const store=process.env.TIDAL_VISUAL_STORE||'public/store'
const html=readFileSync('public/index.html','utf8')
const built=Date.parse(JSON.parse(readFileSync(join(store,'version.json'))).built)+1000
const t=d=>'2026-12-'+String(d).padStart(2,'0')+'T21:00:00.000Z'
const mixed=[
 // Same x against candles. 12000 gives a short bar; 336450 is a genuine
 // large-share count for this fixture, not a forced minimum graphic height.
 [7,100,102,12000],[8,104,103,14500],[9,104,104,336450],[10,104,106,0],
 [11,108,107,null],[14,111,110,40250],[15,110,112,177250],[16,113,112,11250]
].map(([day,open,close,volume])=>({time:t(day),open,high:Math.max(open,close)+1,low:Math.min(open,close)-1,close,volume}))
const variants={mixed,zero:mixed.map(b=>({...b,volume:0})),missing:mixed.map(b=>({...b,volume:null}))}
const quote={symbol:'NVDA',name:'NVIDIA · 合成测试',source:'alpaca',feed:'iex',venue:'IEXG',currency:'USD',exchange:'NASDAQ',
 price:135.93,previousClose:112,baselineDate:'2026-12-16',tradingDate:'2026-12-17',eventTime:t(17),receivedAt:t(17),
 session:'post',marketNow:'post',volume:350000,high:136.85,low:119.81,open:121}
let privateMode=false,variant='mixed',calls=[]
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
 const range=u.searchParams.get('range'),bars=variants[variant]
 const body=path.endsWith('/watchlist')?{version:1,symbols:['NVDA']}:path.endsWith('/quotes')?{items:[quote]}:path.endsWith('/bars')?{
  symbol:'NVDA',source:'alpaca',feed:'iex',range,bars,adjustment:'raw',timeframe:'1Day',sessionFilter:'provider_bar',
  tradingDate:'2026-12-17',requestedStart:bars[0].time,requestedEnd:t(17),fetchedThrough:bars.at(-1).time,asOf:t(17),
  isPartial:false,coverageStatus:'provider',historyIntegrityPending:false,historyPendingTradingDates:[],historyAffectedTradingDates:[]
 }:{}
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify(body))
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const origin='http://127.0.0.1:'+server.address().port,entry=origin+'/tidal-macro/#stock?symbol=NVDA'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const near=(a,b,tolerance=.03125)=>assert(Math.abs(a-b)<=tolerance,JSON.stringify({a,b,tolerance}))
const green='rgb(46, 189, 133)',red='rgb(246, 70, 93)',neutral='rgb(146, 154, 165)'
try{
 for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'390,1440').split(',').map(Number)){
  const mobile=width<650
  privateMode=false;variant='mixed';calls=[]
  const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},hasTouch:mobile,isMobile:mobile,locale:'zh-CN',serviceWorkers:'block'})
  await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort())
  let sockets=0
  await ctx.routeWebSocket('**/ws/v1/quotes',ws=>{sockets++;ws.onMessage(()=>{})})
  const page=await ctx.newPage();page.setDefaultTimeout(6500)
  await page.clock.setFixedTime(new Date(built))
  await page.goto(entry)
  await page.getByText(/此公开页面不连接行情服务/).waitFor()
  assert.deepEqual(calls,[]);assert.equal(sockets,0)
  privateMode=true
  const plot=page.locator('.watch-market-plot'),svg=plot.getByRole('img')
  const period=page.getByRole('group',{name:'走势周期'}).getByRole('button',{name:'3月',exact:true})
  const barLocator=svg.locator('[data-market-volume]'),candleLocator=svg.locator('[data-market-candle] rect')
  const tick=plot.locator('[data-volume-tick]')
  async function openVariant(name){
   variant=name
   await page.reload()
   await page.locator('.watch-hero-price').getByText('USD').waitFor()
   if(mobile)await period.tap();else await period.click()
   await page.getByText('3月范围 · 每根1日',{exact:true}).waitFor()
   await candleLocator.first().waitFor()
   assert.equal(await candleLocator.count(),mixed.length)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
   assert(await period.evaluate(el=>el.getBoundingClientRect().height>=44))
  }
  const fills=()=>barLocator.evaluateAll(els=>els.map(el=>getComputedStyle(el).fill))
  await openVariant('mixed')
  const truth=mixed.filter(b=>b.volume>0),boxes=await barLocator.evaluateAll(els=>els.map(el=>{
   const r=el.getBoundingClientRect();return {x:+el.getAttribute('x'),y:+el.getAttribute('y'),w:+el.getAttribute('width'),h:+el.getAttribute('height'),bottom:r.bottom}
  }))
  assert.equal(boxes.length,truth.length)
  assert.deepEqual(await fills(),[green,red,neutral,red,green,red])
  const volumeTicks=await tick.evaluateAll(nodes=>nodes.map(el=>({v:+el.dataset.volumeTick,title:el.title,text:el.textContent,box:el.getBoundingClientRect().toJSON()})))
  assert.deepEqual(volumeTicks.map(({v,title,text})=>[v,title,text]),[
    [336450,'336,450 股','336.5K'],[168225,'168,225 股','168.2K'],[0,'0 股','0 股']
  ])
  const svgBox=await svg.boundingBox(),total=367,volumeHeight=55,peak=336450
  for(let i=0;i<truth.length;i++){
   const b=truth[i],r=boxes[i],c=await candleLocator.nth(mixed.indexOf(b)).evaluate(el=>+el.getAttribute('x')+ +el.getAttribute('width')/2)
   near(r.x+r.w/2,c,1e-7)
   near(r.y+r.h,total,1e-7)
   near(r.h/volumeHeight,b.volume/peak,1e-7)
   near(r.bottom,svgBox.y+svgBox.height)
  }
  const axis=await plot.locator('.watch-market-axis').boundingBox()
  for(const {v,box:r} of volumeTicks){
   const y=v===0?r.bottom:r.y+r.height/2
   near(y,svgBox.y+svgBox.height*(total-volumeHeight*v/peak)/total)
   assert(r.left>=axis.x&&r.right<=axis.x+axis.width)
  }
  for(let i=1;i<volumeTicks.length;i++)assert(volumeTicks[i-1].box.bottom<volumeTicks[i].box.top)
  assert.equal(await svg.locator('.watch-market-volume-guide').count(),1)

  const readout=page.getByLabel('K线数据')
  async function select(i,expected){
   if(mobile){
     const c=await candleLocator.nth(i).boundingBox(),r=await svg.boundingBox()
     await page.touchscreen.tap(c.x+c.width/2,r.y+r.height/3)
   }else{
     await svg.focus();await page.keyboard.press('Home')
     for(let j=0;j<i;j++)await page.keyboard.press('ArrowRight')
   }
   assert.equal(await readout.getAttribute('data-point-time'),mixed[i].time)
   assert.equal(await readout.locator('dt').nth(4).textContent(),'股数')
   assert.equal(await readout.locator('dd').nth(4).textContent(),expected)
   const cross=await svg.locator('[data-crosshair] line').first().getAttribute('x1')
   const center=await candleLocator.nth(i).evaluate(el=>+el.getAttribute('x')+ +el.getAttribute('width')/2)
   near(+cross,center,1e-7)
   assert.match(await page.locator('.watch-hero-price').innerText(),/135\.93.*USD/)
  }
  await select(2,'336,450');await select(3,'0');await select(4,'—')

  const policy=page.getByRole('combobox',{name:'涨跌配色'})
  await policy.focus();await page.keyboard.press('End')
  await page.waitForFunction(()=>document.querySelector('.watch-private-detail')?.dataset.watchColors==='red-up')
  assert.deepEqual(await fills(),[red,green,neutral,green,red,green])
  await page.emulateMedia({forcedColors:'active'})
  assert.equal(new Set(await fills()).size,1)
  assert.equal(await readout.locator('dd').nth(4).textContent(),'—')
  await svg.focus();await page.keyboard.press('Escape')
  assert.equal(await svg.locator('[data-crosshair]').count(),0)
  await page.emulateMedia({forcedColors:'none'})

  await openVariant('zero')
  assert.equal(await barLocator.count(),0)
  assert.deepEqual(await tick.allTextContents(),['0 股'])
  assert.equal(await svg.locator('.watch-market-volume-guide').count(),0)
  await select(3,'0')
  await openVariant('missing')
  assert(await plot.getByText('VOL（股）: 暂无已核股数',{exact:true}).isVisible())
  assert.equal(await barLocator.count(),0)
  assert.equal(await tick.count(),0)
  assert.equal(await svg.locator('.watch-market-volume-guide').count(),0)
  await select(3,'—')
  console.log(JSON.stringify({width,bars:boxes.length,candles:mixed.length,zeroAnchor:true,proportional:true,neutralAndReversed:true,
    forcedColors:true,missingDistinctFromZero:true,exactShareReadout:true,focusAndPointer:true,crosshairAligned:true,publicApi:0,publicWebSocket:0}))
  await ctx.close()
 }
}finally{await browser.close();server.close()}

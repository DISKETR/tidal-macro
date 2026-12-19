// Real Chromium input against the generated private route; every rate/WS event is a loopback or intercepted synthetic fixture.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {chooseStockPeriod,nativePeriodControl,actualCandleMode,actualWindowNames} from './watchPeriodDriver.mjs'

const html=readFileSync(process.env.TIDAL_PAN_HTML||'public/index.html','utf8')
const store=process.env.TIDAL_VISUAL_STORE||'public/store'
const old=process.env.TIDAL_PAN_ORIGINAL==='true', onlyCapture=process.env.TIDAL_PAN_CAPTURE_ONLY==='true', att=process.env.TIDAL_PAN_PROOF
if(att)mkdirSync(att,{recursive:true})
const DAY='2026-12-18',MIN=60000
const utc=t=>new Date(t).toISOString().replace('.000Z','.000000Z'),minute=Date.parse(DAY+'T14:30Z')
const mk=(t,i)=>({time:utc(t),open:100+i/4,high:102+i/4,low:99+i/4,close:101+i/4,volume:1000+13*i})
const dayBars=Array.from({length:183},(_,i)=>i).filter(i=>i!==24&&i!==25).map(i=>mk(minute+i*MIN,i))
const weekBars=[14,15,16,17].flatMap((d,j)=>Array.from({length:48},(_,i)=>mk(Date.parse('2026-12-'+d+'T14:30Z')+5*i*MIN,48*j+i)))
const dailyBars=Array.from({length:105},(_,i)=>Date.UTC(2026,7,3+i,4)).filter(t=>[1,2,3,4,5].includes(new Date(t).getUTCDay())).map((t,i)=>mk(t>=Date.UTC(2026,10,2)?t+60*MIN:t,i))
const quote={symbol:'NVDA',source:'alpaca',feed:'iex',name:'合成 NVDA',venue:'IEXG',exchange:'NASDAQ',currency:'USD',
 price:146.5, previousClose:100,baselineDate:'2026-12-17',tradingDate:DAY,eventTime:dayBars.at(-1).time,receivedAt:dayBars.at(-1).time,
 session:'regular',marketNow:'regular',volume:5000,high:148,low:99,open:101}
const verifyAt='2026-12-18T19:31:00.000000Z', verifiedAsOf='2026-12-18T19:31:05.000000Z'
const gate=()=>{let open;const p=new Promise(r=>open=r);return {p,open}}
let privateMode=false,correction=null,requests=[]
const srv=createServer(async(req,res)=>{
 const u=new URL(req.url,'http://loopback'),path=u.pathname
 if(path==='/tidal-macro/'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(privateMode?html.replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>'):html)}
 if(/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(path)){
  res.setHeader('Content-Type','application/json');return res.end(readFileSync(join(store,path.split('/').at(-1))))
 }
 if(!path.startsWith('/api/v1/')){res.statusCode=404;return res.end()}
 requests.push(req.url)
 let ans=path.endsWith('/watchlist')?{version:1,symbols:['NVDA']}:path.endsWith('/quotes')?{items:[quote]}:{}
 if(path.endsWith('/bars')){
  const range=u.searchParams.get('range'),daily=range==='3M',intraday=range==='1D',oneWeek=range==='1W'
  const revised=intraday&&correction
  // The mock provider's weekly response confirms the reported later date
  // after the session. Without this receipt the original integrity guard
  // correctly withholds every mean, even for the unaffected visible dates.
  const weekConfirmed=oneWeek&&correction
  let bars=intraday?dayBars:daily?dailyBars:oneWeek?weekBars:[dailyBars.at(-1)]
  if(revised){await revised.hold.p;bars=[...bars.filter(b=>b.time!==revised.removed),revised.append]}
  const end=intraday?verifiedAsOf:daily?'2026-11-27T00:00:00.000000Z':'2026-12-18T22:00:00.000000Z'
  ans={symbol:'NVDA',source:'alpaca',feed:'iex',adjustment:'raw',range,bars,timeframe:intraday?'1Min':oneWeek?'5Min':daily?'1Day':'1Week',
   sessionFilter:intraday||oneWeek?'regular':'provider_bar',tradingDate:DAY,coverageStatus:'provider',isPartial:false,historyIntegrityPending:false,
   historyPendingTradingDates:[],historyAffectedTradingDates:revised||weekConfirmed?[DAY]:[],historyIntegrityAt:revised||weekConfirmed?verifyAt:null,
   requestedStart:bars[0].time,requestedEnd:end,fetchedThrough:end,asOf:end}
  if(daily)ans.dailyObservedAfterNyDay=Object.fromEntries(bars.map(b=>[b.time,utc(Date.parse(b.time)+24*60*MIN)]))
 }
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify(ans))
})
await new Promise(r=>srv.listen(0,'127.0.0.1',r))
const root='http://127.0.0.1:'+srv.address().port, entry=root+'/tidal-macro/#stock?symbol=NVDA'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const close=(a,b)=>Math.abs(a-b)<1e-6
const pause=ms=>new Promise(r=>setTimeout(r,ms))
const modes=actualWindowNames
try{
 for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'390,1440').split(',').map(Number)){
  privateMode=false;requests=[];correction=null
  const mobile=width<650,height=mobile?844:960, ctx=await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,locale:'zh-CN',serviceWorkers:'block'})
  await ctx.route('**/*',r=>r.request().url().startsWith(root+'/')?r.continue():r.abort())
  let socket,seq=0,socks=0
  await ctx.routeWebSocket('**/ws/v1/quotes',ws=>{
   socket=ws;socks++;ws.onMessage(raw=>{
    const m=JSON.parse(raw)
    if(m.type==='subscribe'){
     ws.send(JSON.stringify({type:'status',stream:'live',epoch:1,seq:++seq}))
     ws.send(JSON.stringify({type:'ack',requestId:m.requestId,active:m.symbols,epoch:1,seq:++seq}))
    }
   })
  })
  const page=await ctx.newPage();page.setDefaultTimeout(6500)
  const cd=mobile?await ctx.newCDPSession(page):null
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.goto(entry);await page.getByText(/此公开页面不连接行情服务/).waitFor()
  assert.deepEqual(requests,[]);assert.equal(socks,0)
  privateMode=true;await page.reload()
  const chart=page.locator('.watch-market-chart'),svg=chart.getByRole('img'), tip=chart.getByLabel('K线数据')
  try{await svg.waitFor();await actualCandleMode(page,mobile?el=>el.tap():el=>el.click());await page.getByText('146.50 USD',{exact:true}).waitFor()}
  catch(e){console.error(JSON.stringify({errors,body:(await page.locator('body').innerText()).slice(0,850)}));throw e}
  await page.evaluate(()=>{window.panNative=[];for(const k of ['pointerdown','pointermove','pointerup','pointercancel','click','gotpointercapture','lostpointercapture'])document.addEventListener(k,e=>{
   const svg=e.target.closest?.('.watch-market-plot svg')
   if(svg)window.panNative.push([k,e.isTrusted,e.pointerType||'',e.clientX,e.clientY,e.buttons,e.timeStamp,e.pointerId,
      e.target===svg?'svg':e.target.localName])
  },true)})
  let lastTouchEnded=0
  async function act(target){
   if(!mobile)return target.click()
   // Separate a completed synthetic native swipe from the next deliberate
   // tap; compositor compatibility-click suppression is not app timing.
   await pause(Math.max(0,420-(performance.now()-lastTouchEnded)))
   await target.scrollIntoViewIfNeeded()
   // A reader returning from the lower chart can scroll the toolbar below
   // the sticky header. Only do setup scroll if that observed header owns the intended hit.
   const cover=await target.evaluate(el=>{
    const b=el.getBoundingClientRect(),hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)
    return {blocked:!!hit?.closest('.watch-market-header')&&!el.contains(hit), top:b.top,scroll:scrollY}
   })
   if(cover.blocked){
    console.log(JSON.stringify({width,periodCoveredAtOldScroll:cover}))
    await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
   }
   // End of the preceding genuine native swipe can still move the viewport.
   // Wait for the real control to hold a hittable center, then tap once.
   const point=await target.evaluate(async el=>{
    let last='',good=0,receipt=null
    for(let i=0;i<120;i++){
     await new Promise(r=>requestAnimationFrame(r))
     const b=el.getBoundingClientRect(),here=[b.x,b.y,b.width,b.height,scrollX,scrollY].join(',')
     const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)
     receipt={here,hit:hit?.outerHTML?.slice(0,160),target:el.textContent?.trim()}
     if(here===last&&(hit===el||el.contains(hit))){if(++good===6)return [b.x+b.width/2,b.y+b.height/2]}
     else good=0
     last=here
    }
    throw Error('intended mobile control never reached a stable hittable center: '+JSON.stringify(receipt))
   })
   // Use the same native contact pipeline/ID as the drag and a real held
   // contact, not Chromium's zero-duration automation tap between swipes.
   await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[opts(...point)]})
   await pause(64)
   await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
   lastTouchEnded=performance.now()
  }
  async function button(k){await chooseStockPeriod(page,k,act);await svg.waitFor();await actualCandleMode(page,act)}
  const opts=(x,y,id=1)=>({x,y,id,radiusX:2,radiusY:2,force:.7})
  // Chromium can acknowledge a touch move before React has painted it.
  // Inspect the viewport with the pointer still down, after the next paint.
  async function inspectDrag(check){
   if(!check)return
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
   await check()
  }
  async function drag(from,to,{beforeRelease,cancel=false,otherFinger=false,midTouch}={}){
   if(mobile){
    await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[opts(...from)]})
    if(otherFinger)await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[opts(...from),opts(from[0]+30,from[1]+10,2)]})
    for(let i=1;i<=8;i++){
     const x=from[0]+(to[0]-from[0])*i/8,y=from[1]+(to[1]-from[1])*i/8
     await cd.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:otherFinger?[opts(x,y),opts(x+30,y+10,2)]:[opts(x,y)]})
     if(i===4&&midTouch)await inspectDrag(midTouch)
    }
    await inspectDrag(beforeRelease)
    await cd.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]})
    lastTouchEnded=performance.now()
   }else{
    await page.mouse.move(...from);await page.mouse.down()
    await page.mouse.move(...to,{steps:9});await inspectDrag(beforeRelease);await page.mouse.up()
    await page.mouse.move(4,5) // no incidental hover before the receipt
   }
  }
  async function geometry(){
   return chart.evaluate(c=>{
    const x=e=>e.parentNode.hasAttribute('data-market-candle')?+e.getAttribute('x')+ +e.getAttribute('width')/2:+e.getAttribute('x')+ +e.getAttribute('width')/2
    const rects=s=>[...c.querySelectorAll(s)].map(e=>[e.dataset.bucketTime||e.parentNode.dataset.bucketTime||null,x(e),e.getAttribute('height')])
    const lines=[...c.querySelectorAll('[data-market-sma] path,[data-watch-volume-mean] path')].map(el=>[el.parentNode.getAttribute('data-market-sma')?'price':'shares',
      el.parentNode.getAttribute('data-market-sma')||el.parentNode.getAttribute('data-watch-volume-mean'),[...el.getAttribute('d').matchAll(/[ML]([-\d.e+]+) /g)].map(m=>+m[1])])
    return {mode:c.dataset.watchWindow||null,first:c.dataset.watchFirst||null,last:c.dataset.watchLast||null,
      candles:rects('[data-market-candle] rect'),volumes:rects('[data-market-volume]'),lines,
      count:c.querySelectorAll('[data-crosshair]').length, marker:c.querySelector('[data-picked]')?.dataset.picked}
   })
  }
  async function captureTarget(kind){
   await svg.scrollIntoViewIfNeeded()
   return svg.evaluate((s,key)=>{
    const b=s.getBoundingClientRect(), ok=(x,y)=>x>=b.left+b.width*.18&&x<=b.left+b.width*.42&&y>Math.max(b.top,0)&&y<Math.min(b.bottom,innerHeight)
    if(key==='blank'){
      for(let ux=.2;ux<=.38;ux+=.04)for(let uy=.15;uy<=.6;uy+=.055){
       const x=b.left+b.width*ux,y=b.top+b.height*uy
       if(ok(x,y)&&document.elementFromPoint(x,y)===s)return {x,y,hit:'svg',w:b.width}
      }
    }else{
      const selector={candle:'[data-market-candle] rect',volume:'[data-market-volume]',overlay:'[data-market-sma] path,[data-watch-volume-mean] path'}[key]
      for(const el of s.querySelectorAll(selector)){
       if(el.localName==='path'){
        const m=el.getScreenCTM();if(!m)continue
        const end=el.getTotalLength()
        for(let i=1;i<=164;i++){
         const pt=el.getPointAtLength(end*i/165),at=new DOMPoint(pt.x,pt.y).matrixTransform(m)
         if(ok(at.x,at.y)&&document.elementFromPoint(at.x,at.y)===el)return {x:at.x,y:at.y,hit:el.localName,w:b.width}
        }
       }else{
        const r=el.getBoundingClientRect()
        // A real moving-average stroke can run straight through the candle
        // center; find a visible part of the actual rect, not a helper target.
        for(const rx of [.5,.24,.76])for(const ry of [.2,.35,.6,.8,.5]){
         const x=r.left+r.width*rx,y=r.top+r.height*ry
         if(ok(x,y)&&document.elementFromPoint(x,y)===el)return {x,y,hit:el.localName,w:b.width}
        }
       }
      }
    }
    throw Error('no actual pointer hit for '+key)
   },kind)
  }
  async function captureMatrix(){
   const answer=[],resume=chart.getByRole('button',{name:'回到最新'})
   await button('3M')
   await page.waitForFunction(label=>document.querySelector('.watch-market-bucket')?.textContent?.startsWith(label),modes['3M'])
   // The earlier full-window test intentionally left this scope on All.
   // Restore the actual window mode using its own control; it must not be lost upon re-entering the range.
   if((await geometry()).mode==='all'){
    const windowButton=page.getByRole('button',{name:'仅显示近35根日K'})
    assert.equal(await windowButton.getAttribute('aria-pressed'),'false')
    await windowButton.focus();await page.keyboard.press('Enter')
    await page.waitForFunction(()=>document.querySelector('.watch-market-chart')?.dataset.watchWindow==='latest')
   }
   const start=await geometry()
   assert.equal(start.mode,'latest');assert.equal(start.candles.length,35)
   const pair=(before,after)=>{
    const map=new Map(before.candles.map(c=>[c[0],c[1]]))
    const moves=after.candles.filter(c=>map.has(c[0])).map(c=>c[1]-map.get(c[0]))
    assert(moves.length>8)
    return moves.reduce((sum,v)=>sum+v/moves.length,0)
   }
   for(const kind of ['blank','candle','volume','overlay']){
    if((await geometry()).mode==='history')await act(resume)
    const before=await geometry()
    const pt=await captureTarget(kind),distance=pt.w*.34,expected=640*.34
    assert.equal(before.first,start.first);assert.equal(before.last,start.last)
    let active
    const count=await page.evaluate(()=>window.panNative.length)
    await drag([pt.x,pt.y],[pt.x+distance,pt.y],{beforeRelease:async()=>{active=await geometry()}})
    const after=await geometry()
    const trace=(await page.evaluate(()=>window.panNative)).slice(count)
    const down=trace.find(e=>e[0]==='pointerdown')
    const record={kind,width,down:down?.[8],from:[before.first,before.last],to:[after.first,after.last],cssDistance:distance,
      geometricShift:pair(before,after),expectedShift:expected,trustedMoves:trace.filter(e=>e[0]==='pointermove'&&e[1]&&e[5]===1).length,
      capture:trace.filter(e=>e[0]==='lostpointercapture'||e[0]==='gotpointercapture').map(e=>[e[0],e[8],e[1]])}
    answer.push(record)
    if(att)writeFileSync(join(att,'capture-'+width+'.json'),JSON.stringify(answer,null,2)+String.fromCharCode(10))
    assert(down?.[1]&&down[8]===pt.hit,JSON.stringify(record))
    assert(record.trustedMoves>=7&&Math.abs(record.geometricShift-expected)<2,JSON.stringify(record))
    assert.deepEqual([active.first,active.last,active.count],[after.first,after.last,0])
    assert(Date.parse(after.first)<Date.parse(before.first));assert.equal(after.mode,'history')
    const countOlder=dailyBars.findIndex(x=>x.time===before.first)-dailyBars.findIndex(x=>x.time===after.first)
    assert(countOlder>=9&&countOlder<=14,JSON.stringify({record,countOlder}))
   }
   if(mobile){
    await act(resume)
    assert.equal((await geometry()).mode,'latest')
    const pt=await captureTarget('candle'),before=await geometry()
    let atLoss;const event0=await page.evaluate(()=>window.panNative.length)
    await drag([pt.x,pt.y],[pt.x+pt.w*.34,pt.y],{midTouch:async()=>{
     atLoss=await geometry()
     assert(Date.parse(atLoss.first)<Date.parse(before.first))
     const id=await page.evaluate(n=>window.panNative.slice(n).find(e=>e[0]==='pointerdown')[7],event0)
     assert.equal(await svg.evaluate((element,id)=>{
       if(!element.hasPointerCapture(id))return false
       element.releasePointerCapture(id);return true
     },id),true)
    }})
    const stopped=await geometry(),ended=(await page.evaluate(()=>window.panNative)).slice(event0)
    assert(ended.some(e=>e[0]==='lostpointercapture'&&e[8]==='svg'&&e[1]))
    assert.deepEqual(stopped.candles,atLoss.candles);assert.equal(stopped.count,0)
    const next=await captureTarget('blank')
    await drag([next.x,next.y],[next.x-next.w*.15,next.y],{cancel:true})
    const progressed=await geometry()
    assert(Date.parse(progressed.first)>Date.parse(stopped.first));assert.equal(progressed.count,0)
    assert(ended.some(e=>e[0]==='pointerup'&&e[1]))
    await act(resume);assert.equal((await geometry()).first,start.first)
    answer.push({kind:'actualSvgCaptureLossAndSubsequentTouchCancel',width,
      originalWindow:[before.first,before.last],stoppedAt:[stopped.first,stopped.last],
      trueLostEventRecognized:true,nextDragWorks:true,noSpuriousSelection:true})
   }else await act(resume)
   if(att)writeFileSync(join(att,'capture-'+width+'.json'),JSON.stringify(answer,null,2)+String.fromCharCode(10))
   console.log(JSON.stringify({width,captureTargets:answer}))
   return answer
  }
  const startBox=await svg.boundingBox()
  const initial=await geometry()
  if(old){
   if(att)await page.screenshot({path:join(att,'old-baseline-'+width+'.png')})
   await drag([startBox.x+startBox.width*.20,startBox.y+85],[startBox.x+startBox.width*.65,startBox.y+85])
   const ended=await geometry()
   assert.deepEqual(ended.candles,initial.candles);assert.deepEqual(ended.volumes,initial.volumes)
   if(mobile)assert.equal(ended.count,1)
   const red={width,candles:ended.candles.length,unchangedActualCandleAndVolumeCoordinates:true,mobileSelectedInstead:mobile?ended.count===1:null,
      native:await page.evaluate(()=>window.panNative)}
   assert(red.native.some(x=>x[0]==='pointermove'&&x[1]))
   console.log(JSON.stringify(red));if(att)writeFileSync(join(att,'old-'+width+'.json'),JSON.stringify(red,null,2)+'\n')
   await ctx.close();continue
  }
  if(onlyCapture){await captureMatrix();await ctx.close();continue}
  function aligned(g,needMeans=true){
   assert(g.candles.length>1&&g.candles.every((x,i)=>x[0]&&(!i||Date.parse(x[0])>Date.parse(g.candles[i-1][0]))))
   const x=new Map(g.candles.map(v=>[v[0],v[1]]));assert(g.volumes.every(v=>close(x.get(v[0]),v[1])))
   if(needMeans)assert.deepEqual([...new Set(g.lines.map(z=>z[0]+z[1]))].sort(),['price20','price5','shares10','shares5'])
   assert(g.lines.every(([, ,xs])=>xs.every(px=>[...x.values()].some(z=>close(z,px)))))
  }
  const snap=async tag=>{if(att)await page.screenshot({path:join(att,tag+'-'+width+'.png')})}
  assert.equal(initial.mode,'latest');assert.equal(initial.candles.length,mobile?64:120);aligned(initial)
  const baseCalls=requests.length
  let active;await svg.scrollIntoViewIfNeeded()
  async function hdrag(from,to,inspect){const b=await svg.boundingBox();return drag([b.x+b.width*from,b.y+b.height*.35],[b.x+b.width*to,b.y+b.height*.35],{beforeRelease:inspect})}
  await snap('latest')
  await hdrag(.19,.65,async()=>{
   await page.waitForFunction(()=>document.querySelector('.watch-market-chart')?.dataset.watchDragging==='true')
   active=await geometry();assert(Date.parse(active.first)<Date.parse(initial.first));assert.equal(active.count,0)
  })
  let historical=await geometry()
  assert.equal(historical.mode,'history');assert.deepEqual([historical.first,historical.last,historical.count],[active.first,active.last,0]);aligned(historical)
  assert(Date.parse(historical.last)<Date.parse(initial.last));await snap('history')
  await hdrag(.72,.56)
  let newer=await geometry()
  assert(Date.parse(newer.first)>Date.parse(historical.first)&&Date.parse(newer.last)<Date.parse(initial.last))
  assert.equal(newer.count,0)
  const resume=chart.getByRole('button',{name:'回到最新'})
  await resume.evaluate(e=>{window.panLatestNative=[];for(const k of ['pointerdown','pointerup','click'])e.addEventListener(k,ev=>window.panLatestNative.push([k,ev.isTrusted,ev.pointerType||'']),true)})
  await act(resume)
  try{await page.waitForFunction(last=>document.querySelector('.watch-market-chart')?.dataset.watchLast===last,initial.last)}
  catch(e){console.error(JSON.stringify({latestInput:await page.evaluate(()=>window.panLatestNative),view:await geometry()}));throw e}
  assert.equal(await resume.getAttribute('aria-disabled'),'true');assert.equal((await geometry()).last,initial.last)
  assert((await page.evaluate(()=>window.panLatestNative)).some(r=>r[0]==='click'&&r[1]))
  await svg.focus();await page.keyboard.press('Shift+ArrowLeft');historical=await geometry();assert.equal(historical.mode,'history')
  assert.equal(await svg.evaluate(e=>e===document.activeElement),true)
  // Exercise actual keyboard activation and keep focus on the now-aria-disabled button.
  await resume.focus();await page.keyboard.press('Enter')
  assert.equal((await geometry()).mode,'latest')
  assert.equal(await resume.evaluate(e=>e===document.activeElement),true)
  await svg.focus();await page.keyboard.press('Shift+ArrowLeft');historical=await geometry();assert.equal(historical.mode,'history')
  // No network work comes from dragging, keyboard pan or reset.
  assert.equal(requests.length,baseCalls)
  if(mobile){
   const before=await geometry(),box=await svg.boundingBox(),scroll=await page.evaluate(()=>scrollY)
   const fx=box.x+box.width*.55,fy=Math.min(height-30,box.y+box.height*.62)
   await drag([fx,fy],[fx+18,fy-142])
   await page.waitForFunction(y=>scrollY>y+55,scroll)
   assert.deepEqual((await geometry()).candles,before.candles);assert.equal((await geometry()).count,0)
   await svg.scrollIntoViewIfNeeded()
   const b2=await svg.boundingBox(),xx=b2.x+b2.width*.5,yy=b2.y+b2.height*.5
   await drag([xx,yy],[xx+4,yy+1],{cancel:true})
   assert.equal((await geometry()).count,0)
   await drag([xx,yy],[xx+46,yy],{otherFinger:true})
   assert.deepEqual((await geometry()).candles,before.candles);assert.equal((await geometry()).count,0)
   await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[opts(xx,yy)]})
   await page.waitForFunction(()=>document.querySelector('[data-picked="true"]')?.dataset.pointTime)
   await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
   assert.equal((await geometry()).count,1);assert.equal((await geometry()).first,before.first)
   await svg.focus();await page.keyboard.press('Escape')
  }
  // The chart's genuine click/tap pins a raw OHLCV value while browsing.
  historical=await geometry()
  const token=historical.candles[Math.floor(historical.candles.length/2)][0]
  const candle=svg.locator('[data-market-candle][data-bucket-time="'+token+'"] rect')
  const px=await candle.boundingBox(),pane=await svg.boundingBox(), cs=[px.x+px.width/2,pane.y+pane.height*.4]
  if(mobile)await page.touchscreen.tap(...cs);else await page.mouse.click(...cs)
  assert.equal(await tip.getAttribute('data-point-time'),token);assert.equal((await geometry()).count,1)
  const push=value=>socket.send(JSON.stringify({epoch:1,seq:++seq,...value}))
  const bar=(b)=>push({type:'bar',symbol:'NVDA',source:'alpaca',feed:'iex',session:'regular',tradingDate:DAY,bar:b})
  const appended=mk(minute+183*MIN,183), fix=dayBars.find(b=>b.time===token)
  bar(appended)
  push({type:'trade',...quote,eventTime:appended.time,receivedAt:appended.time,price:147.5})
  await page.getByText('147.50 USD',{exact:true}).waitFor()
  assert.equal((await geometry()).first,historical.first);assert.equal((await geometry()).last,historical.last)
  assert.equal(await tip.getAttribute('data-point-time'),token)
  bar({...fix,close:fix.close+.125,volume:fix.volume+55})
  await tip.getByText((fix.close+.125).toLocaleString('en-US',{maximumFractionDigits:20}),{exact:true}).waitFor()
  assert.equal(await tip.locator('dd').nth(4).textContent(),(fix.volume+55).toLocaleString('en-US'))
  assert.equal((await geometry()).last,historical.last)
  correction={removed:token,append:appended,hold:gate()}
  push({type:'history-invalidate',symbol:'NVDA',source:'alpaca',feed:'iex',sessionFilter:'regular',affectedTradingDate:DAY,historyIntegrityAt:verifyAt})
  await svg.waitFor({state:'hidden'})
  correction.hold.open();await svg.waitFor()
  await tip.getByText(/所选时间桶已暂不可用/).waitFor()
  let repaired=await geometry()
  assert.equal(repaired.mode,'history');assert.equal(repaired.first,historical.first);assert.equal(repaired.last,historical.last)
  assert.equal(repaired.count,0);assert(!repaired.candles.some(b=>b[0]===token))
  await act(resume);await page.waitForFunction(last=>document.querySelector('.watch-market-chart')?.dataset.watchLast===last,appended.time)
  assert.equal((await geometry()).mode,'latest')
  // Use a real wheel on desktop and two changing touch points on mobile.
  // Verify the price/volume scale together, including after an anchored zoom.
  await svg.focus();await page.keyboard.press('Escape')
  await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
  const prior=await geometry(),box=await svg.boundingBox(),center=box.x+box.width/2,y=box.y+box.height*.54
  const scrollBefore=await page.evaluate(()=>scrollY),networkBefore=requests.length
  if(mobile){
   const pair=d=>[opts(center-d,y),opts(center+d,y,2)]
   const start=box.width*.14
   await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:pair(start)})
   for(let step=1;step<=8;step++){
    await cd.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:pair(start*(1+step/8))})
   }
   await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
   lastTouchEnded=performance.now()
  }else{
   await page.mouse.move(center,y);await page.mouse.wheel(0,-250);await page.mouse.move(0,0)
  }
  await page.waitForFunction(n=>document.querySelectorAll('[data-market-candle]').length<n,prior.candles.length-5)
  const zoomed=await geometry()
  assert.equal(zoomed.last,prior.last);assert.equal(zoomed.mode,'latest')
  assert.equal(zoomed.count,0);aligned(zoomed)
  assert.equal(await page.evaluate(()=>scrollY),scrollBefore)
  await hdrag(.15,.7)
  const panned=await geometry();assert.equal(panned.mode,'history')
  await svg.focus();await page.keyboard.press('=')
  const tighter=await geometry();assert.equal(tighter.mode,'history');aligned(tighter)
  assert(tighter.candles.length<panned.candles.length)
  assert(Date.parse(tighter.first)>Date.parse(panned.first)&&Date.parse(tighter.last)<Date.parse(panned.last))
  await act(resume)
  const followed=await geometry()
  assert.equal(followed.last,prior.last);assert.equal(followed.mode,'latest');aligned(followed)
  assert.equal(followed.candles.length,Math.round(zoomed.candles.length/1.25))
  await act(chart.getByRole('button',{name:'缩小图表'}))
  assert((await geometry()).candles.length>followed.candles.length)
  const switchWindow=page.getByRole('button',{name:'仅显示局部图窗'})
  await act(switchWindow);assert.equal((await geometry()).mode,'all')
  await act(chart.getByRole('button',{name:'放大图表'}))
  assert.equal((await geometry()).mode,'latest');assert.equal(await switchWindow.getAttribute('aria-pressed'),'true')
  assert.equal(requests.length,networkBefore)
  const zoomReceipt={method:mobile?'pinch':'wheel',prior:prior.candles.length,zoomed:zoomed.candles.length,afterResume:followed.candles.length}
  await snap('zoomed')
  const rangeReceipts={}
  for(const k of ['1W','3M']){
   const periodControl=await nativePeriodControl(page,k,act)
   await periodControl.evaluate(el=>{window.panPeriodNative=[];for(const k of ['pointerdown','pointerup','click'])el.addEventListener(k,e=>window.panPeriodNative.push([k,e.isTrusted,e.pointerType||'',e.timeStamp,scrollY]),true)})
   await button(k)
   try{await page.waitForFunction(label=>document.querySelector('.watch-market-bucket')?.textContent?.startsWith(label),modes[k])}
   catch(e){console.error(JSON.stringify({k,trace:await page.evaluate(()=>window.panPeriodNative),active:await page.locator('.wp-primary [aria-pressed=true],.wp-more-current').first().textContent()}));throw e}
   assert((await page.evaluate(()=>window.panPeriodNative)).some(r=>r[0]==='click'&&r[1]))
   const old=await geometry();assert.equal(old.mode,'latest')
   assert.equal(old.candles.length,k==='3M'?35:mobile?64:120);aligned(old)
   await svg.scrollIntoViewIfNeeded();await hdrag(.16,.60)
   const moved=await geometry();assert.equal(moved.mode,'history');aligned(moved)
   assert(Date.parse(moved.first)<Date.parse(old.first));assert.equal(moved.count,0)
   rangeReceipts[k]={start:old.first,after:moved.first,priceAndVolumeMeansShared:true}
  }
  for(let z=0;z<5&&(await geometry()).first!==dailyBars[0].time;z++)await hdrag(.13,.87)
  const oldest=await geometry();assert.equal(oldest.first,dailyBars[0].time)
  await hdrag(.17,.71)
  assert.deepEqual((await geometry()).candles,oldest.candles)
  // Use actual keyboard activation for the non-pan mode control here.
  // The market visual suite separately checks direct mobile control taps.
  await page.getByRole('button',{name:'切换为折线'}).focus();await page.keyboard.press('Enter')
  await svg.locator('path[stroke-width="2"]').waitFor()
  const lineMode=await geometry()
  assert.deepEqual([lineMode.first,lineMode.last,lineMode.volumes],[oldest.first,oldest.last,oldest.volumes])
  await page.getByRole('button',{name:'切换为K线'}).focus();await page.keyboard.press('Enter')
  await svg.locator('[data-market-candle]').first().waitFor()
  assert.equal((await geometry()).first,oldest.first)
  await act(page.getByRole('button',{name:'仅显示近35根日K'}))
  const full=await geometry();assert.equal(full.mode,'all');assert.equal(full.candles.length,dailyBars.length)
  await hdrag(.24,.69);assert.deepEqual((await geometry()).candles,full.candles);assert.equal((await geometry()).count,0)
  assert(await chart.getByText(/已显示全部已加载/).isVisible())
  assert.equal(await chart.getByRole('button',{name:'回到最新'}).count(),0)
  const fitPeriod=await nativePeriodControl(page,'5Y',act)
  await fitPeriod.evaluate(el=>{window.panFitNative=[];for(const k of ['pointerdown','pointerup','click'])el.addEventListener(k,e=>window.panFitNative.push([k,e.isTrusted,e.pointerType||'',e.timeStamp,scrollY]),true)})
  await button('5Y')
  try{await page.waitForFunction(()=>document.querySelector('.watch-market-bucket')?.textContent?.startsWith('近 1827 天'))}
  catch(e){console.error(JSON.stringify({fitTrace:await page.evaluate(()=>window.panFitNative),active:await page.locator('.wp-primary [aria-pressed=true],.wp-more-current').first().textContent()}));throw e}
  assert((await page.evaluate(()=>window.panFitNative)).some(r=>r[0]==='click'&&r[1]))
  const one=await geometry();assert.equal(one.mode,'all');assert.equal(one.candles.length,1)
  assert(await chart.getByText(/暂无更多已加载观察点可拖动/).isVisible())
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
  assert.deepEqual(errors,[])
  const native=await page.evaluate(()=>window.panNative)
  assert(native.some(m=>m[0]==='pointerdown'&&m[1]&&(mobile?m[2]==='touch':m[2]==='mouse')))
  assert(native.some(m=>m[0]==='pointermove'&&m[1]&&m[5]===1))
  const captureReceipts=await captureMatrix()
  assert.deepEqual(errors,[])
  const result={width,realInput:mobile?'CDP touch':'native mouse',captureReceipts,zoomReceipt,panDuringMove:true,newerAndOlder:true,latestFocusRestoration:true,
   noPanNetwork:true,rawCandlesVolumeAndMeans:true,realVerticalScroll:mobile||undefined,cancelAndMultiTouch:mobile||undefined,
   longPress:mobile||undefined,liveAppendRetainedHistoricalDomain:true,correctedRawSelection:true,withdrawnNotSnapped:true,
   oldestNativeClamp:true,lineModeSameWindow:true,fullAndOneNotFake:true,rangeReceipts,publicREST:0,publicWebSocket:0,nativeEvents:native.length}
  console.log(JSON.stringify(result));if(att)writeFileSync(join(att,'candidate-'+width+'.json'),JSON.stringify({result,native},null,2)+'\n')
  await ctx.close()
 }
}finally{correction?.hold.open();await browser.close();await new Promise(r=>srv.close(r))}

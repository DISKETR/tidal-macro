// Offline Chromium: node tests/stockDragPerformance.browser.mjs
// Optional TIDAL_DRAG_HTML=... TIDAL_DRAG_DATA=... (rolling/ and export/)
// TIDAL_VISUAL_WIDTHS=390,1440. Compare timings serially on the same host.
// TIDAL_DRAG_PINCH_ONLY=1 isolates touch handoff. TIDAL_DRAG_BENCH_ONLY=1
// skips those additional page loads when measuring two builds back-to-back.
// Assert geometry and interaction, not absolute hardware-dependent timings.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {dailyRequest} from './dailyRequest.mjs'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const env=process.env,dir=env.TIDAL_DRAG_DATA
const html=env.TIDAL_DRAG_HTML?readFileSync(env.TIDAL_DRAG_HTML,'utf8'):read('public/index.html')
const seed=JSON.parse(read('content/stock-iex-start.json')).AAPL
const site='https://disketr.github.io/tidal-macro/',repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const round=n=>Math.round(n*100)/100
const quarter='2026-04',minute=60000,iso=t=>new Date(t).toISOString()
const date=n=>iso(Date.parse('2026-12-18')-n*1440*minute).slice(0,10)
const common={version:1,symbol:'AAPL'},asOf='2026-12-19T12:00:00.000000Z'
const days=(a,b)=>tradingCalendar.dates.filter(d=>d>=a&&d<=b)
function slots(day){
  return Array.from({length:tradingCalendar.short.includes(day)?42:78},(_,i)=>{
    const p=120+i%13+Number(day.slice(-2))%7
    return [5*i,p,p+3,p-2,p+1,100+i]
  })
}
function rolling(page){
  const first=date(page*7+6),last=date(page*7),sessions=[],bars=[]
  const midnight=d=>Date.parse(d+(d<'2026-11-01'?'T04:00Z':'T05:00Z'))
  for(const tradingDate of days(first,last)){
    const open=midnight(tradingDate)+570*minute,rows=slots(tradingDate)
    sessions.push({tradingDate,opensAt:iso(open),closesAt:iso(open+rows.length*5*minute)})
    for(const [offset,o,h,l,c,v] of rows)bars.push({time:iso(open+offset*minute),open:o,high:h,low:l,close:c,volume:v})
  }
  const stop=sessions.at(-1).closesAt
  const window={symbol:'AAPL',source:'alpaca',feed:'iex',adjustment:'raw',range:'1W',timeframe:'5Min',
    sessionFilter:'regular',requestedStart:iso(midnight(first)),requestedEnd:stop,fetchedThrough:stop,
    tradingDate:last,asOf,bars,coverageStatus:'provider',refreshError:null,isCached:false,isPartial:false,
    historyIntegrityPending:false,historyIntegrityAt:null,historyAffectedTradingDates:[],historyPendingTradingDates:[],
    sparse:false,postCloseReconciled:false,regularCalendar:{timeZone:'America/New_York',sessions},
    regularBarEvidence:{asOf,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}}
  return {...common,generatedAt:asOf,...(page?{page,baseDate:date(0),window}:
    {windows:{'1W':window,'1Y':null,'5Y':null,ALL:null}})}
}
function archive(id){
  const range=id===quarter?['2026-04-01','2026-06-30']:['2021-12-01','2021-12-31']
  return {...common,asOf,feed:'iex',adjustment:'raw',...(id?
    {quarter:id,days:days(...range).map(d=>[d,slots(d)])}:
    {first:'2021-12-01',last:date(0),daily:[],quarters:[quarter,'2021-10']})}
}
const files=new Map()
function fixture(folder,name,generate){
  const data=dir?readFileSync(join(dir,folder,name),'utf8'):JSON.stringify(generate())
  files.set(repo+(folder==='rolling'?'public-history-v1/':'public-chart-archive-v1/')+name,data)
  return JSON.parse(data)
}
for(let i=0;i<=12;i++)fixture('rolling','AAPL'+(i?'.w'+i:'')+'.json',()=>rolling(i))
const manifest=fixture('export','AAPL.json',()=>archive())
for(const id of new Set([manifest.quarters.at(-1),quarter]))fixture('export','AAPL.'+id+'.json',()=>archive(id))

const browser=await chromium.launch({executablePath:env.CHROMIUM_PATH||env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
const errors=[]
console.log(JSON.stringify({html:createHash('sha256').update(html).digest('hex').slice(0,12),
  data:dir?'sample':'synthetic',chromium:browser.version()}))
try{
  for(const width of (env.TIDAL_VISUAL_WIDTHS||'390,1440,320').split(',').map(Number)){
    const mobile=width<650,normal=mobile?40:96,requests=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
    let gate
    await ctx.route('**/*',async route=>{
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),u=new URL(req.url()),name=u.pathname.split('/').at(-1),url=u.origin+u.pathname
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        const quote=url===repo+'public-iex-v1/AAPL.json'
        if((quote||files.has(url))&&(url.includes('/public-chart-archive-v1/')?!u.search:/^\?v=\d+$/.test(u.search))){
          const h=await req.allHeaders()
          if(h.referer||h.authorization||h.cookie)errors.push('Unexpected feed metadata')
          if(!quote)requests.push(name)
          if(gate?.name===name)await gate.promise
          return route.fulfill({contentType:'text/plain',headers:{'access-control-allow-origin':'*'},
            body:quote?JSON.stringify(seed):files.get(url)})
        }
      }
      errors.push('Blocked '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{errors.push('WebSocket');ws.close()})
    const p=await ctx.newPage(),cdp=await ctx.newCDPSession(p)
    p.setDefaultTimeout(7500)
    p.on('pageerror',e=>errors.push(e.message))
    // Pin only the fixture's wall clock. Never install a simulated RAF,
    // performance timer or scheduler in a frame measurement.
    await p.addInitScript(()=>{
      const ms=Date.parse('2026-12-19T16:00:00Z')
      window.Date=class extends Date{
        constructor(...args){super(...(args.length?args:[ms]))}
        static now(){return ms}
      }
    })
    await cdp.send('Performance.enable')
    const panel=p.locator('.iex-public-detail'),chart=panel.locator('[data-watch-window]')
    const svg=chart.locator('.watch-market-plot > svg[role="img"]')
    const action=name=>panel.getByRole('button',{name,exact:true})
    const settle=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    // Geometry checks wait for the pointer event, queued pan and React commit.
    // The timed pass below has no such waits between input samples.
    const settledMove=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>
      requestAnimationFrame(()=>requestAnimationFrame(()=>done())))))
    async function press(control){
      await control.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      if(mobile)await control.tap()
      else{await control.click();await p.mouse.move(0,0)}
      await settle()
    }
    async function center(stamp){
      return svg.evaluate((el,stamp)=>{
        const bars=el.querySelectorAll('[data-market-candle]')
        const bar=stamp?el.querySelector('[data-market-candle][data-bucket-time="'+stamp+'"]'):bars[Math.floor(bars.length/2)]
        if(!bar)return null
        const time=bar.dataset.bucketTime
        const mid=b=>{const r=b.getBoundingClientRect();return r.x+r.width/2}
        return {time,x:mid(bar.querySelector('rect')),vol:mid(el.querySelector('[data-market-volume][data-bucket-time="'+time+'"]'))}
      },stamp)
    }
    async function position(){
      await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await settle()
      const r=await svg.boundingBox()
      const x=Math.round(r.x+r.width*.26),y=Math.round(r.y+r.height*.43)
      function move(type,dx=0){
        if(mobile)return cdp.send('Input.dispatchTouchEvent',{
          type:'touch'+type,touchPoints:type==='End'?[]:[{x:x+dx,y,id:1}]})
        return cdp.send('Input.dispatchMouseEvent',{type:({Start:'mousePressed',End:'mouseReleased',Move:'mouseMoved'})[type],
          x:x+dx,y,button:'left',buttons:type==='End'?0:1,clickCount:type==='Move'?0:1})
      }
      return {r,move}
    }
    const capacity=async()=>Number(await chart.getAttribute('data-watch-capacity'))
    async function latest(){
      if(await chart.getAttribute('data-watch-window')==='history')
        await press(chart.getByRole('button',{name:/回到最新|本季末|本季度末/}))
      assert.equal(await chart.getAttribute('data-watch-window'),'latest')
    }
    async function zoomFive(){
      for(let i=0;i<17&&await capacity()>5;i++)await press(action('放大图表'))
      assert.equal(await capacity(),5)
    }
    async function track(label){
      const {move,r}=await position(),initial=await center(),steps=[]
      const count=requests.length
      await move('Start')
      for(const dx of [10,12,14,16,18,20,18,16,14,12]){
        await move('Move',dx)
        await settledMove()
        const mark=await center(initial.time)
        assert(mark,'The tracked candle disappeared')
        steps.push({dx,price:round(mark.x-initial.x),volume:round(mark.vol-initial.vol)})
      }
      await move('End',12)
      await settle()
      const last=await center(initial.time)
      const drift=Math.max(...steps.map(s=>Math.abs(s.price-s.dx)))
      const split=Math.max(...steps.map(s=>Math.abs(s.price-s.volume)))
      const release=round(last.x-initial.x-steps.at(-1).price)
      if(drift>2||split>1||Math.abs(release)>1)errors.push({width,label,drift,split,release,steps})
      assert.equal(await chart.locator('[data-candle-info]').count(),0)
      const y=r.y+r.height*.42
      if(mobile)await p.touchscreen.tap(last.x,y)
      else await p.mouse.click(last.x,y)
      await settle()
      assert.equal(await chart.locator('[data-candle-info]').getAttribute('data-bucket-time'),initial.time)
      await svg.press('Escape')
      await settle()
      assert.equal(requests.length,count)
      await latest()
      return {trackingError:round(drift),split:round(split),release,at10:steps[0].price,at20:steps[5].price}
    }
    async function timing(){
      const {move,r}=await position(),before=await center(),count=requests.length
      const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
      const start=await metrics()
      await svg.evaluate(el=>{
        const frames=[],tasks=[]
        const obs=new PerformanceObserver(list=>tasks.push(...list.getEntries().map(e=>e.duration)))
        obs.observe({type:'longtask'})
        let id,moves=0
        const pointer=()=>moves++
        el.addEventListener('pointermove',pointer)
        function sample(t){
          const candle=el.querySelector('[data-market-candle]')
          // Include group translation as well as rect x. Both describe
          // motion without forcing style/layout during the sampled frame.
          frames.push([t,candle?.dataset.bucketTime,candle?.querySelector('rect').getAttribute('x'),
            candle?.closest('g[transform]')?.getAttribute('transform')])
          id=requestAnimationFrame(sample)
        }
        id=requestAnimationFrame(sample)
        window.stopMeasurement=()=>{
          cancelAnimationFrame(id)
          el.removeEventListener('pointermove',pointer)
          obs.disconnect()
          return {frames,tasks,moves}
        }
      })
      await move('Start')
      // Fixed-rate CDP stream. Awaiting each dispatch separately throttles
      // touch input and would hide a busy main thread on slower builds.
      const startTime=performance.now(),pending=[]
      const distance=Math.floor(r.width*.32),n=54
      for(let i=1;i<=n;i++){
        const wait=startTime+i*1000/60-performance.now()
        if(wait>0)await new Promise(done=>setTimeout(done,wait))
        pending.push(move('Move',Math.round(10+(distance-10)*i/n)))
      }
      await Promise.all(pending)
      await move('End',distance)
      await settle()
      const {frames,tasks,moves}=await p.evaluate(()=>window.stopMeasurement())
      const end=await metrics()
      const dt=frames.slice(1).map(([t],i)=>t-frames[i][0]).sort((a,b)=>a-b)
      const changed=frames.filter(([,time,x,group],i)=>i&&
        (time!==frames[i-1][1]||x!==frames[i-1][2]||group!==frames[i-1][3])).length
      const pct=q=>round(dt[Math.ceil(q*dt.length)-1])
      const after=await center(before.time)
      const landing=after?round(after.x-before.x-distance):null
      assert(moves>1&&changed>0)
      assert.equal(await chart.locator('[data-candle-info]').count(),0)
      assert.equal(requests.length,count)
      await latest()
      const ms=key=>round(1000*(end[key]-start[key]))
      return {moves,frames:dt.length,changed,p50:pct(.5),p95:pct(.95),max:pct(1),over25:dt.filter(t=>t>25).length,
        longTasks:tasks.length,scriptMs:ms('ScriptDuration'),layoutMs:ms('LayoutDuration'),landing}
    }
    async function hourly(mode='1Hour'){
      await p.goto(site+'#market-stock?symbol=AAPL',{timeout:25000})
      await p.locator('[data-iex-symbol="AAPL"][data-iex-state="synced"]').waitFor()
      await press(panel.locator('button[data-grain="'+mode+'"]'))
      const page=mode==='4Hour'?(mobile?4:9):(mobile?1:2)
      await p.locator('[data-history-pages="'+page+'"][data-page-state="idle"]').waitFor()
      await settle()
      assert.equal(await capacity(),normal)
    }
    async function pinch(mode,keep,fit=false,long=false){
      await p.goto('about:blank')
      await hourly(mode)
      const {r,move}=await position(),count=requests.length
      const pages=Number(await panel.getAttribute('data-history-pages'))
      const total=Number(await panel.getAttribute('data-iex-bars'))
      const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints})
      const point=(id,span,dx=0)=>({id,y:Math.round(r.y+r.height*.43),
        x:Math.round(r.x+r.width*(.5+(id===1?-1:1)*span))+dx})
      await svg.evaluate(el=>{
        window.ends=[]
        el.addEventListener('touchend',e=>window.ends.push([...e.touches].map(p=>p.identifier)))
      })
      const from=fit?.24:.12,to=fit?.09:.24
      await touch('touchStart',point(1,from),point(2,from))
      for(let i=1;i<=6;i++){
        const span=from+(to-from)*i/6
        await touch('touchMove',point(1,span),point(2,span))
      }
      await settle()
      const stamp=long?await svg.evaluate(el=>el.querySelector('[data-market-candle]').dataset.bucketTime):null
      const initial=await center(stamp),size=await capacity()
      if(fit){
        assert.equal(size,total)
        assert.equal(await chart.getAttribute('data-watch-window'),'all')
      }else assert(size<normal&&size>5)
      // A non-empty CDP touchEnd lists the lifted contact only. Verify
      // Chromium's observed touches to distinguish this from a fresh drag.
      if(keep)await touch('touchEnd',point(3-keep,to))
      else{
        await touch('touchEnd')
        await touch('touchStart',point(1,to))
      }
      const path=[],volume=[]
      const steps=long?[12,36,60,90,120,150,180]:[12,24,36]
      for(const dx of steps){
        await touch('touchMove',point(keep||1,to,dx))
        await settledMove()
        const marker=await center(initial.time)
        assert(marker)
        path.push(round(marker.x-initial.x))
        volume.push(round(marker.vol-initial.vol))
      }
      await touch('touchEnd')
      if(long){
        await p.waitForFunction(pages=>Number(document.querySelector('[data-history-pages][data-page-state="idle"]')?.dataset.historyPages)>pages,pages)
        const added=Number(await panel.getAttribute('data-iex-bars'))-total
        const need=Math.ceil(steps.at(-1)*size/r.width)
        assert(added>=need&&added<need+(mode==='4Hour'?10:35))
      }else if(fit)await p.locator('[data-history-pages="'+(pages+1)+'"][data-page-state="idle"]').waitFor()
      await settle()
      const ends=await p.evaluate(()=>window.ends)
      if(keep)assert.deepEqual(ends,[[keep],[]])
      else assert.deepEqual(ends.at(-1),[])
      const after=await center(initial.time),release=round(after.x-initial.x-path.at(-1))
      assert(Math.abs(after.vol-after.x)<1)
      assert.equal(await chart.locator('[data-candle-info]').count(),0)
      assert.equal(await capacity(),size)
      if(fit){
        const fetched=requests.slice(requests.lastIndexOf('AAPL.json')+1)
        const loaded=Number(await panel.getAttribute('data-history-pages'))
        assert(fetched.length===loaded||fetched.length===loaded+1)
        assert.deepEqual(fetched,Array.from({length:fetched.length},(_,i)=>'AAPL.w'+(i+1)+'.json'))
        await settledMove()
        assert(Math.abs((await center(initial.time)).x-after.x)<1,'The same pan was applied twice')
      }
      await move('Start')
      await move('Move',16)
      await move('End',16)
      await settle()
      const recovery=round((await center(initial.time)).x-after.x)
      const result={width,mode,keep,size,fit,path,volume,release,recovery}
      console.log(JSON.stringify(result))
      if(path.some((x,i)=>Math.abs(x-steps[i])>2||Math.abs(x-volume[i])>1)||
         Math.abs(release)>1||Math.abs(recovery-16)>2)errors.push(result)
      if(!fit)assert.equal(requests.length,count)
    }
    async function repeated(mode,distance){
      // Hold the lookahead through two releases, then return it while the
      // third contact is still down. Reconstruct the old origin in slots,
      // even when all of the original bars have moved out of the plot.
      await p.goto('about:blank')
      gate={name:mode==='4Hour'?'AAPL.w5.json':'AAPL.w2.json',...Promise.withResolvers()}
      try{
        await hourly(mode)
        await press(action('全图'))
        const {move}=await position()
        const trace=await svg.evaluateHandle(el=>{
          const root=el.closest('[data-iex-bars]'),total=Number(root.dataset.iexBars)
          const pitch=el.getBoundingClientRect().width/total
          const middle=selector=>{
            const r=el.querySelector(selector)?.getBoundingClientRect()
            return r?r.left+r.width/2:NaN
          }
          const samples=[],start=middle('[data-market-candle]')
          let raf
          function read(){
            const first=Number(root.querySelector('[data-visible-first]').dataset.visibleFirst)
            const origin=start-(Number(root.dataset.iexBars)-total-first+1)*pitch
            samples.push([performance.now(),middle('[data-market-candle]')-origin,middle('[data-market-volume]')-origin])
            raf=requestAnimationFrame(read)
          }
          read()
          return ()=>{cancelAnimationFrame(raf);return samples}
        })
        for(let i=0;i<3;i++){
          await move('Start')
          for(let dx=9;dx<=distance;dx+=9){
            await move('Move',dx)
            if(i===2&&dx===36)gate.resolve()
          }
          await move('End',distance)
          await settle()
          if(i<2)assert.equal(await panel.getAttribute('data-page-state'),'loading')
        }
        await p.locator('[data-page-state="idle"],[data-page-state="end"]').waitFor()
        await settledMove()
        const samples=await trace.evaluate(stop=>stop())
        await trace.dispose()
        const landing=round(samples.at(-1)[1])
        const worst=round(Math.min(...samples.slice(1).map((s,i)=>s[1]-samples[i][1])))
        const maxMs=round(Math.max(...samples.slice(1).map((s,i)=>s[0]-samples[i][0])))
        console.log(JSON.stringify({width,mode,repeated:3,distance,landing,worst,maxMs}))
        assert(samples.every(([,x,v])=>Number.isFinite(x)&&Math.abs(v-x)<1))
        assert(worst>=-1&&Math.abs(landing-3*distance)<1)
        assert.equal(requests.slice(requests.lastIndexOf('AAPL.json')).filter(name=>name===gate.name).length,1)
      }finally{gate.resolve();gate=null}
    }
    async function cancelled(mode){
      await p.goto('about:blank')
      gate={name:mode==='4Hour'?'AAPL.w5.json':'AAPL.w2.json',...Promise.withResolvers()}
      try{
        await hourly(mode)
        await press(action('全图'))
        const {move}=await position()
        const initial=await center(await chart.getAttribute('data-watch-first'))
        async function check(distance,state){
          await settledMove()
          const mark=await center(initial.time)
          assert(Math.abs(mark.x-initial.x-distance)<1&&Math.abs(mark.vol-mark.x)<1)
          assert.equal(await panel.getAttribute('data-page-state'),state)
        }
        async function swipe(cancel){
          await move('Start')
          for(let dx=12;dx<=180;dx+=12)await move('Move',dx)
          if(cancel)await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]})
          else await move('End',180)
        }
        await swipe(true)
        await check(0,'idle')
        await swipe(false)
        await check(180,'loading')
        await swipe(true)
        await check(180,'loading')
        await move('Start')
        await move('End')
        await check(180,'loading')
        gate.resolve()
        await p.locator('[data-page-state="idle"]').waitFor()
        await check(180,'idle')
        console.log(JSON.stringify({width,mode,cancelled:true,tap:true,landing:180}))
      }finally{gate.resolve();gate=null}
    }
    async function edge(size){
      await press(chart.locator('[data-watch-oldest]'))
      const {move}=await position(),initial=await center()
      const page=Number(await panel.getAttribute('data-history-pages'))+1
      await move('Start')
      await move('Move',12)
      await move('End',12)
      await p.locator('[data-history-pages="'+page+'"][data-page-state="idle"]').waitFor()
      await settle()
      const last=await center(initial.time)
      // A newer build can already have this week in its one-page cache.
      const files=requests.slice(requests.lastIndexOf('AAPL.json')+1)
      assert(files.length===page||files.length===page+1)
      assert.deepEqual(files,Array.from({length:files.length},(_,i)=>'AAPL.w'+(i+1)+'.json'))
      assert.equal(await capacity(),size)
      const delta=round(last.x-initial.x)
      if(Math.abs(delta-12)>2)errors.push({width,size,edge:delta})
      console.log(JSON.stringify({width,size,edge:delta,expected:12}))
      await latest()
    }
    async function run(kind){
      await latest()
      const total=Number(await panel.getAttribute('data-iex-bars'))
      assert(total>400)
      for(const size of [normal,5]){
        if(size===5)await zoomFive()
        assert.equal(await capacity(),size)
        const trace=await track(kind+' '+size)
        const perf=await timing()
        if(perf.landing==null||Math.abs(perf.landing)>2)errors.push({width,kind,size,landing:perf.landing})
        console.log(JSON.stringify({width,kind,total,size,...trace,...perf}))
      }
    }
    try{
      if(mobile&&env.TIDAL_DRAG_BENCH_ONLY!=='1'){
        for(const mode of ['1Hour','4Hour']){
          for(const keep of [1,2,0])await pinch(mode,keep)
          for(const keep of [1,2])await pinch(mode,keep,true)
          if(width===390){
            await cancelled(mode)
            await repeated(mode,72)
            await repeated(mode,180)
            await pinch(mode,1,true,true)
          }
        }
      }
      if(env.TIDAL_DRAG_PINCH_ONLY==='1')continue
      await p.goto('about:blank')
      await hourly()
      await edge(normal)
      await zoomFive()
      await edge(5)
      await p.goto('about:blank')
      await hourly()
      for(let page=(mobile?2:3);page<=12;page++){
        await press(panel.locator('button[data-load-older]'))
        await p.locator('[data-history-pages="'+page+'"]').waitFor()
      }
      await run('w12')
      await p.goto('about:blank')
      await hourly()
      await press(panel.locator('button[data-load-archive]'))
      const picker=panel.getByLabel('跳转季度')
      await picker.selectOption(quarter)
      await p.locator('[data-archive-window="'+quarter+'"][data-archive-state="idle"]').waitFor()
      await settle()
      await run(quarter)
    }catch(error){
      console.error({width,requests,errors,info:await panel.evaluate(el=>({...el.dataset}),undefined,{timeout:400}).catch(()=>null)})
      throw error
    }finally{await ctx.close()}
  }
}finally{await browser.close()}
assert.deepEqual(errors,[])

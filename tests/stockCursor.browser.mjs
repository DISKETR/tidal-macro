import {sessionRequest,chooseRegular} from './sessionRequest.mjs'
import {dailyRequest} from './dailyRequest.mjs'
// Drive the generated public chart with actual Chromium input. All responses
// are local, including a synthetic week with long gaps between IEX sessions.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seeds=JSON.parse(read('content/stock-iex-start.json')),seed=seeds.NVDA
const site='https://disketr.github.io/tidal-macro/'
const repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const bars=seed.history.bars,minute=60000
assert(bars.every((b,i)=>!i||Date.parse(b.time)-Date.parse(bars[i-1].time)===minute))
const byTime=new Map(bars.map(b=>[Date.parse(b.time),b]))
function tradingWeek(){
  const symbol='AAPL',sessions=[],bars=[]
  const stamp=t=>new Date(t).toISOString().replace('.000Z','.000000Z')
  for(let d=14;d<=18;d++){
    const tradingDate='2026-12-'+d,open=Date.parse(tradingDate+'T14:30:00Z')
    sessions.push({tradingDate,opensAt:stamp(open),closesAt:stamp(open+390*minute)})
    for(let i=0;i<78;i++){
      const price=200+bars.length/10
      bars.push({time:stamp(open+i*5*minute),open:price,high:price+2,low:price-1,close:price+1,volume:1000+i})
    }
  }
  const end=sessions.at(-1).closesAt,asOf='2026-12-18T21:30:00.000000Z'
  const week={symbol,range:'1W',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'5Min',sessionFilter:'regular',
    requestedStart:'2026-12-12T05:00:00.000000Z',requestedEnd:end,fetchedThrough:end,asOf,tradingDate:'2026-12-18',
    coverageStatus:'provider',refreshError:null,isCached:false,isPartial:false,historyIntegrityPending:false,
    historyIntegrityAt:null,historyAffectedTradingDates:[],historyPendingTradingDates:[],sparse:false,
    postCloseReconciled:false,bars,regularCalendar:{timeZone:'America/New_York',sessions},
    regularBarEvidence:{asOf,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}}
  return {version:1,symbol,generatedAt:asOf,windows:{'1W':week,'1Y':null,'5Y':null,ALL:null}}
}
const week=tradingWeek()
const responses=new Map([[repo+'public-iex-v1/NVDA.json',seed],[repo+'public-iex-v1/AAPL.json',seeds.AAPL],
  [repo+'public-history-v1/AAPL.json',week]])
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,blocked=[],errors=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN'})
    await ctx.route('**/*',async route=>{
      if(await sessionRequest(route,['NVDA', 'AAPL'],['AAPL']))return route.abort('failed')
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),u=new URL(req.url()),url=u.origin+u.pathname,name=u.pathname.split('/').at(-1)
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        if(responses.has(url)&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected feed metadata')
          return route.fulfill({contentType:'text/plain; charset=utf-8',headers:{'access-control-allow-origin':'*'},
            body:JSON.stringify(responses.get(url))})
        }
      }
      blocked.push(req.method()+' '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage(),cdp=mobile?await ctx.newCDPSession(p):null
    p.setDefaultTimeout(5000)
    p.on('pageerror',e=>errors.push(e.message))
    const panel=p.locator('.iex-public-detail[data-iex-symbol="NVDA"][data-iex-mode="intraday"]')
    const chart=p.locator('.iex-public-detail .watch-market-chart[data-watch-renderer="candles"]')
    const svg=chart.locator('.watch-market-plot > svg[role="img"]')
    const clear=panel.getByRole('button',{name:'清除选点',exact:true})
    const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints})
    const paint=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    const view=()=>chart.evaluate(el=>({
      first:el.dataset.watchFirst,last:el.dataset.watchLast,mode:el.dataset.watchWindow,
      points:[...el.querySelectorAll('[data-market-candle]')].map(g=>{
        const line=g.querySelector('line').getBoundingClientRect()
        return {time:Date.parse(g.dataset.bucketTime),x:line.x}
      })
    }))
    async function center(){
      await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await paint()
      return svg.boundingBox()
    }
    async function cursor(point,original){
      await paint()
      const result=await chart.evaluate(el=>{
        const selected=el.querySelector('[data-picked="true"]')
        const cross=el.querySelector('[data-crosshair]')
        return {time:Date.parse(selected?.dataset.pointTime),
          values:[...selected?.querySelectorAll('dd')??[]].map(d=>Number(d.innerText.replaceAll(',',''))),
          close:Number(el.querySelector('.watch-market-price-chip')?.innerText),
          lines:[...cross?.querySelectorAll('line')??[]].map(l=>l.getBoundingClientRect().toJSON())}
      })
      const bar=byTime.get(point.time)
      assert.equal(result.time,point.time,'Crosshair should select '+bar.time)
      assert.deepEqual(result.values,[bar.open,bar.high,bar.low,bar.close,bar.volume])
      assert.equal(result.close,bar.close)
      assert.equal(result.lines.length,2)
      const [v,h]=result.lines
      assert(Math.abs(v.x-point.x)<=1&&v.height>0&&v.width===0&&h.width>0&&h.height===0)
      assert(h.x<=v.x&&v.x<=h.right&&v.y<=h.y&&h.y<=v.bottom)
      assert.deepEqual(await view(),original,'Holding the crosshair must not pan the candles')
    }
    async function trace(){
      const box=await center(),before=await view()
      // Use actual candle centres, avoiding a copy of the chart's x-axis math.
      // Move in both directions while keeping the same finger on the screen.
      const path=[.16,.23,.31,.39,.47,.56,.64,.72,.83,.66,.54]
        .map(f=>before.points[Math.round(f*(before.points.length-1))])
      assert.equal(new Set(path.map(t=>t.time)).size,11)
      const finger=point=>({id:1,x:point.x,y:box.y+box.height*.42})
      await touch('touchStart',finger(path[0]))
      await p.waitForTimeout(550)
      await clear.waitFor()
      await cursor(path[0],before)
      for(const point of path.slice(1)){
        await touch('touchMove',finger(point))
        await cursor(point,before)
      }
      await touch('touchEnd')
      await cursor(path.at(-1),before)
      await clear.tap()
      await chart.locator('[data-picked="false"]').waitFor()
      assert.equal(await chart.locator('[data-crosshair]').count(),0)
      assert.equal(await clear.count(),0)
      assert.deepEqual(await view(),before)
      return path.length-1
    }
    async function zoom(method){
      const box=await center(),before=await view()
      assert.equal(before.mode,'latest')
      const x=box.x+box.width/2,y=box.y+box.height*.42
      const nearest=points=>points.reduce((a,b)=>Math.abs(a.x-x)<=Math.abs(b.x-x)?a:b)
      const original=nearest(before.points)
      if(method==='pinch'){
        const pair=r=>[-1,1].map((sign,j)=>({id:j+1,x:x+sign*r*box.width,y}))
        await touch('touchStart',...pair(.12))
        for(let i=1;i<=6;i++)await touch('touchMove',...pair(.12+.02*i))
        await touch('touchEnd')
      }else{
        await p.mouse.move(x,y)
        await p.mouse.wheel(0,-200)
      }
      await p.waitForFunction(n=>document.querySelectorAll('.watch-market-chart [data-market-candle]').length<n,
        before.points.length)
      await paint()
      const after=await view(),current=nearest(after.points)
      const drift=Math.abs(current.time-original.time)/minute
      assert(after.points.length>5&&after.points.length<before.points.length)
      assert(drift<=1,JSON.stringify({width,method,original,current,drift}))
      assert.equal(await p.evaluate(()=>visualViewport.scale),1)
      return {method,before:before.points.length,after:after.points.length,drift}
    }
    async function weekZoom(){
      await p.goto(site+'#market-stock?symbol=AAPL')
      const detail=p.locator('.iex-public-detail[data-iex-symbol="AAPL"][data-iex-state="synced"]')
      await detail.waitFor()
      async function press(button){
        await button.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
        if(mobile)await button.tap()
        else await button.click()
        await paint()
      }
      if(mobile)await press(detail.locator('[data-more-periods]'))
      await press(detail.locator('[data-grain="5Min"]:visible'))
      await press(detail.locator('[data-lookback="1W"]'))
      const times=week.windows['1W'].bars.map(b=>Date.parse(b.time))
      await detail.locator('[data-market-candle]').nth(times.length-1).waitFor()
      const drifts=[]
      // Full view uses elapsed time, local views compress overnight gaps.
      // Test both sides of the plot, starting from full view each time.
      for(const target of ['2026-12-14T20:00:00Z','2026-12-17T18:20:00Z']){
        await press(detail.locator('.desk-window').getByRole('button',{name:'全图',exact:true}))
        const box=await center(),before=await view()
        assert.equal(before.mode,'all')
        assert.deepEqual(before.points.map(b=>b.time),times)
        const index=times.indexOf(Date.parse(target))
        assert(index>=0)
        const {x}=before.points[index],y=box.y+box.height*.4
        if(mobile){
          const pair=r=>[-1,1].map((sign,i)=>({id:i+1,x:x+sign*r*box.width,y}))
          await touch('touchStart',...pair(.032))
          for(let i=1;i<=5;i++)await touch('touchMove',...pair(.032+i*.006))
          await touch('touchEnd')
        }else{
          await p.mouse.move(x,y)
          await p.mouse.wheel(0,-234)
        }
        await p.waitForFunction(()=>document.querySelector('.watch-market-chart')?.dataset.watchWindow!=='all')
        await paint()
        const after=await view()
        assert(after.points.length>5&&after.points.length<times.length)
        const nearest=after.points.reduce((a,b)=>Math.abs(a.x-x)<=Math.abs(b.x-x)?a:b)
        const actual=times.indexOf(nearest.time),drift=actual-index
        assert(actual>=0&&Math.abs(drift)<=1,JSON.stringify({width,target,drift,nearest:new Date(nearest.time)}))
        assert.equal(await p.evaluate(()=>visualViewport.scale),1)
        drifts.push(drift)
      }
      return {method:mobile?'pinch':'wheel',range:'1W',drifts}
    }
    try{
      await p.goto(site+'#market-stock?symbol=NVDA')
      await panel.locator('.watch-market-chart').waitFor()
      await p.locator('[data-iex-symbol="NVDA"][data-iex-state="synced"]').waitFor()
      await chooseRegular(p,mobile)
      assert.equal(await chart.getAttribute('data-watch-interval'),'intraday')
      const moves=mobile?await trace():0
      const results=[await zoom(mobile?'pinch':'wheel')]
      if(mobile){
        // A first wheel event should also anchor the minute on narrow screens.
        await p.reload()
        await p.locator('[data-iex-symbol="NVDA"][data-iex-state="synced"]').waitFor()
        await chooseRegular(p,mobile)
        results.push(await zoom('wheel'))
      }
      results.push(await weekZoom())
      assert.deepEqual(blocked,[])
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,moves,results}))
    }catch(error){
      console.error({width,blocked,errors,view:await chart.evaluate(el=>({...el.dataset}),undefined,{timeout:500}).catch(()=>null)})
      throw error
    }finally{await ctx.close()}
  }
}finally{await browser.close()}

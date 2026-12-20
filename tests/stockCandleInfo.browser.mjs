import {dailyRequest} from './dailyRequest.mjs'
// Chromium release-host simulation. Verify prices, quantities and geometry
// independently of the chart code bundled into public/index.html.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json')).TSLA
const site='https://disketr.github.io/tidal-macro/'
const repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const quote=repo+'public-iex-v1/TSLA.json',archive=repo+'public-history-v1/TSLA.json'
const minute=60000,stamp=t=>new Date(t).toISOString().replace('.000Z','.000000Z')
const exchangeHour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'})
function midnight(date){
  const t=Date.parse(date+'T05:00:00Z')
  return stamp(t-Number(exchangeHour.format(t))*60*minute)
}
const asOf='2026-12-19T10:53:00.000000Z'
const common={symbol:'TSLA',source:'alpaca',feed:'iex',adjustment:'raw',asOf,coverageStatus:'provider',
  refreshError:null,isCached:false,isPartial:false,historyIntegrityPending:false,historyIntegrityAt:null,
  historyAffectedTradingDates:[],historyPendingTradingDates:[],sparse:false,postCloseReconciled:false}
const daily=tradingCalendar.dates.filter(date=>date>='2025-12-18'&&date<='2026-12-18').map((date,i)=>{
  const open=385+i%17,change=i%2?5:-3
  return {time:midnight(date),open,high:open+7,low:open-4,close:open+change,volume:6200+i}
})
const sessions=[],bars=[]
for(let d=0;d<5;d++){
  const start=Date.UTC(2026,11,14+d,14,30)
  sessions.push({tradingDate:stamp(start).slice(0,10),opensAt:stamp(start),closesAt:stamp(start+390*minute)})
  for(let i=0;i<78;i++){
    const open=380+d*4+Math.floor(i/12),change=i<48?4:-5
    bars.push({time:stamp(start+i*5*minute),open,high:open+6,low:open-7,close:open+change,volume:1000+bars.length})
  }
}
const end=sessions.at(-1).closesAt
const history={version:1,symbol:'TSLA',generatedAt:'2026-12-19T10:54:00.000000Z',windows:{
  '1W':{...common,range:'1W',timeframe:'5Min',sessionFilter:'regular',tradingDate:'2026-12-18',
    requestedStart:midnight('2026-12-12'),requestedEnd:end,fetchedThrough:end,bars,
    regularCalendar:{timeZone:'America/New_York',sessions},
    regularBarEvidence:{asOf,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}},
  '1Y':{...common,range:'1Y',timeframe:'1Day',sessionFilter:'provider_bar',tradingDate:null,
    requestedStart:midnight('2025-12-18'),requestedEnd:asOf,fetchedThrough:asOf,bars:daily,
    dailyObservedAfterNyDay:Object.fromEntries(daily.map(b=>[b.time,asOf]))},'5Y':null,ALL:null}}

function aggregate(size){
  const result=[]
  for(let day=0;day<bars.length;day+=78){
    for(let i=day;i<day+78;i+=size){
      const group=bars.slice(i,Math.min(i+size,day+78))
      result.push({time:group[0].time,open:group[0].open,close:group.at(-1).close,
        high:Math.max(...group.map(b=>b.high)),low:Math.min(...group.map(b=>b.low)),
        volume:group.reduce((total,b)=>total+b.volume,0)})
    }
  }
  return result
}
const expected={'15Min':aggregate(3),'1Hour':aggregate(12),'4Hour':aggregate(48),'1Day':daily}

function verifyValues(fields,row,mode){
  // Hourly samples are all in December, five hours behind UTC.
  const time=row.time.slice(0,10)+(mode==='1Day'?'':' '+stamp(Date.parse(row.time)-5*60*minute).slice(11,16))
  const change=row.close-row.open
  const sign=change>0?'+':''
  assert.deepEqual(fields,{time,open:row.open.toFixed(2),high:row.high.toFixed(2),low:row.low.toFixed(2),
    close:row.close.toFixed(2),change:sign+change.toFixed(2),percent:sign+(change/row.open*100).toFixed(2)+'%',
    amplitude:((row.high-row.low)/row.open*100).toFixed(2)+'%',volume:row.volume.toLocaleString('en-US')+' 股',amount:'—'})
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,errors=[],blocked=[],requests=[],ratios={},failedExtensions=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN',timezoneId:mobile?'Asia/Shanghai':'UTC'})
    await ctx.route('**/*',async route=>{
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),u=new URL(req.url()),url=u.origin+u.pathname,name=u.pathname.split('/').at(-1)
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        // The current IEX quote may need today's earlier session. An
        // unavailable reference must not disrupt the main quote or chart.
        if(!req.postData()&&['regular','pre'].includes(seed.quote?.session)&&
          u.origin+u.pathname==='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-sessions-v1/TSLA.json'&&
          /^\?v=\d+$/.test(u.search)&&new URL(req.frame().url()).hash==='#market-stock?symbol=TSLA'){
          const h=await req.allHeaders()
          if(h.cookie||h.authorization||h.referer)blocked.push('Unexpected reference headers')
          return route.abort('failed')
        }
        if(url===repo+'public-history-v1/TSLA.w1.json'&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.authorization||headers.cookie||headers.referer)blocked.push('Unexpected extension headers')
          failedExtensions.push(name)
          return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'},body:''})
        }
        if([quote,archive].includes(url)&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.authorization||headers.cookie||headers.referer)blocked.push('Unexpected feed headers')
          requests.push(url)
          return route.fulfill({contentType:'text/plain; charset=utf-8',headers:{'access-control-allow-origin':'*'},
            body:JSON.stringify(url===quote?seed:history)})
        }
      }
      blocked.push(req.method()+' '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(5500)
    p.setDefaultNavigationTimeout(25000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.clock.setFixedTime(new Date('2026-12-21T15:45:00Z'))
    const panel=p.locator('.iex-public-detail'),chart=panel.locator('.watch-market-chart')
    const plot=chart.locator('.watch-market-plot'),svg=plot.locator('svg[role="img"]')
    const info=p.locator('[data-candle-info]'),picked=chart.locator('[data-picked="true"]')
    const grain=mode=>panel.locator('button[data-grain="'+mode+'"]')
    const range=span=>panel.locator('button[data-lookback="'+span+'"]')
    const settle=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    async function press(control){
      if(!await control.isVisible()&&await control.getAttribute('data-grain'))
        await press(panel.locator('[data-more-periods]'))
      await control.evaluate(el=>el.scrollIntoView({block:'center',inline:'center',behavior:'instant'}))
      if(mobile)await control.tap()
      else{await control.click();await p.mouse.move(0,0)}
      await settle()
    }
    async function cleared(){
      for(const locator of [info,picked,chart.locator('[data-crosshair]')])assert.equal(await locator.count(),0)
    }
    async function shown(mode,span,n){
      await p.locator('[data-active-session="regular"][data-iex-mode="'+mode+'"][data-iex-range="'+span+
        '"][data-iex-bars="'+n+'"]').waitFor()
      await svg.waitFor()
      await settle()
      if(mode!=='intraday')assert.equal(await range(span).getAttribute('aria-pressed'),'true')
      await cleared()
    }
    async function geometry(mode,zoom){
      await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await settle()
      const {bounds,marks}=await svg.evaluate(el=>{
        function rect(node){
          const b=node.getBoundingClientRect()
          return {x:b.x+b.width/2,y:b.y+b.height/2,left:b.left,right:b.right,width:b.width,height:b.height}
        }
        const volumes=[...el.querySelectorAll('[data-market-volume]')]
        return {bounds:rect(el),marks:[...el.querySelectorAll('[data-market-candle]')].map((g,i)=>({
          time:Date.parse(g.dataset.bucketTime),volumeTime:Date.parse(volumes[i].dataset.bucketTime),
          candle:rect(g.querySelector('rect')),volume:rect(volumes[i])}))}
      })
      const data=expected[mode],start=data.findIndex(b=>Date.parse(b.time)===marks[0]?.time)
      assert(start>=0&&(zoom?marks.length===zoom:marks.length>=10))
      assert.deepEqual(marks.map(b=>b.time),data.slice(start,start+marks.length).map(b=>Date.parse(b.time)))
      // Use adjacent trading buckets, excluding nights/weekends and gap markers.
      const step=Math.min(...marks.slice(1).map((b,i)=>b.candle.x-marks[i].candle.x))
      for(const {time,volumeTime,candle,volume} of marks){
        assert.equal(time,volumeTime)
        assert(Math.abs(candle.x-volume.x)<.1)
        for(const b of [candle,volume]){
          assert(b.left>=bounds.left-.1&&b.right<=bounds.right+.1&&b.height>0,JSON.stringify({mode,b,bounds}))
          const ratio=b.width/step
          assert(ratio>=.82&&ratio<=.88,JSON.stringify({width,mode,step,ratio}))
        }
      }
      ratios[zoom?mode+'@'+zoom:mode]=Number((marks[0].candle.width/step).toFixed(3))
      return marks
    }
    async function pick(mode,mark,part,bottom=false){
      const row=expected[mode].find(b=>Date.parse(b.time)===mark.time)
      const {x}=mark[part],base=mark.volume.y+mark.volume.height/2
      const y=bottom?base-3:mark[part].y
      const before=await svg.boundingBox()
      if(mobile)await p.touchscreen.tap(x,y)
      else{await p.mouse.click(x,y);await p.mouse.move(0,0)}
      await settle()
      await info.waitFor()
      assert.equal(await info.count(),1)
      assert.equal(Date.parse(await info.getAttribute('data-bucket-time')),mark.time)
      assert.equal(Date.parse(await picked.getAttribute('data-point-time')),mark.time)
      const area=await svg.boundingBox()
      if(mobile){
        assert(Math.abs(area.y-before.y)<1,'Selecting a bar moved the chart')
        const zoom=await chart.getByRole('button',{name:'放大图表',exact:true}).boundingBox()
        assert(zoom.y>=base+10,'Zoom button too close to volume bars')
      }
      const side=await info.getAttribute('data-side')
      const direction=x-(area.x+area.width/2)
      assert(['right','left'].includes(side))
      if(Math.abs(direction)>.1)assert.equal(side,direction<0?'right':'left')
      const fields=await info.locator('[data-metric]:visible').evaluateAll(els=>
        Object.fromEntries(els.map(el=>[el.dataset.metric,el.innerText])))
      verifyValues(fields,row,mode)
      const volume=await plot.locator('.watch-market-volume-key > span').first().getAttribute('title')
      assert.equal(Number(volume.replaceAll(',','').split(' ')[0]),row.volume)
      const cross=chart.locator('[data-crosshair] line').first()
      const line=await cross.boundingBox(),box=await info.boundingBox()
      assert(Math.abs(line.x-x)<1&&line.y+line.height>=mark.volume.y)
      assert(box.x>=area.x-1&&box.x+box.width<=area.x+area.width+1&&
        box.y>=area.y-1&&box.y+box.height<=area.y+area.height+1,JSON.stringify({area,box}))
      // Clearing the crosshair alone can still hide half the selected candle.
      const body=mark.candle
      const gap=side==='right'?box.x-body.right:body.left-(box.x+box.width)
      assert(gap>0,JSON.stringify({width,mode,part,side,body,box,gap}))
      const clipped=await info.evaluate(el=>{
        const outer=el.getBoundingClientRect()
        const invalid=[...el.querySelectorAll('[data-metric]')].filter(field=>{
          const range=document.createRange()
          range.selectNodeContents(field)
          const b=range.getBoundingClientRect()
          return b.width<=0||b.left<outer.left||b.right>outer.right||b.top<outer.top||b.bottom>outer.bottom
        })
        return {fields:invalid.map(field=>field.dataset.metric),
          overflow:Math.max(0,el.scrollWidth-el.clientWidth-1,el.scrollHeight-el.clientHeight-1,
            document.documentElement.scrollWidth-innerWidth-1)}
      })
      assert.deepEqual(clipped,{fields:[],overflow:0})
    }
    async function inspect(mode){
      const marks=await geometry(mode)
      const middle=Math.floor(marks.length/2)
      await pick(mode,marks[0],'candle')
      await pick(mode,marks[middle],'volume')
      await pick(mode,marks.at(-1),'volume')
      await svg.press('Escape')
      await settle()
      await cleared()
      await pick(mode,marks.at(-1),'candle')
      await pick(mode,marks[middle-1],'candle')
      await pick(mode,marks[0],'volume')
      if(mobile&&mode==='1Day'){
        const plus=await chart.getByRole('button',{name:'放大图表',exact:true}).boundingBox()
        const target=marks.find(({volume:v})=>v.height>6&&v.x>plus.x+3&&v.x<plus.x+plus.width-3)
        assert(target,'expected a volume bar directly above the zoom button')
        await pick(mode,target,'volume',true)
        assert.equal(Number(await chart.getAttribute('data-watch-capacity')),marks.length)
      }
    }
    async function inspectWideCenter(mode){
      await svg.press('Escape')
      const zoom=chart.getByRole('button',{name:'放大图表',exact:true})
      for(let i=0;i<20&&Number(await chart.getAttribute('data-watch-capacity'))>7;i++)await press(zoom)
      const marks=await geometry(mode,7)
      const area=await svg.boundingBox(),middle=marks[3]
      assert(Math.abs(middle.candle.x-area.x-area.width/2)<.1)
      assert(middle.candle.width>area.width*.1)
      await pick(mode,middle,'candle')
      await svg.press('Escape')
      await settle()
      await cleared()
      await pick(mode,middle,'volume')
    }
    async function keepManualZoom(){
      await svg.press('Escape')
      await press(chart.getByRole('button',{name:'放大图表',exact:true}))
      assert.equal(await chart.getAttribute('data-watch-capacity'),'8')
      const before=failedExtensions.length
      for(const id of ['1Hour','15Min','4Hour']){
        // Only 4h has fewer than two eight-bar viewports (10 vs 35 or 130).
        // A failed speculative page must not enter the foreground error flow.
        if(id==='4Hour'){
          const [response]=await Promise.all([
            p.waitForResponse(r=>r.url().startsWith(repo+'public-history-v1/TSLA.w1.json?')),
            press(grain(id))
          ])
          assert.equal(response.status(),503)
          // The loader rejects the status without consuming the error body.
          await settle()
        }else await press(grain(id))
        await shown(id,'1W',expected[id].length)
        assert.deepEqual(failedExtensions.slice(before),id==='4Hour'?['TSLA.w1.json']:[])
        assert.equal(await panel.getAttribute('data-history-pages'),'0')
        assert.equal(await panel.getAttribute('data-page-state'),'idle')
        assert.equal(await panel.locator('[data-load-older]').innerText(),'加载更早')
        assert.equal(await panel.locator('.desk-retry').count(),0)
        const times=await chart.locator('[data-market-candle]').evaluateAll(els=>els.map(e=>Date.parse(e.dataset.bucketTime)))
        assert.deepEqual(times,expected[id].slice(-8).map(b=>Date.parse(b.time)))
        assert.equal(await chart.getAttribute('data-watch-capacity'),'8')
      }
      assert.equal(failedExtensions.length,before+1)
    }
    try{
      await p.goto(site+'#market-stock?symbol=TSLA')
      await p.locator('[data-iex-symbol="TSLA"][data-iex-state="synced"]').waitFor()
      await p.locator('[data-market-phase="regular"]').waitFor()
      for(const mode of ['1Hour','4Hour']){
        await press(grain('15Min'))
        await shown('15Min','1W',expected['15Min'].length)
        const recent=await chart.locator('[data-market-candle]').evaluateAll(els=>els.map(e=>Date.parse(e.dataset.bucketTime)))
        assert.deepEqual(recent,expected['15Min'].slice(mobile?-40:-96).map(b=>Date.parse(b.time)))
        await press(range('1D'))
        await shown('15Min','1D',26)
        const before=failedExtensions.length
        await press(grain(mode))
        await shown(mode,'1W',expected[mode].length)
        await p.locator('[data-iex-mode="'+mode+'"][data-page-state="error"]').waitFor()
        assert.equal(failedExtensions.length,before+1)
        assert.equal(await panel.getAttribute('data-history-state'),'ready')
        assert.equal(await chart.locator('[data-market-candle]').count(),expected[mode].length)
        await inspect(mode)
        if(mode==='1Hour')await inspectWideCenter(mode)
        else await keepManualZoom()
        await press(range('1D'))
        await shown(mode,'1D',mode==='1Hour'?7:2)
      }
      await press(grain('1Day'))
      await shown('1Day','1Y',daily.length)
      await inspect('1Day')
      await inspectWideCenter('1Day')
      await press(grain('intraday'))
      await shown('intraday','1D',390)
      assert.deepEqual(requests,[quote,archive])
      assert.deepEqual(failedExtensions,Array(3).fill('TSLA.w1.json'))
      assert.deepEqual(errors,[])
      assert.deepEqual(blocked,[])
      console.log(JSON.stringify({width,input:mobile?'touch':'mouse',ratios,picks:mobile?23:22,rangeSwitch:true,
        failedExtensions:failedExtensions.length,manualBars:8}))
    }catch(error){
      console.error({width,requests,blocked,errors,ratios,panel:await panel.evaluate(el=>({...el.dataset}),undefined,
        {timeout:500}).catch(()=>null),info:await info.allInnerTexts()})
      throw error
    }finally{await ctx.close()}
  }
}finally{await browser.close()}

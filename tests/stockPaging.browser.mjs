// Run the real release HTML in Chromium with a closed network and thirteen
// in-memory trading weeks. No dependency on the Mac publisher or a live feed.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json'))
const site='https://disketr.github.io/tidal-macro/'
const repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const minute=60000,day=1440*minute,utc=t=>new Date(t).toISOString().replace('.000Z','.000000Z')
const ends=Array.from({length:13},(_,i)=>utc(Date.parse('2026-12-18')-7*i*day).slice(0,10))
const generatedAt='2026-12-19T10:54:00.000000Z',asOf='2026-12-19T10:53:00.000000Z'
const steps={'5Min':5,'15Min':15,'1Hour':60,'4Hour':240}

function week(symbol,page){
  // DST ends Nov 1. Exclude Thanksgiving, then close at 13:00 ET on Nov 27.
  // Distinct price bands reveal stale data.
  const tradingDate=ends[page],last=Date.parse(tradingDate),sessions=[],bars=[]
  for(let t=last-6*day;t<=last;t+=day){
    const date=utc(t).slice(0,10)
    if(new Date(t).getUTCDay()%6===0||date==='2026-11-26')continue
    const open=t+(date<'2026-11-01'?810:870)*minute,close=open+(date==='2026-11-27'?210:390)*minute
    sessions.push({tradingDate:date,opensAt:utc(open),closesAt:utc(close)})
    for(let time=open;time<close;time+=5*minute){
      const price=(symbol==='AAPL'?100:700)+page*50+bars.length/16
      bars.push({time:utc(time),open:price,high:price+2,low:price-1,close:price+1,volume:1000+bars.length})
    }
  }
  const end=sessions.at(-1).closesAt,start=last-6*day
  return {symbol,range:'1W',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'5Min',sessionFilter:'regular',
    requestedStart:utc(start+(start<=Date.parse('2026-11-01')?240:300)*minute),requestedEnd:end,fetchedThrough:end,asOf,tradingDate,
    coverageStatus:'provider',refreshError:null,isCached:false,isPartial:false,historyIntegrityPending:false,
    historyIntegrityAt:null,historyAffectedTradingDates:[],historyPendingTradingDates:[],sparse:false,
    postCloseReconciled:false,bars,regularCalendar:{timeZone:'America/New_York',sessions},
    regularBarEvidence:{asOf,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}}
}
function fixture(symbol){
  const common={version:1,symbol,generatedAt}
  return ends.map((_,page)=>page?{...common,page,baseDate:ends[0],window:week(symbol,page)}:
    {...common,windows:{'1W':week(symbol,0),'1Y':null,'5Y':null,ALL:null}})
}
const files={AAPL:fixture('AAPL'),SPCX:fixture('SPCX'),INTC:fixture('INTC')}
// Week 12 starts on Sep 21. A swipe past it should open Q3, not the first
// or last quarter of the archive. Overlap prices must still come from weeks.
const common={version:1,symbol:'AAPL',feed:'iex',adjustment:'raw',asOf:'2026-12-19T09:00:00.000000Z'}
const q3=tradingCalendar.dates.filter(d=>d>='2026-07-01'&&d<'2026-10-01')
const archiveFiles={
  'AAPL.json':{...common,first:'2021-12-01',last:'2026-12-18',daily:[],quarters:['2026-10','2026-07','2021-10']},
  'AAPL.2026-07.json':{...common,quarter:'2026-07',days:q3.map(d=>[d,
    Array.from({length:78},(_,i)=>[i*5,40,43,39,42,100])])}
}
function times(mode,pages){
  const result=[]
  for(let i=pages;i>=0;i--){
    const h=i?files.AAPL[i].window:files.AAPL[0].windows['1W']
    for(const s of h.regularCalendar.sessions)
      for(let t=Date.parse(s.opensAt);t<Date.parse(s.closesAt);t+=steps[mode]*minute)result.push(t)
  }
  return result
}
assert.deepEqual(Object.keys(steps).map(mode=>times(mode,3).length),[1446,482,130,37])
assert.deepEqual(Object.keys(steps).map(mode=>times(mode,12).length),[4956,1652,445,127])

async function waitForRoute(event){
  let timer
  try{
    const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timed out waiting for the intercepted history request')),6000)
    })
    await Promise.race([event.promise,timeout])
  }finally{clearTimeout(timer)}
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,target=mobile?40:96,blocked=[],errors=[],requests=[],roots=[],archives=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN'})
    let reply,gate,scenario,batch=files
    await ctx.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),url=u.origin+u.pathname,name=u.pathname.split('/').at(-1)
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        if(url===repo+'public-chart-archive-v1/'+name&&!u.search&&Object.hasOwn(archiveFiles,name)){
          const headers=await req.allHeaders()
          if(headers.referer||headers.cookie||headers.authorization)blocked.push('Unexpected archive metadata')
          archives.push(name)
          return route.fulfill({contentType:'text/plain',headers:{'access-control-allow-origin':'*'},
            body:JSON.stringify(archiveFiles[name])})
        }
        const match=/^(AAPL|SPCX|INTC)(?:\.w([1-9]|1[0-2]))?\.json$/.exec(name)
        const quote=url===repo+'public-iex-v1/'+name
        if(match&&(!quote||!match[2])&&(quote||url===repo+'public-history-v1/'+name)&&/^\?v=\d+$/.test(u.search)){
          const [,symbol,id]=match,headers=await req.allHeaders()
          if(headers.referer||headers.cookie||headers.authorization)blocked.push('Unexpected feed metadata')
          const send=body=>route.fulfill({contentType:'text/plain; charset=utf-8',
            headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)})
          if(quote)return send(seed[symbol])
          if(!id){
            roots.push(name+u.search)
            return send(batch[symbol][0])
          }
          requests.push(name)
          const body=reply===undefined?batch[symbol][Number(id)]:reply
          if(!body)return route.abort('failed')
          if(!gate)return send(body)
          const held=gate
          held.started.resolve()
          await held.release.promise
          try{await send(body)}finally{held.finished.resolve()}
          return
        }
      }
      blocked.push(req.method()+' '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage(),touch=mobile?await ctx.newCDPSession(p):null
    p.setDefaultTimeout(6000)
    p.setDefaultNavigationTimeout(25000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.clock.setFixedTime(new Date('2026-12-19T12:00:00Z'))
    const panel=p.locator('.iex-public-detail'),chart=panel.locator('.watch-market-chart')
    const svg=chart.locator('.watch-market-plot > svg[role="img"]'),older=panel.locator('button[data-load-older]')
    const archive=panel.locator('[data-load-archive]')
    const action=name=>panel.getByRole('button',{name,exact:true})
    const grain=mode=>panel.locator('button[data-grain="'+mode+'"]')
    const settle=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    async function press(control){
      if(!await control.isVisible()&&await control.getAttribute('data-grain'))
        await press(panel.locator('button[data-more-periods]'))
      await control.evaluate(el=>el.scrollIntoView({block:'center',inline:'center',behavior:'instant'}))
      if(mobile)await control.tap()
      else{await control.click();await p.mouse.move(0,0)}
      await settle()
    }
    async function drag(direction=1){
      await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await settle()
      const b=await svg.boundingBox(),y=b.y+b.height*.45,x=i=>b.x+b.width*(.5+direction*(i-4)*.09)
      if(touch){
        for(let i=0;i<=8;i++)await touch.send('Input.dispatchTouchEvent',{
          type:i?'touchMove':'touchStart',touchPoints:[{id:1,x:x(i),y}]})
        await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }else{
        await p.mouse.move(x(0),y)
        await p.mouse.down()
        await p.mouse.move(x(8),y,{steps:8})
        await p.mouse.up()
        await p.mouse.move(0,0)
      }
      await settle()
    }
    async function view(){
      return chart.evaluate(el=>({mode:el.dataset.watchWindow,
        first:Date.parse(el.dataset.watchFirst),last:Date.parse(el.dataset.watchLast),
        times:[...el.querySelectorAll('[data-market-candle]')].map(g=>Date.parse(g.dataset.bucketTime))}))
    }
    async function shown(mode,pages,state=pages===12?'end':'idle',symbol='AAPL'){
      const expected=times(mode,pages)
      await p.locator('[data-iex-symbol="'+symbol+'"][data-iex-mode="'+mode+'"][data-iex-range="1W"]'+
        '[data-iex-bars="'+expected.length+'"][data-history-pages="'+pages+'"][data-page-state="'+state+'"]').waitFor()
      await settle()
      const frame=await view()
      assert.deepEqual(frame.times,expected.filter(t=>t>=frame.first&&t<=frame.last))
      assert.equal(frame.times[0],frame.first)
      assert.equal(frame.times.at(-1),frame.last)
      assert(await archive.isVisible())
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      return frame
    }
    async function start(symbol,test){
      scenario=test
      requests.length=0
      roots.length=0
      reply=undefined
      batch=files
      await p.goto('about:blank')
      await p.goto(site+'#market-stock?symbol='+symbol)
      await p.locator('[data-iex-symbol="'+symbol+'"][data-iex-state="synced"]').waitFor()
    }
    async function open(mode,test){
      await start('AAPL',test+' '+mode)
      await press(grain(mode))
      if(mode==='15Min'&&test==='pan')await verifyRecent('AAPL',mode,0)
      await press(panel.locator('button[data-lookback="1W"]'))
      await press(action('全图'))
      const base=await shown(mode,0)
      assert.equal(base.mode,'all')
      assert.deepEqual(base.times,times(mode,0))
      // The previous automatic viewport may have started preloading hours.
      // Measure manual edge requests from the explicit seven-day reset.
      if(steps[mode]<60)assert.deepEqual(requests,[])
      requests.length=0
      return base
    }
    async function verifyRecent(symbol,mode,pages){
      const local=await shown(mode,pages,undefined,symbol)
      const full=times(mode,pages)
      assert.deepEqual(local.times,full.slice(-target))
      assert.equal(local.mode,'latest')
      const tail=files[symbol][0].windows['1W'].bars.filter(b=>Date.parse(b.time)>=local.last)
      await svg.press('End')
      const picked=chart.locator('[data-candle-info]')
      assert.equal(Date.parse(await picked.getAttribute('data-bucket-time')),local.last)
      const metric=async name=>Number((await picked.locator('[data-metric="'+name+'"]').innerText()).replace(/[ ,股]/g,''))
      assert.equal(await metric('open'),tail[0].open)
      assert.equal(await metric('close'),tail.at(-1).close)
      assert.equal(await metric('volume'),tail.reduce((sum,b)=>sum+b.volume,0))
      await svg.press('Escape')
      return local
    }
    async function switchPeriods(){
      await start('AAPL','first 1h selection')
      await press(grain('1Hour'))
      const hourPages=mobile?1:2
      await verifyRecent('AAPL','1Hour',hourPages)
      await press(action('近7天'))
      assert.deepEqual((await shown('1Hour',0)).times,times('1Hour',0))
      assert.deepEqual(requests,Array.from({length:hourPages},(_,i)=>'AAPL.w'+(i+1)+'.json'))

      await start('INTC','INTC 4h to 1h to 15m')
      const pages=mobile?4:9
      let prior=0
      for(const mode of ['4Hour','1Hour','15Min']){
        await press(grain(mode))
        const recent=await verifyRecent('INTC',mode,pages)
        assert(recent.first>prior)
        prior=recent.first
      }
      assert.deepEqual(requests,Array.from({length:pages},(_,i)=>'INTC.w'+(i+1)+'.json'))
      await press(action('近7天'))
      assert.deepEqual((await shown('15Min',0,'idle','INTC')).times,times('15Min',0))
      // An unavailable week stops preloading. Never manufacture extra candles.
      await start('INTC','INTC 4h limited coverage')
      reply={...files.INTC[1],window:null}
      await press(grain('4Hour'))
      const limited=await shown('4Hour',0,'end','INTC')
      assert.deepEqual(limited.times,times('4Hour',0))
      assert.deepEqual(requests,['INTC.w1.json'])
    }
    async function complete(mode){
      const base=await open(mode,'pan')
      await drag(-1)
      assert.deepEqual(await view(),base)
      assert.deepEqual(requests,[])
      await drag()
      if(steps[mode]>=60){
        // The first swipe opens an hourly viewport. Only swiping past
        // the left edge of that local viewport can request another week.
        const local=await shown(mode,0)
        assert.equal(local.mode,'history')
        assert(local.times.length<base.times.length&&local.last<base.last)
        assert.deepEqual(requests,[])
        for(let i=0;i<8&&!requests.length;i++)await drag()
      }
      const first=await shown(mode,1)
      assert.equal(first.mode,'history')
      assert(first.first<base.first)
      assert.deepEqual(requests,['AAPL.w1.json'])
      if(steps[mode]<60){
        assert.equal(first.times.length,base.times.length)
        await drag()
      }else await press(older)
      const second=await shown(mode,2)
      assert(second.first<first.first)
      assert.deepEqual(requests,['AAPL.w1.json','AAPL.w2.json'])
      await press(older)
      await shown(mode,3)
      assert(await older.isVisible()&&await older.isEnabled())
      await press(action('全图'))
      assert.deepEqual((await view()).times,times(mode,3))
      if(mode==='1Hour')await extendToLimit()
      const recent=action('近7天')
      assert.equal(await recent.getAttribute('aria-pressed'),'false')
      await press(recent)
      assert.deepEqual(await shown(mode,0),base)
      assert.equal(await recent.getAttribute('aria-pressed'),'true')
      assert.deepEqual(requests,Array.from({length:mode==='1Hour'?12:3},(_,i)=>'AAPL.w'+(i+1)+'.json'))
    }
    async function extendToLimit(){
      scenario='w4 through w12'
      for(let page=4;page<=12;page++){
        await press(older)
        const next=await shown('1Hour',page)
        assert(next.first<times('1Hour',page-1)[0])
        assert.equal(requests.at(-1),'AAPL.w'+page+'.json')
      }
      assert(!await older.isVisible()||await older.isDisabled())
      assert(await panel.getByText('更早数据可按季度查看',{exact:true}).isVisible())
      // Switch directly between periods. The latest trade is the same, but
      // each closing candle must reflect a different set of five-minute bars.
      for(const mode of ['15Min','4Hour','1Hour']){
        await press(grain(mode))
        await verifyRecent('AAPL',mode,12)
        await press(action('全图'))
        assert.deepEqual((await view()).times,times(mode,12))
      }
      scenario='swipe beyond w12 into the overlapping quarter'
      assert.deepEqual(archives,[])
      await drag()
      const expected=q3.flatMap(d=>Array.from({length:7},(_,i)=>Date.parse(d+'T13:30:00Z')+i*60*minute))
      await p.locator('[data-iex-mode="1Hour"][data-archive-window="2026-07"][data-archive-state="idle"]'+
        '[data-iex-bars="'+expected.length+'"]').waitFor()
      await settle()
      assert.deepEqual(archives,['AAPL.json','AAPL.2026-07.json'])
      assert.equal(requests.length,12)
      const prior=await view()
      assert(prior.first<times('1Hour',12)[0])
      assert.deepEqual(prior.times,expected.filter(t=>t>=prior.first&&t<=prior.last))
      assert.equal(await archive.getAttribute('aria-pressed'),'true')
      await press(action('全图'))
      assert.deepEqual((await view()).times,expected)
      const boundary=files.AAPL[11].window.bars.find(b=>b.time.startsWith('2026-09-30T19:30'))
      for(const [key,price] of [['Home',40],['End',boundary.open]]){
        await svg.press(key)
        const value=await chart.locator('[data-candle-info] [data-metric="open"]').innerText()
        assert.equal(Number(value.replaceAll(',','')),price)
        await svg.press('Escape')
      }
    }
    async function retry(){
      const base=await open('15Min','error')
      const valid=files.AAPL[1]
      const invalid=[null,files.SPCX[1],{...valid,generatedAt:'2026-12-19T10:53:59.999999Z'},
        {...valid,window:files.AAPL[0].windows['1W']},{...valid,window:files.AAPL[2].window}]
      for(const bad of invalid){
        reply=bad
        await press(older)
        assert.deepEqual(await shown('15Min',0,'error'),base)
        assert.match(await older.innerText(),/重试/)
      }
      reply=undefined
      await press(older)
      await shown('15Min',1)
      assert.deepEqual(requests,Array(invalid.length+1).fill('AAPL.w1.json'))
      assert.equal(roots.length,1)
    }
    async function rollover(){
      await open('15Min','rollover')
      await press(older)
      const first=await shown('15Min',1)
      // The next archive batch becomes visible at the CDN one microsecond
      // after the first. The chart must not stitch together two generations.
      batch=structuredClone(files)
      for(const item of batch.AAPL){
        item.generatedAt='2026-12-19T10:54:00.000001Z'
        const h=item.window??item.windows['1W']
        h.asOf=h.regularBarEvidence.asOf=generatedAt
      }
      await press(older)
      assert.deepEqual(await shown('15Min',1,'changed'),first)
      assert.equal(await older.innerText(),'版本已更新，刷新历史')
      assert.equal(roots.length,1)
      await press(older)
      await shown('15Min',0)
      assert.equal(await older.innerText(),'加载更早')
      assert.equal(roots.length,2)
      assert.notEqual(roots[1],roots[0])
      assert.deepEqual(requests,['AAPL.w1.json','AAPL.w2.json'])
      await press(older)
      await shown('15Min',1)
      assert.deepEqual(requests,['AAPL.w1.json','AAPL.w2.json','AAPL.w1.json'])
    }
    async function keyboard(){
      const base=await open('15Min','keyboard')
      await svg.press('Shift+ArrowLeft')
      const first=await shown('15Min',1)
      assert(first.first<base.first)
      assert.equal(first.times.length,base.times.length)
      reply={...files.AAPL[2],window:null}
      await press(older)
      assert.deepEqual(await shown('15Min',1,'end'),first)
      assert(!await older.isVisible()||await older.isDisabled())
      await drag()
      await drag()
      await shown('15Min',1,'end')
      assert.deepEqual(requests,['AAPL.w1.json','AAPL.w2.json'])
    }
    async function dismissMenu(){
      const before=await open('15Min','dismiss')
      const menu=panel.locator('[data-chart-menu]')
      await press(menu)
      const b=await svg.boundingBox(),x=b.x+b.width*.16,y=b.y+b.height*.51
      if(mobile)await p.touchscreen.tap(x,y)
      else await p.mouse.click(x,y)
      await settle()
      assert.equal(await menu.getAttribute('aria-expanded'),'false')
      assert.equal(await chart.locator('[data-picked="true"]').count(),0)
      await press(menu)
      await drag()
      assert.equal(await menu.getAttribute('aria-expanded'),'false')
      assert.deepEqual(await view(),before)
      assert.deepEqual(requests,[])
      await drag()
      await shown('15Min',1)
    }
    async function delayed(next){
      await open('5Min',next)
      await press(action('放大图表'))
      const zoom=await view()
      assert(zoom.times.length<390)
      gate={started:Promise.withResolvers(),release:Promise.withResolvers(),finished:Promise.withResolvers()}
      await drag()
      await shown('5Min',0,'loading')
      await waitForRoute(gate.started)
      if(next==='symbol')await press(p.getByRole('button',{name:'下一只',exact:true}))
      if(next==='interval')await press(grain('intraday'))
      if(next==='latest')await press(action('回到最新'))
      if(next==='continue')await drag()
      if(next==='symbol')await shown('5Min',0,'idle','SPCX')
      if(next==='interval')await p.locator('[data-iex-mode="intraday"][data-iex-range="1D"]').waitFor()
      const before=await view()
      gate.release.resolve()
      await waitForRoute(gate.finished)
      gate=null
      await settle()
      assert.deepEqual(requests,['AAPL.w1.json'])
      if(next==='continue'){
        const result=await shown('5Min',1)
        assert.equal(result.mode,'history')
        assert.equal(result.times.length,zoom.times.length)
        assert(result.first<times('5Min',0)[0])
      }else{
        // Wait for the reply to reach React before checking that cancelling
        // the automatic pan preserved the latest window and its zoom.
        if(next==='latest')await shown('5Min',1)
        if(next==='symbol')await shown('5Min',0,'idle','SPCX')
        if(next==='interval')await p.locator('[data-iex-mode="intraday"][data-iex-range="1D"]').waitFor()
        assert.deepEqual(await view(),before)
        if(next==='symbol'){
          await svg.press('Home')
          const price=await chart.locator('[data-picked="true"] dd').nth(3).innerText()
          assert(Number(price)>700,'The old AAPL response must not replace SPCX')
        }
        if(next==='latest'){
          assert.equal(before.mode,'latest')
          assert.equal(before.last,times('5Min',0).at(-1))
          assert.equal(before.times.length,zoom.times.length)
        }
      }
    }
    try{
      await switchPeriods()
      for(const mode of Object.keys(steps))await complete(mode)
      await dismissMenu()
      await retry()
      await keyboard()
      for(const next of ['continue','symbol','interval','latest'])await delayed(next)
      await rollover()
      assert.deepEqual(archives,['AAPL.json','AAPL.2026-07.json'])
      assert.deepEqual(errors,[])
      assert.deepEqual(blocked,[])
      console.log(JSON.stringify({width,periods:Object.keys(steps),recentBars:target,weeks:13,earlyClose:true,retry:true,
        keyboard:true,emptyPage:true,zoomPreserved:true,lateReplyIgnored:true,reset:true,rollover:true,quarterAfterW12:true}))
    }catch(error){
      console.error({width,scenario,requests,roots,archives,errors,blocked,panel:await panel.evaluate(el=>({...el.dataset}),undefined,
        {timeout:500}).catch(()=>null),chart:await chart.evaluate(el=>({...el.dataset}),undefined,{timeout:500}).catch(()=>null)})
      throw error
    }finally{gate?.release.resolve();await ctx.close()}
  }
}finally{await browser.close()}

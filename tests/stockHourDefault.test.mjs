import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {hookFixture} from './reactHookFixture.mjs'

// Render the actual public control handlers in memory. Only the history
// requests are recorded. Simulate missing daily and overnight directories separately.
const {outputFiles:[entry]}=await build({bundle:true,write:false,format:'esm',target:'es2022',
  entryPoints:[fileURLToPath(new URL('../ui/stockResearch/publicIex.jsx',import.meta.url))]})
const {createIexDisplay}=await import('data:text/javascript;base64,'+Buffer.from(entry.text).toString('base64'))

function nodes(tree){
  if(Array.isArray(tree))return tree.flatMap(nodes)
  return tree&&tree.props?[tree,...nodes(tree.children)]:[]
}

function mount(t,{symbol='TSLA',online=true,width=1280,reply}={}){
  const requests=[]
  const hooks=hookFixture(),inner=hooks.instance()
  t.after(()=>inner.dispose())
  const globals={location:new URL(online?'https://disketr.github.io/tidal-macro/':'http://localhost/'),
    document:new EventTarget(),window:Object.assign(new EventTarget(),{innerWidth:width}),
    fetch:async (url,{signal,credentials,redirect,referrerPolicy,cache})=>{
      if(/^https:\/\/raw\.githubusercontent\.com\/DISKETR\/tidal-macro\/public-sessions-v1\/(?:daily|night)\.json\?v=\d+$/.test(url)&&
        online&&credentials==='omit'&&redirect==='error'&&referrerPolicy==='no-referrer'&&cache==='no-store')
        return {ok:false,status:404}
      requests.push(url)
      if(!reply)throw Error('offline')
      const data=typeof reply==='function'?await reply(url,signal):reply
      return {ok:true,text:async()=>JSON.stringify(data)}
    }}
  for(const [key,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
    Object.defineProperty(globalThis,key,{value,configurable:true})
  }
  const React={...hooks,useRef:current=>hooks.useState(()=>({current}))[0],useMemo:f=>f(),useCallback:f=>f,
    useReducer:(reduce,init)=>{const [v,set]=hooks.useState(init);return [v,a=>set(prev=>reduce(prev,a))]},
    createElement:(type,props,...children)=>({type,props:props||{},children})}
  const Display=createIexDisplay(React)
  const prefs={interactive:true,period:'intraday',session:'regular',range:'1D',kind:'candles',indicators:{kind:'SMA'},
    setPeriod:v=>prefs.period=v,setRange:v=>prefs.range=v,setKind:v=>prefs.kind=v,setSession:v=>prefs.session=v}
  const panel=hooks.snapshot(()=>Display({symbol,active:true,preferences:prefs})).children[0]
  function render(){
    const tree=inner.render(()=>panel.type(panel.props)),all=nodes(tree)
    const button=(key,value)=>all.find(n=>n.props[key]===value).props.onClick()
    const older=all.find(n=>n.props['data-load-older']==='')
    return {grain:id=>button('data-grain',id),range:id=>button('data-lookback',id),
      session:id=>all.find(n=>n.props.change&&n.props.session).props.change(id),
      older:older?.props.onClick,disabled:older?.props.disabled,
      chart:all.find(n=>n.props.terminal&&n.props.bars)?.props,
      pages:tree.props['data-history-pages'],pageState:tree.props['data-page-state'],
      day:all.find(n=>n.children.includes('查看单日')),newer:all.find(n=>n.children.includes('单日有更新，可切换到单日查看')),
      bars:tree.props['data-iex-bars'],state:tree.props['data-history-state']}
  }
  return {prefs,requests,render,commit:async()=>{
    render();inner.commit();await new Promise(resolve=>setImmediate(resolve));return render()
  }}
}

function history(symbol,end,offset=0){
  // Twelve earlier weeks cross the Nov 1 DST boundary and Thanksgiving.
  const day=d=>new Date(Date.UTC(2026,11,d-offset)).toISOString().slice(0,10)
  const sessions=[14,15,16,17,18].map(day).filter(d=>d!=='2026-11-26').map(tradingDate=>{
    const summer=tradingDate<'2026-11-01'
    const close=tradingDate==='2026-11-27'?'T18:00:00Z':summer?'T20:00:00Z':'T21:00:00Z'
    return {tradingDate,opensAt:tradingDate+(summer?'T13:30:00Z':'T14:30:00Z'),closesAt:tradingDate+close}
  })
  end??=sessions.at(-1).closesAt
  const bars=sessions.flatMap(s=>Array.from({length:(Date.parse(s.closesAt)-Date.parse(s.opensAt))/300000},(_,i)=>({
    time:new Date(Date.parse(s.opensAt)+i*300000).toISOString(),open:99,high:101,low:98,close:100,volume:1
  }))).filter(b=>Date.parse(b.time)<Date.parse(end))
  const asOf='2026-12-19T10:00:00Z'
  const week={symbol,range:'1W',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'5Min',sessionFilter:'regular',
    requestedStart:day(12)+(day(12)<='2026-11-01'?'T04:00:00Z':'T05:00:00Z'),
    requestedEnd:end,tradingDate:day(18),asOf,fetchedThrough:end,
    coverageStatus:'provider',isCached:false,isPartial:false,sparse:false,refreshError:null,historyIntegrityAt:null,
    historyIntegrityPending:false,historyAffectedTradingDates:[],historyPendingTradingDates:[],postCloseReconciled:false,
    regularCalendar:{timeZone:'America/New_York',sessions},regularBarEvidence:{asOf,conflictingTimes:[],
      verifiedTimes:bars.map(b=>b.time)},bars}
  return {version:1,symbol,generatedAt:asOf,windows:{'1W':week,'1Y':null,'5Y':null,ALL:null}}
}

test('regular hourly selection opens the latest week from every other interval and honors manual single day',t=>{
  const {prefs,render}=mount(t)
  for(const hour of ['1Hour','4Hour']){
    for(const from of ['line','intraday','5Min','15Min','1Hour','4Hour','1Day','1Week','1Month']){
      if(hour===from)continue
      render().grain(from)
      render().grain(hour)
      assert.equal(prefs.range,'1W',from+' to '+hour)
      render().range('1D')
      assert.equal(render().bars,hour==='1Hour'?7:2)
      render().grain(hour)
      assert.equal(prefs.range,'1D')
    }
  }
})

test('regular defaults never open extended-session archives or change a selected multi-session range',t=>{
  const {prefs,render}=mount(t)
  render().grain('1Hour')
  render().session('overnight')
  assert.equal(prefs.range,'1D')
  render().grain('4Hour')
  assert.equal(prefs.range,'1D')
  render().range('1W')
  render().session('post')
  assert.equal(prefs.range,'1W')
  render().session('regular')
  assert.equal(prefs.range,'1W')
  render().session('pre')
  assert.equal(prefs.range,'1D')
})

test('local mode retains single-day hours without a history request',async t=>{
  const {prefs,requests,render,commit}=mount(t,{online:false})
  render().grain('4Hour')
  assert.equal((await commit()).bars,2)
  assert.equal(prefs.range,'1D')
  assert.deepEqual(requests,[])
})

test('loading and failed history offer a one-click return to real single-day candles',async t=>{
  const {prefs,render,commit}=mount(t,{symbol:'NVDA'})
  render().grain('1Hour')
  assert.equal(render().state,'loading')
  assert.ok(render().day)
  const failure=await commit()
  assert.equal(failure.state,'offline')
  assert.equal(failure.bars,0)
  failure.day.props.onClick()
  assert.equal(prefs.range,'1D')
  assert.equal(prefs.period,'1Hour')
  assert.equal(render().bars,7)
})

test('a missing archive window offers the day without presenting its two bars as a week',async t=>{
  const reply=history('MU')
  reply.windows['1W']=null
  const {render,commit}=mount(t,{symbol:'MU',reply})
  render().grain('4Hour')
  const missing=await commit()
  assert.equal(missing.state,'ready')
  assert.equal(missing.bars,0)
  missing.day.props.onClick()
  assert.equal(render().bars,2)
})

test('a rejected older page leaves the actual 35 or 10 hourly bars, without implying fresher minutes',async t=>{
  const {render,commit,requests}=mount(t,{reply:history('TSLA')})
  render().grain('1Hour')
  const week=await commit()
  assert.equal(week.state,'ready')
  assert.equal(week.bars,35)
  assert.ok(!week.newer)
  render().grain('4Hour')
  assert.equal((await commit()).bars,10)
  assert.equal(requests.length,2)
  assert.match(requests[0],/public-history-v1\/TSLA\.json\?v=/)
  assert.match(requests[1],/public-history-v1\/TSLA\.w1\.json\?v=/)
})

test('a newer observed day minute offers a single-day switch without mixing it into the history',async t=>{
  const {render,commit}=mount(t,{symbol:'AAPL',reply:history('AAPL','2026-12-18T18:30:00Z')})
  render().grain('4Hour')
  const week=await commit()
  assert.equal(week.bars,9)
  assert.ok(week.newer)
  week.range('1D')
  assert.equal(render().bars,2)
  assert.ok(!render().newer)
})

test('minute and hour switches retain earlier loaded weeks until an explicit lookback change',async t=>{
  const symbol='AMD',root=history(symbol)
  const earlier={version:1,symbol,page:1,baseDate:root.windows['1W'].tradingDate,generatedAt:root.generatedAt,
    window:history(symbol,'2026-12-11T21:00:00Z',7).windows['1W']}
  const end={...earlier,page:2,window:null}
  const {prefs,requests,render,commit}=mount(t,{symbol,reply:url=>url.includes('.w1.')?earlier:url.includes('.w2.')?end:root})
  render().grain('1Hour')
  const first=await commit()
  assert.equal(first.bars,35)
  assert.equal(requests.length,1)
  first.older()
  await new Promise(resolve=>setImmediate(resolve))
  // The manual load warms w2. Switching to 15m drops that speculative
  // response, so 4h must fetch w2 again to fill its own viewport.
  const expected=['AMD.json','AMD.w1.json','AMD.w2.json']
  for(const [mode,count] of [['1Hour',70],['15Min',260],['4Hour',20],['5Min',780],['1Hour',70]]){
    render().grain(mode)
    assert.equal(prefs.range,'1W')
    assert.equal((await commit()).bars,count)
    if(mode==='4Hour')expected.push('AMD.w2.json')
    assert.deepEqual(requests.map(u=>u.split('/').at(-1).split('?')[0]),expected)
  }
  render().range('1W')
  assert.equal(render().bars,35)
  render().range('1D')
  render().grain('15Min')
  assert.equal(prefs.range,'1W')
  render().range('1D')
  assert.equal(prefs.range,'1D')
})

// Each mount gets its own symbol because the actual history cache survives
// unmounts. Keep the 15-minute URL bucket fixed across the speculative handoff.
function rolling(t,symbol,{width=390,intercept}={}){
  t.mock.method(Date,'now',()=>Date.parse('2026-12-19T12:00:00Z'))
  const root=history(symbol),calls=[]
  const view=mount(t,{symbol,width,reply:(url,signal)=>{
    const page=Number(/\.w(\d+)\.json/.exec(url)?.[1]??0)
    calls.push(page)
    if(!page)return root
    const data={version:1,symbol,generatedAt:root.generatedAt,page,baseDate:root.windows['1W'].tradingDate,
      window:history(symbol,undefined,page*7).windows['1W']}
    return intercept?intercept(data,signal):data
  }})
  // A commit runs one round of effects. Leave an extra round to catch
  // accidental chaining after the automatic viewport has filled.
  async function settle(rounds=2){
    let frame
    for(let i=0;i<rounds;i++)frame=await view.commit()
    return frame
  }
  return {...view,calls,settle}
}

function viewport({chart,pages,pageState,bars}){
  const {startPan,lastBars,allExplicit,viewportScope,memoryScope}=chart
  return {pages,pageState,bars,startPan,lastBars,allExplicit,viewportScope,memoryScope,
    times:chart.bars.map(b=>b.time)}
}

test('desktop 1h silently warms exactly one page, then shares it across the button and edge',async t=>{
  const {promise,resolve}=Promise.withResolvers()
  const {render,settle,calls}=rolling(t,'GOOG',{width:1280,intercept:data=>data.page===3?promise.then(()=>data):data})
  render().grain('1Hour')
  const full=await settle(3)
  assert.deepEqual([full.pages,full.bars,full.chart.lastBars],[2,105,96])
  const warming=await settle()
  assert.deepEqual(calls,[0,1,2,3])
  assert.deepEqual(viewport(warming),viewport(full))
  assert.equal(warming.pageState,'idle')
  assert.equal(warming.disabled,false)
  warming.older()
  const pan={time:Date.parse(warming.chart.bars[0].time),capacity:96,fraction:.75}
  warming.chart.onReachStart(pan)
  assert.deepEqual(calls,[0,1,2,3])
  resolve()
  const moved=await settle()
  assert.deepEqual([moved.pages,moved.bars,moved.chart.startPan],[3,130,pan])
  assert.deepEqual(viewport(await settle()),viewport(moved))
  assert.deepEqual(calls,[0,1,2,3,4])
  moved.older()
  assert.equal((await settle()).pages,4)
  assert.deepEqual(calls,[0,1,2,3,4,5])
})

test('mobile 1h failed warmup stays quiet and the first explicit load can retry',async t=>{
  let fail=true
  const {render,settle,calls}=rolling(t,'META',{intercept:data=>{
    if(data.page===2&&fail){fail=false;throw Error('offline')}
    return data
  }})
  render().grain('1Hour')
  const ready=await settle(4)
  assert.deepEqual([ready.pages,ready.bars,ready.pageState,ready.disabled],[1,70,'idle',false])
  assert.deepEqual(calls,[0,1,2])
  ready.older()
  const added=await settle()
  assert.deepEqual([added.pages,added.bars,added.pageState],[2,105,'idle'])
  assert.deepEqual(calls,[0,1,2,2,3])
})

for(const [symbol,mode,pages,bars] of [['PLTR','1Hour',1,70],['CRWV','4Hour',4,47]]){
  test(mode+' only warms when the spare bars fall below one viewport',async t=>{
    const {render,settle,calls}=rolling(t,symbol)
    render().grain(mode)
    const full=await settle(pages+1)
    assert.equal(full.bars,bars)
    const half=Math.floor(bars/2)
    full.chart.onBarCountChange(half)
    const exact=await settle()
    const expected=Array.from({length:pages+1},(_,i)=>i)
    assert.deepEqual(calls,expected)
    exact.chart.onBarCountChange(half+1)
    const resized=render()
    assert.deepEqual(viewport(await settle()),viewport(resized))
    assert.deepEqual(calls,[...expected,pages+1])
  })
}

for(const [symbol,reset] of [['AMZN',true],['ORCL',false]]){
  test((reset?'explicit seven-day reset':'15m switch')+' cancels 1h warmup and ignores a late response',async t=>{
    const {promise,resolve}=Promise.withResolvers()
    let signal
    const {render,settle,calls}=rolling(t,symbol,{intercept:(data,controllerSignal)=>{
      if(data.page!==2)return data
      signal=controllerSignal
      return promise.then(()=>data)
    }})
    render().grain('1Hour')
    const ready=await settle(3)
    assert.equal(signal.aborted,false)
    if(reset)ready.range('1W')
    else ready.grain('15Min')
    const switched=await settle()
    assert.equal(signal.aborted,true)
    resolve()
    assert.deepEqual(viewport(await settle()),viewport(switched))
    assert.deepEqual([switched.pages,switched.bars],reset?[0,35]:[1,260])
    assert.deepEqual(calls,[0,1,2])
  })
}

for(const [symbol,width,pages,bars,capacity] of [['AVGO',390,4,47,40],['NOK',1280,9,97,96]]){
  test('4h fills '+capacity+' bars, warms one week and shares the in-flight request',async t=>{
    const gate=Promise.withResolvers()
    const {render,settle,calls}=rolling(t,symbol,{width,intercept:data=>
      data.page===pages+1?gate.promise.then(()=>data):data})
    render().grain('4Hour')
    const full=await settle(pages+1)
    assert.deepEqual([full.pages,full.bars,full.chart.lastBars],[pages,bars,capacity])
    const expected=Array.from({length:pages+1},(_,i)=>i)
    assert.deepEqual(calls,expected)
    const warm=await settle()
    assert.deepEqual(viewport(warm),viewport(full))
    assert.deepEqual([warm.pageState,warm.disabled],['idle',false])
    assert.deepEqual(calls,[...expected,pages+1])
    const pan={time:Date.parse(warm.chart.bars[0].time),capacity,fraction:.75}
    warm.chart.onReachStart(pan)
    warm.older()
    assert.deepEqual(calls,[...expected,pages+1])
    gate.resolve()
    const moved=await settle()
    assert.deepEqual([moved.pages,moved.bars,moved.chart.startPan],[pages+1,bars+10,pan])
    assert.deepEqual(viewport(await settle()),viewport(moved))
    assert.deepEqual(calls,[...expected,pages+1,pages+2])
    moved.older()
    const next=await settle()
    assert.deepEqual([next.pages,next.bars],[pages+2,bars+20])
    assert.deepEqual(calls,[...expected,pages+1,pages+2,pages+3])
    if(pages+3===12){
      next.older()
      const end=await settle()
      assert.deepEqual([end.pages,end.bars,end.pageState,end.older],[12,127,'end',undefined])
      assert.deepEqual(calls,Array.from({length:13},(_,i)=>i))
    }
  })
}

for(const [symbol,mode,count] of [['MSTR','1Hour',165],['TSM','15Min',612]]){
  test('4h to '+mode+' cancels w5 and ignores its late end marker after a fresh w5',async t=>{
    const stale=Promise.withResolvers()
    let signal
    const {render,settle,calls}=rolling(t,symbol,{intercept:(data,requestSignal)=>{
      if(data.page!==5||signal)return data
      signal=requestSignal
      return stale.promise.then(()=>({...data,window:null}))
    }})
    render().grain('4Hour')
    const warm=await settle(6)
    assert.deepEqual(calls,[0,1,2,3,4,5])
    assert.equal(signal.aborted,false)
    warm.grain(mode)
    const switched=await settle()
    assert.equal(signal.aborted,true)
    assert.deepEqual([switched.pages,switched.bars],[4,count])
    assert.deepEqual(calls,[0,1,2,3,4,5])
    switched.older()
    const fresh=await settle()
    assert.deepEqual([fresh.pages,fresh.bars,fresh.pageState],[5,count+(mode==='1Hour'?35:130),'idle'])
    stale.resolve()
    assert.deepEqual(viewport(await settle()),viewport(fresh))
    assert.deepEqual(calls,mode==='1Hour'?[0,1,2,3,4,5,5,6]:[0,1,2,3,4,5,5])
  })
}

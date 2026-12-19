import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {hookFixture} from './reactHookFixture.mjs'

// Render the actual public control handlers in memory. Only the history
// effect is committed, and all requests are intercepted before rendering.
const {outputFiles:[entry]}=await build({bundle:true,write:false,format:'esm',target:'es2022',
  entryPoints:[fileURLToPath(new URL('../ui/stockResearch/publicIex.jsx',import.meta.url))]})
const {createIexDisplay}=await import('data:text/javascript;base64,'+Buffer.from(entry.text).toString('base64'))

function nodes(tree){
  if(Array.isArray(tree))return tree.flatMap(nodes)
  return tree&&tree.props?[tree,...nodes(tree.children)]:[]
}

function mount(t,{symbol='TSLA',online=true,reply}={}){
  const requests=[]
  const hooks=hookFixture(),inner=hooks.instance()
  t.after(()=>inner.dispose())
  const globals={location:new URL(online?'https://disketr.github.io/tidal-macro/':'http://localhost/'),
    document:new EventTarget(),window:Object.assign(new EventTarget(),{innerWidth:1280}),
    fetch:async url=>{
      requests.push(url)
      if(!reply)throw Error('offline')
      return {ok:true,text:async()=>JSON.stringify(typeof reply==='function'?reply(url):reply)}
    }}
  for(const [key,value] of Object.entries(globals)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key])
    Object.defineProperty(globalThis,key,{value,configurable:true})
  }
  const React={...hooks,useRef:current=>hooks.useState(()=>({current}))[0],useMemo:f=>f(),
    useReducer:(reduce,init)=>{const [v,set]=hooks.useState(init);return [v,a=>set(prev=>reduce(prev,a))]},
    createElement:(type,props,...children)=>({type,props:props||{},children})}
  const Display=createIexDisplay(React)
  const prefs={interactive:true,period:'intraday',session:'regular',range:'1D',kind:'candles',indicators:{kind:'SMA'},
    setPeriod:v=>prefs.period=v,setRange:v=>prefs.range=v,setKind:v=>prefs.kind=v,setSession:v=>prefs.session=v}
  const panel=hooks.snapshot(()=>Display({symbol,active:true,preferences:prefs})).children[0]
  function render(){
    const tree=inner.render(()=>panel.type(panel.props)),all=nodes(tree)
    const button=(key,value)=>all.find(n=>n.props[key]===value).props.onClick()
    return {grain:id=>button('data-grain',id),range:id=>button('data-lookback',id),
      session:id=>all.find(n=>n.props.change&&n.props.session).props.change(id),
      older:all.find(n=>n.props['data-load-older']==='')?.props.onClick,
      day:all.find(n=>n.children.includes('查看单日')),newer:all.find(n=>n.children.includes('单日有更新，可切换到单日查看')),
      bars:tree.props['data-iex-bars'],state:tree.props['data-history-state']}
  }
  return {prefs,requests,render,commit:async()=>{
    render();inner.commit();await new Promise(resolve=>setImmediate(resolve));return render()
  }}
}

function history(symbol,end='2026-12-18T21:00:00Z',offset=0){
  const day=d=>'2026-12-'+String(d-offset).padStart(2,'0')
  const sessions=[14,15,16,17,18].map(d=>{
    const tradingDate=day(d)
    return {tradingDate,opensAt:tradingDate+'T14:30:00Z',closesAt:tradingDate+'T21:00:00Z'}
  })
  const bars=sessions.flatMap(s=>Array.from({length:78},(_,i)=>({
    time:new Date(Date.parse(s.opensAt)+i*300000).toISOString(),open:99,high:101,low:98,close:100,volume:1
  }))).filter(b=>Date.parse(b.time)<Date.parse(end))
  const asOf='2026-12-19T10:00:00Z'
  const week={symbol,range:'1W',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'5Min',sessionFilter:'regular',
    requestedStart:day(12)+'T05:00:00Z',requestedEnd:end,tradingDate:day(18),asOf,fetchedThrough:end,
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
  for(const [mode,count] of [['1Hour',70],['15Min',260],['4Hour',20],['5Min',780],['1Hour',70]]){
    render().grain(mode)
    assert.equal(prefs.range,'1W')
    assert.equal((await commit()).bars,count)
  }
  assert.deepEqual(requests.map(u=>u.split('/').at(-1).split('?')[0]),['AMD.json','AMD.w1.json','AMD.w2.json'])
  render().range('1W')
  assert.equal(render().bars,35)
  render().range('1D')
  render().grain('15Min')
  assert.equal(prefs.range,'1W')
  render().range('1D')
  assert.equal(prefs.range,'1D')
})

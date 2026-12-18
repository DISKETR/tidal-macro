import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {corr,pct} from '../lib/research.ts'
import {readMarketSeries} from '../ui/market.js'
import {comparisonInputs,comparisonNote} from '../ui/observation.js'
import {calendarDependencyNote,chartRebaseNote,chartLock,dateIndexText,mainRecovery,lowFrequencySubset,plotValues,plotWindow} from '../ui/chartContext.js'
import {comparisonState,metricMode,paired,patchComparison,rangeSuggestion,ranges,readRoute,routeHash,visibleAssets} from '../ui/state.js'
import {clock,sample} from './observationFixtures.mjs'
import {hookFixture,mediaFixture} from './reactHookFixture.mjs'

const four=['btc','nasdaq','gold','usd']
const query='days=7&assets='+encodeURIComponent(four.join())
const market=readMarketSeries(sample(false))
const {series,records}=comparisonInputs(market,[...four,'cpi','m2','us10y','walcl'],clock)
const original=comparisonState('home','',query,market)
const plot=(state,m=series)=>plotWindow(m,state.assets,visibleAssets(state),state)

test('C01: the original and rebased 7-day windows use real same-date readings',()=>{
  const result=plot(original)
  assert.deepEqual(result.dates,['2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-14','2026-12-15'])
  assert.equal(plotValues(result.values,false)[0].at(-1),-6.4238)
  const hidden=patchComparison(original,{hidden:['nasdaq']})
  const rebased=plot(hidden)
  assert.deepEqual([rebased.dates[0],rebased.dates.at(-1),rebased.dates.length],['2026-12-09','2026-12-16',6])
  assert.equal(plotValues(rebased.values,false)[0].at(-1),-11.1929)
  const locked=patchComparison(hidden,{chartFrom:result.dates[0],chartTo:result.dates.at(-1)})
  const retained=plot(locked)
  assert.deepEqual(retained.dates,result.dates)
  assert.deepEqual(retained.values,result.values.filter((_,i)=>i!==1))
  assert.equal(plotValues(retained.values,false)[0].at(-1),-6.4238)
  const restore=patchComparison(locked,{hidden:[]})
  assert.deepEqual(plot(restore),result)
  const missing={...series,nasdaq:{...series.nasdaq,points:series.nasdaq.points.filter(([date])=>date!==locked.chartFrom)}}
  assert.deepEqual(plot(locked,missing),{dates:[],values:[],lockMissing:true})
  assert.match(comparisonNote(records,visibleAssets(hidden),rebased.dates),/盘中参考/)
  const stale=comparisonInputs(market,four,clock+3*86400000)
  assert.match(comparisonNote(stale.records,four,plot(original,stale.series).dates),/过期快照，截止 2026-12-15/)
})

test('C01: share, refresh and separate range/asset choices retain only the applicable assumptions',()=>{
  const fixed={...original,chartFrom:'2026-12-08',chartTo:'2026-12-15',pairDays:30}
  const hash=routeHash('cross','nasdaq',fixed)
  assert.deepEqual(comparisonState(...readRoute(hash),market),fixed)
  assert.equal(patchComparison(fixed,{days:90}).chartFrom,undefined)
  assert.equal(patchComparison(fixed,{days:90}).pairDays,30)
  assert.equal(patchComparison(fixed,{assets:[...four,'cpi']}).chartFrom,undefined)
  assert.equal(patchComparison(fixed,{assets:['btc','m2']}).pairDays,undefined)
  assert.equal(patchComparison(fixed,{hidden:['nasdaq']}).chartFrom,fixed.chartFrom)
  assert.equal(patchComparison(fixed,{hidden:['nasdaq']}).pairDays,undefined)
  for (const [from,to] of [['2026-02-30','2026-03-01'],['2026-12-15','2026-12-14'],
    ['2026-12-07','2026-12-15'],['2026-12-15','2026-12-15']]) assert.equal(chartLock(from,to,7),null)
})

test('C02: selected return and original curve use distinct endpoints and both recompute',()=>{
  const {dates,values}=plot(original)
  const chart=plotValues(values,false)
  const from=dates.indexOf('2026-12-11')
  const end=dates.indexOf('2026-12-15')
  assert.equal(pct(values[0][from],values[0][end]).toFixed(2),'-5.69')
  assert.equal(chart[0][end],-6.4238)
  assert.equal(dateIndexText(dates[from],from,dates.length),'2026-12-11 · 第 4 / 6 期')
  assert.equal(dateIndexText(dates[end],end,dates.length),'2026-12-15 · 第 6 / 6 期')
})

test('C03: zero/one-point main plots and rolling pairs get separately sufficient remedies',()=>{
  const cpi=[...four,'cpi']
  assert.deepEqual([7,30,90,365].map(days=>plotWindow(series,cpi,cpi,{days}).dates.length),[0,0,1,6])
  assert.deepEqual(mainRecovery(series,cpi,7,ranges),{days:365,name:'1年',count:6})
  assert.deepEqual(lowFrequencySubset(series,cpi,7),['cpi'])
  const m2=['btc','m2']
  assert.equal(plotWindow(series,m2,m2,{days:7}).dates.length,1)
  assert.deepEqual(mainRecovery(series,m2,7,ranges),{days:30,name:'1月',count:2})
  const state={days:7,lag:0,window:20}
  const pair=paired(series,m2,state)
  assert.equal(pair.count,0)
  const longer=rangeSuggestion(series,m2,state)
  assert.deepEqual(longer,{days:1095,name:'3年',count:35})
  const expanded=paired(series,m2,{...state,pairDays:longer.days})
  assert.equal(expanded.count,35)
  assert.equal(expanded.rollingDates.length,16)
  assert.equal(plotWindow(series,m2,m2,state).dates.length,1,'an independent pair window must not extend the plot')
  assert.equal(mainRecovery(series,['missing'],7,ranges),undefined)
  assert.deepEqual(lowFrequencySubset(series,['m2','cpi'],7),[])
})

test('C04: denominators and lagged endpoints follow the actual accepted change pairs',()=>{
  const state={days:7,window:20,lag:1}
  const forward=paired(series,four.slice(0,2),state)
  assert.equal(forward.dates.length,6)
  assert.equal(forward.count,4)
  assert.deepEqual(forward.spans,[['2026-12-09','2026-12-15'],['2026-12-08','2026-12-14']])
  assert.deepEqual(paired(series,four.slice(0,2),{...state,lag:-1}).spans,[...forward.spans].reverse())
  const separate=plotWindow(series,[...four,'walcl'],[...four,'walcl'],state)
  assert.deepEqual(separate.dates,['2026-12-02','2026-12-09'])
  assert.deepEqual(paired(series,four.slice(0,2),{...state,lag:0}).spans,
    [['2026-12-08','2026-12-15'],['2026-12-08','2026-12-15']])
  assert.equal(metricMode('us10y',series.us10y),'diff')
  assert.deepEqual(plotValues([[1,2,3],[4,4,4]],true),[[-1.225,0,1.225],[0,0,0]])
})

test('C04: the first net flow is not a denominator, but the first BTC close is',()=>{
  const row=(unit,values)=>({unit,points:values.map((v,i)=>['2026-12-0'+(i+1),v])})
  const run=(first,second=1,base=100)=>paired({
    btc:row('USD',[base,101,103,106]),etf:row('百万美元',[first,second,2,3])
  },['btc','etf'],{days:7,window:3,lag:0})
  const result=run(9999)
  assert.deepEqual(result,run(-9999))
  assert.notEqual(result.value,run(9999,4).value)
  assert.notEqual(result.value,run(9999,1,90).value)
  assert.equal(result.value,0.9998960274750024)
  assert.equal(result.count,3)
  assert.deepEqual(result.rolling,[null,null,null,result.value])
  assert.deepEqual(result.rollingDates,['2026-12-04'])
  assert.deepEqual(result.spans,[['2026-12-01','2026-12-04'],['2026-12-02','2026-12-04']])
})

test('C04: each leg reports its own input dates, while lagged rolling r stays on the later endpoint',()=>{
  const {series:pairSeries}=comparisonInputs(market,['btc','us10y','etf','ibitFlow'],clock)
  const date=d=>'2026-12-'+String(d).padStart(2,'0')
  const dates=[4,7,8,9,10,11].map(date)
  for(const [keys,lag,startA,endA,startB,endB] of [
    [['btc','etf'],1,7,11,7,10], [['btc','etf'],-1,4,10,8,11],
    [['etf','btc'],1,8,11,4,10], [['etf','btc'],-1,7,10,7,11],
    [['us10y','etf'],1,7,11,7,10], [['etf','us10y'],-1,7,10,7,11],
    [['etf','ibitFlow'],0,7,11,7,11],
    [['etf','ibitFlow'],1,8,11,7,10], [['etf','ibitFlow'],-1,7,10,8,11],
  ]) {
    const actual=paired(pairSeries,keys,{days:7,window:3,lag})
    const label=keys.join('/')+' lag='+lag
    assert.deepEqual(actual.dates,dates,label)
    assert.deepEqual(actual.spans,[[date(startA),date(endA)],[date(startB),date(endB)]],label)
    // Independent calendar alignment over the six known common dates; do not
    // derive the input rows or endpoints from paired().spans or positions.
    const [a,b]=keys.map(key=>{
      const map=new Map(pairSeries[key].points)
      return dates.slice(1).map((day,i)=>{
        const v=map.get(day), prev=map.get(dates[i])
        return key==='btc'?pct(prev,v):key==='us10y'?v-prev:v
      })
    })
    const n=5-Math.abs(lag)
    const left=a.slice(lag>0?1:0).slice(0,n),right=b.slice(lag<0?1:0).slice(0,n)
    assert.equal(actual.count,n,label)
    assert.equal(actual.value,corr(left,right),label)
    const trailing=Array.from({length:n-2},(_,i)=>corr(left.slice(i,i+3),right.slice(i,i+3)))
    assert.deepEqual(actual.rolling,[...Array(dates.length-trailing.length).fill(null),...trailing],label)
    assert.deepEqual(actual.rollingDates,dates.slice(-trailing.length),label)
  }
})

test('C04: zero, one and two accepted pairs do not imply a correlation or an extra flow input',()=>{
  const {series:pairSeries}=comparisonInputs(market,['btc','etf'],clock)
  for(const [lag,count,spans] of [
    [5,0,[]],[-5,0,[]],
    [4,1,[['10','11'],['07','07']]],[-4,1,[['04','07'],['11','11']]],
    [3,2,[['09','11'],['07','08']]],[-3,2,[['04','08'],['10','11']]],
  ]) {
    const result=paired(pairSeries,['btc','etf'],{days:7,window:5,lag})
    assert.equal(result.count,count)
    assert.deepEqual(result.spans,spans.map(leg=>leg.map(day=>'2026-12-'+day)))
    assert(Number.isNaN(result.value))
    assert.deepEqual(result.rolling,[null,null,null,null,null,null])
    assert.deepEqual(result.rollingDates,[])
  }
})

test('C04 precision: real 11/18–25 constant EFFR is exactly zero σ after route cutoff and alignment',()=>{
  // Exact readings and source metadata from the public 10:56:02 Beijing
  // snapshot, SHA-256 6d055f01c866269d4e60a12f7c4986645ca336cbca3dfc5517ed0c7f011190db.
  const dates=[18,19,20,23,24,25].map(day=>'2026-11-'+day)
  const btc=[62987.265625,61901.8203125,58798.98046875,61210.984375,59747.765625,60378.19921875]
  const snapshot=readMarketSeries({asOf:'2026-12-16T02:56:02Z',series:{
    btc:{...market.btc,asOf:'2026-12-16T02:40:57Z',retrievedAt:'2026-12-16T02:41:04Z',
      points:[...dates.map((date,i)=>[date,btc[i]]),['2026-12-16',44776.6484375]]},
    effr:{...market.effr,asOf:'2026-12-14',retrievedAt:'2026-12-16T01:41:03Z',
      points:[...dates.map(date=>[date,3.88]),['2026-12-14',4.14]]},
  }})
  const selection=comparisonState(...readRoute('#cross/effr?days=7&assets=btc%2Ceffr&through=2026-11-25'),snapshot)
  const {series}=comparisonInputs(snapshot,selection.assets,Date.parse('2026-12-16T03:10:00Z'),selection.through)
  const chart=plotWindow(series,selection.assets,visibleAssets(selection),selection)
  assert.deepEqual(chart.dates,dates)
  assert.deepEqual(chart.values[1],Array(6).fill(3.88))
  const [price,rate]=plotValues(chart.values,true)
  assert.deepEqual(rate,[0,0,0,0,0,0])
  assert.deepEqual(price,[1.556,0.771,-1.476,0.270,-0.789,-0.333])
  const pair=paired(series,selection.assets,selection)
  assert.equal(pair.count,5)
  assert(Number.isNaN(pair.value))
  assert.deepEqual(pair.rollingDates,[])
})

test('C04 precision: exact constants, real one-ULP movement, subnormals and extreme finite values',()=>{
  const adjacent=3.8800000000000003
  assert(adjacent>3.88)
  const cases=[
    [[],[]], [[0,-0,0],[0,0,0]], [Array(6).fill(-3.88),Array(6).fill(0)],
    [Array(6).fill(Number.MAX_VALUE),Array(6).fill(0)],
    [[3.88,adjacent],[-1,1]], [[0,Number.MIN_VALUE],[-1,1]],
    [[-Number.MIN_VALUE,0,Number.MIN_VALUE],[-1.225,0,1.225]],
    [[Number.MAX_VALUE,-Number.MAX_VALUE,0],[1.225,-1.225,0]],
    [[Number.MAX_VALUE*(1-Number.EPSILON),Number.MAX_VALUE],[-1,1]],
    [[-4,-3,-2],[-1.225,0,1.225]], [[-2,0,2],[-1.225,0,1.225]],
    [[1,2,3],[-1.225,0,1.225]],
  ]
  for (const [raw,expected] of cases) assert.deepEqual(plotValues([raw],true)[0],expected,JSON.stringify(raw))
  assert.deepEqual(plotValues([[100,100,110]],false),[[0,0,10]],'percentage return must stay untouched')
})

test('C04 precision: constant flow levels yield no r without removing valid pairs',()=>{
  const row=values=>({unit:'百万美元',points:values.map((value,i)=>['2026-12-0'+(i+1),value])})
  const flat=Array(7).fill(3.88)
  const state={days:7,window:5,lag:0}
  const result=paired({etf:row(flat),ibitFlow:row(flat)},['etf','ibitFlow'],state)
  assert(Number.isNaN(result.value))
  assert.equal(result.count,6)
  assert.deepEqual(result.rollingDates,[])
  assert.deepEqual(result.rolling,Array(7).fill(null))
  assert.deepEqual(result.spans,[['2026-12-02','2026-12-07'],['2026-12-02','2026-12-07']])
  const moving=[...flat.slice(0,-1),3.8800000000000003]
  const changed=paired({etf:row(moving),ibitFlow:row(moving)},['etf','ibitFlow'],state)
  assert.equal(changed.count,6)
  assert.equal(changed.value,1)
  assert.deepEqual(changed.rollingDates,['2026-12-07'])
})

test('C04 Pearson: one-ULP movement remains correlated with no spurious sign reversal',()=>{
  const high=3.8800000000000003
  const near=[...Array(5).fill(3.88),high]
  assert.equal(corr(near,[2,2,2,2,2,3]),1)
  // Only one high entry per leg, at different dates. Centered covariance
  // is -1/n and each centered sum of squares is 1-1/n.
  assert(Math.abs(corr(near,[...near].reverse())+1/5)<1e-15)
  for (const magnitude of [.25,.24999999999999956])
    assert.equal(corr([0,0,magnitude,0],[-4,1,-1,0]),0)
})

test('C04 Pearson: finite extreme and subnormal amplitudes do not change r or admit constant input',()=>{
  const big=Number.MAX_VALUE, small=Number.MIN_VALUE
  for(const [leg,other,expected] of [
    [[1e80,2e80,3e80],[1,2,3],1],
    [[1e-90,2e-90,3e-90],[1,2,3],1],
    [[-small,0,small],[1,2,3],1],
    [[big,-big,0],[2,-2,0],1],
    [[big/2,0,-big/2],[1,2,3],-1],
  ]) assert(Math.abs(corr(leg,other)-expected)<1e-15,JSON.stringify(leg))
  for(const leg of [[big,big,big],[small,small,small],[0,-0,0],[0,Infinity,1],[0,NaN,1]])
    assert(Number.isNaN(corr(leg,[1,2,3])))
  assert(Number.isNaN(corr([1,2],[3,4])))
  assert(Number.isNaN(corr([1,2,3],[3,4])))
})

test('C04 Pearson: stable full and last rolling windows retain their actual endpoints and counts',()=>{
  const row=values=>({unit:'百万美元',points:values.map((value,i)=>['2026-12-0'+(i+1),value])})
  const state={days:7,window:5,lag:0}
  const near=[...Array(5).fill(3.88),3.8800000000000003]
  const run=other=>paired({etf:row([0,...near]),ibitFlow:row([0,...other])},['etf','ibitFlow'],state)
  const same=run([2,2,2,2,2,3])
  assert.equal(same.count,6)
  assert.equal(same.value,1)
  assert.deepEqual(same.rolling,[null,null,null,null,null,null,1])
  assert.deepEqual(same.rollingDates,['2026-12-07'])
  assert.deepEqual(same.spans,[['2026-12-02','2026-12-07'],['2026-12-02','2026-12-07']])
  const separated=run([2,2,3,2,2,2])
  assert.equal(separated.count,same.count)
  assert.deepEqual(separated.spans,same.spans)
  assert.deepEqual(separated.rollingDates,same.rollingDates)
  assert(Math.abs(separated.value+1/5)<1e-15)
  assert(Math.abs(separated.rolling.at(-1)+1/4)<1e-15)
})

test('C01a: locked hidden dates disclose cache and expiry without changing visible quote trust',()=>{
  const input=sample(false)
  input.series.gold.points=input.series.gold.points.filter(([date])=>date!=='2026-12-09')
  input.series.gold.cached=true
  const market=readMarketSeries(input)
  const route='#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd&hidden=gold&chartFrom=2026-12-08&chartTo=2026-12-10'
  const state=comparisonState(...readRoute(route),market)
  const {series,records}=comparisonInputs(market,state.assets,clock)
  const visible=visibleAssets(state)
  const locked=plotWindow(series,state.assets,visible,state)
  assert.deepEqual(locked.dates,['2026-12-08','2026-12-10'])
  assert(!comparisonNote(records,visible,locked.dates).includes('缓存历史'))
  const label=()=> '黄金'
  assert.match(calendarDependencyNote(records,state.hidden,locked.dates,true,label),/未绘制的 黄金 仅约束锁定日历.*缓存历史/)
  assert.equal(calendarDependencyNote(records,state.hidden,locked.dates,false,label),'')
  assert.match(calendarDependencyNote({...records,gold:{...records.gold,expired:true}},state.hidden,locked.dates,true,label),/过期快照，截止 2026-12-10/)
  const before=commonForDates(series,state,state.assets), after=commonForDates(series,state,visible)
  assert.equal(before[0],after[0])
  assert.equal(before.at(-1),after.at(-1))
  const description=chartRebaseNote(before,after,false)
  assert.match(description,/首末日不变，中间共同观测日有变；共同观测 5 → 6 期/)
  assert.doesNotMatch(description,/基准 .*→|末日 .*→/)
})

function commonForDates(series,state,keys) {
  const reset={...state,chartFrom:undefined,chartTo:undefined}
  return plotWindow(series,keys,keys,reset).dates
}


const {outputFiles:[bundle]}=await build({
  stdin:{contents:"export {createComparison} from './ui/comparison.jsx'",
    resolveDir:fileURLToPath(new URL('../',import.meta.url))},
  write:false,bundle:true,format:'esm',target:'es2022',
})
const {createComparison}=await import('data:text/javascript;base64,'+Buffer.from(bundle.text).toString('base64'))

const m2='#cross/m2?days=7&assets=btc%2Cm2'
const lock='#cross/gold?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd&hidden=nasdaq&chartFrom=2026-12-08&chartTo=2026-12-15'
const text=n=>Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : n ?? ''
const flat=n=>Array.isArray(n) ? n.flatMap(flat) : n?.props ? [n,...flat(n.props.children)] : []
const tag=(nodes,type,label)=>nodes.find(n=>n.type===type &&
  (label instanceof RegExp ? label.test(text(n)) : text(n)===label || n.props['aria-label']===label))

// Use actual JSX callbacks, links, state and filtered data in a controlled
// DOM frame, including the comparison's mounted passive effects and cleanup.
// The browser driver covers the actual keyboard, touch and layout.
function scenario(hash,snapshot,run,{keyboardVisible=false,delegated=false,baseTop=300,buttonHeight=26}={}) {
  const frames=new Map(),calls=[],listeners=new Map(),hooks=new Map(),scrolls=[],measurements=[]
  let y=0,frameId=0,brokenFocus
  const lifecycle=hookFixture(), media=mediaFixture()
  const outer=lifecycle.instance(), comparison=lifecycle.instance()
  let pair
  const hist={state:{tidalEntry:'this-visit'}}
  const loc={get hash(){return hash},get href(){return 'https://example.invalid/tidal-macro/'+hash}}
  const view={location:loc,innerHeight:844,visualViewport:{offsetTop:12,height:820},matchMedia:media.matchMedia,
    requestAnimationFrame(cb) {frames.set(++frameId,cb);return frameId},
    cancelAnimationFrame(id) {frames.delete(id)},
  }
  let modal=false, model,scope,slot
  const header={contains:()=>false,getBoundingClientRect:()=>({bottom:64})}
  const main={querySelector:()=>header}
  const doc={defaultView:view,body:{},elementFromPoint(x,top){
    return x>0 && top>=64 && top<=832 ? doc.activeElement : doc.body
  },querySelector(selector){
    if(selector==='dialog[open]')return modal ? {} : null
    if(selector==='.compare .seg button[aria-pressed=true]')
      return model.find(p=>p.type==='button'&&p.props.ref&&p.props['aria-pressed'])?.props.ref.current
  },addEventListener(type,listener){
    if(!listeners.has(type))listeners.set(type,new Set())
    listeners.get(type).add(listener)
  },removeEventListener(type,listener){listeners.get(type)?.delete(listener)}}
  doc.activeElement=doc.body
  const fire=(type,target=doc.activeElement)=>[...(listeners.get(type)??[])].forEach(fn=>fn({type,target}))
  const dom=label=>({
    label,isConnected:true,ownerDocument:doc,tabIndex:0,matches:s=>s===':focus-visible'&&keyboardVisible,
    closest:s=>s==='main'?main:null,contains:node=>node===doc.activeElement,
    getBoundingClientRect() {
      measurements.push({label,y})
      return {top:baseTop-y,bottom:baseTop+buttonHeight-y,left:30,right:150,width:120,height:buttonHeight}
    },
    scrollIntoView(options){scrolls.push({label,y,options});y=0},
    focus(options){
      if(label===brokenFocus) throw Error('controlled focus failure')
      calls.push({label,options})
      doc.activeElement=this
      fire('focusin',this)
      if (delegated && /^([17]日|1月)$/.test(label))
        model.find(n=>n.props.className==='panel compare').props.onFocus({target:this})
    },
  })
  const step=()=>{for(const [id,cb] of [...frames])if(frames.delete(id))cb()}
  const react={
    Fragment:Symbol('Fragment'),createElement:(type,props,...children)=>({type,props:{...props,children}}),
    useMemo:f=>f(),useState:lifecycle.useState,useEffect:lifecycle.useEffect,useId:lifecycle.useId,useLayoutEffect:lifecycle.useLayoutEffect,
    useRef(initial) {
      const list=hooks.get(scope)??[]
      hooks.set(scope,list)
      return list[slot++]??(list[slot-1]={current:initial})
    },
  }
  const Chart=Symbol('Chart'), Comparison=createComparison({React:react,Chart,ChartDialog:Chart,Source:Chart,CompareIcon:Chart,events:[]})
  const selection=()=>comparisonState(...readRoute(hash),snapshot)
  const render=(n,label,instance)=>{
    scope=label;slot=0
    return instance.render(()=>flat(n.type(n.props)))
  }
  function refresh() {
    const [name,focus]=readRoute(hash)
    const node=outer.render(()=>Comparison({m:snapshot,now:clock,full:name==='cross',selection:selection(),focus,
      update(patch) {
        const next=patchComparison(selection(),patch)
        hash=routeHash(name,name==='cross' ? visibleAssets(next)[1]||'' : focus,next)
        refresh()
      }}))
    model=render(node,'main',comparison)
    const sub=model.find(n=>n.type?.name==='Correlation')
    if(sub){
      pair??=lifecycle.instance()
      model.push(...render(sub,'pair',pair))
    }else if(pair){
      pair.dispose()
      pair=undefined
    }
    for(const n of model)if(n.props.ref) {
      const label=n.props['aria-label']||text(n)
      const ref=n.props.ref
      if(ref.current && ref.current.label!==label) {
        ref.current.isConnected=false
        if(doc.activeElement===ref.current)doc.activeElement=doc.body
        ref.current=null
      }
      ref.current ||= dom(label)
    }
    pair?.commit()
    comparison.commit()
    outer.commit()
  }
  const globals={document:doc,window:view,location:loc,history:hist,requestAnimationFrame:view.requestAnimationFrame}
  const saved=Object.fromEntries(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  for(const [key,value] of Object.entries(globals))
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  try {
    refresh()
    const activate=(label,{retained=false,unfocused=false}={})=>{
      const node=tag(model,'button',label)
      assert(node,'actual action '+label)
      const trigger=dom(text(node))
      if(!unfocused)doc.activeElement=trigger
      node.props.onClick({currentTarget:trigger})
      if(!retained && !tag(model,'button',trigger.label)) {
        trigger.isConnected=false
        if(doc.activeElement===trigger)doc.activeElement=doc.body
      }
      return trigger
    }
    return run({doc,calls,fire,dom,activate,selection,
      get hash(){return hash},set hash(value){hash=value},
      set modal(value){modal=value},
      nextVisit(){hist.state={tidalEntry:'another-visit'}},
      step,scrolls,measurements,
      get y(){return y},set y(value){y=value},
      get pending(){return frames.size},
      rejectFocus(label){brokenFocus=label},
      focusPeriod(){model.find(n=>n.type==='button'&&n.props.ref&&n.props['aria-pressed']).props.ref.current.focus()},
      flush(){
        for(let attempts=0;frames.size&&attempts<8;attempts++) step()
        assert.equal(frames.size,0,'no orphaned frame')
        assert.equal([...listeners.values()].reduce((n,s)=>n+s.size,0),0,'frame must clean up intent listeners')
      },
      get nodes(){return model},
    })
  } finally {
    try{
      pair?.dispose()
      comparison.dispose()
      outer.dispose()
      assert.equal(media.count('(forced-colors: active)'),0,'unmount releases the forced-color listener')
      assert.equal(media.count('(prefers-color-scheme: light)'),0,'unmount releases the scheme listener')
    }finally{
      for(const [key,descriptor] of Object.entries(saved)) {
        if(descriptor)Object.defineProperty(globalThis,key,descriptor)
        else delete globalThis[key]
      }
    }
  }
}
const expectFocus=(f,label)=>assert.deepEqual(f.calls,[{label,options:{preventScroll:true}}])

test('C03 focus: removing the pair reset transfers the active control and only clears pairDays',()=>{
  scenario(m2+'&pairDays=1095',market,f=>{
    const trigger=f.activate('配对改回主图区间')
    assert.equal(trigger.isConnected,false)
    assert.equal(f.hash,m2)
    assert.equal(f.selection().pairDays,undefined)
    f.flush()
    expectFocus(f,'滚动窗口')
  })
})

test('C01 focus: unlock when a hidden valuation leg is missing retains all assets and restores the active period',()=>{
  const missing={...market};delete missing.nasdaq
  scenario(lock,missing,f=>{
    const trigger=f.activate('解除窗口锁定')
    assert.equal(trigger.isConnected,false)
    assert.deepEqual(f.selection().assets,['btc','nasdaq','gold','usd'])
    assert.deepEqual(f.selection().hidden,['nasdaq'])
    assert(!f.hash.includes('chartFrom='))
    f.flush()
    expectFocus(f,'7日')
  })
  scenario(lock,market,f=>{
    const trigger=f.activate('解除窗口锁定',{retained:true})
    assert(tag(f.nodes,'button','锁定原窗口'))
    f.flush()
    assert.equal(f.doc.activeElement,trigger,'that same live button still belongs to the reader')
    assert.deepEqual(f.calls,[])
  })
})

test('C03 focus: existing recovery moves focus even when a successful action happens to retain its button',()=>{
  scenario(m2,market,f=>{
    const trigger=f.activate(/仅配对扩至3年/,{retained:true})
    assert.equal(trigger.isConnected,true)
    assert.equal(f.selection().pairDays,1095)
    assert.equal(f.selection().days,7)
    f.flush()
    expectFocus(f,'滚动窗口')
  })
  scenario(m2,market,f=>{
    f.activate(/主图扩至1月/)
    assert.equal(f.selection().days,30)
    assert.equal(f.selection().pairDays,undefined)
    f.flush()
    expectFocus(f,'1月')
  })
})

test('C03 focus: another real control, modal, or navigation wins over either delayed recovery',()=>{
  const cancel=[
    ['focus still on another control',f=>f.dom('other').focus()],
    ['focus briefly moved before its own removal',f=>{f.dom('other').focus();f.doc.activeElement=f.doc.body}],
    ['next keyboard movement',f=>f.fire('keydown')],
    ['next pointer interaction',f=>f.fire('pointerdown')],
    ['reader scrolls',f=>f.fire('wheel')],
    ['active modal',f=>{f.modal=true}],
    ['new chart query',f=>{f.hash=m2+'&lag=1'}],
    ['same address, new entry',f=>f.nextVisit()],
  ]
  for(const trigger of [/仅配对扩至3年/,/主图扩至1月/])for(const [reason,change] of cancel){
    scenario(m2,market,f=>{
      f.activate(trigger)
      change(f)
      const user=f.doc.activeElement,actionCount=f.calls.length
      f.flush()
      assert.equal(f.doc.activeElement,user,reason)
      assert.equal(f.calls.length,actionCount,reason)
    })
  }
})

test('C03 focus: unfocused touch/programmatic activation changes data but cannot claim focus',()=>{
  scenario(m2,market,f=>{
    f.doc.activeElement=f.dom('reader')
    f.activate(/仅配对扩至3年/,{unfocused:true})
    assert.equal(f.selection().pairDays,1095)
    f.flush()
    assert.equal(f.doc.activeElement.label,'reader')
    assert.deepEqual(f.calls,[])
  })
})


test('C03 reveal: after a real model focus handoff later reader intent owns the scroll, not the delayed frame',()=>{
  const later=[
    ['wheel is already in progress',f=>f.fire('wheel')],
    ['new touch gesture',f=>f.fire('touchstart')],
    ['new pointer gesture',f=>f.fire('pointerdown')],
    ['reader changes a form field',f=>f.fire('input')],
    ['reader confirms a form change',f=>f.fire('change')],
    ['reader starts navigation with a key',f=>f.fire('keydown')],
    ['another control becomes active',f=>f.dom('other').focus()],
    ['modal opens',f=>{f.modal=true}],
    ['same URL reaches another history entry',f=>f.nextVisit()],
    ['new route fragment',f=>{f.hash=m2+'&lag=1'}],
    ['old chart control is disconnected',f=>{f.doc.activeElement.isConnected=false}],
  ]
  for(const [name,interaction] of later)for(const late of [false,true]){
    scenario(m2+'&pairDays=1095',market,f=>{
      f.activate('配对改回主图区间')
      f.step()
      assert.equal(f.doc.activeElement.label,'滚动窗口')
      if(late)f.step()
      interaction(f)
      f.y=720
      const intended=f.doc.activeElement
      f.flush()
      assert.equal(f.y,720,name)
      assert.equal(f.doc.activeElement,intended,name+' must not blur the chart or the next control')
      assert.deepEqual(f.scrolls,[],name)
    },{keyboardVisible:true})
  }
})

test('C01 reveal: main group delegation shares a single managed reveal and cannot restore a reader-displaced view',()=>{
  for(const interruption of ['wheel','touchstart']){
    scenario(m2,market,f=>{
      f.activate(/主图扩至1月/)
      f.step()
      assert.equal(f.doc.activeElement.label,'1月')
      assert.deepEqual(f.measurements,[{label:'1月',y:0}],'delegated onFocus must not schedule a second reveal')
      f.fire(interruption)
      assert.equal(f.pending,0,'new reader intent stops the queued animation frame immediately')
      f.y=765
      f.flush()
      assert.equal(f.y,765)
      assert.equal(f.doc.activeElement.label,'1月')
      assert.deepEqual(f.scrolls,[])
    },{keyboardVisible:true,delegated:true})
  }
})

test('C01/C03 reveal: managed chart recheck still corrects late native sticky occlusion when no new intent occurs',()=>{
  for(const settings of [
    [m2+'&pairDays=1095','配对改回主图区间','滚动窗口',false],
    [m2,/主图扩至1月/,'1月',true],
  ]){
    const [hash,action,target,delegated]=settings
    scenario(hash,market,f=>{
      f.activate(action)
      f.step() // initial handoff, already in view
      assert.equal(f.doc.activeElement.label,target)
      assert.deepEqual(f.scrolls,[])
      f.y=249 // native geometry drift under sticky header; no reader input
      f.step()
      assert.deepEqual(f.scrolls,[])
      f.flush()
      assert.equal(f.y,0)
      assert.deepEqual(f.measurements,[{label:target,y:0},{label:target,y:249}])
      assert.deepEqual(f.scrolls,[{label:target,y:249,options:{block:'center',inline:'nearest',behavior:'instant'}}])
    },{keyboardVisible:true,delegated})
  }
})

test('C01 reveal: a previous native-focus callback on the same live range cannot outrun the newer managed intent',()=>{
  const missing={...market};delete missing.nasdaq
  scenario(lock,missing,f=>{
    f.focusPeriod()
    f.activate('解除窗口锁定')
    f.step()
    assert.equal(f.doc.activeElement.label,'7日')
    f.fire('wheel')
    f.y=650
    f.flush()
    assert.equal(f.y,650)
    assert.equal(f.doc.activeElement.label,'7日')
    assert.deepEqual(f.scrolls,[])
  },{keyboardVisible:true,delegated:true})
})

test('C01 reveal: ordinary native Tab still gets its delayed sticky-header correction',()=>{
  scenario(m2,market,f=>{
    f.focusPeriod()
    assert.deepEqual(f.scrolls,[])
    f.y=249
    f.step()
    assert.deepEqual(f.scrolls,[])
    f.flush()
    assert.equal(f.y,0)
    assert.deepEqual(f.measurements,[{label:'7日',y:0},{label:'7日',y:249}])
    assert.equal(f.scrolls.length,1)
  },{keyboardVisible:true,delegated:true})
})


test('C03 reveal: an exceptional handoff still releases its watcher for the next independent reader action',()=>{
  scenario(m2+'&pairDays=1095',market,f=>{
    f.activate('配对改回主图区间')
    f.rejectFocus('滚动窗口')
    assert.throws(()=>f.step(),/controlled focus failure/)
    assert.equal(f.pending,0)
    f.flush()
    const next=f.dom('new focus')
    next.focus()
    assert.equal(f.doc.activeElement,next)
    assert.deepEqual(f.scrolls,[])
  },{keyboardVisible:true})
})

test('C03 reveal: both low-frequency touch actions bring the managed active range into physical view without a focus ring',()=>{
  const cpi='#cross/nasdaq?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd%2Ccpi'
  const paths=[
    [cpi,/主图扩至1年/,'1年',241,-67,365],
    [m2,/主图扩至1月/,'1月',137,-9,30],
  ]
  for(const [hash,action,range,initialY,oldTop,days] of paths){
    scenario(hash,market,f=>{
      // The chart's active interval is hidden under the header/offscreen
      // after a touch activation, even though it is the real focused node.
      f.y=initialY
      f.activate(action)
      assert.equal(f.selection().days,days)
      f.step()
      assert.equal(f.doc.activeElement.label,range)
      assert.equal(f.doc.activeElement.matches(':focus-visible'),false)
      assert.deepEqual(f.scrolls,[
        {label:range,y:initialY,options:{block:'center',inline:'nearest',behavior:'instant'}},
      ])
      assert.equal(f.y,0)
      f.flush()
      assert.equal(f.scrolls.length,1,'a visible target does not get moved again')
    },{delegated:true,baseTop:initialY+oldTop,buttonHeight:44})
  }
})

test('C03 reveal: the same managed touch target stays active but subsequent touch or wheel can leave it out of view',()=>{
  for(const event of ['touchstart','wheel']){
    scenario(m2,market,f=>{
      f.y=290
      f.activate(/主图扩至1月/)
      f.step()
      const intent=f.doc.activeElement
      assert.equal(intent.label,'1月')
      assert.equal(f.scrolls.length,1)
      assert.equal(f.y,0)
      f.step()
      f.fire(event)
      f.y=760
      f.flush()
      assert.equal(f.y,760)
      assert.equal(f.doc.activeElement,intent)
      assert.equal(f.scrolls.length,1)
    },{delegated:true})
  }
})

test('C03 reveal: normal pointer focus is not a managed handoff and never forces viewport alignment',()=>{
  scenario(m2,market,f=>{
    f.y=312
    f.focusPeriod()
    f.flush()
    assert.equal(f.doc.activeElement.label,'7日')
    assert.equal(f.doc.activeElement.matches(':focus-visible'),false)
    assert.equal(f.y,312)
    assert.deepEqual(f.measurements,[])
    assert.deepEqual(f.scrolls,[])
  },{delegated:true})
})


test('C03 reveal: a managed touch target that already fits the visible viewport is not moved',()=>{
  scenario(m2,market,f=>{
    f.y=100
    f.activate(/主图扩至1月/)
    f.flush()
    assert.equal(f.doc.activeElement.label,'1月')
    assert.equal(f.doc.activeElement.matches(':focus-visible'),false)
    assert.equal(f.y,100)
    assert.deepEqual(f.scrolls,[])
  },{delegated:true,buttonHeight:44})
})

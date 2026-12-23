import test from 'node:test'
import assert from 'node:assert/strict'
import snapshot from '../public/store/market.json' with {type:'json'}
import {change} from '../lib/research.ts'
import {globalGroups,globalInfo,globalMarket,globalSeriesCheck,globalSeriesIssue} from '../ui/globalMarkets.js'
import {readMarketSeries} from '../ui/market.js'
import {observation} from '../ui/observation.js'
import {comparisonState,metricMode,ranges,routeHash} from '../ui/state.js'

// Synthetic values on the collector's real contracts. Rates observe the
// previous US business day. The other series can still be in progress.
const batch='2026-12-23T04:04:02Z'
const now=Date.parse(batch)+1000
const dates=['2026-12-17','2026-12-18','2026-12-21','2026-12-22','2026-12-23']
const samples={
  us2y:[4.7,4.8,4.78,4.74],us10y:[4.65,4.8,4.93,4.88],real:[-0.1,0,2.8,2.79],curve:[-5,0,15,14],
  usd:[100,104,104,105,106],usdjpy:[153,154,155,160,161],usdcny:[7,7,6.99,6.98,6.97],
  gold:[3600,3601,3650,3600,3612],silver:[40,41,42,43,44],copper:[5,5,5,5,5.01],
  oil:[84,83,82,81,80],brent:[90,90,90,90,90],
}
function fixture(errors={}) {
  const series={}
  for (const [id,values] of Object.entries(samples)) {
    const points=values.map((v,i)=>[dates[i],v])
    const asOf=values.length===4 ? dates[3] : dates[4]+'T03:54:02Z'
    const {name,source,url,unit,frequency,delay,derived}=snapshot.series[id]
    series[id]={name,source,url,unit,frequency,delay,derived,points,asOf,retrievedAt:batch}
  }
  return readMarketSeries({asOf:batch,errors,series})
}
const read=(series,id,at=now)=>globalMarket(series,id,7,at).active
const row=(model,id)=>model.rows.find(r=>r.id===id)

test('the four desks pin the 12 feed identities, units, precision and trading-hours references',()=>{
  const series=fixture()
  assert.deepEqual(Object.values(globalGroups).flatMap(g=>g.ids),Object.keys(samples))
  for (const [id,values] of Object.entries(samples)) {
    const {active:a,rows,group}=globalMarket(series,id,90,now)
    assert.deepEqual(rows.map(r=>r.id),globalGroups[group].ids)
    for (const key of ['name','unit','frequency','source','url','delay','retrievedAt','asOf','snapshotAt'])
      assert.equal(a[key],series[id][key],id+' '+key)
    assert.equal(a.value,values.at(-1))
    assert.equal(a.date,dates[values.length-1])
    assert.deepEqual(a.points,series[id].points)
    assert.equal(a.issue,'')
    assert(a.note && a.symbol && a.session && Number.isInteger(a.digits))
    assert.match(a.sessionUrl,/^https:\/\//)
    if (group==='rates') {
      assert.equal(a.provisional,false)
      assert.equal(a.change.unit,'bp')
      assert.equal(a.change.pct,null)
    } else {
      assert.equal(a.provisional,true)
      assert.match(a.warning,/未确认收盘/)
      assert.equal(a.change.unit,series[id].unit)
      assert.equal(a.change.delta,+((values.at(-1)-values.at(-2)).toFixed(8)))
      assert(Math.abs(a.change.pct-(values.at(-1)/values.at(-2)-1)*100)<1e-10)
      if (group!=='fx') assert.match(a.delay,/换月/)
    }
  }
  assert.match(globalInfo('gold').note,/金衡盎司/)
  assert.match(globalInfo('brent').note,/NYMEX/)
  assert.match(globalInfo('usdjpy').note,/1 美元.*日元/)
  assert.match(globalInfo('usdcny').note,/1 美元.*人民币/)
  assert.equal(read(series,'usd').change.unit,'点')
})

test('P3-129-D1: a spread in bp is differenced once, including zero and inversion on legacy routes',()=>{
  const series=fixture()
  const {active:a,rows}=globalMarket(series,'curve',7,now)
  assert.deepEqual(a.change,{from:dates[2],to:dates[3],base:15,value:14,delta:-1,unit:'bp',pct:null})
  assert.deepEqual(rows.map(r=>r.change.delta),[-4,-5,-1,-1])
  assert.deepEqual(rows.map(r=>r.comparison.delta),[4,23,289,19])
  for (const [count,text] of [[2,'+5.00 bp'],[3,'+15.00 bp'],[4,'-1.00 bp']]) {
    const points=series.curve.points.slice(0,count)
    const item={...series.curve,points,asOf:points.at(-1)[0]}
    assert.equal(change(item),text)
    assert.equal(observation('curve',item,now).delta,text)
  }
  assert.equal(metricMode('curve',{unit:'bp',points:series.curve.points.slice(-2)}),'diff')
  assert.equal(metricMode('us10y',series.us10y),'diff')
  assert.equal(metricMode('usd',series.usd),'ret')
  assert.equal(change(series.us10y),'-5.00 bp')
  assert.equal(change(series.usdjpy),'+0.63%')
  assert.equal(change({...series.curve,points:[]}), '—')
  assert.equal(read(series,'brent').change.pct,0)
})

test('exact spread inputs are required even when only one side has moved to another date',()=>{
  for (const corrupt of [
    s=>delete s.us2y, s=>s.us10y.points.pop(), s=>s.us10y.points.at(-1)[1]++,
    s=>s.us2y.name=s.us10y.name, s=>s.curve.derived=false,
    s=>s.us2y.snapshotAt='2026-12-23T04:04:03Z', s=>s.curve.points.at(-1)[1]=1400,
  ]) {
    const series=fixture()
    corrupt(series)
    const a=read(series,'curve')
    assert(a.issue)
    assert.equal(a.value,null)
    assert.equal(a.change,null)
    assert.equal(a.comparison,null)
    assert(!a.points.some(([d])=>d===dates[3]))
  }
  const series=fixture()
  series.us2y.points.splice(2,1)
  const a=read(series,'curve')
  assert.equal(a.value,14)
  assert.deepEqual(a.breaks,[dates[3]])
  assert.equal(a.change,null)
  assert.equal(a.comparison.delta,19)
})

test('only one exact interval is used across the desk, while the latest pair remains independent',()=>{
  const m=fixture()
  m.usd.points.pop()
  m.usd.asOf=dates[3]+'T18:00:00Z'
  m.usdjpy.points.shift()
  const model=globalMarket(m,'usdcny',7,now)
  assert.deepEqual([model.from,model.to],[dates[0],dates[4]])
  for (const [id,missing] of [['usd',dates[4]],['usdjpy',dates[0]]]) {
    const r=row(model,id)
    assert.equal(r.comparison,null)
    assert(r.comparisonIssue.includes(missing))
    assert(r.change)
  }
  const earlier=globalMarket(m,'usd',7,now)
  const peer=row(earlier,'usdcny')
  assert.deepEqual([peer.change.from,peer.change.to],[dates[3],dates[4]])
  assert.deepEqual([peer.comparison.from,peer.comparison.to],[dates[0],dates[3]])
  assert.equal(peer.comparison.value,6.98)
  m.usdcny.snapshotAt='2026-12-23T04:04:03Z'
  assert.match(row(globalMarket(m,'usd',7,now),'usdcny').comparisonIssue,/批次/)
})

test('P3-129-D2: both missing or cached endpoints are identified without shifting the interval',()=>{
  const m=fixture()
  const issue=()=>{
    const peer=row(globalMarket(m,'usdcny',7,now),'usd')
    assert.equal(peer.comparison,null)
    return peer.comparisonIssue
  }
  m.usd.points.pop()
  m.usd.asOf=dates[3]+'T18:00:00Z'
  assert.equal(issue(),dates[4]+' 缺测')
  m.usd.cached=true
  assert.equal(issue(),dates[0]+' 沿用缓存 · '+dates[4]+' 缺测')
  m.usd.points.shift()
  assert.equal(issue(),dates[0]+' 缺测 · '+dates[4]+' 缺测')
  m.usd.points.push([dates[4],106])
  m.usd.asOf=dates[4]+'T03:54:02Z'
  assert.equal(issue(),dates[0]+' 缺测 · '+dates[4]+' 沿用缓存')
  m.usd.points.unshift([dates[0],100])
  assert.equal(issue(),dates[0]+' 沿用缓存 · '+dates[4]+' 沿用缓存')
})

test('point lookup changes only the comparison end, never the quote or original series',()=>{
  const series=fixture(),copy=structuredClone(series)
  const model=globalMarket(series,'curve',7,now,dates[1])
  assert.deepEqual([model.from,model.to,model.pinned.value],[dates[0],dates[1],0])
  assert.equal(model.pinned.change.delta,5)
  assert.deepEqual(model.rows.map(r=>r.comparison.delta),[10,15,10,5])
  assert.equal(model.active.date,dates[3])
  assert.equal(model.active.change.delta,-1)
  assert.equal(model.active.points.length,4)
  for (const date of ['2026-12-19','2026-12-32','2025-12-19',dates[4]]) {
    const bad=globalMarket(series,'curve',7,now,date)
    assert.equal(bad.pinned,null)
    assert.equal(bad.to,null)
    assert(bad.rows.every(r=>!r.comparison))
  }
  assert.equal(globalMarket(series,'curve',7,now,dates[0]).pinned.value,-5)
  assert.deepEqual(series,copy)
})

test('only the active market link carries its lookup day, and evidence pins take precedence',()=>{
  const read=(page,focus,q='')=>comparisonState(page,focus,'days=30&on='+dates[2]+q,{})
  const path='desk-us10y'
  const state=read('asset',path)
  assert.equal(state.deskDay,dates[2])
  assert.match(routeHash('asset',path,state),/[?&]on=2026-12-21(?:&|$)/)
  for (const [page,focus] of [['asset','desk-unknown'],['asset','us10y'],['cross',path],['home','']]) {
    assert.equal(read(page,focus).deskDay,undefined)
    assert.doesNotMatch(routeHash(page,focus,state),/[?&]on=/)
  }
  for (const field of ['on','snapshot','observed','Hash','metric','issued'])
    assert.equal(read('asset',path,'&'+field+'='+dates[2]).deskDay,undefined)
  assert.equal(comparisonState('asset',path,'on=2026-02-30',{}).deskDay,undefined)
})

test('calendar ranges are bounded by the observation, including only valid dates within each window',()=>{
  const m=fixture()
  m.gold.points=Array.from({length:1900},(_,i)=>[
    new Date(Date.parse(dates[4])-(1899-i)*86400000).toISOString().slice(0,10),1900+i])
  for (const days of ranges.keys()) {
    const {active:a,from,to}=globalMarket(m,'gold',days,now)
    assert.equal(a.points.length,days+1)
    assert.equal(Date.parse(to)-Date.parse(from),days*86400000)
    assert.equal(a.comparison.delta,days)
  }
  assert.equal(globalMarket(m,'gold',-1,now).days,90)
  assert.equal(globalMarket(m,'gold',7,NaN),null)
  for (const id of ['toString','__proto__','unknown',['gold'],undefined]) {
    assert.equal(globalInfo(id),null)
    assert.equal(globalMarket(m,id,7,now),null)
  }
  const missing=globalMarket({},'oil',7,now)
  assert.equal(missing.active.id,'oil')
  assert.equal(missing.active.changeIssue,'快照暂缺')
  assert(missing.rows.every(r=>!r.points.length && r.issue && !r.comparison))
})

test('unknown links, tickers, units, frequency, maturities or missing delay cannot authorize a quote',()=>{
  for (const patch of [
    {url:'javascript:alert(1)'},{source:'Yahoo Finance · SI=F'},{unit:'点'},{frequency:'周度'},
    {name:'现货黄金'},{derived:true},{delay:''},{points:{}},{failedYears:{}},
  ]) {
    const m=fixture()
    Object.assign(m.gold,patch)
    const a=read(m,'gold')
    assert.match(a.issue,/口径/)
    assert.equal(a.changeIssue,a.issue)
    assert.equal(a.comparisonIssue,a.issue)
    assert.equal(a.value,null)
    assert.equal(a.url,globalInfo('gold').url)
    assert.equal(a.comparison,null)
    assert.deepEqual(a.points,[])
  }
  const m=fixture()
  m.real.url=m.us10y.url
  m.us10y.name=m.us2y.name
  assert(read(m,'real').issue)
  assert(read(m,'us10y').issue)
})

test('quotes later than acquisition, future snapshots, date mismatch and incomplete clocks are held back',()=>{
  for (const patch of [
    {asOf:'2026-12-23T04:04:04Z'},{retrievedAt:'2026-12-23T04:04:03Z'},
    {snapshotAt:'2026-12-23T04:04:05Z'},{asOf:'2026-12-22T23:59:59Z'},
    {asOf:'2026-12-32'},{asOf:''},{retrievedAt:undefined},{snapshotAt:null},
  ]) {
    const m=fixture()
    Object.assign(m.usdjpy,patch)
    const a=read(m,'usdjpy')
    assert.match(a.issue,/时点/)
    assert.equal(a.value,null)
    assert.equal(a.change,null)
    assert.equal(a.comparison,null)
    assert(!a.points.some(([d])=>d===dates[4]))
  }
  const m=fixture()
  m.usdjpy.asOf='2026-12-23T04:04:04Z'
  const a=read(m,'usdjpy',now+60000)
  assert.equal(a.points.at(-1)[0],dates[3])
  assert.equal(a.date,dates[4])
  assert.equal(a.asOf,m.usdjpy.asOf)
  assert.equal(a.retrievedAt,m.usdjpy.retrievedAt)
  assert.equal(a.value,null)
  m.gold.asOf=dates[4]
  const daily=read(m,'gold')
  assert.equal(daily.value,3612)
  assert.match(daily.warning,/时刻未收录.*未确认收盘/)
  assert.equal(daily.change,null)
  assert.equal(daily.comparison,null)
  m.us2y.retrievedAt=dates[3]+'T14:00:00Z'
  assert(read(m,'us2y').issue)
})

test('expired, stale and failed-refresh series retain history but do not present changes as current',()=>{
  for (const [m,id,clock,reason] of [
    [fixture({us:'failed'}),'usd',now,/缓存/],
    [fixture({treas2026:'failed'}),'curve',now,/缓存/],
    [fixture({real2026:'failed'}),'real',now,/缓存/],
    [fixture(),'silver',now+86400000,/较早|过期/],
    [fixture(),'us10y',now+86400000,/较早/],
    [fixture(),'gold',now+3*86400000,/过期/],
  ]) {
    const a=read(m,id,clock)
    assert.match(a.warning,reason)
    assert(a.points.length)
    assert.equal(a.value,samples[id].at(-1))
    assert.equal(a.change,null)
    assert.equal(a.comparison,null)
  }
  const m=fixture()
  m.us2y.cached=true
  assert.match(read(m,'curve').warning,/缓存/)
  m.real.points.unshift(['2025-12-31',1])
  m.real.failedYears=['2025']
  const a=globalMarket(m,'real',365,now).active
  assert(a.change)
  assert.equal(a.comparison,null)
  assert.match(a.comparisonIssue,/2025-12-31.*缓存/)
})

test('bad prior rows break the chart and adjacency, valid later readings are never displaced',()=>{
  for (const prior of [null,{},[dates[3],0],[dates[3],-1],[dates[3],'2'],[dates[3],Infinity],
    [dates[3],NaN],[dates[3],null],['2026-02-29',3610],[dates[3],3610,123]]) {
    const m=fixture()
    m.gold.points[3]=prior
    const a=read(m,'gold')
    assert.equal(a.value,3612)
    assert.equal(a.change,null)
    assert.deepEqual(a.breaks,[dates[4]])
    assert.equal(a.points.length,4)
    assert(a.comparison)
  }
  const m=fixture()
  m.gold.points.splice(3,0,[dates[3],3])
  assert.deepEqual(read(m,'gold').breaks,[dates[4]])
  assert.equal(read(m,'gold').change,null)
  m.gold.points.push([dates[4],100])
  assert.equal(read(m,'gold').value,null)
  assert(!read(m,'gold').points.some(([d])=>d===dates[4]))
  m.silver.points.reverse()
  assert.deepEqual(read(m,'silver').points,[])
})

test('zero and negative prices are unverified, while rates and the curve can cross zero',()=>{
  for (const id of ['usd','usdcny','usdjpy','gold','silver','copper','oil','brent']) {
    const m=fixture()
    for (const v of [0,-1,NaN,Infinity,'0',Number.MAX_VALUE]) {
      m[id].points.at(-1)[1]=v
      const a=read(m,id)
      assert(a.issue,id)
      assert.equal(a.value,null)
      assert.equal(a.change,null)
      assert.equal(a.comparison,null)
      assert.equal(a.points.at(-1)[0],dates[3])
    }
  }
  const m=fixture()
  m.real.points[2][1]=0
  m.real.points[3][1]=-0.05
  assert.equal(read(m,'real').change.delta,-5)
  const curve=read(m,'curve')
  assert.deepEqual(curve.points.slice(0,2),[[dates[0],-5],[dates[1],0]])
})

test('UTC-labelled weekend FX observations survive without any inference of trading status',()=>{
  const m=fixture()
  m.usdcny.points.splice(2,0,['2026-12-19',7.02])
  const a=globalMarket(m,'usdcny',7,now,'2026-12-19')
  assert.equal(a.pinned.value,7.02)
  assert.equal(a.active.comparison.to,'2026-12-19')
  assert.equal(row(a,'usd').comparison,null)
  assert.doesNotMatch(a.active.warning,/今日开市|已收盘|休市/)
})

test('P3-129-Q1: the complete series rejects identity swaps, wrong links and unverified levels',()=>{
  for (const [id,patch,message,keep] of [
    ['silver',s=>s.silver=s.copper,/口径/,0],
    ['usdcny',s=>s.usdcny.url=s.usdjpy.url,/口径/,0],
    ['usdjpy',s=>s.usdjpy.unit='CNY',/口径/,0],
    ['curve',s=>delete s.us2y,/缺少同日收益率或利差不符/,0],
    ['curve',s=>s.us10y.points=[],/缺少同日收益率或利差不符/,0],
    ['curve',s=>s.curve.points.at(-1)[1]=1000,/缺少同日收益率或利差不符/,3],
    ['curve',s=>s.us2y.snapshotAt='2026-12-23T04:04:03Z',/采集时点/,0],
    ['copper',s=>s.copper.points.at(-1)[1]=-1,/读数/,4],
    ['gold',s=>delete s.gold,/快照暂缺/,0],
    ['oil',s=>s.oil.points=[],/缺测/,0],
  ]) {
    const m=fixture()
    patch(m)
    const checked=globalSeriesCheck(m,id,now)
    assert.match(checked.issue,message)
    assert.equal(checked.issue,globalSeriesIssue(m,id,now))
    assert.equal(checked.issue,read(m,id).issue)
    assert.equal(checked.points.length,keep)
    assert.deepEqual(checked.points,read(m,id).points)
  }
})

test('P3-129-Q1: time anomalies keep only trusted history without promoting the preceding point',()=>{
  for (const id of ['usd','usdjpy','gold']) {
    const m=fixture()
    m[id].asOf='2026-12-23T04:04:04Z'
    const checked=globalSeriesCheck(m,id,now+60000)
    assert.match(checked.issue,/时点待核实/)
    assert.deepEqual(checked.points,m[id].points.slice(0,-1))
    assert.equal(read(m,id,now+60000).value,null)
    m[id].retrievedAt='2026-12-23T04:04:05Z'
    assert.deepEqual(globalSeriesCheck(m,id,now+60000).points,[])
  }
  assert.match(globalSeriesIssue(fixture(),'gold',NaN),/时点/)
})

test('P3-129-Q2: check every historical spread and never restore a bad point to a comparison',()=>{
  for (const patch of [
    m=>m.curve.points.at(-2)[1]=1000,
    m=>m.us10y.points.splice(2,1),
    m=>m.us2y.points.at(-2)[1]=NaN,
    m=>m.us2y.points.splice(2,0,[dates[2],4.77]),
  ]) {
    const m=fixture()
    patch(m)
    const checked=globalSeriesCheck(m,'curve',now)
    assert.match(checked.issue,/利差不符/)
    assert.deepEqual(checked.points,[m.curve.points[0],m.curve.points[1],m.curve.points[3]])
    const current=read(m,'curve')
    assert.equal(current.value,14)
    assert.equal(current.change,null)
    assert.deepEqual(checked.points,current.points)
    assert.deepEqual(current.breaks,[dates[3]])
  }
  const m=fixture()
  const old='2020-01-02'
  for (const [id,v] of [['curve',10],['us10y',1.5],['us2y',1.4]]) m[id].points.unshift([old,v])
  assert.equal(globalSeriesCheck(m,'curve',now).points[0][0],old)
  m.curve.points[0][1]=1000
  assert.equal(globalMarket(m,'curve',1825,now).active.issue,'')
  assert.match(globalSeriesIssue(m,'curve',now),/利差不符/)
  assert.deepEqual(globalSeriesCheck(m,'curve',now).points,m.curve.points.slice(1))
  m.silver.points.unshift([old,-5])
  assert.match(globalSeriesIssue(m,'silver',now),/无效/)
  assert.deepEqual(globalSeriesCheck(m,'silver',now).points,m.silver.points.slice(1))
})

test('history stays readable when expired, cached or date-only and unrelated series are unaffected',()=>{
  const m=fixture({us:'cache',real2026:'cache',treas2026:'cache',gold:'cache'})
  m.silver.asOf=dates[4]
  for (const id of Object.keys(samples)) {
    for (const clock of [now,now+10*86400000]) {
      assert.equal(globalSeriesIssue(m,id,clock),'')
      assert.deepEqual(globalSeriesCheck(m,id,clock),{issue:'',points:m[id].points})
    }
  }
  for (const id of ['btc','unknown','nasdaq','vix','__proto__',null]) {
    assert.equal(globalSeriesIssue(m,id,now),'')
    assert.equal(globalSeriesCheck(m,id,now),null)
  }
})

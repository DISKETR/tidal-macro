import test from 'node:test'
import assert from 'node:assert/strict'
import {common,pct} from '../lib/research.ts'
import {comparisonState,paired} from '../ui/state.js'
import {readMarketSeries,stocks} from '../ui/market.js'
import {boardStatus} from '../ui/dashboard.js'
import {observation,comparisonInputs,comparisonNote} from '../ui/observation.js'
import {compareStocks,sectorComparison,industryGroups} from '../ui/sectors.js'
import {batch,clock,sample,closes} from './observationFixtures.mjs'

const selection={basis:'snapshot',group:'memory',days:7}
const m=readMarketSeries(sample())
const current=readMarketSeries(sample(false))
const plot=(series,keys,now=clock,through)=>{
  const {series:inputs,records}=comparisonInputs(series,keys,now,through)
  const result=common(keys.map(k=>inputs[k]),7)
  const note=comparisonNote(records,keys,result.dates)
  return {...result,note,records,inputs}
}

test('D01–D02: cached board levels are not current changes; the identical historical pair remains readable',()=>{
  for (const [key,[price,,,move]] of Object.entries(closes)) {
    const row=boardStatus(key,m[key],clock)
    assert.match(row.label,/缓存/)
    assert.equal(row.usable,false)
    assert.equal(row.snapshotAt,batch)
    assert.equal(row.retrievedAt,m[key].retrievedAt)
    assert.deepEqual([row.from,row.date,row.delta],['2026-12-14','2026-12-15',move])
    assert.equal(row.points.at(-1)[1],price)
    assert.equal(observation(key,current[key],clock).usable,true)
    const chart=plot(m,['btc',key])
    assert.match(chart.note,/缓存历史/)
    assert.equal(chart.dates.at(-1),row.date)
    assert.equal(chart.values[1].at(-1),price)
    assert.equal(chart.records[key].label,row.label)
  }
})

test('D01: failed refresh and prior-year cache stay visible; actual zero is not missing',()=>{
  const snapshot=sample(false)
  snapshot.errors={mu:'failed',treas2025:'failed'}
  const series=readMarketSeries(snapshot)
  assert.match(boardStatus('mu',series.mu,clock).label,/缓存/)
  const treasury={...series.us10y,asOf:'2026-01-02',points:[['2025-12-31',0],['2026-01-02',0]]}
  const row=observation('us10y',treasury,clock)
  assert.match(row.label,/前值缓存/)
  assert.equal(row.usable,false)
  assert.equal(row.delta,'0.00 bp')
  assert.equal(row.missing,false)
  const missing=observation('us10y',{...treasury,points:[['2025-12-31',0],['2026-01-02',null]]},clock)
  assert(missing.missing)
  assert.equal(missing.delta,'—')
  assert.match(missing.label,/缺测/)
  assert.equal(missing.points.length,1)
})

test('D03: chart, independent pair and explicit cutoff never promote a quote later than its acquisition marker',()=>{
  const keys=['btc','gold','usd']
  const normal=plot(m,keys)
  assert.deepEqual([normal.dates[0],normal.dates.at(-1),normal.dates.length],['2026-12-09','2026-12-16',6])
  assert.match(normal.note,/盘中参考/)
  const unverified={...m,btc:{...m.btc,asOf:'2026-12-16T02:41:06Z'}}
  const earlier=plot(unverified,keys)
  assert.deepEqual([earlier.dates[0],earlier.dates.at(-1),earlier.dates.length],['2026-12-08','2026-12-15',6])
  assert.match(earlier.note,/时点待核实/)
  assert.equal(earlier.records.btc.delta,'—')
  assert.deepEqual(paired(earlier.inputs,['btc','gold'],{days:7,window:5,lag:0}).dates,earlier.dates)
  assert.deepEqual(plot(unverified,keys,clock,'2026-12-16').dates,earlier.dates)
  assert.equal(pct(earlier.values[0][0],earlier.values[0].at(-1)).toFixed(4),'-6.4238')
  assert.equal(m.btc.points.at(-1)[0],'2026-12-16')
  const expired=plot(m,['btc','nasdaq','gold','usd'],clock+3*86400000)
  assert.match(expired.note,/过期快照，截止 2026-12-15/)
  assert.equal(expired.records.btc.usable,false)
})

test('D03: a stock missing on reload retains its place, a restored snapshot recovers the original pair',()=>{
  const partial={...m}
  delete partial.sndk
  const state=comparisonState('cross','sndk','assets=btc,sndk&days=7',partial)
  assert.deepEqual(state.assets,['btc','sndk'])
  const gap=plot(partial,state.assets)
  assert.match(gap.note,/SNDK 快照暂缺/)
  assert.deepEqual(gap.dates,[])
  assert.equal(paired(gap.inputs,state.assets,state).count,0)
  const restored=plot(current,state.assets)
  assert.equal(restored.dates.length,6)
  assert.equal(restored.note,'')
})

test('D04: cached history is distinct from both the blocked current calculation and the immutable CPI archive',()=>{
  for (const group of Object.keys(industryGroups)) {
    const options={...selection,group}
    assert.match(compareStocks(m,clock,options).issue,/缓存/)
    const history=sectorComparison(m,clock,options)
    assert(history.historyOnly && history.cached)
    assert.equal(history.dates.at(-1),'2026-12-15')
    assert.deepEqual(history.rows,compareStocks(current,clock,options).rows)
    for (const {key,status} of history.inputs) assert.equal(status.label,boardStatus(key,m[key],clock).label)
    const fixed={...options,basis:'cpi26',sessions:5}
    assert.deepEqual(sectorComparison({},clock,fixed),sectorComparison(m,clock,fixed))
    assert.equal(sectorComparison(m,clock,fixed).fixed,true)
  }
})

test('D04: no advancing a stale intraday row, no relaxing stock contracts, calendars, split guards or quote order',()=>{
  const compare=mu=>sectorComparison({...m,mu},clock,selection)
  for (const patch of [{source:'other'},{url:m.qqq.url},{frequency:'周线'},{unit:'点'},{derived:true},
    {snapshotAt:'2026-12-15T23:59:00Z'},{retrievedAt:'2026-12-16T03:00:00Z'}]) {
    const bad={...m.mu,...patch}
    assert.equal(compare(bad).rows,undefined)
    assert.equal(plot({...m,mu:bad},['mu','qqq']).dates.length,0)
  }
  for (const asOf of ['2026-12-15T20:59:59Z','2026-12-16T00:54:12Z']) {
    const mu={...m.mu,asOf}
    const result=compare(mu)
    assert.equal(result.dates.at(-1),'2026-12-14')
    assert.equal(result.historyOnly,true)
    assert.equal(observation('mu',mu,clock+10*86400000).delta,'—')
  }
  for (const mutate of [p=>p.splice(-2,1),p=>p.push(p.at(-2)),p=>{p.at(-2)[1]=0},p=>{p.at(-2)[1]*=2}]) {
    const mu=structuredClone(m.mu)
    mutate(mu.points)
    assert(!compare(mu).rows)
  }
  assert.equal(compare(undefined).issue,'MU · 快照未收录')
  assert.equal(Object.keys(stocks).length,8)
})

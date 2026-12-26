import assert from 'node:assert/strict'
import test from 'node:test'
import {diagnose} from '../lib/research.ts'
import market from '../public/store/market.json' with {type:'json'}
import {etfComparison} from '../ui/etfComparison.js'
import {btcEvidenceIssue} from '../ui/freshness.js'
import {marketSeriesName,readMarketSeries} from '../ui/market.js'

const snapshotAt='2026-12-26T06:25:05Z',now=Date.parse(snapshotAt)
const primary={...market.series.etf,snapshotAt}
const reference={
  name:'美国现货 BTC ETF 净流量（TFTC 对照）',frequency:'美股交易日',unit:'百万美元',
  source:'The Commoner Bitcoin ETF Tracker by TFTC · Data provided by SoSoValue',
  url:'https://www.tftc.io/bitcoin-etf-flows',
  delay:'TFTC 合计 · CC BY 4.0 · 截取近期交易日，美元换算为百万美元并四舍五入，可能修订，不计入归因',
  points:[['2026-12-14',-1.1],['2026-12-22',12.3],['2026-12-24',0]],
  asOf:'2026-12-24',retrievedAt:'2026-12-24T22:00:00Z',snapshotAt
}
const compare=(patch={},at=now)=>etfComparison({etf:primary,etfTftc:{...reference,...patch}},at)

test('registration supplies labels only, never fills an absent feed',()=>{
  const labels={pce:'个人消费支出价格指数（季调）',corepce:'核心个人消费支出价格指数（季调）',
    gdp:'实际 GDP（季调年率）',etfTftc:reference.name}
  const m=readMarketSeries({series:{},asOf:snapshotAt})
  for (const [id,name] of Object.entries(labels)) {
    assert.equal(marketSeriesName(id),name)
    assert(!Object.hasOwn(m,id))
  }
  const result=etfComparison(m,now)
  assert.equal(result.primary.status,'missing')
  assert.equal(result.reference.status,'missing')
  assert.deepEqual(result.rows,[])
  assert.equal(result.gap,null)
})

test('original archive tolerates only legacy holiday zero markers, never a latest non-session',()=>{
  const old=etfComparison(readMarketSeries(market),Date.parse(market.asOf))
  assert.equal(old.primary.date,'2026-12-11')
  assert.equal(old.primary.value,-197.2)
  assert.equal(old.primary.status,'current')
  assert.equal(old.reference.status,'missing')
  assert.deepEqual(old.rows,[])
  const holiday=['2025-06-19',0]
  for (const points of [[holiday],[[holiday[0],1],['2026-12-11',2]],
    [['2025-06-15',0],['2026-12-11',2]],[['2026-11-26',0],['2026-12-11',2]]]) {
    const {primary:p}=etfComparison({etf:{...primary,points,asOf:points.at(-1)[0]}},now)
    assert.equal(p.status,'invalid')
  }
})

test('holiday weekend shows the last completed session, signed session gap, exact zero and gaps',()=>{
  const {primary:p,reference:r,cutoff,gap,rows}=compare()
  assert.equal(cutoff,'2026-12-24')
  assert.equal(p.status,'stale')
  assert.equal(r.status,'current')
  assert.equal(r.value,0)
  assert.equal(gap,9)
  assert.equal(rows.length,10)
  assert.deepEqual(rows[0],{date:'2026-12-24',primary:null,reference:0})
  assert.deepEqual(rows[1],{date:'2026-12-23',primary:null,reference:null})
  assert.equal(rows[2].reference,12.3)
  assert.deepEqual(rows.at(-1),{date:'2026-12-11',primary:-197.2,reference:null})
  assert.equal(compare({points:[['2026-12-10',1]],asOf:'2026-12-10'}).gap,-1)
  assert.equal(compare({points:[['2026-12-11',0]],asOf:'2026-12-11'}).gap,0)
})

test('17:00 ET session cutoff and the distinct TFTC 22:00 UTC guard both apply, including DST',()=>{
  for (const [date,time,previous] of [['2026-12-24','22:00','2026-12-23'],['2027-07-06','21:00','2027-07-02']]) {
    const end=Date.parse(date+'T'+time+'Z')
    const publish=Date.parse(date+'T22:00Z')
    const at=t=>new Date(t).toISOString()
    const sample={...reference,asOf:date,points:[[date,0]],retrievedAt:at(publish),snapshotAt:at(publish)}
    assert.equal(etfComparison({},end-1).cutoff,previous)
    assert.equal(etfComparison({},end).cutoff,date)
    assert.equal(etfComparison({etfTftc:sample},publish).reference.status,'current')
    assert.equal(etfComparison({etfTftc:{...sample,retrievedAt:at(publish-1)}},publish).reference.status,'invalid')
  }
  assert.equal(etfComparison({},NaN).cutoff,null)
})

test('TFTC accepts only its 30-calendar-day window and published million-dollar precision',()=>{
  const last=reference.points.at(-1)
  for (const value of [999999.9,-999999.9,0]) {
    const result=compare({points:[['2026-11-25',value],last]})
    assert.equal(result.reference.status,'current')
  }
  for (const value of [-1000000,1000000,.01])
    assert.equal(compare({points:[['2026-12-22',value],last]}).reference.status,'invalid')
  assert.equal(compare({points:[['2026-11-24',1],last]}).reference.status,'invalid')
  const later='2026-12-28T22:00:00Z'
  const t={...reference,asOf:'2026-12-28',snapshotAt:later,retrievedAt:later,
    points:[['2026-11-27',1],['2026-12-28',0]]}
  assert.equal(etfComparison({etfTftc:t},Date.parse(later)).reference.status,'invalid')
})

test('TFTC rejects altered origin, unapproved payloads, mixed batches and impossible clocks',()=>{
  const invalid=[{source:primary.source},{name:primary.name},{frequency:'日线'},{unit:'USD'},
    {delay:'other'},{url:reference.url+'/'},{vendorNetFlowUsd:1},{raw:{}},{derived:true},{cached:1},
    {retrievedAt:'2026-12-24'},{retrievedAt:'2026-12-24T21:59:59Z'},{retrievedAt:'2026-12-24T24:00:00Z'},
    {retrievedAt:'2026-12-26T06:25:05.00000001Z'},{retrievedAt:'2026-11-31T22:00:00Z'},
    {snapshotAt:undefined},{snapshotAt:'2026-12-26T06:25:05.0001Z'},{snapshotAt:'2026-12-26T05:00Z'},
    {asOf:'2026-12-23'},{asOf:'2026-12-24T22:00:00Z'}]
  for (const patch of invalid) {
    const result=compare(patch)
    assert.equal(result.reference.status,'invalid',JSON.stringify(patch))
    assert.equal(result.reference.value,null)
    assert(result.reference.issue)
    assert.equal(result.primary.value,-197.2)
    assert.equal(result.gap,null)
    assert.deepEqual(result.rows,[])
  }
})

test('rejects malformed or ambiguous points, including the legacy exception on the new source',()=>{
  const last=reference.points.at(-1)
  const invalid=[null,{},[null],[[last[0],1,2]],[last,last],[last,reference.points[0],last],
    ...['2025-06-19','2026-12-20','2026-12-25','2026-11-31','2023-12-20'].map(date=>[[date,0],last]),
    ...[false,null,'',NaN,Infinity,Number.MAX_VALUE,1e-9].map(value=>[[last[0],value]])]
  for (const points of invalid) assert.equal(compare({points}).reference.status,'invalid',JSON.stringify(points))
  assert.equal(compare({points:[]}).reference.status,'missing')
})

test('cache states are independent, stale dates survive, invalid original never borrows reference values',()=>{
  const series={etf:primary,etfTftc:reference}
  const result=etfComparison(readMarketSeries({series,errors:{etfnew:'failed'},asOf:snapshotAt}),now)
  assert.equal(result.primary.status,'cached')
  assert.match(result.primary.issue,/缓存.*较早/)
  assert.equal(result.reference.status,'current')
  assert.equal(compare({cached:true}).reference.status,'cached')
  for (const patch of [{source:reference.source},{asOf:'2026-12-10'},{points:[]},{snapshotAt:undefined}]) {
    const check=etfComparison({...series,etf:{...primary,...patch}},now)
    assert.equal(check.primary.value,null)
    assert.equal(check.reference.value,0)
    assert(check.rows.every(row=>row.primary===null))
    assert.equal(check.gap,null)
  }
})

test('the additional feed can neither change ETF attribution nor replace a missing scoring input',()=>{
  const asOf='2026-12-24T22:05:00Z',at=Date.parse(asOf)
  const clocks={snapshotAt:asOf,retrievedAt:asOf}
  const btc={...market.series.btc,...clocks,asOf,points:[['2026-12-23',12],['2026-12-24',10]]}
  const included={...primary,...clocks,asOf:'2026-12-24',points:[['2026-12-24',-1]]}
  for (const etf of [included,undefined]) {
    const original={btc,etf}
    const both={...original,etfTftc:{...reference,...clocks,points:[['2026-12-24',etf ? 1 : -1]]}}
    const copy=structuredClone(both)
    assert.equal(etfComparison(both,at).reference.status,'current')
    assert.deepEqual(both,copy)
    const result=diagnose(both,at,btcEvidenceIssue)
    assert.equal(result.evidence.find(g=>g.id==='etf').weight,etf ? 2 : 0)
    assert.deepEqual(result,diagnose(original,at,btcEvidenceIssue))
  }
})

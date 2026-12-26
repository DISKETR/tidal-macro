import test from 'node:test'
import assert from 'node:assert/strict'
import market from '../public/store/market.json' with {type:'json'}
import {readMarketSeries} from '../ui/market.js'
import {captureEvidence,compareEvidence,evidenceChange,evidenceMetrics,
  evidenceOK,evidencePairOK} from '../ui/trackingEvidence.js'

const minute=60000
const created=Date.parse('2026-12-11T17:00Z'),due=created+10*minute
const iso=t=>new Date(t).toISOString()
function batch(id,at,points,asOf=iso(at-minute)) {
  return {[id]:{...market.series[id],points,asOf,retrievedAt:iso(at-1000),snapshotAt:iso(at)}}
}
const btc=(at,value)=>batch('btc',at,[['2026-12-10',97],['2026-12-11',value]])
const baseline=()=>captureEvidence(btc(created,100),'btc',created).point
const compare=(series,at)=>compareEvidence(series,'btc',baseline(),created,due,at)

test('public snapshot resolves the allowlist and freezes only scalar observations',()=>{
  const series=readMarketSeries(market),now=Date.parse(market.asOf)
  assert.equal(evidenceMetrics.length,11)
  for (const {id,label,unit,url,source} of evidenceMetrics) {
    const s=series[id], [date,value]=s.points.at(-1)
    assert.deepEqual([label,unit,url,source],[s.name,s.unit,s.url,s.source])
    const {point,issue}=captureEvidence(series,id,now)
    assert.equal(issue,'',id)
    assert.deepEqual(point,{metric:id,date,value,asOf:s.asOf,retrievedAt:s.retrievedAt,snapshotAt:market.asOf})
    assert(evidenceOK(point,id,now))
  }
  const seriesAtSave=btc(created,100),{point}=captureEvidence(seriesAtSave,'btc',created)
  seriesAtSave.btc.points.at(-1)[1]=999
  assert.equal(point.value,100)
  for (const metric of ['constructor','__proto__','replay','blind',null,{}])
    assert.equal(captureEvidence(series,metric,now).point,null)
})

test('rejects unverified, cached, expired or out-of-order source and batch clocks',()=>{
  const {btc:s}=btc(created,100)
  for (const patch of [{url:'https://example.org/'},{source:'unknown'},{name:'以太坊'},{unit:'EUR'},
    {derived:true},{cached:true},{failedYears:['2026']},{retrievedAt:iso(created-2*minute)},
    {snapshotAt:iso(created+1)},{snapshotAt:undefined},{asOf:'2026-12-11'},
    {asOf:iso(created-46*minute)},{points:[...s.points,s.points.at(-1)]},
    {points:[s.points[0],['2026-12-11',0]]},{points:[]},{points:null}]) {
    const result=captureEvidence({btc:{...s,...patch}},'btc',created)
    assert.equal(result.point,null,JSON.stringify(patch))
    assert(result.issue)
  }
  assert.match(captureEvidence({btc:s},'btc',created+3*86400000).issue,/过期/)
  assert.match(compare({},due).issue,/缺测/)
})

test('no lookahead before the deadline, no retroactive baseline or reuse of the previous quote',()=>{
  const future={get btc(){throw Error('must not read')}}
  assert.match(compare(future,due-1).issue,/尚未到期/)
  assert.match(compareEvidence(future,'btc',null,created,due,due).issue,/未留事前/)
  assert.match(compareEvidence(future,'btc',baseline(),created,created,created).issue,/时点/)
  assert.match(compare(btc(due,105),due).issue,/尚无/)
  assert.equal(compare(btc(created,100),due).change,'')
  assert.equal(compareEvidence(future,'btc',{...baseline(),snapshotAt:iso(due)},created,due,due).point,null)
})

test('exact quote in the same day is eligible at the deadline, with lag, not a verdict',()=>{
  const at=due+minute
  const {point,change,issue}=compare(btc(at,105),at)
  assert.equal(issue,'')
  assert.equal(point.asOf,iso(due))
  assert.match(change,/\+5\.00%.*到期当分钟.*参考/)
  assert.doesNotMatch(change,/正确|错误|命中|失效/)
  assert(evidenceOK(point,'btc',at,due))
  assert(evidencePairOK(baseline(),point))
  assert.equal(evidenceChange('btc',baseline(),point,due),change)
  assert.match(compare(btc(at+2*minute,99),at+2*minute).change,/−1\.00%.*2 分钟/)
})

test('delayed review takes the first verifiable day, never the current endpoint or a revised baseline',()=>{
  const at=Date.parse('2026-12-15T15:10Z')
  const series=batch('btc',at,[['2026-12-11',250],['2026-12-12',110],['2026-12-13',130],
    ['2026-12-14',115],['2026-12-15',111]])
  const {point,change}=compare(series,at)
  assert.deepEqual(point,{metric:'btc',asOf:'2026-12-12',date:'2026-12-12',value:110,
    retrievedAt:iso(at-1000),snapshotAt:iso(at)})
  assert.match(change,/\+10\.00%.*日值.*1 天.*UTC/)
  assert(evidenceOK(point,'btc',at,due))
  assert(!evidenceOK(point,'btc',at))
  assert(!evidenceOK(point,'btc',at,Date.parse('2026-12-12T01:00Z')))
  assert.equal(compareEvidence(series,'btc',baseline(),created,Date.parse('2026-12-13T00:00Z'),at).point.value,130)
})

test('truncated history or a corrupt first candidate cannot silently fall through to later prices',()=>{
  const at=Date.parse('2026-12-15T15:10Z')
  const tail=[['2026-12-13',121],['2026-12-14',117],['2026-12-15',115]]
  assert.match(compare(batch('btc',at,tail),at).issue,/缺档/)
  for (const invalid of [[['2026-12-12',null]],[['2026-12-12',100],['2026-12-12',102]]]) {
    const series=batch('btc',at,[['2026-12-11',100],...invalid,...tail])
    assert.match(compare(series,at).issue,/缺测或重复/)
    assert.equal(compare(series,at).change,'')
  }
})

test('Treasury yields compare trading dates in bp including zero and negative values',()=>{
  const start=Date.parse('2026-12-11T23:00Z'),end=Date.parse('2026-12-14T23:00Z')
  const prior=batch('real',start,[['2026-12-10',1],['2026-12-11',0]],'2026-12-11')
  const current=batch('real',end,[['2026-12-11',0],['2026-12-14',-.2]],'2026-12-14')
  const saved=captureEvidence(prior,'real',start).point
  const result=compareEvidence(current,'real',saved,start,start+minute,end)
  assert.match(result.change,/−20\.00 bp.*3 天/)
  assert.equal(compareEvidence(current,'real',saved,start,end-minute,end).point,null)
  current.real.failedYears=['2026']
  assert.match(compareEvidence(current,'real',saved,start,start+minute,end).issue,/缓存/)
})

test('stored evidence cannot swap instruments, append extra fields, or run its receipt backwards',()=>{
  const saved=baseline()
  for (const patch of [{date:'2026-02-29'},{metric:'eth'},{source:'private'},{value:NaN},
    {value:0},{value:'100'},{asOf:iso(due)},{snapshotAt:'2026-12-11'}])
    assert(!evidenceOK({...saved,...patch},'btc',created))
  const {point}=compare(btc(due+minute,99),due+minute)
  for (const key of ['metric','asOf','retrievedAt','snapshotAt'])
    assert(!evidencePairOK(saved,{...point,[key]:key==='metric' ? 'eth' : saved[key]}))
  assert(!evidencePairOK(point,saved))
  assert(!evidenceOK(null,'btc',created))
})

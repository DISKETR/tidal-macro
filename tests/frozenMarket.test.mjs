import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {expandFrozenMarket} from '../ui/frozenMarket.js'
import {
  frozenMarketDecodedSHA256,frozenMarketPackedSHA256,frozenMarketPayload,frozenMarketTag,
  packFrozenMarket,readFrozenMarket,rewriteFrozenMarket,rewriteFrozenMarketPayload,serializeFrozenMarket,
} from './frozenMarketFixture.mjs'

const digest=x=>createHash('sha256').update(x).digest('hex')
const html=readFileSync('public/index.html','utf8')
const original=frozenMarketPayload(html)
const fromText=text=>expandFrozenMarket(JSON.parse(text))
const freeze=x=>{if(x&&typeof x==='object'){Object.freeze(x);Object.values(x).forEach(freeze)};return x}
const shell=(text)=>'<head><title>fixture</title></head>'+frozenMarketTag+text+'</script><footer>unrelated</footer>'

test('packed snapshot, independent decoder and canonical original hashes agree',()=>{
  const packed=JSON.parse(original)
  assert.equal(Buffer.byteLength(original),782426)
  assert.equal(digest(original),frozenMarketPackedSHA256)
  assert.equal(packed[2].length,2172)
  assert.equal(packed[3].length,65)
  const reference=readFrozenMarket(html), actual=expandFrozenMarket(packed)
  assert.deepEqual(actual,reference)
  assert.equal(digest(JSON.stringify(actual)),frozenMarketDecodedSHA256)
  assert.equal(serializeFrozenMarket(packFrozenMarket(actual)),original)
  assert.equal(rewriteFrozenMarket(html,actual),html)
  let compared=0
  for(const id of Object.keys(reference.series)) {
    const a=reference.series[id], b=actual.series[id]
    assert.deepEqual(Object.keys(a),Object.keys(b))
    assert.equal(a.points.length,b.points.length)
    for(let i=0;i<a.points.length;i++,compared++) {
      assert.equal(a.points[i][0],b.points[i][0])
      assert(Object.is(a.points[i][1],b.points[i][1]))
    }
  }
  assert.equal(compared,64285)
})

test('sparse date references preserve gaps, signed zero, literal rows and metadata without mutating input',()=>{
  const input=JSON.parse('{"asOf":"2026-12-20","series":{"s":{"name":"</script> literal","points":[["2026-12-01",-0],["2026-12-20",null],["2026-12-20",5],["2026-12-01",4],["2026-02-30",2],["bad",3],[null,null],[1],["2026-12-20",2,{"extra":true}],null,{"row":"literal"},["2026-12-01",{"raw":[-0]}]],"issuer":"retained"},"missing":{"name":"no points"},"empty":{"points":[]},"literals":{"points":[[null,null],[]]},"custom":{"points":{"not":"array"}},"__proto__":{"points":[["2026-12-20",0]],"marker":"literal key"}},"errors":{"b":null},"fedwatch":{"raw":true}}')
  input.series.s.text='word\u2028source\u2029note'
  const packed=packFrozenMarket(input)
  assert.deepEqual(packed[2],['2026-12-01','2026-12-20'])
  assert.deepEqual(packed[4].series.s.points[0].slice(0,2),[0,2])
  const before=serializeFrozenMarket(freeze(packed))
  assert.doesNotMatch(before,/[<\u2028\u2029]/)
  const restored=expandFrozenMarket(packed)
  assert.deepEqual(restored,input)
  assert.deepEqual(fromText(before),input)
  assert.equal(serializeFrozenMarket(packed),before)
  assert(Object.is(restored.series.s.points[0][1],-0))
  assert(Object.is(restored.series.s.points[11][1].raw[0],-0))
  assert(Object.hasOwn(restored.series,'__proto__'))
  assert.equal(Object.getPrototypeOf(restored.series),Object.prototype)
  assert.deepEqual(Object.keys(restored.series.s),Object.keys(input.series.s))
  assert.equal(restored.series.s.points.length,12)
  assert.notEqual(restored.series.s.points,packed[4].series.s.points[1])
  assert.deepEqual(readFrozenMarket(shell(before)),input)
})

test('malformed package fails closed; raw online snapshot never needs the embedded decoder',()=>{
  const fixture=packFrozenMarket({series:{s:{points:[['2026-12-01',3],['2026-12-20',4]]}}})
  const invalid=fn=>{const patch=structuredClone(fixture);fn(patch);assert.throws(()=>expandFrozenMarket(patch),TypeError)}
  invalid(p=>p[0]='unknown')
  invalid(p=>p[1]=1)
  invalid(p=>p[2].push('2026-12-20'))
  invalid(p=>p[2][0]='2026-02-30')
  invalid(p=>p[2].reverse())
  invalid(p=>p[3].push(p[3][0]))
  invalid(p=>p[3][0]='__proto__')
  invalid(p=>p[4].series.s.points=[{},[]])
  invalid(p=>p[4].series.s.points[0][0]=-2)
  invalid(p=>p[4].series.s.points[0][0]=0.5)
  invalid(p=>p[4].series.s.points[0][0]=65536)
  invalid(p=>p[4].series.s.points[0][1]=3)
  invalid(p=>p[4].series.s.points[0][1]=0)
  invalid(p=>p[4].series.s.points[0].pop())
  invalid(p=>p[4].series.s.points[1].pop())
  assert.throws(()=>expandFrozenMarket({asOf:'2026-12-16T00:00:00Z',series:{btc:{points:[]}}}),TypeError)
})

test('controlled additions and 68→65 removals leave other payload and surrounding bytes alone',()=>{
  const prior=readFrozenMarket(html)
  const augmented=structuredClone(prior)
  const extra=['futureA','futureB','futureC']
  for(const key of extra) augmented.series[key]={name:key,frequency:'日度',points:[['2026-12-15',3]]}
  const src=rewriteFrozenMarket(html,augmented)
  assert.deepEqual(readFrozenMarket(src),augmented)
  const packed=JSON.parse(frozenMarketPayload(src))
  const desired=structuredClone(packed)
  desired[3]=desired[3].filter(key=>!extra.includes(key))
  for(const key of extra) delete desired[4].series[key]
  const result=rewriteFrozenMarketPayload(src,desired)
  assert.equal(src.replace(frozenMarketPayload(src),'[snapshot content]'),result.replace(frozenMarketPayload(result),'[snapshot content]'))
  assert.deepEqual(JSON.parse(frozenMarketPayload(result)),desired)
  assert.deepEqual(JSON.parse(frozenMarketPayload(result))[2],packed[2])
  assert.deepEqual(readFrozenMarket(result),prior)
})

test('no orphaned encoded ETF slot: deleting the key alone rejects the actual frozen payload',()=>{
  const packed=JSON.parse(original)
  const source=readFrozenMarket(html)
  assert.equal(source.series.etf.points.length,749)
  assert.equal(packed[4].series.etf.points.length,2)
  packed[3]=packed[3].filter(key=>key!=='etf')
  assert.throws(()=>expandFrozenMarket(packed),TypeError)
})

test('ambiguous legacy rows are accepted only through an explicit literal slot',()=>{
  const archived={asOf:'2000-02-29T00:00:00Z',series:{
    // This really is a pair of legacy rows, not an instruction to unpack.
    odd:{points:[[0,1],[42]],after:'kept'},
    absent:{name:'no points property'}, empty:{points:[]}, missing:{points:null},
    object:{points:{literal:{oldMarker:1}}}, raw:{points:[null,[null,null],['unknown',-0,3]]},
    regular:{points:[['2000-02-29',2]]},
  }}
  const packed=packFrozenMarket(archived)
  assert.deepEqual(packed[3],['regular'])
  for(const name of ['odd','empty','missing','object','raw'])
    assert.deepEqual(packed[4].series[name].points,{literal:archived.series[name].points})
  assert(!Object.hasOwn(packed[4].series.absent,'points'))
  assert.deepEqual(expandFrozenMarket(freeze(packed)),archived)
  assert.deepEqual(readFrozenMarket(shell(serializeFrozenMarket(packed))),archived)

  const unmarked=structuredClone(packed)
  unmarked[4].series.odd.points=archived.series.odd.points
  assert.throws(()=>expandFrozenMarket(unmarked),TypeError)
  assert.throws(()=>readFrozenMarket(shell(serializeFrozenMarket(unmarked))))
  const registeredLiteral=structuredClone(packed)
  registeredLiteral[3].push('odd')
  assert.throws(()=>expandFrozenMarket(registeredLiteral),TypeError)
  const invalidWrapper=structuredClone(packed)
  invalidWrapper[4].series.empty.points.extra=1
  assert.throws(()=>expandFrozenMarket(invalidWrapper),TypeError)
  const genuinelyMissing=structuredClone(packed)
  genuinelyMissing[3]=[]
  delete genuinelyMissing[4].series.regular
  const reduced=expandFrozenMarket(genuinelyMissing)
  assert(!Object.hasOwn(reduced.series,'regular'))
  assert.deepEqual(reduced.series.odd,archived.series.odd)
})

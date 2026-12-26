import test from 'node:test'
import assert from 'node:assert/strict'
import {drills,gradeDrill,readDrills,reviewOrder} from '../ui/studyDrills.js'
import cases from '../content/study-cases.json' with {type:'json'}

test('eight mechanisms and the three reviewed claims have unambiguous exercise keys',()=>{
  assert.deepEqual(drills.map(d=>d.id),['fed','cpi','gold','nasdaq','etf','war','fedwatch','crowded','wld','dym','btc'])
  for(const q of drills){
    assert.equal(new Set(q.options).size,3)
    assert(q.options[q.answer]&&q.mistake&&(q.why||cases.cases.some(row=>row.asset.toLowerCase()===q.id)))
    assert(!gradeDrill({},q.id,q.answer)[q.id].retry)
  }
})
test('prioritize missed questions, then unseen ones, keep attempts across corrections',()=>{
  const missed=gradeDrill({},'cpi',1)
  assert.equal(reviewOrder(missed)[0].id,'cpi')
  assert.equal(reviewOrder(missed,'cpi')[0].id,'fed')
  const fixed=gradeDrill(readDrills(JSON.stringify(missed)),'cpi',0)
  assert.deepEqual(fixed.cpi,{attempts:2,missed:1,retry:false})
  assert.equal(reviewOrder(fixed)[0].id,'fed')
  assert(missed.cpi.retry)
})
test('progress does not absorb notes, answers or unsafe counters',()=>{
  const v={attempts:2,missed:1,retry:true}
  assert.deepEqual(readDrills(JSON.stringify({notes:'x',fed:{...v,choice:'x'}})),{fed:v})
  for(const bad of ['[', '[]','null',' '.repeat(4097),...[
    {attempts:-1},{attempts:1.5},{missed:3},{missed:0},{retry:'true'}
  ].map(x=>JSON.stringify({fed:{...v,...x}}))])assert.throws(()=>readDrills(bad))
  assert.throws(()=>gradeDrill({},'__proto__',0))
  assert.throws(()=>gradeDrill({},'fed',3))
})

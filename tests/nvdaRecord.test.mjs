import test from 'node:test'
import assert from 'node:assert/strict'
import {nvdaRecordSeed} from '../ui/nvdaRecord.js'
import {createTrackingStore} from '../ui/tracking.js'

const date='2026-12-23'
const quote={date,close:135.8}
const analysis={verdict:'偏多',reason:'收盘高于两条均线。',invalid:'公开失效位',horizons:[{ret:123}]}

test('only selected public observations enter the personal draft',()=>{
  const seed=nvdaRecordSeed({date,quote,analysis,judgment:'private'})
  assert.deepEqual(seed.source,{kind:'stock',id:'NVDA'})
  assert.match(seed.topic,/NVDA.*英伟达/)
  assert.match(seed.benchmark,/2026-12-23.*135\.80/)
  assert.match(seed.evidence,/偏多.*收盘高于两条均线/)
  assert.doesNotMatch(JSON.stringify(seed),/公开失效位|private|123|judgment|counterexample|reviewAt/)
  assert.ok(nvdaRecordSeed({date,quote,analysis:null}).evidence.endsWith('135.80 美元'))
})

test('a missing, invalid or mismatched close cannot silently seed another trading day',()=>{
  for (const row of [undefined,{...quote,date:'2026-12-24'},{date,close:0},{date,close:NaN}])
    assert.equal(nvdaRecordSeed({date,quote:row,analysis}),null)
  const invalid='2026-02-31'
  assert.equal(nvdaRecordSeed({date:invalid,quote:{...quote,date:invalid}}),null)
})

test('native tracking keeps actual save time distinct from the historical benchmark',async()=>{
  const time=Date.parse('2026-12-29T09:00Z')
  let raw=null
  const store=createTrackingStore({clock:()=>time,channel:()=>({postMessage(){},close(){}}),
    transaction:(_,visit)=>visit(raw,value=>{raw=value})})
  const {source,topic,benchmark,evidence}=nvdaRecordSeed({date,quote,analysis})
  const snapshot=await store.read()
  assert.equal(raw,null)
  const result=await store.write(snapshot,{type:'judgment',source,target:topic,benchmark,evidence,
    judgment:'我认为方向尚不明确',invalidation:'等待下次收盘确认',reviewAt:'2026-12-30T08:00'})
  assert.ok(result.ok,result.error)
  const [row]=(await store.read()).judgments
  assert.equal(row.createdAt,time)
  assert.equal(row.benchmark,benchmark)
  assert.equal(row.judgment,'我认为方向尚不明确')
  assert.deepEqual(row.source,source)
})

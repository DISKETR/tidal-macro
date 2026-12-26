import assert from 'node:assert/strict'
import test from 'node:test'
import {mistakes,outcomes,recap} from '../ui/trackingRecap.js'

const minute=60000
const row=(due,...reviews)=>Object.freeze({reviewAt:due*minute,reviews:Object.freeze(reviews)})
function review(at,outcome,mistake=null,next=null) {
  const entry={createdAt:at*minute,result:next===null?'closed':'continue',
    nextAt:next===null?null:next*minute,conclusion:'旧笔记里写过判断失误'}
  if (outcome) entry.audit={outcome,mistake,point:null}
  return Object.freeze(entry)
}
const now=30*minute

test('empty, unclassified, early and not yet due records imply no verdict or exercise',()=>{
  const empty={total:0,confirmed:0,missed:0,unclear:0,
    counts:{signal:0,mechanism:0,timing:0,counterexample:0,data:0,other:0},
    priority:null,reason:'',exercise:''}
  assert.deepEqual(recap([],now),empty)
  assert.deepEqual(recap([row(31),row(15,review(17)),row(15,review(14,'missed','signal'))],now),empty)
  assert.deepEqual(recap([row(31,review(32,'confirmed'))],now),empty)
})

test('each judgment contributes its last eligible audit, never the count of reviews',()=>{
  const revised=row(3,review(3,'missed','data',6),review(6,'confirmed',null,10),review(11))
  const early=row(4,review(5,'unclear',null,9),review(8,'missed','timing'))
  const stats=recap([revised,early],now)
  assert.equal(stats.total,2)
  assert.equal(stats.confirmed,1)
  assert.equal(stats.unclear,1)
  assert.equal(stats.missed,0)
  assert.equal(stats.counts.data+stats.counts.timing,0)
  assert.strictEqual(stats.priority,early)
  assert.match(stats.reason,/证据不足/)
  assert.ok(stats.exercise)
  assert.equal(recap([revised],now).priority,null)
})

test('a renewed deadline overrides the original and is due at the exact minute',()=>{
  const due=row(30),renewed=row(2,review(2,'missed','signal',31))
  const stats=recap([renewed,due],now)
  assert.strictEqual(stats.priority,due)
  assert.match(stats.reason,/到期/)
  assert.equal(stats.counts.signal,1)
  assert.strictEqual(recap([row(32),renewed],33*minute).priority,renewed)
  assert.strictEqual(recap([due,renewed],now-1).priority,renewed)
})

test('recommend the latest review within the most frequent mistake, breaking ties by review date',()=>{
  const old=row(10,review(11,'missed','timing'))
  const newer=row(2,review(3,'confirmed',null,13),review(14,'missed','timing'))
  const rare=row(4,review(25,'missed','counterexample'))
  const unclear=row(13,review(27,'unclear'))
  const rows=Object.freeze([unclear,rare,newer,old])
  const stats=recap(rows,now)
  assert.strictEqual(stats.priority,newer)
  assert.equal(stats.total,4)
  assert.equal(stats.missed,3)
  assert.equal(stats.counts.timing,2)
  assert.equal(stats.counts.counterexample,1)
  assert.match(stats.reason,/时间窗口.*2/)
  assert.strictEqual(recap([newer,rare],now).priority,rare)
  assert.strictEqual(recap([rare,newer],now).priority,rare)
  assert.strictEqual(recap([unclear,row(11,review(15,'unclear'))],now).priority,unclear)
})

test('each mistake has a concrete exercise and contributes to exactly one bucket',()=>{
  assert.deepEqual(Object.keys(outcomes),['confirmed','missed','unclear'])
  const exercises=new Set()
  for (const [key,label] of Object.entries(mistakes)) {
    const sample=row(10,review(10,'missed',key))
    const stats=recap([sample],now)
    assert.ok(stats.reason.includes(label))
    assert.ok(stats.exercise)
    exercises.add(stats.exercise)
    assert.equal(stats.counts[key],1)
    assert.equal(Object.values(stats.counts).reduce((sum,count)=>sum+count,0),1)
  }
  assert.equal(exercises.size,6)
})

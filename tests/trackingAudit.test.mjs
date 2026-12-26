import test from 'node:test'
import assert from 'node:assert/strict'
import {createTrackingStore,trackingTime} from '../ui/tracking.js'
import {recap} from '../ui/trackingRecap.js'

const start=Date.parse('2026-12-26T03:45Z'),due=start+60000
const stamp=at=>new Date(at).toISOString()
const receipt=(at,value)=>({metric:'btc',date:'2026-12-26',value,asOf:stamp(at-2000),
  retrievedAt:stamp(at-1000),snapshotAt:stamp(at)})
const plan={signal:'按记录时价格比较',metric:'btc',baseline:receipt(start,100),
  report:{day:'2026-12-26',created:stamp(start-60000),hash:'a'.repeat(64),title:'测试标题'}}
const judgment={type:'judgment',judgment:'测试判断',reviewAt:trackingTime(due),target:'样例',
  evidence:'测试用例',invalidation:'出现反例',benchmark:'记录时价格',plan}
const audit={outcome:'missed',mistake:'timing',point:receipt(due+3000,102),manual:null}
const review={type:'review',result:'closed',conclusion:'只在本机核对'}
function database(){
  let raw=null,now=start
  const open=()=>createTrackingStore({clock:()=>now,transaction:(_,visit)=>Promise.resolve().then(()=>visit(raw,value=>{raw=value})),
    channel:()=>({postMessage(){},close(){}})})
  const db=open()
  return {open,time:time=>{now=time},raw:()=>raw,set:value=>{raw=value},
    save:async action=>db.write(await db.read(),action)}
}

test('stores the actual reviewed observations without rebasing on later data or replacing the judgment',async()=>{
  const f=database()
  const {id,snapshot}=await f.save(judgment)
  assert(id)
  f.time(due+5000)
  const result=await f.save({...review,id,audit,plan:null,judgment:'覆盖'})
  assert(result.ok)
  const {judgments}=await f.open().read()
  const [row]=judgments
  assert.deepEqual(row,{...snapshot.judgments[0],reviews:row.reviews})
  assert.deepEqual(row.plan,plan)
  assert.deepEqual(row.reviews[0].audit,audit)
  assert(Object.isFrozen(row.reviews[0].audit.point))
  assert.equal(recap(judgments,due+5000).counts.timing,1)
  const bad=JSON.parse(f.raw())
  bad.judgments[0].reviews[0].audit.point.metric='eth'
  f.set(JSON.stringify(bad))
  assert.equal((await f.open().read()).ok,false)
  assert.equal((await f.save(judgment)).ok,false)
  assert.equal(f.raw(),JSON.stringify(bad))
})

test('rejects future baselines, premature or misattributed evidence, and unsupported verdicts',async()=>{
  const f=database()
  for(const invalid of [{signal:' '},{report:{...plan.report,hash:'../invalid'}},{metric:'unknown'},{report:{...plan.report,created:stamp(due)}},
    {baseline:receipt(due,100)},{baseline:{...plan.baseline,url:'invalid'}}]) {
    assert.equal((await f.save({...judgment,plan:{...plan,...invalid}})).ok,false)
    assert.equal(f.raw(),null)
  }
  const {id}=await f.save(judgment)
  const original=f.raw()
  assert.equal((await f.save({...review,id,audit:{...audit,point:null,manual:'提前填报'}})).ok,false)
  f.time(due+5000)
  for(const invalid of [{outcome:'other'},{mistake:null},{mistake:'toString'},{outcome:'confirmed'},
    {point:receipt(due-1,98)},{point:null},{point:{...audit.point,metric:'eth'}},{manual:'两种证据混用'}]) {
    assert.equal((await f.save({...review,id,audit:{...audit,...invalid}})).ok,false)
    assert.equal(f.raw(),original)
  }
})

test('no automatic backfill after continuation, and evidence shortages remain a separate category',async()=>{
  const f=database()
  const {id}=await f.save({...judgment,plan:{...plan,baseline:null}})
  f.time(due+5000)
  assert.equal((await f.save({...review,id,audit})).ok,false)
  const nextAt=trackingTime(due+60000)
  const first=await f.save({...review,id,result:'continue',nextAt,
    audit:{outcome:'unclear',mistake:null,manual:null,point:null}})
  assert.equal(recap(first.snapshot.judgments,due+5000).unclear,1)
  const manual={...review,id,audit:{...audit,manual:'样例 · 12/26 来源及实际观测',point:null}}
  assert.equal((await f.save(manual)).ok,false)
  f.time(due+60000)
  assert((await f.save(manual)).ok)
  const summary=recap((await f.open().read()).judgments,due+60000)
  assert.deepEqual([summary.total,summary.unclear,summary.missed],[1,0,1])
})

test('QA-136-01: the transaction clock enforces each planned deadline and preserves early notes',async()=>{
  const f=database()
  const {id}=await f.save(judgment)
  const note={...review,id,result:'continue',nextAt:trackingTime(due)}
  f.time(due-1)
  assert.equal((await f.save({...review,id})).ok,false)
  assert((await f.save(note)).ok)
  const old=f.raw()
  const store=f.open(),draft=await store.read()
  const pending=store.write(draft,{...review,id})
  f.time(due) // The form was submitted before the transaction could acquire its lock.
  const rejected=await pending
  assert.equal(rejected.ok,false)
  assert.match(rejected.error,/到期自评/)
  assert.equal((await f.save({...note,nextAt:trackingTime(due+60000)})).ok,false)
  assert.equal(f.raw(),old)
  const outcome={outcome:'unclear',mistake:null,point:null,manual:null}
  const completed=await store.write(draft,{...review,id,audit:outcome})
  assert(completed.ok)
  assert.equal(completed.snapshot.judgments[0].reviews.length,2)
  assert.equal(recap(completed.snapshot.judgments,due).unclear,1)
})

test('QA-136-01: legacy unplanned reviews and already stored unclassified closures remain readable',async()=>{
  const f=database()
  const {plan:unused,...legacy}=judgment
  const {id}=await f.save(legacy)
  f.time(due)
  assert((await f.save({...review,id})).ok)
  const original=JSON.parse(f.raw())
  original.judgments[0].plan=plan
  f.set(JSON.stringify(original))
  const saved=await f.open().read()
  assert(saved.ok)
  assert.equal(recap(saved.judgments,due).total,0)
})

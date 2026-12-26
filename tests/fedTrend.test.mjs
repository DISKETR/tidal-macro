import assert from 'node:assert/strict'
import test from 'node:test'
import {fedMirror,frozenSource,snapshotWatch} from '../lib/sourceRecords.js'
import {fedTrend} from '../ui/fedTrend.js'

const now=Date.parse('2026-12-26T13:00:00Z')
const jan='2027-01-27',nov='2027-11-17'
const pricing=(meeting,base,cut,hold,hike)=>({
  meeting,cut,hold,hike,dist:[[base-25,cut],[base,hold],[base+25,hike]]
})
function sample() {
  const meetings=[pricing(jan,400,0,15.04,84.96),pricing(nov,400,.30,3.99,95.69)]
  return {asOf:'2026-12-26T12:00:00Z',fedwatch:{
    date:'2026-12-24',base:400,...meetings[0],meetings,
    asOf:'2026-12-26T11:00:00Z',retrievedAt:'2026-12-26T11:01:00Z',
    source:'CME FedWatch 经 Flash-Filling 同步',url:fedMirror,frequency:'交易日',delay:'约每 12 小时同步',
    history:[
      {date:'2026-11-25',base:375,meetings:[pricing(jan,375,0,1.14,98.86)]},
      {date:'2026-12-17',base:400,meetings:[pricing(nov,400,.66,6.39,92.94)]},
      {date:'2026-12-22',base:400,meetings:[pricing(jan,400,0,17.33,82.67),pricing(nov,400,.48,5,94.51)]},
      {date:'2026-12-23',base:400,meetings:[pricing(jan,400,0,15.04,84.96)]}
    ]}}
}

test('same meeting only, no filling gaps, current minus prior in points only for like bases',()=>{
  const batch=sample(),watch=snapshotWatch(batch,now)
  assert.deepEqual(fedTrend(watch,watch.meetings[0]),{
    current:{date:'2026-12-24',base:400,cut:0,hold:15.04,hike:84.96},
    rows:[
      {date:'2026-11-25',base:375,cut:0,hold:1.14,hike:98.86,delta:null},
      {date:'2026-12-22',base:400,cut:0,hold:17.33,hike:82.67,delta:{cut:0,hold:-2.29,hike:2.29}},
      {date:'2026-12-23',base:400,cut:0,hold:15.04,hike:84.96,delta:{cut:0,hold:0,hike:0}}
    ]})
  assert.deepEqual(fedTrend(watch,watch.meetings[1]),{
    current:{date:'2026-12-24',base:400,cut:.3,hold:3.99,hike:95.69},
    rows:[
      {date:'2026-12-17',base:400,cut:.66,hold:6.39,hike:92.94,delta:{cut:-.36,hold:-2.40,hike:2.75}},
      {date:'2026-12-22',base:400,cut:.48,hold:5,hike:94.51,delta:{cut:-.18,hold:-1.01,hike:1.18}}
    ]})
  assert.deepEqual(batch,sample())
  assert.deepEqual(watch.history,batch.fedwatch.history)
  watch.history[0].meetings[0].dist[0][1]=50
  assert.deepEqual(batch,sample(),'view does not share mutable buckets with the input')
})

test('missing, replaced and stale selections cannot supply a current value',()=>{
  const batch=sample(),old=snapshotWatch(batch,now),selected=old.meetings[1]
  assert.equal(fedTrend(null,selected),null)
  assert.equal(fedTrend(old,null),null)
  batch.fedwatch.meetings[1]=pricing(nov,400,20,30,50)
  const fresh=snapshotWatch(batch,now)
  assert.equal(fedTrend(fresh,selected).current.hike,50)
  batch.fedwatch.meetings.pop()
  const changed=snapshotWatch(batch,now)
  assert.equal(fedTrend(changed,selected),null)
  assert(!Object.hasOwn(changed,'history'),'unknown meeting invalidates the extension')
  for (const base of [null,400.1,'400',Number.MAX_SAFE_INTEGER]) {
    batch.fedwatch.base=base
    const watch=snapshotWatch(batch,now)
    assert.equal(watch.hold,15.04)
    assert.equal(fedTrend(watch,watch.meetings[0]),null)
  }
})

test('an invalid current bucket cannot be borrowed from another record or from history',()=>{
  const batch=sample()
  delete batch.fedwatch.dist
  const watch=snapshotWatch(batch,now)
  assert.equal(watch.hike,84.96)
  assert.equal(fedTrend(watch,watch.meetings[0]),null)
  assert.equal(fedTrend(watch,watch.meetings[1]).rows.length,2)
  batch.fedwatch.meetings[1].dist[1][1]+=1
  const changed=snapshotWatch(batch,now)
  assert.equal(changed.meetings[1].hold,3.99)
  assert.equal(fedTrend(changed,watch.meetings[1]),null)
})

test('weekend current date leaves the original snapshot visible without comparisons',()=>{
  const batch=sample()
  batch.fedwatch.date='2026-12-26'
  const watch=snapshotWatch(batch,now)
  assert.equal(watch.hike,84.96)
  assert.equal(watch.history,undefined)
  assert.deepEqual(fedTrend(watch,watch.meetings[0]).rows,[])
})

test('optional history leaves source proof, provenance guards and cache flags unchanged',()=>{
  const batch=sample(),legacy=sample()
  delete legacy.fedwatch.history
  const old=snapshotWatch(legacy,now)
  assert(!Object.hasOwn(old,'history'))
  assert.deepEqual(fedTrend(old,old.meetings[0]).rows,[])
  assert.deepEqual(frozenSource('fedwatch',batch,now),frozenSource('fedwatch',legacy,now))
  batch.fedwatch.extra='unused'
  batch.fedwatch.meetings[1].extra=true
  const {history,...latest}=snapshotWatch(batch,now)
  assert.deepEqual(latest,old)
  assert.deepEqual(history,batch.fedwatch.history)
  for (const cached of [false,true]) {
    batch.errors=cached ? {} : {fwpage:'unavailable'}
    batch.fedwatch.cached=cached
    const watch=snapshotWatch(batch,now)
    assert.equal(watch.cached,true)
    assert.deepEqual(watch.history,history)
    assert.equal(watch.retrievedAt,batch.fedwatch.retrievedAt)
  }
  assert.equal(snapshotWatch(batch,Date.parse(batch.asOf)-1),null)
  batch.fedwatch.source='other'
  assert.equal(snapshotWatch(batch,now),null)
})

test('malformed history is discarded as a unit without changing the latest snapshot',()=>{
  const legacy=sample()
  delete legacy.fedwatch.history
  const expected=snapshotWatch(legacy,now)
  for (const patch of [
    w=>w.history=null,w=>w.history={},w=>w.history=[],w=>w.history[0]=null,
    (w,h)=>h.reverse(),(w,h)=>h[0].date=h[1].date,(w,h)=>h.at(-1).date=w.date,
    (w,h)=>h.at(-1).date='2026-12-28',(w,h)=>h[0].date='2026-02-30',
    (w,h)=>h[0].date='2026-11-21',(w,h)=>h[0].date='2026-11-22',
    (w,h)=>h[0].date='2026-11-25T00:00:00Z',(w,h)=>h[0].extra=true,
    (w,h,d)=>d.base='400',(w,h,d)=>d.base=400.1,(w,h,d)=>d.base=401,
    (w,h,d)=>d.meetings=[],(w,h,d)=>d.meetings.reverse(),(w,h,d)=>d.meetings[1]=null,
    (w,h,d,m)=>m.extra=true,(w,h,d,m)=>m.meeting=nov,(w,h,d,m)=>m.meeting='2027-01-28',
    (w,h,d,m)=>m.cut=-0,(w,h,d,m)=>m.hold=NaN,(w,h,d,m)=>m.hike='82.67',
    (w,h,d,m)=>m.dist=[],(w,h,d,m)=>delete m.dist,(w,h,d,m)=>m.dist.reverse(),
    (w,h,d,m)=>m.dist[0]=null,(w,h,d,m)=>m.dist[0].push(1),(w,h,d,m)=>m.dist[0][0]=400,
    (w,h,d,m)=>m.dist[0][0]--,(w,h,d,m)=>m.dist[0][1]=-1,(w,h,d,m)=>m.dist[1][1]=Infinity,
    (w,h,d,m)=>m.dist[1][1]+=.0051,(w,h,d,m)=>m.hold-=.0051,
    (w,h,d)=>d.meetings[0]=pricing(jan,400,20,30,49.89),
    (w,h,d)=>d.meetings[0]={meeting:jan,cut:0,hold:0,hike:100.01,dist:[[425,65.13],[450,34.88]]}
  ]) {
    const batch=sample(),w=batch.fedwatch,d=w.history[2]
    patch(w,w.history,d,d.meetings[0])
    assert.deepEqual(snapshotWatch(batch,now),expected,String(patch))
  }
})

test('history bounds are inclusive and each level is on the trade date base grid',()=>{
  const batch=sample(),w=batch.fedwatch
  // A non-zero grid offset is legal. Buckets need not be contiguous.
  w.history=[{date:'2026-12-22',base:413,meetings:[{meeting:jan,cut:0,hold:75,hike:25,
    dist:[[413,74.995],[463,25.005]]}]}]
  const sparse=snapshotWatch(batch,now)
  assert.deepEqual(sparse.history,w.history)
  assert.deepEqual(fedTrend(sparse,sparse.meetings[1]).rows,[])
  const dist=Array.from({length:64},(_,i)=>[400+25*i,i===0?100:0])
  const meetings=Array.from({length:17},(_,i)=>({
    meeting:'2027-02-'+String(i+1).padStart(2,'0'),cut:0,hold:100,hike:0,dist
  }))
  w.meetings.push(...meetings)
  const days=Array.from({length:50},(_,i)=>new Date(Date.UTC(2026,9,1+i)))
    .filter(d=>![0,6].includes(d.getUTCDay())).map(d=>d.toISOString().slice(0,10))
  w.history=days.slice(0,30).map(date=>({date,base:400,meetings:meetings.slice(0,16)}))
  assert.deepEqual(snapshotWatch(batch,now).history,w.history)
  w.history.push({...w.history[0],date:days[30]})
  assert.equal(snapshotWatch(batch,now).history,undefined)
  w.history.pop()
  w.history[0].meetings.push(meetings[16])
  assert.equal(snapshotWatch(batch,now).history,undefined)
  w.history[0].meetings.pop()
  dist.push([2000,0])
  assert.equal(snapshotWatch(batch,now).history,undefined)
})

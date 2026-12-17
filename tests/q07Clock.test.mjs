import test from 'node:test'
import assert from 'node:assert/strict'
import {originClock,planPublication,publicationGrace} from '../ui/publicationClock.js'
import {createReader,rateMessage} from '../ui/refresh.js'

const at=Date.parse('2026-12-16T02:11:53Z')
const minute=60000
const iso=d=>new Date(at+d*minute).toISOString()
const http=d=>new Date(at+d*minute).toUTCString()

test('clock limits come from their own authentic HTTP response and do not accumulate',()=>{
  assert.equal(publicationGrace,120000)
  assert.equal(originClock(http(0)),at)
  for (const bad of [iso(0),'Thu, 16 Dec 2026 02:11:53 GMT',undefined,'2099']) assert(Number.isNaN(originClock(bad)))
  assert.throws(()=>planPublication(undefined,iso(2+1/60),http(0),{otherDate:http(3),identity:'a'}),/clock/)
  const piece=planPublication(undefined,iso(2),http(0),{identity:'a'})
  assert(!piece.paired && piece.attested)
  const conflicted=planPublication(undefined,iso(1),http(3),{otherDate:http(-2),identity:'a'})
  assert(!conflicted.paired && !conflicted.attested)
  const paired=planPublication(undefined,iso(2),http(0),{otherDate:http(1),identity:'a'})
  assert(paired.paired && paired.clock.hard===at+2*minute)
})

test('a single future witness cannot dislodge a confirmed old release, and cannot be repaired with only one new Date',()=>{
  const first=planPublication(undefined,iso(0),http(0),{otherDate:http(0),identity:'trusted'})
  const ghost=planPublication(first.clock,iso(99),undefined,{identity:'future'})
  assert.equal(ghost.clock.hard,first.clock.hard)
  assert(!ghost.paired && !ghost.attested)
  const after=planPublication(ghost.clock,iso(1),http(1),{otherDate:http(2),identity:'real'})
  assert(after.paired&&after.correcting)
  assert.equal(after.clock.hard,at+minute)
  assert.throws(()=>planPublication(after.clock,iso(0),http(1),{otherDate:http(2),identity:'trusted'}),/Older/)
})

test('independent elapsed time prevents an early retry on real wall-clock jump and preserves shared UTC receipt',async()=>{
  let wall=at,mono=0,count=0
  const state=new Map()
  const storage={getItem:k=>state.get(k),setItem:(k,v)=>state.set(k,v),removeItem:k=>state.delete(k)}
  const read=createReader({clock:()=>wall,elapsed:()=>mono,storage:()=>storage,request:async()=>{
    count++
    return count===1?new Response(null,{status:429,headers:{'Retry-After':'172800'}}):Response.json({ok:true})
  }})
  await assert.rejects(read('version'),error=>error.retryAt===at+48*60*minute)
  assert.equal([...state.values()][0],String(at+48*60*minute))
  wall+=3*86400000
  mono+=47*60*minute
  await assert.rejects(read('report'),error=>error.retryAt>=wall+60*minute)
  assert.equal(count,1)
  mono+=60*minute
  assert.deepEqual(await read('report'),{ok:true})
  assert.equal(count,2)
  assert.match(rateMessage({retryAt:at+1}),/10:11:54/)
})

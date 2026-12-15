import test from 'node:test'
import assert from 'node:assert/strict'
import {observeGoldDollar,currentGoldDollar,interruptGoldDollar} from '../ui/goldDollar.js'
import {readMarketSeries} from '../ui/market.js'
import sample from '../public/store/market.json' with {type:'json'}

const minute=60000
const t=Date.parse('2026-12-15T14:00:10Z')
const iso=n=>new Date(n).toISOString()

function snapshot(time=t,prices=[2000,100],skew=5) {
  const asOf=iso(time+10*minute)
  const series={}
  for (const [i,key] of ['gold','usd'].entries()) {
    const at=iso(time+i*skew*1000)
    series[key]={...sample.series[key],asOf:at,retrievedAt:asOf,points:[[at.slice(0,10),prices[i]]]}
  }
  return {series,asOf}
}
const receive=(before,s,now=Date.parse(s.asOf))=>observeGoldDollar(before,readMarketSeries(s),now)
const base=receive(null,snapshot())
const next=(prices,span=30*minute)=>snapshot(t+span,prices)
const good=()=>next([2010,100.2])

test('only paired daily tails from two received batches can establish a move',()=>{
  const one=good()
  for (const s of Object.values(one.series)) s.points.unshift(['2026-12-14',1])
  assert(!receive(null,one).hit)
  const view=receive(base,one)
  assert(view.hit)
  assert.deepEqual([view.valid,view.matches,view.streak],[1,1,1])
  assert.deepEqual([view.start.gold.value,view.start.usd.value],[2000,100])
  assert.equal(view.start.gold.time,t)
  assert.equal(view.end.usd.time,t+30*minute+5000)
  assert(!base.hit)
})

test('both basis-point thresholds are inclusive, before rounding and without absolute returns',()=>{
  for (const [gold,usd,hit] of [
    [2010,100.2,true],[2009.99999999,100.21,false],[2010.01,100.19999999,false],
    [2015,100.25,true],[2030,100,false],[2100,99.5,false],[1900,99,false],
  ]) assert.equal(receive(base,next([gold,usd])).hit,hit)
  const from=receive(null,snapshot(t,[3777,103.1]))
  assert.equal(receive(from,next([3795.885,103.3062])).hit,true)
})

test('both pairs must agree to the minute and be within 15 seconds at both ends',()=>{
  for (const skew of [0,15,16,42]) {
    const first=receive(null,snapshot(t,undefined,skew))
    const second=snapshot(t+30*minute,[2011,101],skew)
    assert.equal(!!receive(first,good()).hit,skew<=15)
    assert.equal(!!receive(base,second).hit,skew<=15)
  }
  const crossed=snapshot(t+30*minute+49000,[2010,101],1)
  assert.match(receive(base,crossed).reason,/对齐/)
  const mixed=readMarketSeries(good())
  mixed.usd.snapshotAt=iso(t+39*minute+59_000)
  mixed.usd.retrievedAt=mixed.usd.snapshotAt
  assert(!observeGoldDollar(base,mixed,t+40*minute).hit)
})

test('interval bounds use both actual elapsed times and do not bridge interruptions',()=>{
  for (const [span,hit] of [[10*minute-1000,false],[10*minute,true],[45*minute,true],[45*minute+1000,false]]) {
    assert.equal(!!receive(base,next([2020,101],span)).hit,hit)
  }
  for (const [span,skew] of [[10,4],[45,6]]) {
    assert.match(receive(base,snapshot(t+span*minute,[2020,101],skew)).reason,/间隔/)
  }
  const invalid=snapshot(t+16*minute,undefined,19)
  assert(!receive(receive(base,invalid),good()).hit)
  const fresh=receive(null,snapshot(t+86400000,[2040,102]))
  assert(!receive(receive(base,good()),snapshot(t+86400000,[2040,102])).hit)
  assert.equal(fresh.valid,undefined)
})

test('TTL repeats do not increase counts or extend expiry, and revisions reset the baseline',()=>{
  const hit=receive(base,good())
  const repeat=good()
  repeat.asOf=iso(t+44*minute)
  const again=receive(hit,repeat)
  assert.equal(again.until,hit.until)
  const nextHit=receive(again,next([2022,100.5],50*minute))
  assert.deepEqual([nextHit.valid,nextHit.matches,nextHit.streak],[2,2,2])
  const miss=receive(nextHit,next([2000,100.6],70*minute))
  assert.deepEqual([miss.valid,miss.matches,miss.streak],[3,2,0])
  assert.equal(receive(again,{...repeat,series:next([2020,101]).series}).hit,undefined)
  const sameBatch=next([2110,104],41*minute)
  sameBatch.asOf=repeat.asOf
  for (const s of Object.values(sameBatch.series)) s.retrievedAt=repeat.asOf
  assert(!receive(again,sameBatch).hit)
  const reversal=next([2020,101],29*minute)
  reversal.asOf=iso(t+47*minute)
  const rejected=receive(again,reversal)
  assert(!rejected.end)
  assert(!receive(rejected,next([2100,104],50*minute)).hit)
})

test('unknown or incorrect source, unit, observation timestamp, price and cached fallbacks fail closed',()=>{
  for (const key of ['gold','usd']) {
    for (const patch of [
      {unit:'USD'}, {name:'黄金现货'}, {frequency:'小时'}, {url:'https://example.org/'},
      {source:'Yahoo Finance'}, {cached:true}, {derived:true}, {points:[]},
      {points:[['2026-12-15',101],['2026-12-15',2200]]},
      {points:[['2026-12-14',2200]]}, ...[0,-1,Infinity,NaN,null,1e-9,'2200'].map(v=>({points:[['2026-12-15',v]]})),
      {asOf:undefined}, {asOf:'2026-12-15'}, {asOf:'2026-12-15T14:30Z'},
      {asOf:iso(t+41*minute)}, {retrievedAt:iso(t+29*minute)}, {retrievedAt:iso(t+41*minute)},
    ]) {
      const s=good()
      Object.assign(s.series[key],patch)
      const idle=receive(base,s)
      assert(!idle.hit && !idle.end && idle.reason,key+JSON.stringify(patch))
    }
    const s=good()
    delete s.series[key]
    assert(!receive(base,s).hit)
  }
  for (const feed of ['us','gold','usd']) {
    const rejected=receive(base,{...good(),errors:{[feed]:'stale'}})
    assert.match(rejected.reason,/缓存/)
    assert(!receive(rejected,good()).hit)
  }
  assert(receive(base,{...good(),errors:{oil:'stale'}}).hit)
})

test('age is bounded by the older source quote, not retrieval, repeated packets or the viewer clock',()=>{
  const hit=receive(base,good())
  const expiry=t+60*minute
  assert.equal(hit.until,expiry)
  assert(!receive(base,good(),t+40*minute-1).hit)
  assert(receive(base,good(),expiry-1).hit)
  assert(!receive(base,good(),expiry).hit)
  assert(!receive(receive(null,snapshot(),t+30*minute),good()).hit)
  assert(currentGoldDollar(hit,expiry-1).hit)
  for (const now of [t+39*minute,expiry,expiry+minute]) {
    const stale=currentGoldDollar(hit,now)
    assert(!stale.hit && !stale.moves && !stale.end)
  }
})

test('New York midnight, 13:00 cutoff, daylight saving, weekends and known closures',()=>{
  for (const [date,hour] of [['2026-12-15',5],['2026-06-15',4]]) {
    const midnight=Date.parse(date+'T00:00:00Z')+hour*60*minute
    assert(receive(null,snapshot(midnight)).end)
    assert(!receive(null,snapshot(midnight-minute)).end)
    const close=midnight+13*60*minute
    const a=receive(null,snapshot(close-50*minute))
    const b=receive(a,snapshot(close-20*minute,[2010,101]))
    assert(currentGoldDollar(b,close-1).hit)
    assert(!currentGoldDollar(b,close).hit)
    assert(!receive(a,snapshot(close-10*minute,[2010,101])).hit)
    assert(!receive(null,snapshot(close)).end)
  }
  for (const date of ['2026-12-13','2026-12-25','2025-01-09','2026-07-03','2029-01-10']) {
    assert(!receive(null,snapshot(Date.parse(date+'T12:00:00Z'))).end)
  }
})

test('interruption discards either a sole baseline or a hit and rejects an old quote in a newer batch',()=>{
  for (const before of [base,receive(base,good())]) {
    const old=before.hit ? good() : snapshot()
    const wall=Date.parse(old.asOf)
    const stopped=interruptGoldDollar(before,readMarketSeries(old),wall)
    assert.deepEqual(Object.keys(stopped).sort(),['fence','reason'])
    assert.match(stopped.reason,/中断/)
    for (const key of ['gold','usd'])
      assert.deepEqual(Object.keys(stopped.fence[key]).sort(),['retrieved','time'])
    const revised=structuredClone(old)
    revised.asOf=iso(wall+minute)
    for (const s of Object.values(revised.series)) s.asOf=iso(Date.parse(s.asOf)+1000)
    assert(!receive(stopped,revised).end)
    let state=receive(stopped,old)
    assert(!state.end && !state.matches)
    // Later fetch/batch timestamps, revised prices and just one advancing
    // source are not a new pair.
    old.asOf=iso(wall+minute)
    old.series.usd.retrievedAt=old.series.gold.retrievedAt=old.asOf
    old.series.gold.points[0][1]=2110
    old.series.usd.asOf=iso(Date.parse(old.series.usd.asOf)+1000)
    state=receive(state,old)
    assert(!state.end && !state.hit)
    const first=next([2050,101],50*minute)
    state=receive(state,first)
    assert(state.end && !state.hit && !state.start && !state.valid)
    const again=receive(state,first)
    assert(!again.hit && !again.valid)
    const hit=receive(again,next([2070,103],70*minute))
    assert.deepEqual([hit.hit,hit.valid,hit.matches,hit.streak],[true,1,1,1])
    assert.equal(hit.start.gold.value,2050)
  }
})

test('wall time and elapsed time can each end a window, and neither rollback nor a repeat reopens it',()=>{
  const data=readMarketSeries(good())
  const received=t+40*minute, tick=5000
  const hit=observeGoldDollar(base,data,received,tick)
  assert(hit.hit)
  assert.equal(hit.deadline,tick+20*minute)
  const again=observeGoldDollar(hit,data,received+minute,tick+18*minute)
  assert.equal(again.deadline,hit.deadline)
  assert(currentGoldDollar(again,received+minute,hit.deadline-1).hit)
  for (const expired of [currentGoldDollar(hit,hit.until,tick+1),
                         currentGoldDollar(hit,received+minute,hit.deadline)]) {
    assert(!expired.end && !expired.hit && !expired.moves)
    const back=currentGoldDollar(expired,hit.until-minute,tick+2)
    assert(!back.hit && !back.end)
    const repeated=observeGoldDollar(back,data,hit.until-minute,tick+3)
    assert(!repeated.end && !repeated.hit && !repeated.deadline)
    const blocked=interruptGoldDollar(expired,data,hit.until)
    const recovered=receive(blocked,next([2050,102],55*minute))
    assert(recovered.end && !recovered.hit && !recovered.start)
  }
  const behind=currentGoldDollar(hit,received-1,tick+1)
  assert(!observeGoldDollar(behind,data,received+1,tick+2).end)
})

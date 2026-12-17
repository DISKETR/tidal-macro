import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import raw from '../public/store/market.json' with {type:'json'}
import {netflowInputs,netflowReconciliation,snapshotWatch} from '../lib/sourceRecords.js'

// Admission of a live snapshot is independent of issuing one. The complete
// unchanged archive/issuance suite remains in the held-stage receipt; it was
// not turned into a partial test of those V assertions here.
test('live FedWatch rejects impossible clocks and keeps canonical, validated meetings',()=>{
  const now=Date.parse('2026-12-16T03:00:00Z')
  const m=structuredClone(raw), watch=m.fedwatch
  const {meeting,cut,hold,hike}=watch
  watch.meetings=[{meeting,cut:12,hold:30,hike:58},null,{meeting:'2027-01-01',cut:60,hold:60,hike:-20},...watch.meetings]
  const live=snapshotWatch(m,now)
  assert.deepEqual(live.meetings[0],{meeting,cut,hold,hike,dist:raw.fedwatch.dist})
  assert.deepEqual(live.dist,raw.fedwatch.dist)
  assert.deepEqual(live.meetings.at(-1).dist,raw.fedwatch.meetings.at(-1).dist)
  assert.equal(live.base,raw.fedwatch.base)
  assert.equal(live.meetings.length,raw.fedwatch.meetings.length)
  for (const alter of [
    w=>delete w.dist,
    w=>w.dist.push(w.dist[0]),
    w=>w.dist[0][0]++,
    w=>{w.dist[0][1]+=7; w.dist[1][1]-=7},
  ]) {
    const uncertain=structuredClone(m)
    alter(uncertain.fedwatch)
    const current=snapshotWatch(uncertain,now)
    assert.deepEqual(current.meetings[0],{meeting,cut,hold,hike},'the valid aggregate remains, without an invented distribution')
    assert(!Object.hasOwn(current,'dist'))
    assert.deepEqual(current.meetings.at(-1).dist,raw.fedwatch.meetings.at(-1).dist)
  }
  for (const m of [
    {...raw,asOf:undefined}, {...raw,asOf:'2026-11-31T17:00:00Z'},
    {...raw,asOf:new Date(now+1).toISOString()},
  ]) assert.equal(snapshotWatch(m,now),null)
  const sameInstant={...raw,asOf:'2026-12-13T01:32:20+08:00'}
  assert.equal(Date.parse(sameInstant.asOf),Date.parse(raw.asOf))
  assert.deepEqual(snapshotWatch(sameInstant,now),snapshotWatch(raw,now))
  for(const patch of [
    w=>w.asOf='2026-12-16T03:01:00Z',w=>w.retrievedAt='2026-12-16T03:01:00Z',
    w=>w.retrievedAt='2026-12-12T17:00:00Z',w=>w.date='2026-12-13',w=>w.source='other',
    w=>w.cut=-10,w=>w.hold=2,w=>delete w.retrievedAt,
  ]) {
    const broken=structuredClone(m)
    patch(broken.fedwatch)
    assert.equal(snapshotWatch(broken,now),null)
  }
})


test('Coin Metrics retains every original exact inclusive 3-sat card input boundary',async t=>{
  const inflow=27174.34463977, outflow=34869.78644482
  const variants=[
    ['-7695.44180505','0'],
    ['-7695.44180508','+0.00000003'], ['-7695.44180502','-0.00000003'],
    ['-7695.44180509',null], ['-7695.44180501',null],
    // Finer than the usual 8 places: do not round a violation down to 3 sat.
    ['-7695.441805084',null], ['-7695.441805016',null],
    ['-7695.4418050801',null], ['-7695.4418050199',null],
    ['-7695.4418050799','+0.0000000299'], ['-7695.4418050201','-0.0000000299'],
  ]
  for (const [literal,difference] of variants) await t.test(literal,async()=>{
    const net=Number(literal), allowed=difference!==null
    assert.equal(String(net),literal,'fixture decimal must survive JSON Number decoding')
    const fixture=structuredClone(raw)
    for (const [key,value] of Object.entries({inflow,outflow,netflow:net})) fixture.series[key].points.at(-1)[1]=value
    const point=fixture.series.netflow.points.at(-1)
    assert.equal(Boolean(netflowInputs(fixture.series,point)),allowed,'source card eligibility')
    const shown=netflowReconciliation(net,inflow,outflow)
    assert(shown.includes('快照原存净额 '+literal+' BTC'))
    assert(shown.includes('按已公布小数重算 -7695.44180505 BTC'))
    if (allowed) assert(shown.includes('重算减原存 '+difference+' BTC'))
    else assert.match(shown,/超出核验容差，不作为有效对账/)
  })
  for (const key of ['inflow','outflow','netflow']) {
    const duplicate=structuredClone(raw)
    const points=duplicate.series[key].points
    points.push([...points.at(-1)])
    assert.equal(netflowInputs(duplicate.series,duplicate.series.netflow.points.at(-1)),null,key)
  }
})

if (process.env.TIDAL_NAV_STORE) test('known original 68-market sample reconciles Coin Metrics raw legs and retains validated Fed distribution',()=>{
  const bytes=readFileSync(join(process.env.TIDAL_NAV_STORE,'market.json'))
  const m=JSON.parse(bytes)
  assert.equal(Object.keys(m.series).length,68)
  const now=Date.parse('2026-12-16T03:00:00Z')
  const watch=snapshotWatch(m,now)
  assert.deepEqual([watch.date,watch.meeting,watch.cut,watch.hold,watch.hike],['2026-12-14','2027-01-27',0,17.33,82.67])
  assert.equal(watch.retrievedAt,m.fedwatch.retrievedAt)
  const p=m.series.netflow.points.at(-1)
  const parts=netflowInputs(m.series,p,now)
  assert(parts)
  assert.equal(parts.inflow,m.series.inflow.points.find(x=>x[0]===p[0])[1])
  assert.equal(parts.outflow,m.series.outflow.points.find(x=>x[0]===p[0])[1])
  assert.deepEqual(m,JSON.parse(bytes),'actual served observations never silently corrected')
})

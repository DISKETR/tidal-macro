import test from 'node:test'
import assert from 'node:assert/strict'
import snapshot from '../public/store/market.json' with {type:'json'}
import {overviewLead} from '../ui/overviewLead.js'
import {globalMarket} from '../ui/globalMarkets.js'
import {readMarketSeries} from '../ui/market.js'
import {readRoute,deskId,comparisonState} from '../ui/state.js'

const keys=['us10y','us2y','curve']
const at='2026-12-26T15:30:54Z',now=Date.parse(at)
const dates=['2026-12-22','2026-12-23','2026-12-24']
function fixture(values=[[5.02,5.03,5.04],[4.85,4.86,4.85],[17,17,19]],errors={}) {
  const series={}
  keys.forEach((id,i)=>{
    const points=dates.map((d,j)=>[d,values[i][j]])
    series[id]={...snapshot.series[id],asOf:dates.at(-1),points,retrievedAt:at}
  })
  return readMarketSeries({asOf:at,series,errors})
}

function verifyPin(m,time,lead) {
  const [page,focus,query]=readRoute(lead.href)
  assert.equal(page,'asset')
  assert.equal(deskId(focus,query),'curve')
  const {days,deskDay}=comparisonState(page,focus,query,m)
  assert.equal(days,90)
  assert.equal(deskDay,lead.to)
  const {pinned}=globalMarket(m,'curve',days,time,deskDay)
  assert.equal(pinned.date,lead.to)
  assert.equal(pinned.value,lead.current)
}

test('published local snapshot opens the exact verified spread in the global desk',()=>{
  const m=readMarketSeries(snapshot),time=Date.parse(snapshot.asOf)
  const lead=overviewLead(m,time)
  assert.ok(lead)
  const [[from,prior],[to,current]]=m.curve.points.slice(-2)
  assert.deepEqual([lead.from,lead.to,lead.prior,lead.current,lead.delta],[from,to,prior,current,current-prior])
  verifyPin(m,time,lead)
})

test('recent holiday data remains explicitly dated, without a claim about today',()=>{
  const m=fixture(),before=structuredClone(m)
  const lead=overviewLead(m,now)
  assert.deepEqual(lead,{from:dates[1],to:dates[2],prior:17,current:19,delta:2,
    title:'美债 10 年与 2 年名义利差走阔 2 bp',href:'#asset/desk-curve?days=90&on=2026-12-24'})
  verifyPin(m,now,lead)
  assert.deepEqual(m,before)
})

test('zero yields, inversion, a zero spread and no change are real observations',()=>{
  for (const [long,short,spread,title] of [
    [[1,0,0],[1,0,0],[0,0,0],'持平'],
    [[1,1,1],[1,1,1.01],[0,0,-1],'收窄 1 bp'],
    [[1,1,1],[1,1.01,1],[0,-1,0],'走阔 1 bp']
  ]) {
    const lead=overviewLead(fixture([long,short,spread]),now)
    assert.equal(lead.delta,spread[2]-spread[1])
    assert.ok(lead.title.endsWith(title))
  }
})

test('all three rows must have the same two adjacent, valid and verifiable observations',()=>{
  for (const key of keys) {
    for (const mutate of [
      m=>delete m[key],m=>m[key].unit='USD',m=>m[key].url+='x',m=>m[key].source='其他',
      m=>m[key].name='另一期限',m=>m[key].frequency='月度',m=>m[key].derived=key!=='curve',
      m=>m[key].cached=true,m=>m[key].cached=0,m=>m[key].derived=null,m=>m[key].failedYears=['2026'],m=>m[key].failedYears={},
      m=>m[key].points.pop(),m=>m[key].points.splice(1,1),m=>m[key].points.reverse(),
      m=>m[key].points.splice(1,0,m[key].points[1]),m=>m[key].points[1].push(1),
      m=>m[key].points[1][1]+=0.01,m=>m[key].points[2][1]+=0.01,
      m=>m[key].points[1][1]=NaN,m=>m[key].points[2][1]=null,m=>m[key].points[2][1]='1',
      m=>m[key].asOf=dates[1],m=>m[key].snapshotAt='2026-12-26T15:30:53Z'
    ]) {
      const m=fixture()
      mutate(m)
      assert.equal(overviewLead(m,now),null,key+' '+mutate)
    }
  }
  const gap=fixture()
  for (const k of keys) gap[k].points.splice(1,1)
  assert.equal(overviewLead(gap,now),null)
  assert.equal(overviewLead(fixture(undefined,{treas2026:'failed'}),now),null)
  assert.ok(overviewLead(fixture(undefined,{treas2025:'failed'}),now))
})

test('expiry, clocks, retrieval batch and 17:00 New York publication cutoff',()=>{
  for (const t of [null,Infinity,NaN,now-1,now+2*86400000+1]) assert.equal(overviewLead(fixture(),t),null)
  for (const key of keys) {
    const m=fixture()
    m[key].retrievedAt='2026-12-26T15:30:53Z'
    assert.equal(overviewLead(m,now),null)
  }
  for (const stamp of ['2026-12-24T21:59:59Z','2026-12-24T22:00:00Z','2026-12-28T22:00:00Z']) {
    const m=fixture()
    for (const k of keys) m[k].retrievedAt=m[k].snapshotAt=stamp
    assert.equal(Boolean(overviewLead(m,Date.parse(stamp))),stamp==='2026-12-24T22:00:00Z')
  }
  const future=fixture()
  for (const k of keys) future[k].snapshotAt='2026-12-26T15:30:54.000001Z'
  assert.equal(overviewLead(future,now),null)
})

test('a failed previous Treasury year blocks the comparison across New Year',()=>{
  const m=fixture()
  const days=['2026-12-30','2026-12-31','2027-01-04']
  const stamp='2027-01-04T22:01:00Z'
  for (const key of keys) {
    const s=m[key]
    s.points=s.points.map(([,v],i)=>[days[i],v])
    s.asOf=days[2]
    s.snapshotAt=s.retrievedAt=stamp
  }
  const time=Date.parse(stamp)
  assert.equal(overviewLead(m,time).from,days[1])
  m.us2y.failedYears=['2026']
  assert.equal(overviewLead(m,time),null)
})

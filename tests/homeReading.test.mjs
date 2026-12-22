import test from 'node:test'
import assert from 'node:assert/strict'
import market from '../public/store/market.json' with {type:'json'}
import {readMarketSeries} from '../ui/market.js'
import {evidenceHref,headlineKeys,homeKeys,matchesRecord,snapshotRecord} from '../ui/evidence.js'
import {homeReading} from '../ui/homeReading.js'
import {day} from '../ui/freshness.js'
import {readRoute} from '../ui/state.js'

const m=readMarketSeries(market)
const now=Date.parse(market.asOf)+60000

test('the six macro readings, ETF and futures link their exact current and prior observations',()=>{
  assert.deepEqual(headlineKeys,['us2y','real','usd','vix','nasdaq','spx'])
  assert.deepEqual(homeKeys,[...headlineKeys,'etf','gold','oil'])
  for (const id of homeKeys) {
    const s=m[id], result=homeReading(id,s,now)
    const [page,key,query]=readRoute(evidenceHref('asset',id,null,result.record))
    assert.deepEqual([page,key],['asset',id])
    assert(matchesRecord(query,result.record),id)
    assert.equal(result.record.observed,s.points.at(-1)[0])
    assert.equal(result.from,id==='etf'?'':s.points.at(-2)[0])
    for(const i of id==='etf' ? [-1] : [-1,-2]){
      const points=structuredClone(s.points.slice(-2))
      points.at(i)[1]+=0.000001
      assert(!matchesRecord(query,snapshotRecord(id,{...s,points},now)))
    }
  }
})

test('Treasury maturity and curve both matter, including when the two source URLs are identical',()=>{
  assert.equal(m.us2y.url,m.us10y.url)
  assert.equal(snapshotRecord('us2y',m.us10y,now),undefined)
  assert.equal(snapshotRecord('us2y',m.real,now),undefined)
  for (const key of ['us2y','real']) {
    const s=m[key],date=s.asOf
    for (const [a,b,expected] of [[4.8,4.85,'+5.00 bp'],[0,-0.02,'-2.00 bp'],[-0.03,-0.03,'0.00 bp']]) {
      const result=homeReading(key,{...s,points:[['2026-12-10',a],[date,b]]},now)
      assert.equal(result.delta,expected)
      assert.equal(result.kind,'日终')
    }
    for(const patch of [{asOf:date+'T21:30:00Z'},{retrievedAt:date+'T21:59:59Z'},{unit:'bp'},
      {points:[['2026-12-06',3],[date,3]]},{name:m.us10y.name},{derived:true}])
      assert.equal(snapshotRecord(key,{...s,...patch},now),undefined)
  }
})

test('DXY, gold and oil are timed snapshots, never an inferred settlement',()=>{
  for (const key of ['usd','gold','oil']) {
    const s=m[key],ts=Date.parse(s.asOf),date=s.points.at(-1)[0]
    const live=homeReading(key,s,ts+day-1)
    assert.equal(live.kind,'快照参考')
    assert(live.usable,key)
    assert.match(live.delta,/%$/)
    const old=homeReading(key,s,ts+day)
    assert(old.record)
    assert(!old.usable)
    assert.equal(old.delta,'—')
    assert.equal(old.label,'已过期')
    for (const patch of [{asOf:date},{asOf:date+'T21:59:00'},{asOf:s.snapshotAt},
      {asOf:'2026-12-10T21:15:01Z'},{name:m.spx.name},{unit:'USD'}, {source:m.nasdaq.source},
      {url:m.btc.url},{points:[[date,100]]},{points:[['2026-12-10',0],[date,100]]}])
      assert.equal(snapshotRecord(key,{...s,...patch},now),undefined,JSON.stringify(patch))
  }
})

test('missing or invalid evidence never carries a level, daily movement or clickable pin',()=>{
  for (const id of homeKeys) {
    const s=m[id], [prior,current]=s.points.slice(-2)
    const withdrawn=homeReading(id,undefined,now)
    assert(withdrawn.missing)
    assert.equal(withdrawn.label,'缺测')
    for (const patch of [{points:[]},{points:[[current[0],NaN]]},{points:[current,current]},
      {points:[current,prior,current]},{source:''},{snapshotAt:new Date(now+1).toISOString()},
      {retrievedAt:new Date(now).toISOString()}]) {
      const r=homeReading(id,{...s,...patch},now)
      assert(!r.record,id)
      assert(!r.usable)
      assert.equal(r.from,'')
      assert.equal(r.delta,'—')
      assert.match(r.label,/缺测|待核实/)
    }
  }
})

test('cache and collection age suppress current comparisons while preserving inspectable history',()=>{
  const cached=readMarketSeries({...market,errors:{treas2026:'failed',real2026:'failed',us:'failed',etfnew:'failed'}})
  for (const id of ['us2y','real','usd','etf']) {
    const r=homeReading(id,cached[id],now)
    assert(r.record)
    assert.match(r.label,/缓存/)
    assert(!r.usable)
    assert.equal(r.delta,'—')
  }
  for (const id of homeKeys) {
    const r=homeReading(id,m[id],now+7*day)
    assert(r.record)
    assert.match(r.label,/采集已过期/)
    assert(!r.usable)
    assert.equal(r.delta,'—')
    if (id==='etf') assert.match(r.label,/披露滞后/)
  }
})

test('a new batch cannot certify an intraday index or an early ETF disclosure',()=>{
  for (const id of ['nasdaq','spx','vix']) {
    const s=m[id]
    const asOf=s.points.at(-1)[0]+(id==='vix'?'T21:14:59Z':'T20:59:59Z')
    const early=homeReading(id,{...s,asOf},now+2*day)
    assert(!early.record)
    assert.equal(early.label,'盘中读数 · 待核实')
    const old=homeReading(id,{...s,asOf},now+5*day)
    assert.match(old.label,/较早交易日.*盘中读数.*待核实/)
    assert(!old.record)
    assert.equal(old.delta,'—')
  }
  const flow=homeReading('etf',{...m.etf,retrievedAt:m.etf.asOf+'T21:59:59Z'},now)
  assert(!flow.record)
  assert.match(flow.label,/披露时间待核实/)
})

test('VIX at 16:08 ET is withheld and a cached Nasdaq cannot supply a current move',()=>{
  const delayed=readMarketSeries({...market,errors:{nasdaq:'failed'}})
  const vix=homeReading('vix',{...delayed.vix,asOf:'2026-12-11T21:08:00Z'},now)
  assert.equal(vix.label,'盘中读数 · 待核实')
  assert(!vix.record)
  assert.equal(vix.delta,'—')
  const nasdaq=homeReading('nasdaq',delayed.nasdaq,now)
  assert.match(nasdaq.label,/缓存/)
  assert(!nasdaq.usable)
  assert.equal(nasdaq.delta,'—')
})

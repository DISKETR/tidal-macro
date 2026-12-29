import test from 'node:test'
import assert from 'node:assert/strict'
import {readMarketSeries} from '../ui/market.js'
import {nvdaPeers} from '../ui/nvdaPeers.js'

const now=Date.parse('2026-12-29T06:00:00Z')
const end='2026-12-28',early='2026-12-24'
const dates=['2026-12-18','2026-12-21','2026-12-22','2026-12-23',early,end]
function fixture(){
  const series={}
  for(const [symbol,name,last] of [
    ['NVDA','英伟达',105],['AMD','超威半导体 AMD',98],['TSM','台积电 ADS TSM',100],['MU','美光科技 MU',101]
  ])series[symbol.toLowerCase()]={name,unit:'USD',source:'Yahoo Finance · '+symbol,
    url:'https://finance.yahoo.com/quote/'+symbol+'/',frequency:'日线',asOf:end+'T21:00:00Z',
    retrievedAt:end+'T22:00:00Z',points:dates.map(d=>[d,d===end?last:100])}
  return readMarketSeries({series,asOf:end+'T23:00:00Z'})
}

test('same-batch USD return and spread use exact exchange sessions across Christmas',()=>{
  const m=fixture(),model=nvdaPeers(m,end,5,now)
  assert.equal(model.from,dates[0])
  assert.deepEqual(model.rows.map(r=>r.change),[5,-2,0,1])
  assert.deepEqual(model.rows.map(r=>r.spread),[0,-7,-5,-4])
  assert.equal(nvdaPeers(m,end,1,now).from,early)
  assert.equal(nvdaPeers(m,end,20,now).rows[0].change,null)
})

test('historical cutoff ignores later moves and never silently shifts a requested day',()=>{
  const m=fixture()
  assert.deepEqual(nvdaPeers(m,early,3,now).rows.map(r=>r.change),[0,0,0,0])
  assert.equal(nvdaPeers(m,undefined,3,now).date,end)
  for(const date of [null,'','2026-12-25','2026-12-29'])assert.equal(nvdaPeers(m,date,1,now),null)
  m.amd.points.splice(-2,1)
  assert.equal(nvdaPeers(m,early,3,now).rows[1].close,null)
})

test('early-close timestamp is checked in New York and publication cannot postdate the view',()=>{
  const m=fixture()
  m.amd.points.pop()
  m.amd.asOf=early+'T17:59:59Z'
  assert.equal(nvdaPeers(m,early,1,now).rows[1].close,null)
  m.amd.asOf=early+'T18:00:00Z'
  assert.equal(nvdaPeers(m,early,1,now).rows[1].close,100)
  assert.ok(nvdaPeers(m,early,1,Date.parse(end+'T22:59:59Z')).rows.every(r=>r.close===null))
})

test('missing intermediate prices and split-like jumps break only the affected window',()=>{
  const m=fixture()
  m.tsm.points.splice(2,1)
  m.amd.points[2][1]=200
  m.nvda.points[2][1]=0
  assert.deepEqual(nvdaPeers(m,end,5,now).rows.map(r=>r.change),[null,null,null,1])
  assert.ok(nvdaPeers(m,end,5,now).rows.every(r=>r.spread===null))
  assert.deepEqual(nvdaPeers(m,end,1,now).rows.map(r=>r.change),[5,-2,0,1])
})

test('cached, mixed, mismatched or unverified series do not enter comparison',()=>{
  for(const patch of [{cached:true},{failedYears:['2026']},{source:'IEX'},{unit:'CNY'},{name:'英伟达'},
    {snapshotAt:end+'T23:00:01Z'},{asOf:early+'T18:00:00Z'},{retrievedAt:end+'T20:00:00Z'},
    {url:'https://finance.yahoo.com/quote/MU/'},{frequency:'分钟'},{derived:true}]){
    const m=fixture()
    Object.assign(m.amd,patch)
    const rows=nvdaPeers(m,end,5,now).rows
    assert.equal(rows[1].close,null)
    assert.equal(rows[2].change,0)
  }
})

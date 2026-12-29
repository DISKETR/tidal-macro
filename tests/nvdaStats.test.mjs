import assert from 'node:assert/strict'
import test from 'node:test'
import {nvdaStats} from '../ui/nvdaStats.js'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

const dates=tradingCalendar.dates.filter(d=>d>='2026-01-02')
function entry(i,side='偏多',regime='震荡',returns=[1,1,1],breach=null) {
  const horizons=[1,3,5].map((n,j)=>{
    const ret=returns[j]
    if (ret===null) return {n,date:null,ret:null,verdict:'未到期',breach:null}
    const verdict=side==='中性'?'不判定':ret===0?'持平':(ret>0)===(side==='偏多')?'同向':'反向'
    return {n,date:dates[i+n],ret,verdict,breach:breach && breach<=n?dates[i+breach]:null}
  })
  return {date:dates[i],side,regime,horizons}
}
const journal=(...entries)=>({asOf:dates[30],entries})
const group=(result,side,regime='震荡')=>result.groups.find(g=>g.side===side && g.regime===regime)

test('empty journal keeps all ten groups, null rates and three checkpoints',()=>{
  const result=nvdaStats({asOf:'',entries:[]})
  assert.deepEqual(result.records,[])
  assert.deepEqual(result.summary,[1,3,5].map(n=>({n,total:0,hit:0,flat:0,failed:0,rate:null})))
  assert.deepEqual(result.groups,['上涨趋势','下跌趋势','震荡','恐慌','未分类'].flatMap(regime=>
    ['偏多','偏空'].map(side=>({side,regime,total:0,hit:0,failed:0,flat:0,rate:null,
      baseTotal:0,baseHit:0,baseRate:null,segments:0}))))
})

test('common requires all three valid observations, each keeps only available horizons',()=>{
  const a=entry(0),b=entry(1,'偏空','震荡',[-1,0,null]),c=entry(2,'偏多','震荡',[1,null,null])
  const data=journal(a,b,c,entry(3,'中性'))
  const common=nvdaStats(data)
  assert.deepEqual(common.summary.map(h=>h.total),[1,1,1])
  assert.deepEqual(common.records,[a])
  for (const [n,records] of [[1,[c,b,a]],[3,[b,a]],[5,[a]]]) {
    const result=nvdaStats(data,{mode:'each',n})
    assert.deepEqual(result.summary.map(h=>h.total),[3,2,1])
    assert.deepEqual(result.records,records)
    assert.equal(group(result,'偏多').baseTotal,2)
    assert.equal(group(result,'偏空').total,0)
  }
})

test('missing and nonfinite observations cannot join the common population or its base',()=>{
  const data=journal(entry(0),entry(1),entry(2),entry(3),entry(4))
  data.entries[1].horizons[1].ret=NaN
  data.entries[2].horizons[1].ret=null
  data.entries[3].horizons[1].verdict='缺数据'
  data.entries[4].horizons.splice(1,1)
  assert.deepEqual(nvdaStats(data).records,[data.entries[0]])
  const result=nvdaStats(data,{mode:'each',n:3})
  assert.deepEqual(result.summary.map(h=>h.total),[5,1,5])
  assert.equal(group(result,'偏多').baseTotal,1)
})

test('flat returns stay in the denominator, breach and later hit may overlap',()=>{
  const data=journal(entry(0,'偏多','恐慌',[0,-1,0.00001],2),entry(1,'偏空','恐慌',[1,0,-1],1))
  const result=nvdaStats(data)
  assert.deepEqual(result.summary,[
    {n:1,total:2,hit:0,flat:1,failed:1,rate:0},
    {n:3,total:2,hit:0,flat:1,failed:2,rate:0},
    {n:5,total:2,hit:2,flat:0,failed:2,rate:100}
  ])
  for (const n of [1,3,5]) {
    const g=group(nvdaStats(data,{n}),'偏多','恐慌')
    assert.equal(g.failed,n===1?0:1)
    assert.equal(g.hit,n===5?1:0)
    assert.equal(g.flat,n===1?1:0)
  }
})

test('base includes neutral days, both sides and flat days; segments count distinct signal-bearing runs',()=>{
  const data=journal(entry(0),entry(1,'中性','震荡',[-1,-1,-1]),entry(2,'偏空'),
    entry(3),entry(4,'中性','恐慌'),entry(5,'偏多','震荡',[0,0,0]),entry(6,'偏空','未分类'))
  const original=structuredClone(data)
  const all=nvdaStats(data)
  const filtered=nvdaStats(data,{mode:'each',regime:'震荡',side:'偏多'})
  assert.deepEqual(filtered.groups,all.groups)
  assert.deepEqual(filtered.records.map(r=>r.date),[dates[5],dates[3],dates[0]])
  assert.deepEqual(group(all,'偏多'),{side:'偏多',regime:'震荡',total:3,hit:2,flat:1,
    failed:0,rate:200/3,baseTotal:5,baseHit:3,baseRate:60,segments:2})
  assert.equal(group(all,'偏空').baseHit,1)
  assert.equal(group(all,'偏空').segments,1)
  assert.equal(group(all,'偏空','恐慌').baseTotal,1)
  assert.equal(group(all,'偏空','恐慌').segments,0)
  const unknown=group(all,'偏空','未分类')
  assert.equal(unknown.total,1)
  assert.equal(unknown.segments,0)
  assert.equal(unknown.baseRate,null)
  assert.equal(all.summary[2].total,5)
  assert.deepEqual(data,original)
})

test('do not count later origins, maturities or breaches beyond the selected checkpoint',()=>{
  const data={asOf:dates[5],entries:[entry(0),entry(1),entry(7)]}
  data.entries[0].horizons[0].breach=dates[2]
  const each=nvdaStats(data,{mode:'each',n:1})
  assert.deepEqual(each.summary.map(h=>h.total),[2,2,1])
  assert.equal(each.summary[0].failed,0)
  assert.equal(group(each,'偏多').baseTotal,1)
  assert.deepEqual(nvdaStats(data).records,[data.entries[0]])
})

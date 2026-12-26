import assert from 'node:assert/strict'
import test from 'node:test'
import market from '../public/store/market.json' with {type:'json'}
import {readMarketSeries} from '../ui/market.js'
import {snapshotHistory,historyWindow} from '../ui/snapshotHistory.js'
import {homeKeys,snapshotRecord,matchesRecord} from '../ui/evidence.js'
import {version} from '../ui/version.js'

const m=readMarketSeries(market)
const now=Date.parse(market.asOf)
const live=(key,item,observed)=>snapshotHistory({[key]:item},key,now,observed)
const sample=(key='nasdaq')=>({...m[key],points:[['2026-12-09',10],['2026-12-10',12],['2026-12-11',11]],
  ohlc:[['2026-12-09',9,11,8,10],['2026-12-10',13,14,11,12],['2026-12-11',10,12,9,11]]})

test('the history ends at its original verified observation, including expired readings',()=>{
  for (const key of homeKeys) {
    const item=m[key],pin=snapshotRecord(key,item,now)
    assert(pin,key)
    const history=snapshotHistory(m,key,now+86400000*30,pin.observed)
    assert.equal(history.points.at(-1),item.points.at(-1),key)
    assert.equal(live(key,item,item.points.at(-2)[0]).points.length,0)
    for (const patch of [{source:''},{name:''},{unit:''},{url:''},{frequency:''},{derived:true},
      {snapshotAt:'2035-01-01T00:00:00Z'}]) assert.equal(live(key,{...item,...patch}).points.length,0)
  }
})

test('a legacy pin binds its exact two readings and origin regardless of optional K history',()=>{
  const key='nasdaq',item=sample()
  const {ohlc,...legacy}=item
  const pin=snapshotRecord(key,legacy,now)
  assert.equal(pin.hash,version('asset',[key,{...legacy,points:item.points.slice(-2)}]))
  const query=new URLSearchParams(pin).toString()
  for(const patch of [{ohlc},{ohlc:null},{ohlc:[[0,0]]},{points:[['2026-12-09',9],...item.points.slice(1)]}])
    assert(matchesRecord(query,snapshotRecord(key,{...legacy,...patch},now)))
  for(const patch of [{cached:true},{source:'other'},{points:item.points.map(([d,v],i)=>[d,i===1?v+1:v])},
    {points:item.points.map(([d,v],i)=>[d,i===2?v+1:v])}])
    assert(!matchesRecord(query,snapshotRecord(key,{...item,...patch},now)))
})

test('invalid old rows, duplicates and missing trading dates do not connect across gaps',()=>{
  const item=sample()
  for (const bad of [null,['2026-02-30',12],['2026-12-10',-1],['2026-12-10',12,0],['2026-12-10',Infinity]]) {
    const h=live('nasdaq',{...item,points:[item.points[0],bad,item.points[2]]})
    assert.deepEqual(h.points,[item.points[0],item.points[2]])
    assert(h.breaks.has('2026-12-11'))
  }
  const duplicate=live('nasdaq',{...item,points:[item.points[0],item.points[1],...item.points.slice(1)]})
  assert.equal(duplicate.points.length,2)
  assert(historyWindow(duplicate,1).gaps)
  assert.equal(live('nasdaq',{...item,points:[...item.points].reverse()}).points.length,0)
  assert(historyWindow(live('nasdaq',{...item,points:[item.points[0],item.points[2]]}),1).gaps)
  assert.equal(live('us2y',{...m.us2y,unit:'bp'}).points.length,0)
})

test('VIX history excludes an unconfirmed tail even if the matching K row exists',()=>{
  const item={...sample('vix'),asOf:'2026-12-11T21:14:59Z'}
  assert.equal(snapshotRecord('vix',item,now),undefined)
  const h=live('vix',item)
  assert.deepEqual(h.points,item.points.slice(0,-1))
  assert.deepEqual(h.candles,item.ohlc.slice(0,-1))
  assert.equal(live('vix',item,'2026-12-11').points.length,0)
})

test('flow uses signed disclosed values, excluding holiday placeholders and impossible sessions',()=>{
  const points=[['2026-11-25',-5],['2026-11-26',0],['2026-11-27',0],['2026-11-28',400],['2026-12-11',6]]
  const h=live('etf',{...m.etf,points})
  assert.deepEqual(h.points,[points[0],points[2],points[4]])
  assert(h.flow && h.omitted && h.breaks.has('2026-12-11'))
  assert.equal(h.candles,null)
})

test('INT-141-01 partial price history preserves real bars and explicit single-value dates',()=>{
  for (const key of ['usd','oil','gold','nasdaq','spx','vix']) {
    const item=sample(key)
    for(const omit of [0,1,2]) {
      const h=live(key,{...item,ohlc:item.ohlc.filter((_,i)=>i!==omit)})
      for (const months of [1,3,12,0]) {
        const w=historyWindow(h,months)
        assert.equal(w.missing,1)
        assert.deepEqual(w.bars,item.ohlc.map((bar,i)=>i===omit?null:bar))
        assert.deepEqual(w.rows,item.points)
      }
    }
  }
})

test('inconsistent, unsupported or malformed bars fall back to original observations',()=>{
  const item=sample(),[first,next,last]=item.ohlc
  for(const ohlc of [undefined,[],{},[next,first],[first,first,last],[first,next,last,last],
    [first,next,['2026-12-12',10,12,9,11]], [first,next,[last[0],10,12,9,10]],
    [first,next,null],Array(1401).fill(first),
    ...[[0,12,9,11],[10,12,-1,11],[10,10,9,11],[10,12,11,11],[10,1e10,9,11],
      [10,NaN,9,11],[10,12,9,11,0]].map(prices=>[first,next,[last[0],...prices]])]) {
    const h=live('nasdaq',{...item,ohlc})
    assert.equal(h.candles,null)
    assert.deepEqual(h.points,item.points)
  }
  for (const key of ['us2y','real','etf']) assert.equal(live(key,sample(key)).candles,null)
})

test('calendar window clamps month ends and leap days, without filling short coverage',()=>{
  for(const [end,months,start] of [['2024-03-31',1,'2024-02-29'],['2025-02-28',12,'2024-02-28'],
    ['2024-02-29',12,'2023-02-28'],['2026-03-31',3,'2025-12-31']]){
    const points=[['2022-01-01',0],[start,1],[end,2]]
    assert.deepEqual(historyWindow({points,breaks:new Set()},months).rows,points.slice(1))
    assert.deepEqual(historyWindow({points,breaks:new Set()},0).rows,points)
  }
})

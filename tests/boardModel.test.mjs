import test from 'node:test'
import assert from 'node:assert/strict'
import {initialBoard,changeSort,boardRows,rangePosition} from '../ui/stockResearch/boardModel.js'

const newest='2026-12-18',middle='2026-12-17',oldest='2026-12-16'
function entry(symbol,tradingDate,price,previousClose,volume,eventTime=tradingDate+'T16:30:00Z'){
  return {quote:{symbol,tradingDate,eventTime,price,previousClose,volume,baselineDate:'2026-12-15',
    source:'alpaca',feed:'iex',currency:'USD',isMock:false}}
}
// Include a New York after-hours trade on the following UTC date. Within its
// trading day, its value should determine rank, irrespective of event time.
const source={
  AAPL:entry('AAPL',oldest,500,400,4),
  INTC:entry('INTC',oldest,1,2,3000),
  AMD:entry('AMD',middle,35,50,90000),
  GOOG:entry('GOOG',middle,150,100,2),
  NVDA:entry('NVDA',newest,100,100,150,'2026-12-19T00:30:00Z'),
  TSLA:entry('TSLA',newest,120,160,0),
  RAM:{quote:null},
  MU:entry('MU',newest,40,20,700,'2026-12-17T16:30:00Z')
}
const missing=['SPCX','000660.KS','MU','RAM']
const favorites=[...Object.keys(source),'SPCX','000660.KS']
const settings={...initialBoard,filter:'favorites'}
const descending={
  price:['TSLA','NVDA','GOOG','AMD','AAPL','INTC'],
  percent:['NVDA','TSLA','GOOG','AMD','AAPL','INTC'],
  volume:['NVDA','TSLA','AMD','GOOG','INTC','AAPL']
}
for(const [key,expected] of Object.entries(descending)){
  test(key+' keeps newest days first, sorts only within days and puts missing fields last both ways',()=>{
    const partial=entry('SPCX',newest,200,100,300)
    delete partial.quote[key==='percent'?'previousClose':key]
    const data={...source,SPCX:partial}
    const down=changeSort(settings,key),up=changeSort(down,key)
    const ascending=[expected[1],expected[0],expected[3],expected[2],expected[5],expected[4]]
    for(const [order,want] of [[down,expected],[up,ascending]]){
      const rows=boardRows(data,order,favorites)
      assert.deepEqual(rows.slice(0,6).map(r=>r.symbol),want)
      assert.deepEqual(rows.slice(6).map(r=>r.symbol).sort(),[...missing].sort())
      assert.ok(rows.slice(6).every(r=>!Number.isFinite(r.values[key])))
    }
    assert.deepEqual(changeSort(up,key),settings)
  })
}

test('regular trades map to exact endpoints, intermediate positions or a flat midpoint',()=>{
  for(const [price,position] of [[20,0],[21,12.5],[24,50],[26,75],[28,100]])
    assert.equal(rangePosition({price,low:20,high:28},'regular'),position)
  assert.equal(rangePosition({price:1.11,low:1,high:1.11},'regular'),100)
  assert.equal(rangePosition({price:15.25,low:15.25,high:15.25},'regular'),50)
})

test('an out-of-range price is never clamped to an endpoint, including a flat range',()=>{
  for(const price of [19.99,28.01])assert.equal(rangePosition({price,low:20,high:28},'regular'),null)
  assert.equal(rangePosition({price:20.01,low:20,high:20},'regular'),null)
  assert.equal(rangePosition({price:21,low:22,high:20},'regular'),null)
})

test('range markers exclude other sessions and missing, nonnumeric or nonpositive inputs',()=>{
  const row={price:21,low:20,high:28}
  for(const session of ['pre','post','closed','unknown','REGULAR',null,undefined])
    assert.equal(rangePosition(row,session),null)
  for(const field of Object.keys(row)){
    for(const invalid of [null,undefined,NaN,Infinity,-Infinity,'21',false,0,-1])
      assert.equal(rangePosition({...row,[field]:invalid},'regular'),null,field+' '+String(invalid))
  }
  assert.equal(rangePosition({price:0,high:0,low:0},'regular'),null)
})

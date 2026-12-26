import test from 'node:test'
import assert from 'node:assert/strict'
import {btcHistoryDate,btcHistoryDirection,btcHistoryStats} from '../ui/btcHistoryStats.js'

const cell=(value,issue='')=>({value,issue})
const pair=(btc,usd)=>({btc:cell(btc),usd:cell(usd)})

test('direction uses original signs, including small nonzero changes and both signs of zero',()=>{
  for (const [a,b,result] of [
    [1,1,'same'],[-1,-2,'same'],[-1,1,'opposite'],[1,-1,'opposite'],
    [0,1,'flat'],[1,-0,'flat'],[0,0,'flat'],[0,null,'missing'],[null,0,'missing'],
    [0.001,-0.0001,'opposite'],[Number.MIN_VALUE,Number.MIN_VALUE,'same'],
  ]) assert.equal(btcHistoryDirection(pair(a,b),'usd'),result)
})

test('only nine factors are supported, with no substitution between ETF sources',()=>{
  const row={btc:cell(1),etf:cell(2),etfTftc:cell(-1)}
  for (const key of ['real','usd','nasdaq','stable','netflow','oi','fear']) {
    assert.equal(btcHistoryDirection({...row,[key]:cell(-1)},key),'opposite')
  }
  assert.equal(btcHistoryDirection(row,'etf'),'same')
  assert.equal(btcHistoryDirection(row,'etfTftc'),'opposite')
  assert.equal(btcHistoryDirection({...row,etfTftc:null},'etfTftc'),'missing')
  for (const key of ['btc','constructor','__proto__','toString','other',null,['usd']]) {
    assert.equal(btcHistoryDirection({...row,[key]:cell(1)},key),'missing')
  }
})

test('both readings must be own, finite, and trusted',()=>{
  for (const key of ['btc','usd']) {
    for (const invalid of [undefined,null,{},cell(null),cell(NaN),cell(Infinity),cell(-Infinity),
      cell('2'),cell(false),cell(2,'待核验'),cell(2,null),{value:2},Object.create(cell(2))]) {
      assert.equal(btcHistoryDirection({...pair(1,1),[key]:invalid},'usd'),'missing')
    }
  }
  assert.equal(btcHistoryDirection(Object.create(pair(1,1)),'usd'),'missing')
})

test('coverage counts valid pairs exactly once in each window',()=>{
  const week=[pair(1,2),pair(-1,-2),pair(-2,2),pair(0,1),pair(1,0),pair(null,1),pair(1,null)]
  const rows=Object.freeze([...week,...Array(23).fill(pair(1,-1))])
  assert.deepEqual(btcHistoryStats(week,'usd'),{total:7,available:5,same:2,opposite:1,flat:2,missing:2})
  assert.deepEqual(btcHistoryStats(rows,'usd'),{total:30,available:28,same:2,opposite:24,flat:2,missing:2})
  assert.deepEqual(btcHistoryStats(rows,'bad'),{total:30,available:0,same:0,opposite:0,flat:0,missing:30})
  assert.deepEqual(btcHistoryStats([],'usd'),{total:0,available:0,same:0,opposite:0,flat:0,missing:0})
})

test('date selection survives only while a valid day remains in the window',()=>{
  const latest='2024-03-01', previous='2024-02-29'
  const rows=[{date:latest},{date:previous},{date:'2024-02-30'},{date:'2024-2-1'}]
  assert.equal(btcHistoryDate(rows,previous),previous)
  assert.equal(btcHistoryDate(rows.slice(0,1),previous),latest)
  for (const selected of ['2024-02-30','2024-2-1','',null,undefined,[previous]]) {
    assert.equal(btcHistoryDate(rows,selected),latest)
  }
  assert.equal(btcHistoryDate([null,...rows]),latest)
  assert.equal(btcHistoryDate(rows.slice(2),latest),'')
  assert.equal(btcHistoryDate([],previous),'')
})

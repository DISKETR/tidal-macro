import test from 'node:test'
import assert from 'node:assert/strict'
import {nvdaClose} from '../ui/nvdaClose.js'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

// Synthetic price paths on actual sessions. Never loaded by the UI.
const dates=tradingCalendar.dates.filter(date=>date>='2024-11-01')
function bars(count=21,side=1) {
  return dates.slice(0,count).map((date,i)=>{
    const close=100+i*side
    return {date,open:close,close,high:close+0.5,low:close-0.5,volume:1000,sox:200,ixic:300}
  })
}
const last=rows=>nvdaClose(rows,rows.length-1)

test('needs 20 complete prior sessions, accepts scheduled closures but not skipped rows',()=>{
  const rows=bars(22)
  for (const i of [-1,0,19,20.1,'20',22,NaN,undefined]) assert.equal(nvdaClose(rows,i),null)
  assert.equal(nvdaClose(null,20),null)
  assert.equal(nvdaClose(rows,20).verdict,'偏多')
  assert.equal(last(rows.filter((_,i)=>i!==8)),null)
  for (const bad of [{date:rows[2].date},{open:NaN},{high:99},{low:200},{volume:0},
    {volume:2.5},{close:'103'},{sox:null},{ixic:Infinity}]) {
    const invalid=bars()
    Object.assign(invalid[3],bad)
    assert.equal(last(invalid),null)
  }
})

test('a historical selection never reads later rows, event labels or intraday ticks',()=>{
  const rows=bars(62)
  const selected=nvdaClose(rows,60)
  Object.defineProperty(rows,61,{get(){throw Error('read past selected day')}})
  for (const key of ['event','news','quote','facts']) {
    Object.defineProperty(rows[60],key,{get(){throw Error('non-price input')}})
  }
  rows.slice(0,61).forEach(Object.freeze)
  assert.deepEqual(nvdaClose(Object.freeze(rows),60),selected)
  assert.deepEqual(last(rows.slice(0,61)),selected)
})

test('simple percent returns share D and D-n endpoints, without display rounding',()=>{
  const rows=bars()
  for (const [i,row] of rows.entries()) {
    row.sox=200-i
    row.ixic=300+i
  }
  const result=last(rows)
  assert.deepEqual(result.comparisons,[1,3,5,20].map(days=>({
    days,nvda:(120/(120-days)-1)*100,sox:(180/(180+days)-1)*100,ixic:(320/(320-days)-1)*100
  })))
  assert.equal(result.ma5,118)
  assert.equal(result.ma20,110.5)
  assert.equal(result.verdict,'偏多')
  assert.equal(result.invalid,'收盘跌破 $119.50')
  assert.match(result.reason,/突破前 20 日高点/)
})

test('round MA to cents before trend tests, but do not round a narrow lead or a volume shortfall',()=>{
  const flat=bars(21,0)
  flat[20].close=100.01
  const result=last(flat)
  assert.equal(result.ma5,100)
  assert.equal(result.ma20,100)
  assert.match(result.reason,/未形成一致趋势/)
  const rows=bars()
  Object.assign(rows[20],{high:122,volume:999,sox:201.68})
  const b=last(rows)
  assert.equal(b.verdict,'偏多')
  assert.equal(b.volumeRatio,0.999)
  assert.equal(b.condition,'收盘高于 $122.00，量比需达到 1×，当日为 略低于 1×。')
  rows[20].volume=1000
  assert.match(last(rows).condition,/量价和相对强弱同向/)
})

test('direction needs both daily leads and is vetoed only by two contrary five-day moves',()=>{
  for (const side of [1,-1]) {
    const rows=bars(21,side)
    const expected=side>0?'偏多':'偏空'
    assert.equal(last(rows).verdict,expected)
    rows[15].sox+=side
    assert.equal(last(rows).verdict,expected)
    rows[15].ixic+=side
    assert.equal(last(rows).verdict,'中性')
    assert.match(last(rows).reason,/近五日/)
    rows[20].ixic+=side*10
    assert.match(last(rows).reason,/相对两项指数/)
    assert.equal(last(rows).invalid,'方向待确认')
  }
  const rows=bars()
  rows[20].close=119
  rows[20].low=118
  rows[20].sox=190
  rows[20].ixic=290
  assert.match(last(rows).reason,/当日涨跌与短期趋势相反/)
})

test('stop uses the prior range only on strict breakout, and conditions keep original precedence',()=>{
  const rows=bars(21,-1)
  assert.equal(last(rows).invalid,'收盘高于 $80.50')
  assert.match(last(rows).reason,/跌破前 20 日低点/)
  rows[19].low=80
  assert.equal(last(rows).invalid,'收盘高于 $82.00')
  assert.match(last(rows).condition,/距离区间边界/)
  rows[20].open=79.8
  assert.match(last(rows).condition,/收盘高于开盘，观察当日 MA5/)
  Object.assign(rows[20],{open:80,low:78})
  assert.match(last(rows).condition,/收盘低于 \$78.00/)
  rows[19].low=80.5
  assert.match(last(rows).condition,/量价和相对强弱同向/)
})

test('IXIC needs 55 closes to classify range and two trend candidates for confirmation',()=>{
  const rows=bars(56)
  assert.equal(nvdaClose(rows,53).regime,'未分类')
  assert.equal(nvdaClose(rows,54).regime,'震荡')
  for (const side of [1,-1]) {
    rows.forEach((r,i)=>{r.ixic=300+i*side})
    assert.equal(nvdaClose(rows,54).regime,'未分类')
    assert.equal(nvdaClose(rows,55).regime,side>0?'上涨趋势':'下跌趋势')
  }
})

test('shock takes precedence, then two calm closes release panic',()=>{
  const rows=bars(63)
  rows[55].ixic=288
  for (let i=56;i<rows.length;i++) rows[i].ixic=276
  assert.equal(nvdaClose(rows,55).regime,'震荡')
  assert.equal(nvdaClose(rows,56).regime,'恐慌')
  assert.equal(nvdaClose(rows,61).regime,'恐慌')
  assert.equal(nvdaClose(rows,62).regime,'震荡')
})

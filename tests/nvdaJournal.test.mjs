import test from 'node:test'
import assert from 'node:assert/strict'
import {nvdaJournal} from '../ui/nvdaJournal.js'
import {nvdaClose} from '../ui/nvdaClose.js'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

const dates=tradingCalendar.dates.filter(d=>d<='2026-12-31').slice(-26)
function bar(date,close) {
  return {date,open:close,high:close+0.5,low:close-0.5,close,volume:500,sox:300,ixic:400}
}
function series(side=1,after=[121,122,123,124,125]) {
  return dates.map((d,i)=>bar(d,i<=20?100+side*i:after[i-21]))
}
const review=rows=>nvdaJournal(rows,rows.at(-1).date)
const first=rows=>review(rows).entries[0]

test('20 prior sessions and every subsequent start, including pending and neutral',()=>{
  const rows=series(0,[100,98,101,105,110])
  assert.deepEqual(nvdaJournal(rows,dates[19]),{asOf:dates[19],entries:[]})
  const {entries}=review(rows)
  assert.deepEqual(entries.map(r=>r.date),dates.slice(20))
  const a=entries[0]
  assert.equal(a.side,'中性')
  assert.equal(a.stop,null)
  assert.equal(a.regime,'未分类')
  assert.deepEqual(a.horizons.map(h=>[h.n,h.ret,h.verdict,h.breach]),
    [[1,0,'不判定',null],[3,1,'不判定',null],[5,10,'不判定',null]])
  assert.deepEqual(entries.at(-1).horizons,[1,3,5].map(n=>({n,date:null,ret:null,breach:null,verdict:'未到期'})))
})

test('early close and holiday use consecutive sessions and preserve actual cutoff',()=>{
  const rows=series()
  assert.equal(dates[20],'2026-12-23')
  const a=first(rows)
  assert.deepEqual(a.horizons.map(h=>h.date),['2026-12-24','2026-12-29','2026-12-31'])
  assert.deepEqual(nvdaJournal(rows,'2026-12-27'),nvdaJournal(rows,'2026-12-24'))
  assert.equal(nvdaJournal(rows,'2027-01-02').asOf,'2026-12-31')
  assert.equal(nvdaJournal(rows,'2026-02-30').asOf,'')
  assert.equal(nvdaJournal(rows,'2026-01-01').asOf,'')
  assert.deepEqual(nvdaJournal(null,dates[23]),{asOf:'',entries:[]})
})

test('bullish breakout: wick and equality do not breach; recovery preserves first breach',()=>{
  const rows=series(1,[119.5,119,121,116,120])
  const entry=first(rows)
  assert.equal(entry.side,'偏多')
  assert.equal(entry.stop,119.5)
  assert.deepEqual(entry.horizons,[
    {n:1,date:dates[21],ret:-50/120,verdict:'反向',breach:null},
    {n:3,date:dates[23],ret:100/120,verdict:'同向',breach:dates[22]},
    {n:5,date:dates[25],ret:0,verdict:'持平',breach:dates[22]}
  ])
  const cut=nvdaJournal(rows,dates[22]).entries[0]
  assert.deepEqual(cut.horizons[1],{n:3,date:null,ret:null,verdict:'未到期',breach:null})
})

test('bearish signal uses first strictly higher close, not a later recalculated line',()=>{
  const entry=first(series(-1,[79,80.5,80,81,78]))
  assert.equal(entry.side,'偏空')
  assert.equal(entry.stop,80.5)
  assert.deepEqual(entry.horizons.map(h=>[h.verdict,h.breach]),
    [['同向',null],['持平',null],['同向',dates[24]]])
  const rows=series(1,[118,119,117,119,118])
  rows[19].high=130
  const ma=first(rows)
  assert.equal(ma.stop,118)
  assert.equal(ma.horizons[0].breach,null)
  assert.equal(ma.horizons[1].breach,dates[23])
})

test('stop at a gap rather than moving a checkpoint onto a later session',()=>{
  for (const damage of [r=>r.splice(22,1),r=>r[22].close=NaN,r=>r[22].date=dates[21],r=>r[22].sox=0]) {
    const rows=series()
    damage(rows)
    const {asOf,entries}=review(rows)
    assert.equal(asOf,dates[21])
    assert.equal(entries.length,2)
    assert.equal(entries[0].horizons[0].date,dates[21])
    for(const h of entries[0].horizons.slice(1)) {
      assert.equal(h.verdict,'缺数据')
      assert.equal(h.ret,null)
      assert.equal(h.breach,null)
    }
  }
})

test('no future reads; batch history agrees with every independent daily selection',()=>{
  const rows=tradingCalendar.dates.slice(-120).map((date,i)=>({
    ...bar(date,110+i/3+Math.sin(i)),ixic:200+i+Math.cos(i)
  }))
  const {entries}=review(rows)
  for (const [j,entry] of entries.entries()) {
    const i=j+20
    const {verdict,regime,stop,reason,condition,invalid}=nvdaClose(rows,i)
    const {horizons,...actual}=entry
    assert.deepEqual(actual,{date:rows[i].date,close:rows[i].close,side:verdict,regime,stop,reason,condition,invalid})
  }
  const expected=review(rows.slice(0,81))
  Object.defineProperty(rows,81,{get(){throw Error('future row accessed')}})
  assert.deepEqual(nvdaJournal(Object.freeze(rows),rows[80].date),expected)
})

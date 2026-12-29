import test from 'node:test'
import assert from 'node:assert/strict'
import {eventAnnotations,returnLabel} from '../ui/chartAnnotations.js'

test('UI-148 keeps every marked observation and collapses adjacent labels, including same-day events',()=>{
  const dates=Array.from({length:100},(_,i)=>new Date(Date.UTC(2026,8,10+i)).toISOString().slice(0,10))
  const event=(i,title)=>({iso:dates[i]+'T13:30Z',title,topic:'cpi',result:'公布'})
  const items=[event(91,'次日'),event(90,'同日甲'),event(90,'同日乙'),event(5,'较早'),
    {...event(0,'未公布'),result:null}]
  for (const width of [0,276,346,702,1159]){
    const {rows,lines}=eventAnnotations(items,dates,width)
    assert.deepEqual(rows.map(x=>x.title),['较早','同日甲','同日乙','次日'])
    assert.deepEqual(lines.map(x=>x.xAxis),[5,90,90,91].map(i=>dates[i]))
    const labels=lines.filter(x=>x.label.show!==false)
    assert.equal(labels.length,width ? 2 : 1)
    assert.equal(labels.at(-1).label.formatter,width?'3 个事件':'4 个事件')
  }
  const {lines}=eventAnnotations(items,dates.slice(90,92),346)
  assert.equal(lines[0].label.formatter,'2 个事件')
  assert.equal(lines[2].label.formatter,dates[91].slice(5)+' CPI')
  assert.deepEqual(eventAnnotations(items,dates.slice(6,90),346),{lines:[],rows:[]})
})

test('QA-UI147-R2 returns retain their direction across both legends and distinguish missing observations',()=>{
  assert.equal(returnLabel(-49.271,1),'-49.3%')
  assert.equal(returnLabel(-49.271,2),'-49.27%')
  for(const digits of [1,2]) {
    assert.equal(returnLabel(-.02,digits),'-0.02%')
    assert.equal(returnLabel(.0001,digits),'+0.0001%')
    assert.match(returnLabel(-.000001,digits),/^微跌/)
    assert.match(returnLabel(.000001,digits),/^微涨/)
    assert.equal(returnLabel(-0,digits),returnLabel(0,digits))
    assert.match(returnLabel(0,digits),/^0\.0+%$/)
    assert.equal(returnLabel(NaN,digits),'—')
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {stamp,millis,parseTimeline,encodeTimeline,segmentAt,saveSegment,
  exampleTimeline,fileLimit,blank} from '../ui/studyTimeline.js'

test('study · exact SRT and WebVTT millisecond timing, including gaps and touching cues',()=>{
  const rows=parseTimeline('\uFEFF1\r\n00:00:01,920 --> 00:00:02,075\r\n第一行\r\n第二行\r\n\r\n2\r\n00:00:03,400 --> 00:00:06,500\r\n第三行')
  assert.deepEqual(rows[0],{...blank(1920),end:2075,quote:'第一行\n第二行'})
  assert.equal(segmentAt(rows,1919),-1)
  assert.equal(segmentAt(rows,1920),0)
  assert.equal(segmentAt(rows,2075),-1)
  assert.equal(segmentAt(rows,3400),1)
  assert.equal(segmentAt(rows,6500),-1)
  const vtt=parseTimeline('WEBVTT\n\nNOTE evidence\n\nline-1\n01:00.001 --> 01:02.222 line:0\n甲\n\n01:02.222 --> 01:04.222\n乙')
  assert.equal(segmentAt(vtt,62222),1)
  assert.equal(vtt[0].start,60001)
  assert.equal(vtt[0].result,'待核验')
  for(const i of [0,1,1234,99999,3600000,359999999]) assert.equal(millis(stamp(i)),i)
  for(const text of ['0','-1:00','01:70','00:70:10','100:00:00','1:23.1234','01:00x'])assert.throws(()=>millis(text))
})

test('study · preserve personal explanation, source, and result as text only',()=>{
  const source='<img src="https://example.invalid" onerror="throw 1">'
  const row={...blank(),quote:'原话',type:'观点',source,explanation:'对照统计期',result:'证据不足'}
  assert.deepEqual(parseTimeline(encodeTimeline([{...row,unrelated:'private'}])),[row])
  for(const k of ['source','quote','explanation','type','result'])
    assert.throws(()=>encodeTimeline([{...row,[k]:''}]))
  assert.throws(()=>encodeTimeline([{...row,type:'待分类'}]))
  assert.throws(()=>encodeTimeline([{...row,result:'官方核实'}]))
  const example=exampleTimeline()
  assert.equal(example.length,2)
  assert.equal(example.filter(r=>r.result!=='待核验').length,1)
  assert.deepEqual(parseTimeline(encodeTimeline(example)),example)
})

test('study · failed parsing or overlap leaves the original timeline intact',()=>{
  const rows=exampleTimeline(), original=encodeTimeline(rows)
  for (const text of ['', 'WEBVTT', '1\n00:00 --> 00:00\n空', '0:03 --> 0:01\n逆序',
    '0:00 --> 0:10\n甲\n\n0:09 --> 0:11\n乙','0:00 --> 0:10\n甲\n\n损坏',
    '{"rows":[]}', '{"format":"tidal-study-timeline/1","rows":[{}]}','{',
    'a'.repeat(fileLimit+1)]) assert.throws(()=>parseTimeline(text))
  for (const bad of [{start:-1},{end:0},{end:360000000},{start:0.1},{quote:'a'.repeat(2001)},{end:12000}])
    assert.throws(()=>saveSegment(rows,0,{...rows[0],...bad}))
  const updated=saveSegment(rows,0,{...rows[0],start:20000,end:22500})
  assert.equal(updated.index,1)
  assert.equal(updated.rows[0].start,10000)
  assert.equal(saveSegment(rows,-1,{...blank(20000),quote:'继续'}).index,2)
  assert.equal(encodeTimeline(rows),original)
  assert.throws(()=>encodeTimeline(Array(3001).fill(rows[0])))
})

test('study · a two-point comparison requires sourced, ordered Beijing observations and a unit',()=>{
  const row={...blank(),source:'个人观察记录',quote:'检验变化',compare:{metric:'指标',unit:'点',
    firstAt:'2026-12-01T10:00',lastAt:'2026-12-01T10:05',first:'-0.125',last:'0'}}
  assert.deepEqual(parseTimeline(encodeTimeline([row])),[row])
  for(const bad of [{unit:''},{first:'Infinity'},{firstAt:'2026-02-30T12:00'},{firstAt:row.compare.lastAt}])
    assert.throws(()=>encodeTimeline([{...row,compare:{...row.compare,...bad}}]))
  assert.throws(()=>encodeTimeline([{...row,source:''}]))
})

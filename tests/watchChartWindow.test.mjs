import assert from 'node:assert/strict'
import test from 'node:test'
import {observedWindowSlots,chartWindowSlots,chartWindowFrame,panChartWindow} from '../ui/watchChartWindow.js'
const ms=s=>Date.parse(s)

test('compact daily layout keeps exactly the timestamps and normal weekends, with a soft long-weekend divider',()=>{
 const days=['2026-03-06T05:00:00Z','2026-03-09T04:00:00Z','2026-03-10T04:00:00Z','2026-03-16T04:00:00Z',
             '2026-03-20T04:00:00Z','2026-03-23T04:00:00Z'].map(ms)
 const model=observedWindowSlots(days)
 assert.deepEqual([...model.positions.keys()],days)
 assert.deepEqual(model.coordinates,[0,1,2,4.25,5.25,6.25])
 assert.deepEqual([...model.discontinuity],[days[3]])
 assert.deepEqual(model.cues.map(o=>[o.left,o.right,o.separated]),[['2026-03-10','2026-03-16',true],['2026-03-16','2026-03-20',false]])
})

test('known affected absent trade dates reserve a true break; never create a phantom candle',()=>{
 const days=['2026-01-09T05:00:00Z','2026-01-13T05:00:00Z','2026-01-14T05:00:00Z'].map(ms)
 const model=observedWindowSlots(days,['2026-01-12'])
 assert.deepEqual(model.coordinates,[0,2.25,3.25])
 assert.equal(model.positions.size,3)
 assert.equal(model.positions.get(ms('2026-01-12T05:00:00Z')),undefined)
 assert(model.discontinuity.has(days[1]))
 assert.equal(model.cues[0].revision,true)
})

test('a fractional viewport moves true loaded observation slots and clamps in both directions',()=>{
 const t=Array.from({length:10},(_,i)=>i*60_000)
 const c=chartWindowSlots(t,'1D',false).coordinates
 const latest=chartWindowFrame(t,c,4)
 assert.deepEqual(latest,{left:6,right:9})
 assert.equal(panChartWindow(t,c,latest,5),null)
 const at=panChartWindow(t,c,latest,-2.25)
 assert.deepEqual(at,[225000,405000])
 const old=chartWindowFrame(t,c,4,at)
 assert.deepEqual(old,{left:3.75,right:6.75})
 assert.deepEqual(panChartWindow(t,c,old,-70),[0,180000])
 assert.equal(panChartWindow(t,c,old,70),null)
})

test('historic anchors are times, not indexes after prepend, live append, or same-time correction',()=>{
 const t=Array.from({length:10},(_,i)=>Date.parse('2026-12-17T14:30Z')+i*60_000)
 const c=chartWindowSlots(t,'1D',false).coordinates,frame=chartWindowFrame(t,c,4)
 const anchors=panChartWindow(t,c,frame,-3)
 const newer=[t[0]-60_000,...t,t.at(-1)+60_000]
 const v=chartWindowSlots(newer,'1D',false).coordinates,updated=chartWindowFrame(newer,v,4,anchors)
 assert.deepEqual([newer[updated.left],newer[updated.right]],anchors)
 assert.notDeepEqual([newer[updated.left],newer.at(-1)],anchors)
 assert.deepEqual(chartWindowFrame(t,c,4,anchors),{left:3,right:6})
})

test('gaps remain observable gaps; a withdrawn bucket cannot be fabricated or pulled in from the next edge',()=>{
 const t=[0,60000,120000,300000,360000,420000,480000,540000]
 const tl=chartWindowSlots(t,'1D',false)
 assert.deepEqual(tl.coordinates,[0,1,2,4.25,5.25,6.25,7.25,8.25])
 assert.deepEqual(tl.cues,[{at:3.125,left:120000,right:300000,separated:true}])
 const c=t.filter(x=>x!==360000),slots=chartWindowSlots(c,'1D',false)
 const frame=chartWindowFrame(c,slots.coordinates,4,[120000,420000])
 const inside=c.filter((_,i)=>slots.coordinates[i]>=frame.left&&slots.coordinates[i]<=frame.right)
 assert.deepEqual(inside,[120000,300000,420000])
 assert(!inside.includes(480000))
 const clamped=chartWindowFrame(c,slots.coordinates,4,[-180000,-60000])
 assert.equal(clamped.left,0)
 assert(clamped.right>0)
})

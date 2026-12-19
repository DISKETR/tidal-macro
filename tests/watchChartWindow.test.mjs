import assert from 'node:assert/strict'
import test from 'node:test'
import {observedWindowSlots,chartWindowSlots,chartWindowFrame,panChartWindow,zoomChartWindow,historyPanWindow} from '../ui/watchChartWindow.js'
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

test('page overrun starts at the prior timestamp even after a concurrent right-edge append',()=>{
 const t=Array.from({length:30},(_,i)=>ms('2026-12-17T14:30Z')+i*300_000)
 const c=chartWindowSlots(t,'1W',false,[],new Set()).coordinates
 const anchor=historyPanWindow(t,c,9,t[12],.375)
 assert.deepEqual(anchor,[t[9],t[17]])
 assert.deepEqual(chartWindowFrame(t,c,9,anchor),{left:9,right:17})
 assert.deepEqual(historyPanWindow(t,c,9,t[3],1),[t[0],t[8]])
 assert.deepEqual(historyPanWindow(t,c,9,undefined,.375),[t[18],t[26]])
 assert.equal(historyPanWindow(t,c,9,t[12],0),null)
 assert.equal(historyPanWindow(t,c,30,t[12],.5),null)
})

test('a tiny drag beyond a multi-day closure exposes a real older candle without changing count',()=>{
 const times=['10','11','14','15','16','17','18'].map(day=>ms('2026-12-'+day+'T14:30Z'))
 const c=chartWindowSlots(times,'1W',false,[],new Set(times.slice(1))).coordinates
 for(const n of [2,4,5]){
  const anchor=historyPanWindow(times,c,n,times[2],.01)
  assert.deepEqual(anchor,[times[1],times[n]])
  const frame=chartWindowFrame(times,c,n,anchor)
  assert.deepEqual(c.filter(v=>v>=frame.left&&v<=frame.right),c.slice(1,n+1))
 }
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

test('zoom keeps the live edge pinned and the selected capacity on append',()=>{
 const t=Array.from({length:20},(_,i)=>i*60_000),c=chartWindowSlots(t,'1D',false).coordinates
 const z=zoomChartWindow(t,c,chartWindowFrame(t,c,20),20,2,.15,true)
 assert.deepEqual(z,{capacity:10,anchor:null})
 const newer=[...t,20*60_000],v=chartWindowSlots(newer,'1D',false).coordinates
 assert.deepEqual(chartWindowFrame(newer,v,z.capacity,z.anchor),{left:11,right:20})
 assert.deepEqual(zoomChartWindow(t,c,null,10,1.01,.5,true),{capacity:9,anchor:null})
 assert.deepEqual(zoomChartWindow(t,c,null,10,.99,.5,true),{capacity:11,anchor:null})
})

test('zoom in history keeps the fractional pointer location and survives append and correction',()=>{
 const t=Array.from({length:30},(_,i)=>i*60_000),c=chartWindowSlots(t,'1D',false).coordinates
 const view={left:4.25,right:15.25}
 const z=zoomChartWindow(t,c,view,12,2,.25,false)
 assert.equal(z.capacity,6)
 const f=chartWindowFrame(t,c,z.capacity,z.anchor)
 assert.equal(f.left+(f.right-f.left)*.25,7)
 const corrected=[...t.filter(v=>v!==t[6]),30*60_000]
 const slots=chartWindowSlots(corrected,'1D',false).coordinates
 const now=chartWindowFrame(corrected,slots,z.capacity,z.anchor)
 assert.deepEqual(panChartWindow(corrected,slots,now,0),z.anchor)
 assert.deepEqual(chartWindowFrame(corrected,slots,z.capacity,null),{left:24,right:29})
})

test('first zoom from elapsed time into compact slots keeps the candle under the pointer',()=>{
 const t=Array.from({length:390},(_,i)=>ms('2026-12-14T14:30:00Z')+Math.floor(i/78)*86400000+(i%78)*300000)
 const c=chartWindowSlots(t,'1W',false).coordinates
 const view={left:0,right:c.at(-1),elapsed:true}
 for(const i of [0,66,77,78,156,305,389]){
  const pivot=(t[i]-t[0])/(t.at(-1)-t[0])
  const z=zoomChartWindow(t,c,view,t.length,1.5,pivot,false)
  const f=chartWindowFrame(t,c,z.capacity,z.anchor)
  assert.ok(Math.abs(f.left+pivot*(f.right-f.left)-c[i])<1e-6)
 }
})

test('historical zoom respects gaps, extremes and noisy input without snapping to the tail',()=>{
 const t=Array.from({length:25},(_,i)=>(i<6?i:i+5)*60_000)
 const c=chartWindowSlots(t,'1D',false).coordinates
 const view={left:1.25,right:11},pivot=.5
 const z=zoomChartWindow(t,c,view,10,5,pivot,false)
 assert.equal(z.capacity,5)
 const f=chartWindowFrame(t,c,z.capacity,z.anchor)
 assert.equal((f.left+f.right)/2,(view.left+view.right)/2)
 for(const ratio of [1,1.00001,4,0,NaN,Infinity]){
  assert.deepEqual(zoomChartWindow(t,c,f,5,ratio,pivot,false),z)
 }
 const left=zoomChartWindow(t,c,{left:0,right:4},5,.5,.9,false)
 assert.equal(left.anchor[0],t[0])
 const end=c.at(-1)
 assert.deepEqual(zoomChartWindow(t,c,{left:end-5,right:end-1},5,.5,0,false),{capacity:10,anchor:null})
 assert.deepEqual(zoomChartWindow(t,c,f,5,.01,.5,false),{capacity:t.length,anchor:null})
})

test('zoom does not invent a range for empty, one-point or tiny inputs',()=>{
 for(let size=0;size<=5;size++){
  const t=Array.from({length:size},(_,i)=>i*60_000),c=chartWindowSlots(t,'1D',false).coordinates
  assert.deepEqual(zoomChartWindow(t,c,null,64,3,.5,false),{capacity:size,anchor:null})
 }
})

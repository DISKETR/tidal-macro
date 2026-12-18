import assert from 'node:assert/strict'
import test from 'node:test'
import {observedWindowSlots} from '../ui/watchChartWindow.js'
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

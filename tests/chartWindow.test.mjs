import test from 'node:test'
import assert from 'node:assert/strict'
import {chartWindow,detailAxes} from '../ui/chartWindow.js'

test('zoom keeps the last observation until the left edge binds',()=>{
  const range=[0,10]
  assert.deepEqual(chartWindow(range,11,'in'),[5,10])
  assert.deepEqual(chartWindow([5,10],11,'earlier'),[2,7])
  assert.deepEqual(chartWindow([2,7],11,'in'),[5,7])
  assert.deepEqual(chartWindow([5,7],11,'out'),[2,7])
  assert.deepEqual(chartWindow([0,2],11,'out'),[0,5])
  assert.deepEqual(chartWindow([0,5],11,'out'),range)
  assert.deepEqual(chartWindow([2,3],11,'reset'),range)
})

test('panning and dragging either boundary retain two ordered points and stay within the plot',()=>{
  for(let length=2;length<=16;length++) {
    for(let start=0;start<length-1;start++) for(let end=start+1;end<length;end++) {
      const previous=Object.freeze([start,end])
      for(const action of ['earlier','later','in','out','reset','start','end']) {
        const [left,right]=chartWindow(previous,length,action,action==='start'?length:-1)
        assert(0<=left && left<right && right<length)
        if (action==='earlier' || action==='later') assert.equal(right-left,end-start)
        if (action==='start') assert.deepEqual([left,right],[end-1,end])
        if (action==='end') assert.deepEqual([left,right],[start,start+1])
      }
    }
  }
})

test('enlarged axes respect plotted precision, large values and calendar years without mutating the original',()=>{
  const x=Object.freeze({data:['2025-01-01','2026-01-01'],axisLabel:{formatter:d=>d.slice(5)}})
  const y=Object.freeze({axisLabel:{fontSize:10}})
  const pct=detailAxes(x,y,false)
  const z=detailAxes({...x,data:['2026-01-01','2026-01-02']},y,true)
  assert.equal(pct.xAxis.axisLabel.formatter(x.data[0]),'2025-01-01')
  assert.equal(z.xAxis.axisLabel.formatter(x.data[1]),'01-01')
  assert.equal(pct.yAxis.minInterval,0.0001)
  assert.equal(z.yAxis.minInterval,0.001)
  assert.equal(pct.yAxis.axisLabel.formatter(10010.1234),'10010.1234%')
  assert.equal(z.yAxis.axisLabel.formatter(-0.001),'-0.001σ')
  assert.equal(y.axisLabel.fontSize,10)
})

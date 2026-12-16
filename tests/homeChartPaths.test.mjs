import assert from 'node:assert/strict'
import test from 'node:test'
import {lineGeometry,nearestSample,hitSample,tooltipLocation} from '../ui/homeChartPaths.js'

test('line geometry retains null gaps, zero readings and exact order',()=>{
  const xs=Object.freeze([0,12,24,36,48,60])
  const ys=Object.freeze([0,10,null,12,0,null])
  assert.deepEqual(lineGeometry(xs,ys,16),{
    line:'M0,0L12,10M36,12L48,0',
    area:'M0,0L12,10L12,16L0,16ZM36,12L48,0L48,16L36,16Z',
  })
  assert.equal(lineGeometry(xs,ys).area,'')
})
test('paths do not sample away observations on the largest legal share range',()=>{
  const xs=Array.from({length:1825},(_,i)=>i/7)
  const ys=xs.map((x,i)=>Math.sin(i/13)*37+i/1000)
  const result=lineGeometry(xs,ys,0)
  assert.equal([...result.line.matchAll(/[ML]/g)].length,1825)
  assert.equal([...result.area.matchAll(/[ML]/g)].length,1827)
})
test('observation cursor snaps every category, including boundary and exact tie',()=>{
  assert.equal(nearestSample([12,30,48],-10),0)
  assert.equal(nearestSample([12,30,48],20.99),0)
  assert.equal(nearestSample([12,30,48],21),1)
  assert.equal(nearestSample([12,30,48],47),2)
  assert.equal(nearestSample([12,30,48],100),2)
  assert.equal(nearestSample([],100),-1)
  assert.equal(nearestSample([12],NaN),-1)
})
test('axis tooltip stays within the available chart box without shifting dates',()=>{
  const box={width:80,height:40}
  assert.deepEqual(tooltipLocation({x:30,y:12},300,210,box),{left:42,top:24})
  assert.deepEqual(tooltipLocation({x:290,y:207},300,210,box),{left:198,top:155})
  assert.deepEqual(tooltipLocation({x:4,y:5},70,30,box),{left:0,top:0})
})



test('actual chart edges round to their dates and the ETF end bar is not clipped out of hit testing',()=>{
  const plot={x:55,y:16,width:20,height:90}
  const xs=[55,65,75]
  const bars=[{index:0,x:46,y:40,width:18,height:30},null,{index:2,x:66,y:50,width:18,height:20}]
  assert.equal(hitSample(54.7,60,plot,xs),0)
  assert.equal(hitSample(75.4,60,plot,xs),2)
  assert.equal(hitSample(54.4,60,plot,xs),-1)
  assert.equal(hitSample(75.6,60,plot,xs),-1)
  assert.equal(hitSample(48,55,plot,xs,bars),0)
  assert.equal(hitSample(82,55,plot,xs,bars),2)
  assert.equal(hitSample(48,25,plot,xs,bars),-1)
  assert.equal(hitSample(82,75,plot,xs,bars),-1)
})

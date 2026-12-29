import test from 'node:test'
import assert from 'node:assert/strict'
import {chartWindow,chartScale} from '../ui/nvdaChart.js'

const rows=Array.from({length:120},(_,i)=>({
  date:new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10),
  close:i,high:i+1,low:i-1,volume:0
}))

test('month end clamps to leap day and moving averages include earlier closes',()=>{
  const points=chartWindow(rows,90,1)
  assert.equal(points.length,31)
  assert.equal(points[0].date,'2024-03-01')
  assert.equal(points[0].ma20,50.5)
  assert.equal(points.at(-1).ma5,88)
  assert.deepEqual(points,chartWindow(rows.slice(0,91),90,1))
})

test('no invented history or prices at the first session',()=>{
  assert.deepEqual(chartWindow([],0,3),[])
  const points=chartWindow(rows,0,12)
  assert.equal(points.length,1)
  assert.equal(points[0].ma5,null)
  assert.equal(points[0].ma20,null)
  const scale=chartScale([{...points[0],high:0,low:0}],260)
  assert.equal(scale.hit(0),0)
  assert.ok(Number.isFinite(scale.y(0)))
  assert.ok(scale.volume>0)
})

test('price scale includes trailing averages and taps map to candle centers',()=>{
  const points=chartWindow(rows,90,1)
  for (const width of [240,390,1000]) {
    const scale=chartScale(points,width)
    assert.ok(scale.y(points[0].ma20)<194)
    assert.equal(scale.hit(-20),0)
    assert.equal(scale.hit(width+20),points.length-1)
    points.forEach((_,i)=>assert.equal(scale.hit(scale.x(i)),i))
  }
})

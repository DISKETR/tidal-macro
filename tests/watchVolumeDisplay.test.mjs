import test from 'node:test'
import assert from 'node:assert/strict'
import {volumeDirection,volumeAxisTicks,volumeAxisLabel} from '../ui/watchVolumeDisplay.js'

test('complete flat volumes follow the local up color convention, with incomplete evidence unclassified',()=>{
 const bar={open:100,close:100,high:102,low:99,volume:13000}
 assert.equal(volumeDirection(bar),'up')
 assert.equal(volumeDirection({...bar,close:101}),'up')
 assert.equal(volumeDirection({...bar,close:99.5}),'down')
 assert.equal(volumeDirection({...bar,open:null}),'unclassified')
 assert.equal(volumeDirection({...bar,high:98}),'unclassified')
 assert.equal(bar.volume,13000)
})

const minRatio=13*1.5/(346*55/367)
test('integer volume guides never replace the real maximum or crowd the zero baseline',()=>{
 assert.deepEqual(volumeAxisTicks(336450,true,minRatio),[300000,150000,0])
 assert.deepEqual(volumeAxisTicks(0,true,minRatio),[0])
 assert.deepEqual(volumeAxisTicks(0,false,minRatio),[])
 assert.deepEqual(volumeAxisTicks(.8,true,minRatio),[0])
 assert.deepEqual(volumeAxisTicks(1,true,minRatio),[1,0])
 assert.deepEqual(volumeAxisTicks(3,true,minRatio),[2,0])
 assert.deepEqual(volumeAxisTicks(5,true,minRatio),[4,2,0])
 for(const max of [2,5,7,11,19,77,95,103,135,199,999,999999,999999999,100000001,7.1e18,Number.MAX_VALUE]){
  const ticks=volumeAxisTicks(max,true,minRatio)
  assert.equal(ticks.at(-1),0)
  assert(ticks.length>=2&&ticks.length<=3)
  assert(ticks.every((n,i)=>Number.isInteger(n)&&n>=0&&n<=max&&(!i||n<ticks[i-1])))
  if(ticks.length===3)assert(ticks[1]/max>=minRatio)
 }
})

test('the terminal uses a consistent scale for fractional millions without rounding',()=>{
 assert.deepEqual([25e6,12.5e6,2.5e6,1.25e6,1500,1234,0].map(n=>volumeAxisLabel(n,{terminal:true})),
   ['25M','12.5M','2.5M','1.25M','1.5K','1,234','0'])
})

test('volume tick text is compact only at exact integer units, with a bounded large-number label',()=>{
 assert.deepEqual([0,1,1000,2500,7500000,300000,150000,1.5e307,1.75e307].map(volumeAxisLabel),
   ['0','1','1K','2,500','7,500K','300K','150K','15e306','175e305'])
 for(const x of [7.1e18,1e24,1.5e100,Number.MAX_VALUE/2]){
  const per=volumeAxisTicks(x,true,minRatio)
  assert(per.every(n=>volumeAxisLabel(n).length<=8))
 }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {readableReportShape} from '../lib/reportShape.js'

const issue=()=>({sections:Array.from({length:7},(_,i)=>({title:'第 '+(i+1)+' 节',rows:[{}]})),metrics:[{}]})
const fields=[
  [x=>x,'mode'],[x=>x,'note'],[x=>x.sections.at(-1),'hint'],
  [x=>x.sections.at(-1).rows.at(-1),'kind'],
  ...['key','date','source','frequency','delay'].map(k=>[x=>x.metrics.at(-1),k]),
]

test('each optional reader field must be text only if it is present',()=>{
  const hostile={toString:null,valueOf:null}
  for(const [holder,key] of fields) {
    const value=issue()
    assert.equal(readableReportShape(value),true,key+' absent')
    for(const text of ['', '原始文本 🗞️']) {
      holder(value)[key]=text
      assert.equal(readableReportShape(value),true,key+' text')
    }
    for(const wrong of [null,undefined,0,true,['btc'],{},hostile]) {
      holder(value)[key]=wrong
      assert.equal(readableReportShape(value),false,key+' non-text')
      assert.equal(holder(value)[key],wrong,'no change or coercion')
    }
  }
})

test('the exact seven-section minimum remains separate from clocks and other metadata',()=>{
  for(const invalid of [null,undefined,7,{},[],{sections:[]}, {sections:Array(7)}]) {
    assert.equal(readableReportShape(invalid),false)
  }
  for(const wrong of [null,[],{title:'　 \t\n',rows:[]},{title:'标题'},{title:'标题',rows:{}}]) {
    const value=issue()
    value.sections[6]=wrong
    assert.equal(readableReportShape(value),false)
  }
  const old=issue()
  delete old.metrics
  old.sections[0].rows=[]
  old.sections[1].rows.push(null,1,'以前的标量行',[])
  old.sections[3].rows[0].links={legacy:true}
  old.sections[4].rows[0].title={filtered:true}
  old.theme={filtered:true}
  old.chart={filtered:true}
  old.mixedFutureMetadata={opaque:true}
  assert.equal(readableReportShape(old),true)
  for(const metrics of [null,'以前没有对象集合',{unrecognized:true},[null,7,false,[],{}]]) {
    old.metrics=metrics
    assert.equal(readableReportShape(old),true)
  }
  // The pure helper covers presentation shape only; publication code owns dates.
  old.day='not a date';old.created='not a clock'
  assert.equal(readableReportShape(old),true)
})

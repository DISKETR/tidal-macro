import test from 'node:test'
import assert from 'node:assert/strict'
import {actions,emptyRecord,readRecord,exportLedger,importLedger,maxLedgerBytes,review,timing} from '../ui/studyLedger.js'
import study from '../content/study-cases.json' with {type:'json'}

const cases=study.cases
const base={...emptyRecord(),asset:'xyz',action:actions[3],entry:'2026-06-01T11:00',receipt:'模拟收据',
  reason:'模拟记录',when:'2026-06-01T10:30',reference:'模拟说明'}
const trade='序号,合约,方向,开仓时间,平仓时间,开仓均价,平仓均价,仓位来源,开仓单核对,无关列\r\n'+
  '1,XYZ,多,2026-06-01 11:00:03.432,2026-06-02 12:00,,1.23e-5,模拟表,缺开仓订单,omit-me'
const link='序号,合约,开仓时间,公开时间,用途,原帖或录音,文字或直播摘要\n'+
  '1,XYZ,2026-06-01 11:00:03,2026-06-01 10:00:01,名称命中,模拟来源,"之前, ""说过""\n两句"'
const read=(obj={})=>readRecord({...base,...obj},cases)
const fromFiles=(...files)=>importLedger(files,cases)

test('post references and claimed trades never supply a missing reason or execution',()=>{
  for(const {asset} of cases){
    const self=readRecord({...emptyRecord(),asset,post:asset},cases)
    assert.deepEqual(review(self),{receipt:false,reason:false,order:'时间待补',ready:false})
  }
  assert.throws(()=>read({post:'OTHER'}))
  assert.equal(review(read()).ready,true)
  for(const patch of [{entry:''},{receipt:''},{reason:''},{reference:''},{when:''},{action:actions[0]},{when:base.entry}]){
    assert.equal(review(read(patch)).ready,false)
  }
})

test('QA-136-02 CSV row labels, incomplete evidence and reasons alone cannot establish a receipt',()=>{
  for(const [source,status,ready] of [
    ['','',false],['模拟表','',false],['','已匹配',false],['模拟表','待核',false],
    ['未核实','已匹配',false],['模拟表','未核实',false],['模拟表','—',false],
    ['模拟表 · 备注','',false],['模拟表','已匹配订单 123',true]
  ]){
    const [row]=fromFiles(trade.replace('模拟表,缺开仓订单',source+','+status),link)
    if(!source&&!status)assert.equal(row.receipt,'')
    assert.equal(review(row).ready,false)
    const edited={...row,reason:base.reason,when:base.when,reference:base.reference}
    const [restored]=fromFiles(exportLedger([edited]))
    assert.deepEqual(review(restored),{receipt:ready,reason:true,order:'成交前',ready})
  }
})

test('QA-136-02 old JSON retains provenance but requires evidence, manual receipts still work',()=>{
  for(const receipt of ['仓位表 #1 ·  ·','仓位表 #1','仓位表 #1 · 模拟表 · 待核实','待核','未核实',' · — ']){
    const [old]=fromFiles(exportLedger([read({receipt})]))
    assert.equal(old.receipt,receipt.trim())
    assert.equal(review(old).ready,false)
    assert.equal(review({...old,receipt:'模拟成交回执 #101'}).ready,true)
  }
  assert.equal(review(read({receipt:'仓位表 #1 · 模拟表 · 已核对'})).ready,true)
})

test('QA-136-03 match the complete CSV status independently of source punctuation and comments',()=>{
  const source='纸质记录 · 演练'
  const csvRow=(source,status)=>{
    const [row]=fromFiles(trade.replace('模拟表,缺开仓订单',source+','+status))
    return readRecord({...row,reason:base.reason,when:base.when,reference:base.reference},cases)
  }
  for(const status of ['已核对','已匹配','已匹配订单 123','核对一致','匹配成功']){
    const row=csvRow(source,status)
    const [saved]=fromFiles(exportLedger([row]))
    assert.deepEqual(saved.csvEvidence,{id:'1',source,status})
    assert.equal(review(saved).ready,true,status)
    const removed=readRecord({...saved,receipt:''},cases)
    assert.equal(review(removed).ready,false)
    assert.equal(removed.csvEvidence,undefined)
  }
  for(const status of ['待确认','不匹配','无开仓单','未知状态','已核对（存疑）','未核实 · 已匹配',
    '已匹配订单 123 待复查','已核对 · 不匹配','备注：已匹配','已匹配订单','\u200b','']){
    const row=csvRow('纸质记录 · 已核对',status)
    const [saved]=fromFiles(exportLedger([row]))
    assert.equal(review(saved).ready,false,status)
    assert.equal(review(read({receipt:'仓位表 #1 · 纸质记录 · '+status})).ready,false,status)
    const manual=readRecord({...saved,receipt:'手工回执 · 模拟单 123'},cases)
    assert.equal(manual.csvEvidence,undefined)
    assert.equal(review(manual).ready,true)
  }
  assert.equal(review(read({receipt:'仓位表 #1 · 待确认 · 已核对'})).ready,false)
})

test('timing compares evidence at source precision and avoids resolving within-minute order',()=>{
  assert.equal(timing(base.entry,''),'时间待补')
  assert.equal(timing(base.entry,base.entry+':59.999'),'先后不明')
  assert.equal(timing(base.entry+':55',base.entry),'先后不明')
  assert.equal(timing(base.entry+':01.5',base.entry+':01.55'),'先后不明')
  assert.equal(timing(base.entry+':01.5',base.entry+':01.60'),'成交后')
  assert.equal(timing(base.entry,'2026-06-01T10:59:59.999'),'成交前')
  const later=review(read({when:'2026-06-01T11:01'}))
  assert.equal(later.order,'成交后')
  assert.equal(later.ready,false)
})

test('reject invalid or contradictory values',()=>{
  for(const patch of [{action:'伪造'},{asset:''},{asset:'<img>'},{entry:'2026-02-30T10:11'},
    {entry:'2026-12-01T24:01'},{when:'2026-01-01T20:30Z'},{price:'Infinity'},{price:'-1'},
    {price:'1e999'},{price:'0'},{exit:'2026-05-01T12:00'},{endPrice:'10'},
    {reference:'x'.repeat(501)},{reason:'\u202eURL'},{clues:[{}]}])assert.throws(()=>read(patch))
})

test('paired CSV only attaches time-matched clues and keeps missing values unknown',()=>{
  const [item]=fromFiles(link,'\ufeff'+trade)
  assert.equal(item.price,'')
  assert.equal(item.endPrice,'1.23e-5')
  assert.equal(item.entry,'2026-06-01T11:00:03.432')
  assert.equal(item.reason,'')
  assert.equal(item.clues[0].note,'名称命中 · 之前, "说过"\n两句')
  assert.equal(review({...item,reason:base.reason,when:base.when,reference:base.reference}).ready,false)
  assert(!exportLedger([item]).includes('omit-me'))
  for(const wrong of [link.replace('XYZ','ABC'),link.replace('11:00:03','11:00:04'),
      link.replace('1,XYZ','0,XYZ'),link.slice(0,-1),trade])assert.throws(()=>fromFiles(trade,wrong))
  assert.throws(()=>fromFiles(trade+'\n'+trade.split('\n')[1]))
})

test('JSON round trip drops extraneous data, malformed input fails all-or-nothing',()=>{
  const archive=[read(),...fromFiles(trade,link)]
  const data=exportLedger(archive)
  assert.deepEqual(fromFiles(data),archive)
  const extra=JSON.parse(data)
  extra.records[0].trusted=true
  assert.deepEqual(fromFiles(JSON.stringify(extra)),archive)
  for(const wrong of ['{}','{','',data.replace('ledger/1','ledger/2'),data.replace('XYZ','<a>'),
    exportLedger(Array(501).fill(read())),'0'.repeat(maxLedgerBytes+1)])assert.throws(()=>fromFiles(wrong))
  assert.throws(()=>fromFiles(data,data,trade))
})

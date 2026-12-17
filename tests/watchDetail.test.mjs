import assert from 'node:assert/strict'
import test from 'node:test'
import {regularReference,extendedChange,historyCoverage,valueDescription} from '../ui/watchDetailModel.js'
const base={symbol:'AA',source:'alpaca',feed:'iex',price:102,session:'post',tradingDate:'2020-01-03',eventTime:'2020-01-03T22:00:00Z',
 regularClose:100,regularCloseReconciled:true,regularCloseAsOf:'2020-01-03T21:00:00Z',regularCloseDate:'2020-01-03',regularCloseBasis:'iex_last_regular_minute',regularClosePriceTime:'2020-01-03T20:59:00Z'}
test('regular close reference cannot be labelled consolidated or mixed across feeds',()=>{
 assert.match(regularReference(base).basis,/IEX/);assert.equal(regularReference({...base,feed:'sip'}),null)
 assert.equal(regularReference({...base,regularCloseBasis:'unverified'}),null)
 assert.equal(regularReference({...base,regularClosePriceTime:'invalid'}),null)
})
test('separate pre and post comparable anchors; reject a different day or future close',()=>{
 assert(Math.abs(extendedChange(base).value-2)<1e-8)
 assert.equal(extendedChange({...base,regularCloseDate:'2020-01-02'}),null)
 assert.equal(extendedChange({...base,regularClosePriceTime:'2020-01-03T23:00:00Z'}),null)
 assert.equal(extendedChange({...base,regularCloseReconciled:false}),null)
 assert.equal(extendedChange({...base,regularCloseAsOf:'2020-01-03T22:01:00Z'}),null)
 assert.match(regularReference({...base,regularCloseBasis:'last_known_iex_regular_minute'}).basis,/未核实/)
 const pre={...base,session:'pre',previousClose:85,baselineDate:'2020-01-02'}
 assert(Math.abs(extendedChange(pre).value-20)<1e-8)
 assert.equal(extendedChange({...pre,baselineDate:base.tradingDate}),null)
 assert.equal(extendedChange({...pre,feed:'other'}),null)
})
test('coverage, sparse gaps and freshness stay independent; market cap requires explicit units',()=>{
 const info=historyCoverage({coverageStatus:'cached_on_error',isPartial:true,sparse:true,postCloseReconciled:false})
 assert(info.some(s=>s.includes('部分覆盖')));assert(info.some(s=>s.includes('缺点不等于断线')))
 assert(!info.some(s=>s.includes('已做收盘')));assert.equal(valueDescription({marketCapitalization:2.5,currency:'USD'}),null)
 assert.equal(valueDescription({marketCapitalization:2.5,currency:'USD',marketCapUnit:'million'}),'2.5 百万 USD')
})

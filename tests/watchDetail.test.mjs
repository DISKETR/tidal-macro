import assert from 'node:assert/strict'
import test from 'node:test'
import {mergeQuote,mergeIntraday} from '../ui/watchlist.js'
import {regularReference,extendedChange,historyCoverage} from '../ui/watchDetailModel.js'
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
test('coverage, sparse gaps and freshness stay independent',()=>{
 const info=historyCoverage({coverageStatus:'cached_on_error',isPartial:true,sparse:true,postCloseReconciled:false})
 assert(info.some(s=>s.includes('部分覆盖')));assert(info.some(s=>s.includes('缺点不等于断线')))
 assert(!info.some(s=>s.includes('已做收盘')))

})

test('sparse early regular minutes never masquerade as a close; history withdrawal is independent of latest-price time',()=>{
  const old={...base,regularClosePriceTime:'2020-01-03T17:00:00Z'}
  assert(regularReference(old));assert.equal(extendedChange(old),null)
  const displayed=mergeQuote(null,{...base,currency:'USD'})
  const withdrawn=mergeQuote(displayed,{...base,eventTime:'2020-01-03T21:05:00Z',price:101,regularCloseUnavailableReason:'history_trade_reverification_pending',regularCloseIntegrityAt:'2020-01-03T22:02:00Z'})
  assert.equal(withdrawn.price,102);assert.equal(withdrawn.regularClose,undefined);assert.equal(regularReference(withdrawn),null)
  const next=mergeQuote(withdrawn,{...base,eventTime:'2020-01-03T22:01:00Z'})
  assert.equal(regularReference(next),null)
  const verified={...base,regularCloseUnavailableReason:null,regularClosePriceTime:'2020-01-03T20:59:00Z',regularClose:99}
  assert.equal(mergeQuote(next,{...verified,regularCloseIntegrityAt:'2020-01-03T22:01:00Z'}).regularClose,undefined)
  assert.equal(mergeQuote(next,{...verified,regularCloseIntegrityAt:'2020-01-03T22:02:00Z'}).regularClose,undefined)
  const fixed=mergeQuote(next,{...verified,regularCloseIntegrityAt:'2020-01-03T22:03:00Z'})
  assert.equal(fixed.regularClose,99);assert.equal(fixed.eventTime,next.eventTime)
  const late=mergeQuote(fixed,{...base,regularCloseUnavailableReason:'history_trade_reverification_pending',regularCloseIntegrityAt:'2020-01-03T22:02:00Z'})
  assert.equal(late.regularClose,99);assert(!late.regularCloseUnavailableReason)
  assert.match(historyCoverage({historyIntegrityPending:true})[0],/重新核验/)
  assert.deepEqual(mergeIntraday({historyIntegrityPending:true,range:'1D',bars:[{time:base.eventTime,close:102}]},[],base),[])
})

test('pure history control on snapshot.items survives a missing quote or a nonzero trade revision',()=>{
  const notice={symbol:'AA',regularCloseUnavailableReason:'history_trade_reverification_pending',regularCloseIntegrityAt:'2020-01-03T22:30:00Z'}
  const first=mergeQuote(null,notice);assert.equal(first.price,undefined);assert.equal(first.regularCloseUnavailableReason,notice.regularCloseUnavailableReason)
  const priced={...base,quoteRevision:8,currency:'USD',quoteIntegrity:'verified'}
  const active=mergeQuote(null,priced),masked=mergeQuote(active,notice);assert.equal(masked.price,active.price);assert.equal(masked.regularClose,undefined)
  const stale=mergeQuote(first,priced);assert.equal(stale.regularClose,undefined);assert.equal(stale.price,priced.price)
  const voided=mergeQuote(masked,{symbol:'AA',quoteRevision:9,invalidateQuote:true})
  assert(voided.invalidateQuote);assert.equal(voided.regularCloseIntegrityAt,notice.regularCloseIntegrityAt)
  const replacement=mergeQuote(voided,{...priced,quoteRevision:10});assert.equal(replacement.regularClose,undefined)
  const fresh=mergeQuote(replacement,{...priced,quoteRevision:10,regularCloseUnavailableReason:null,regularCloseIntegrityAt:'2020-01-03T22:31:00Z'})
  assert.equal(fresh.regularClose,base.regularClose)
})

test('canonical microseconds, both arrival orders, invalid and absent control clocks',()=>{
 const price={...base,price:102}
 const at='2020-01-03T22:30:00.'
 const pending={symbol:'AA',regularCloseUnavailableReason:'history_trade_reverification_pending',regularCloseIntegrityAt:at+'010100Z'}
 const confirmed={...price,regularClose:99,regularCloseUnavailableReason:null,regularCloseIntegrityAt:at+'010700Z'}
 const a=mergeQuote(mergeQuote(null,price),pending);assert.equal(a.regularClose,undefined)
 const c=mergeQuote(a,confirmed);assert.equal(c.regularClose,99);assert.equal(mergeQuote(c,pending).regularClose,99)
 const newer={...pending,regularCloseIntegrityAt:at+'010900Z'}
 const retired=mergeQuote(c,newer);assert.equal(retired.regularClose,undefined);assert.equal(mergeQuote(retired,confirmed).regularClose,undefined)
 for(const missing of [null,undefined,'broken','2020-02-31T22:30:00Z','2020-01-03T22:30:00+00:00']){
  assert.equal(mergeQuote(c,{...price,...pending,regularCloseIntegrityAt:missing}).regularClose,99)
 }
 const simultaneous={...pending,regularCloseIntegrityAt:confirmed.regularCloseIntegrityAt}
 assert.equal(mergeQuote(c,simultaneous).regularClose,undefined)
 assert.equal(mergeQuote(mergeQuote(c,simultaneous),confirmed).regularClose,undefined)
})

test('pure unknown-minute closing control retires formerly verified close without clearing price; stale full response cannot revive percentages',()=>{
 const snapshot={...base,regularCloseUnavailableReason:null,regularCloseIntegrityAt:'2020-01-03T22:30:00.010100Z'}
 const prior=mergeQuote(null,snapshot)
 const control={symbol:base.symbol,regularCloseUnavailableReason:'history_original_minute_unverified',regularCloseIntegrityAt:'2020-01-03T22:30:00.010700Z'}
 const blocked=mergeQuote(prior,control)
 assert.equal(blocked.regularClose,undefined);assert.equal(blocked.price,102);assert.equal(extendedChange(blocked),null)
 assert.equal(mergeQuote(blocked,snapshot).regularClose,undefined)
 const confirmed=mergeQuote(blocked,{...snapshot,regularClose:99,regularCloseIntegrityAt:'2020-01-03T22:30:00.011000Z'})
 assert.equal(confirmed.regularClose,99)
})

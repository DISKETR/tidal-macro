import {sessionPanel} from '../ui/watchSessionModel.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mergeQuote} from '../ui/watchlist.js'

const shared={symbol:'MU',source:'alpaca',feed:'iex',currency:'USD',tradingDate:'2025-12-01',eventTime:'2025-12-01T21:15:00.123456Z'}
const tick=(suffix,price)=>({...shared,price,eventOrder:{utc:'2025-12-01T21:15:00.123456'+suffix+'Z',precision:9}})
const a=tick('001',118),b=tick('999',120)

test('latest precise print cannot regress through a delayed REST packet',()=>{
  const old=mergeQuote(null,a)
  const next=mergeQuote(old,b)
  assert.equal(next.price,120)
  assert.equal(mergeQuote(next,a).price,120)
  assert.equal(next.eventTime,shared.eventTime)
  assert.deepEqual(next.eventOrder,b.eventOrder)
})

test('unknown precision and exact same instant are not sorted by price or arrival',()=>{
  const old=mergeQuote(null,b)
  for (const other of [{...b,price:123},{...shared,price:128},
    {...b,price:132,eventOrder:{utc:'2025-12-02T21:15:00.123456999Z',precision:9}},
    {...b,price:132,eventOrder:{...b.eventOrder,precision:4}}]) {
    assert.equal(mergeQuote(old,other).price,120)
  }
  const samePrice=mergeQuote(old,{...shared,price:120,isCached:true})
  assert.deepEqual(samePrice.eventOrder,b.eventOrder)
})

test('preserve microsecond order for legacy payloads without fabricating nanos',()=>{
  const later=mergeQuote(null,{...shared,eventTime:'2025-12-01T21:15:00.123457Z',price:122})
  const afterLate=mergeQuote(later,{...shared,price:114})
  assert.equal(afterLate.price,122)
  assert.equal(afterLate.eventOrder,undefined)
  const roll=mergeQuote(mergeQuote(null,b),{...shared,eventTime:'2025-12-01T21:15:00.123458Z',price:125})
  assert.equal(roll.price,125)
  assert.equal(roll.eventOrder,undefined)
})

test('an authoritative correction revision can recover an earlier print',()=>{
  const prior=mergeQuote(null,{...b,quoteRevision:1,quoteIntegrity:'verified'})
  const masked=mergeQuote(prior,{symbol:'MU',invalidateQuote:true,quoteRevision:2})
  assert.equal(masked.price,undefined)
  assert.equal(mergeQuote(masked,{...b,quoteRevision:1,quoteIntegrity:'verified'}).price,undefined)
  assert.equal(mergeQuote(masked,{...a,quoteRevision:3,quoteIntegrity:'verified'}).price,118)
})

test('same-micro newer top evidence temporarily withholds only its older session slot',()=>{
  const label={session:'post',venue:'IEXG',basis:'observed_iex_trade'}
  const root={sessionDate:'2025-12-01',sessionZone:'America/New_York',sessionProvider:'alpaca',sessionFeed:'iex',sessionVenue:'IEXG',sessionQuotesAt:'2025-12-01T21:16:00Z',
    sessionQuoteStatus:{pre:'no_observed_iex_trade',regular:'no_observed_iex_trade',post:'observed'}}
  const panel=(obs,top)=>sessionPanel({...top,venueCode:'V',session:'post',...root,sessionQuotes:{pre:null,regular:null,post:{...obs,...label}}})
  assert.equal(panel(a,b).slots[2].price,null)
  assert.match(panel(a,b).slots[2].status,/较新成交/)
  assert.equal(panel(b,b).slots[2].price,120)
  assert.equal(panel(a,{...b,eventOrder:undefined}).slots[2].price,118)
})

test('confirmed same execution correction beats its earlier print, not another clock',()=>{
  const old=mergeQuote(null,b)
  const fixed={...b,price:121,eventOrder:{...b.eventOrder,sameExecutionCorrected:true}}
  const applied=mergeQuote(old,fixed)
  assert.equal(applied.price,121)
  assert.equal(mergeQuote(applied,b).price,121)
  assert.equal(mergeQuote(applied,{...fixed,price:123}).price,121)
  assert.equal(mergeQuote(old,{...fixed,eventOrder:{...a.eventOrder,sameExecutionCorrected:true}}).price,120)
})

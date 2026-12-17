import assert from 'node:assert/strict'
import test from 'node:test'
import {mergeQuote} from '../ui/watchlist.js'
import {sessionPanel} from '../ui/watchSessionModel.js'
import {compactBars,lineBasis,completeOHLC,quoteChartBaseline,chartSelection,checkedChartSelection} from '../ui/watchChartModel.js'
const dt='2025-11-26',prior='2025-11-25'
const obs={price:102,eventTime:dt+'T21:15:00Z',tradingDate:dt,session:'post',source:'alpaca',feed:'iex',venue:'IEXG',currency:'USD',basis:'observed_iex_trade',baselinePrice:100,baselineDate:dt,baselineTime:dt+'T20:59:00Z',baselineKind:'iex_reconciled_last_regular_minute',change:2,changePercent:2,comparisonUnavailableReason:null}
const data={sessionDate:dt,sessionZone:'America/New_York',sessionDateBasis:'previous_calendar_session',sessionProvider:'alpaca',sessionFeed:'iex',sessionVenue:'IEXG',sessionQuoteStatus:{pre:'no_observed_iex_trade',regular:'session_not_started',post:'observed'},sessionQuotes:{pre:null,regular:null,post:obs}}
const slot=(q,o)=>sessionPanel({...q,sessionQuotes:{...q.sessionQuotes,post:{...obs,...o}}}).slots[2]
test('session observations require the same verified day, venue, currency and independent slot',()=>{
 const p=sessionPanel(data);assert(p.previous);assert.equal(p.slots[2].price,102);assert.equal(p.slots[2].percent,2);assert.match(p.slots[0].status,/未记录/);assert.match(p.slots[1].status,/尚未/)
 for(const mod of [{venue:'XNAS'},{currency:'EUR'},{session:'pre'},{eventTime:prior+'T22:00:00Z'},{basis:'unverified'},{tradingDate:prior}])assert.equal(slot(data,mod).price,null)
 assert.equal(sessionPanel({source:'alpaca'}),null);assert.equal(sessionPanel({...data,sessionVenue:'any'}).slots[2].price,null)
})
test('inconsistent, cross-day, future or provisional baseline never yields a computed change',()=>{
 for(const mod of [{changePercent:4},{baselineDate:prior},{baselineKind:'iex_provisional_last_regular_trade'},{baselineTime:dt+'T21:19:00Z'},{comparisonUnavailableReason:'baseline_not_reconciled'}]){const v=slot(data,mod);assert.equal(v.percent,null);assert.equal(v.price,102)}
 const pre={...obs,session:'pre',eventTime:dt+'T13:50:00Z',baselineDate:prior,baselineTime:prior+'T20:59:00Z'}
 const p=sessionPanel({...data,sessionQuotes:{...data.sessionQuotes,pre},sessionQuoteStatus:{...data.sessionQuoteStatus,pre:'observed'}})
 assert.equal(p.slots[0].percent,2)
})
test('OHLCV grouping preserves real first/last, gaps, volume uncertainty and partial candles',()=>{
 const base=Date.parse('2025-11-26T15:00:00Z'),bar=(min,n)=>({time:new Date(base+min*60000).toISOString(),open:n+.2,high:n+1,low:n-1,close:n,volume:10})
 const raw=[bar(0,110),bar(1,108),{...bar(2,112),high:null,volume:null},bar(60,90),bar(61,95)]
 const out=compactBars(raw,'1D',2);assert.equal(out[0].close,110);assert.equal(out[2].close,95)
 assert(!completeOHLC(out[1]));assert.equal(out[1].high,null);assert.equal(out[1].volume,null)
 assert(out[2].gapBefore);assert.equal(out[2].volume,20);assert(completeOHLC(out[2]))
 assert(compactBars([raw[0],raw[4]],'1D')[1].gapBefore)
})
test('long range color starts with observed first close; 1D previous close only within a like-for-like dated record',()=>{
 assert.equal(lineBasis('1W',100,110),110);assert.equal(lineBasis('1D',100,110),100);assert.equal(lineBasis('1D',null,110),110)
 const h={range:'1D',feed:'iex',source:'alpaca',tradingDate:dt},q={...h,baselineDate:prior,previousClose:123}
 assert.equal(quoteChartBaseline(h,q),123)
 for(const z of [{feed:'sip'},{tradingDate:prior},{baselineDate:dt},{baselineDate:null}])assert.equal(quoteChartBaseline(h,{...q,...z}),null)
})

test('independent session controls honor NYC day, microsecond ordering and no-top-price snapshots',()=>{
 const quote={symbol:'AA',source:'alpaca',feed:'iex',currency:'USD',price:111,eventTime:dt+'T21:20:00Z',tradingDate:dt,...data,sessionQuotesAt:dt+'T21:22:00.000100Z'}
 const dirty={symbol:'AA',...data,sessionQuotesAt:dt+'T21:22:00.000200Z',sessionQuoteStatus:{...data.sessionQuoteStatus,post:'trade_reverification_pending'},sessionQuotes:{...data.sessionQuotes,post:null}}
 const q=mergeQuote(null,quote),masked=mergeQuote(q,dirty)
 assert.equal(masked.price,111);assert.equal(masked.sessionQuotes.post,null);assert.match(sessionPanel(masked).slots[2].status,/撤销/)
 assert.equal(mergeQuote(masked,quote).sessionQuotes.post,null)
 const conflict=mergeQuote(masked,{...quote,sessionQuotesAt:dirty.sessionQuotesAt})
 assert.equal(conflict.sessionQuotes.post,null);assert.match(sessionPanel(conflict).slots[2].status,/冲突/)
 const restored=mergeQuote(conflict,{...quote,sessionQuotesAt:dt+'T21:22:00.000300Z',eventTime:dt+'T21:01:00Z'})
 assert.equal(restored.price,111);assert.equal(restored.sessionQuotes.post.price,102)
 const bare=mergeQuote(q,{symbol:'AA',quoteRevision:1,invalidateQuote:true})
 assert(bare.sessionEvidenceHeld);assert.equal(bare.sessionQuotes,undefined)
 const delayed=mergeQuote(bare,{...data,symbol:'AA',sessionQuotesAt:dt+'T21:22:00.000150Z'});assert.equal(delayed.sessionQuotes,undefined)
 const safe=mergeQuote(delayed,dirty);assert(safe.invalidateQuote);assert.equal(safe.sessionQuotes.post,null)
 const first=mergeQuote(null,dirty);assert.equal(first.price,undefined);assert.equal(first.sessionQuoteStatus.post,'trade_reverification_pending')
})
test('pending regular reference does not hide an independently still valid after-hours price',()=>{
 const o=slot(data,{baselineKind:null,baselinePrice:null,change:null,changePercent:null,comparisonUnavailableReason:'baseline_reverification_pending'})
 assert.equal(o.price,102);assert.equal(o.percent,null);assert.match(o.reason,/基准正在重新核验/)
})

test('at the session boundary a baseline even one microsecond after the observation cannot produce a return',()=>{
 const prefix=dt+'T21:00:00.'
 const first=slot(data,{eventTime:prefix+'000500Z',baselineTime:prefix+'000501Z'});assert.equal(first.price,102);assert.equal(first.percent,null)
 assert.equal(slot(data,{eventTime:prefix+'000500Z',baselineTime:prefix+'000500Z'}).percent,2)
 assert.equal(slot(data,{eventTime:prefix+'000500Z',baselineTime:prefix+'000499Z'}).percent,2)
})

test('independent #47 time-bucket semantics survive the new #50 chart and its volume view',()=>{
 const start='2026-12-17T14:31:00Z',end='2026-12-17T14:33:00Z'
 const earlier={time:'2026-12-17T14:30:00Z',volume:0,close:98}
 const original={timeStart:start,time:end,open:99,high:102,low:97,close:100,volume:5}
 const fixed={...original,close:101}
 const pick=chartSelection(original,'MU','1D','candles')
 const check=(xs,sel=pick,s='MU',r='1D',k='candles')=>checkedChartSelection(xs,sel,s,r,k)
 assert.equal(check([earlier,fixed]).bar,fixed)
 assert.equal(check([earlier]).bar,null)
 assert.equal(check([earlier,fixed],{...pick,unavailable:true}).bar,null)
 assert.equal(check([{...original,timeStart:'2026-12-17T14:32:00Z'}]).bar,null)
 assert.equal(check([original],pick,'NVDA').bar,null)
 assert.equal(check([original],pick,'MU','1W').bar,null)
 assert.equal(check([original],pick,'MU','1D','line').bar,null)
 const volume=chartSelection(earlier,'MU','1D','volume')
 assert.equal(check([earlier],volume,'MU','1D','volume').bar.volume,0)
})

test('the phase panel discloses the exact verification time and withholds a lagging active slot only',()=>{
 const snapshot={...data,symbol:'AA',sessionQuotesAt:dt+'T21:16:00.000101Z',source:'alpaca',feed:'iex',currency:'USD',
   venueCode:'V',price:103,session:'post',tradingDate:dt,eventTime:dt+'T21:16:00.000100Z'}
 const old=sessionPanel(snapshot)
 assert.equal(old.checkedAt,snapshot.sessionQuotesAt)
 assert.equal(old.slots[2].price,null)
 assert.match(old.slots[2].status,/较新成交.*等待/)
 assert.match(old.slots[0].status,/未记录/)
 const updated={...snapshot,sessionQuotes:{...snapshot.sessionQuotes,post:{...obs,eventTime:snapshot.eventTime,price:103,change:3,changePercent:3}}}
 assert.equal(sessionPanel(updated).slots[2].price,103)
 const shifted={...snapshot,tradingDate:'2025-11-27',eventTime:'2025-11-27T15:29:00Z',session:'regular'}
 assert(sessionPanel(shifted).newDay)
 assert(sessionPanel(shifted).slots.every(o=>o.price===null&&o.status.includes('新交易日')))
 const unrelated={...snapshot,venueCode:'wrong'}
 assert.equal(sessionPanel(unrelated).slots[2].price,102)
})

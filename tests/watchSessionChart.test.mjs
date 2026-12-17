import assert from 'node:assert/strict'
import test from 'node:test'
import {sessionPanel} from '../ui/watchSessionModel.js'
import {compactBars,lineBasis,completeOHLC,quoteChartBaseline} from '../ui/watchChartModel.js'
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

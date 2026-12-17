import test from 'node:test'
import assert from 'node:assert/strict'
import {utcKey,recordHistory,historyDays,guardedHistory} from '../ui/watchHistoryControl.js'
import {mergeIntraday} from '../ui/watchlist.js'
const d='2025-11-26',d2='2025-11-25',at=d+'T17:15:00.000101Z'
const event={type:'history-invalidate',symbol:'AA',source:'alpaca',feed:'iex',sessionFilter:'regular',affectedTradingDate:d,historyIntegrityAt:at}
const h={symbol:'AA',range:'1D',source:'alpaca',feed:'iex',timeframe:'1Min',tradingDate:d,requestedStart:d+'T14:30:00Z',requestedEnd:d+'T17:15:00Z',fetchedThrough:d+'T17:15:00Z',asOf:d+'T17:14:59Z',coverageStatus:'provider',historyIntegrityPending:false,isPartial:false}
const bar=(date,n,min='15:30')=>({time:date+'T'+min+':00Z',close:n,open:n,high:n,low:n,volume:55})
const byDay={[d]:utcKey(at)}
test('scope and microsecond order: independent ticker, feed and range; outside current NY window is inert',()=>{
 const all=recordHistory({},event,new Set(['AA']));assert.deepEqual(all.AA,byDay)
 for(const mod of [{symbol:'BB'},{feed:'sip'},{source:'other'},{sessionFilter:'extended'},{affectedTradingDate:'2025-02-31'},{historyIntegrityAt:'x'}])assert.equal(recordHistory(all,{...event,...mod},new Set(['AA'])),all)
 assert.equal(recordHistory(all,{...event,historyIntegrityAt:d+'T17:15:00.000100Z'},new Set(['AA'])),all)
 assert.deepEqual(historyDays({...h,tradingDate:d2},byDay),[]);assert.deepEqual(historyDays({...h,feed:'sip'},byDay),[])
})
test('multi-day pending hides only affected daily/weekly/monthly buckets; no new quote substituted',()=>{
 const raw=[bar(d2,88),bar(d,99)]
 const weekly={...h,range:'1W',timeframe:'5Min',requestedStart:d2+'T14:30:00Z',bars:raw}
 assert.deepEqual(guardedHistory(weekly,byDay).bars,[raw[0]])
 const days=['2025-11-10','2025-11-24','2025-12-01']
 const wide={...h,range:'5Y',timeframe:'1Week',requestedStart:'2025-11-01T14:30:00Z',requestedEnd:'2025-12-04T21:00:00Z',bars:days.map((x,i)=>bar(x,i+1))}
 assert.deepEqual(guardedHistory(wide,byDay).bars.map(b=>b.close),[1,3])
 const unchanged={...h,bars:raw};assert.equal(guardedHistory(unchanged,{}),unchanged)
})
test('hold until coverage/asOf exceed event; reconciled close99 beats old streamed100, new ordinary intraday still moves',()=>{
 const b=bar(d,99),live={symbol:'AA',source:'alpaca',feed:'iex',session:'regular',tradingDate:d,bar:{...b,close:100}}
 const src={...h,bars:[b]}
 assert.equal(mergeIntraday(src,[live],null)[0].close,100)
 assert.equal(mergeIntraday({...src,postCloseReconciled:true},[live],null)[0].close,99)
 assert.deepEqual(mergeIntraday(guardedHistory(src,byDay),[live],null),[])
 const ready={...src,historyAffectedTradingDates:[d],historyIntegrityAt:at,asOf:d+'T17:15:00.000102Z'}
 for(const bad of [{asOf:at},{historyIntegrityAt:d+'T17:15:00.000100Z'},{historyAffectedTradingDates:[]},{fetchedThrough:d+'T15:31:00Z'},{isPartial:true},{historyIntegrityPending:true}])assert(guardedHistory({...ready,...bad},byDay).historyIntegrityPending)
 const confirmed=guardedHistory(ready,byDay);assert.equal(mergeIntraday(confirmed,[live],null)[0].close,99)
 const later={...live,bar:bar(d,102,'17:16')};assert.equal(mergeIntraday(confirmed,[live,later],null).at(-1).close,102)
})

test('unknown original minute keeps only the pending day/overlapping bucket masked, not effectively cleared by a last-bar change',()=>{
 const day1='2025-11-24',day2='2025-11-25',day3='2025-11-26',at=day3+'T17:15:00.000101Z'
 const v={...h,range:'1W',timeframe:'5Min',requestedStart:day1+'T14:30:00Z',bars:[bar(day1,78),bar(day2,79),bar(day3,85)],
   historyAffectedTradingDates:[day1,day2],historyPendingTradingDates:[day2],historyIntegrityAt:at,asOf:day3+'T17:16:00Z',historyIntegrityPending:true,isPartial:true,refreshError:'history_original_minute_unverified'}
 const marks={[day1]:at,[day2]:at}
 assert.deepEqual(guardedHistory(v,marks).bars.map(b=>b.close),[78,85])
 assert.deepEqual(guardedHistory({...v,bars:[bar(day1,79),bar(day2,999),bar(day3,102)]},marks).bars.map(b=>b.close),[79,102])
 const afterDeadline={...v,asOf:day3+'T17:14:00Z'};assert.deepEqual(guardedHistory(afterDeadline,marks).bars.map(b=>b.close),[85])
})

test('calendar failure is not a new cancellation: only the verified complete original 1D cached window survives',()=>{
 const a=d+'T21:02:00.000100Z'
 const src={...h,sessionFilter:'regular',coverageStatus:'stale_calendar',refreshError:'calendar_failed',isCached:true,isPartial:true,postCloseReconciled:true,
   requestedStart:d+'T14:30:00.000000Z',requestedEnd:d+'T21:00:00.000001Z',fetchedThrough:d+'T21:00:00.000001Z',
   historyIntegrityPending:false,historyAffectedTradingDates:[d],historyPendingTradingDates:[],historyIntegrityAt:a,asOf:d+'T21:04:00.000200Z',bars:[bar(d,99)]}
 const signals={[d]:a},out=guardedHistory(src,signals);assert(!out.historyIntegrityPending);assert.equal(out.bars[0].close,99)
 assert(!mergeIntraday(out,[{source:'alpaca',feed:'iex',session:'regular',tradingDate:'2025-11-28',bar:bar('2025-11-28',121)}],null).some(b=>b.close===121))
 for(const mod of [{asOf:a},{fetchedThrough:d+'T21:00:00.000000Z'},{historyPendingTradingDates:[d]},{isCached:false},{postCloseReconciled:false},{refreshError:'provider_down'}])assert.equal(guardedHistory({...src,...mod},signals).bars.length,0)
 assert.equal(guardedHistory(src,{[d]:d+'T21:06:00.000250Z'}).bars.length,0)
 const wrong=guardedHistory({...src,tradingDate:'2025-11-28'},signals);assert(wrong.displayUnverifiedCalendarWindow);assert.deepEqual(wrong.bars,[])
})

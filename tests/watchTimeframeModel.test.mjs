import test from 'node:test'
import assert from 'node:assert/strict'
import {buildWatchTimeframe,watchTimeframeLookbacks} from '../ui/watchTimeframeModel.js'

const winter='2026-12-17',winterOpen=winter+'T14:30:00Z',winterClose=winter+'T21:00:00Z'
const rawTime=t=>new Date(t).toISOString()
const match=(t,minutes=0)=>new Date(Date.parse(t)+minutes*60_000).toISOString().replace('.000Z','.000000Z')
const mkBars=(start,count,step=1)=>Array.from({length:count},(_,i)=>({
  time:match(start,i*step),open:100+i,high:103+i,low:98+i,close:101+i,volume:i
}))
const dateWindow=(tradingDate,opensAt,closesAt)=>({tradingDate,opensAt,closesAt})
const calendar=(...sessions)=>({timeZone:'America/New_York',sessions})
function base1D(extra={}){
  return {symbol:'TSLA',source:'alpaca',feed:'iex',adjustment:'raw',range:'1D',timeframe:'1Min',sessionFilter:'regular',
    requestedStart:winterOpen,requestedEnd:winterClose,asOf:match(winterClose,21),fetchedThrough:winterClose,
    regularCalendar:calendar(dateWindow(winter,winterOpen,winterClose)),tradingDate:winter,bars:mkBars(winterOpen,390),coverageStatus:'provider',isPartial:false,refreshError:null,
    historyIntegrityPending:false,historyAffectedTradingDates:[],historyPendingTradingDates:[],postCloseReconciled:true,...extra}
}
const run=(option,history=base1D(),range=history.range,symbol='TSLA')=>{
  if(history.sessionFilter==='regular'&&!Object.hasOwn(history,'regularBarEvidence')){
    const through=Math.min(...[history.requestedEnd,history.fetchedThrough,history.asOf].map(Date.parse))
    history={...history,regularBarEvidence:{asOf:history.asOf,conflictingTimes:[],
      verifiedTimes:history.bars.filter(b=>!b.provisional&&Date.parse(b.time)<through).map(b=>b.time)}}
  }
  return buildWatchTimeframe({option,history,range,symbol})
}
const eqHLC=b=>['open','high','low','close','volume'].map(k=>b[k])
const fmt={weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'America/New_York'}
const ny=new Intl.DateTimeFormat('en-US',fmt)

test('lookback is independent: only truthful source/interval pairs are offered',()=>{
  for(const o of ['intraday','5Min','15Min','1Hour','4Hour'])assert.deepEqual(watchTimeframeLookbacks(o),['1D','1W'])
  assert.deepEqual(watchTimeframeLookbacks('1Day'),['1M','3M','6M','YTD','1Y'])
  assert.deepEqual(watchTimeframeLookbacks('1Week'),['5Y'])
  assert.deepEqual(watchTimeframeLookbacks('1Month'),['ALL'])
  for(const o of ['1Min','5sec','toString'])assert.equal(run(o).reason,'unsupported_interval')
  assert.equal(run('1Day').reason,'lookback_not_supported')
  assert.equal(run('15Min',base1D({range:'3M'})).reason,'lookback_not_supported')
  assert.equal(run('1Hour',base1D({timeframe:'5Min'})).reason,'source_contract_mismatch')
  assert.equal(run('1Hour',base1D(),'1D','NVDA').reason,'source_contract_mismatch')
})

test('regular 15m starts at 09:30 NY; exact open/high/low/close/shares, not last quote',()=>{
  const h=base1D({quote:{price:111111},live:[{time:winterOpen,close:8888}],sparse:false})
  const r=run('15Min',h)
  assert.equal(r.status,'available');assert.equal(r.rows.length,26)
  assert.equal(r.intervalLabel,'15分钟');assert.equal(r.timeframe,'15Min');assert.equal(r.baseTimeframe,'1Min')
  assert.equal(r.source,'alpaca');assert.equal(r.feed,'iex');assert.equal(r.adjustment,'raw')
  assert.deepEqual(eqHLC(r.rows[0]),[100,117,98,115,105])
  assert.equal(r.rows[0].time,match(winterOpen));assert.equal(r.rows[0].endTime,match(winterOpen,15))
  assert.equal(r.rows[0].firstSourceTime,match(winterOpen));assert.equal(r.rows[0].lastSourceTime,match(winterOpen,14))
  assert.deepEqual(eqHLC(r.rows[1]),[115,132,113,130,330])
  assert.equal(ny.format(Date.parse(r.rows[0].time)),'Thu 09:30')
  assert.ok(r.rows.every(b=>b.intervalEnded&&b.averageEligible&&b.baseSlotsObserved===15))
  assert.deepEqual(r.sessions,[{tradingDate:winter,opensAt:match(winterOpen),closesAt:match(winterClose),
    withheldAfterCorrection:false,baseSlotsElapsed:390,baseSlotsObserved:390,slotsMissing:false}])
})

test('hour and 4-hour from the same observations agree, including the short close tail',()=>{
  const hr=run('1Hour').rows,four=run('4Hour').rows
  assert.deepEqual(hr.map(x=>x.time),[0,60,120,180,240,300,360].map(i=>match(winterOpen,i)))
  assert.deepEqual(four.map(x=>x.time),[0,240].map(i=>match(winterOpen,i)))
  assert.deepEqual(four.map(x=>x.volume),[239*240/2,389*390/2-239*240/2])
  assert.equal(hr[0].time,match(winterOpen));assert.equal(hr.at(-1).endTime,match(winterClose))
  assert.equal(four.at(-1).endTime,match(winterClose))
  for(const r of [hr.at(-1),four.at(-1)]){
    assert.equal(r.shortSessionTail,true);assert.equal(r.averageEligible,false);assert.equal(r.slotsMissing,false)
  }
  const combine=a=>[a[0].open,Math.max(...a.map(x=>x.high)),Math.min(...a.map(x=>x.low)),a.at(-1).close,a.reduce((v,x)=>v+x.volume,0)]
  assert.deepEqual(eqHLC(four[0]),combine(hr.slice(0,4)))
  assert.deepEqual(eqHLC(four[1]),combine(hr.slice(4)))
  assert.equal(four[0].averageEligible,true)
})

test('an early verified close is not the usual close, nor an incomplete print or eligible extra 4h sample',()=>{
  const d='2026-11-27',op=d+'T14:30:00Z',cl=d+'T18:00:00Z'
  const h=base1D({tradingDate:d,requestedStart:op,requestedEnd:cl,fetchedThrough:cl,asOf:match(cl,21),bars:mkBars(op,210),
    regularCalendar:calendar(dateWindow(d,op,cl))})
  const [tail]=run('4Hour',h).rows
  assert.equal(tail.endTime,match(cl));assert.equal(tail.nominalEndTime,match(op,240))
  assert.equal(ny.format(Date.parse(tail.endTime)),'Fri 13:00')
  assert.equal(tail.baseSlotsObserved,210);assert.equal(tail.baseSlotsExpected,210)
  assert.equal(tail.intervalEnded,true);assert.equal(tail.inProgress,false)
  assert.equal(tail.shortSessionTail,true);assert.equal(tail.averageEligible,false)
  assert.ok(run('15Min',h).rows.every(b=>b.averageEligible))
  assert.equal(run('1Hour',h).rows.at(-1).baseSlotsExpected,30)
})

test('missing or null verified calendar cannot turn either a cutoff or reconciled bounds into new timeframes',()=>{
  const cutoff=match(winterOpen,210)
  const h=base1D({requestedEnd:cutoff,fetchedThrough:cutoff,asOf:match(cutoff,22),bars:mkBars(winterOpen,210),postCloseReconciled:false})
  delete h.regularCalendar
  assert.equal(run('4Hour',h).reason,'regular_calendar_unverified')
  const closed=base1D({regularCalendar:null})
  assert.equal(run('15Min',closed).reason,'regular_calendar_unverified')
  assert.equal(run('intraday',closed).reason,'regular_calendar_unverified')
})

test('intraday input maturity, elapsed group boundaries and current unfinished tail are independent',()=>{
  const now=winter+'T14:46:43.123456Z'
  const h=base1D({postCloseReconciled:false,requestedEnd:now,fetchedThrough:now,asOf:now,bars:mkBars(winterOpen,17)})
  const q=run('15Min',h)
  assert.equal(q.rows.length,2);assert.equal(q.droppedUnelapsed,1)
  assert.equal(q.rows[0].intervalEnded,true);assert.equal(q.rows[0].averageEligible,false)
  assert.equal(q.rows[1].slotsMissing,false);assert.equal(q.rows[1].baseSlotsElapsed,1)
  assert.equal(q.rows[1].baseSlotsObserved,1);assert.equal(q.rows[1].inProgress,true)
  assert.deepEqual(eqHLC(q.rows[1]),[115,118,113,116,15])
  assert.equal(q.rows[1].coverageLag,false);assert.equal(q.rows[1].shortSessionTail,false)
  assert.equal(q.rows[1].endTime,match(winterOpen,30))
})

test('cache window lag and microsecond cutoffs never promote an unfinished source slot',()=>{
  const requested=match(winterOpen,90),fetched=match(winterOpen,16)
  const asOf=winter+'T14:45:59.999999Z'
  const h=base1D({requestedEnd:requested,fetchedThrough:fetched,asOf,bars:mkBars(winterOpen,16),
    coverageStatus:'cached',postCloseReconciled:false,regularCalendar:calendar(dateWindow(winter,winterOpen,winterClose))})
  const q=run('1Hour',h)
  assert.equal(q.rows.length,1);assert.equal(q.droppedUnelapsed,1)
  assert.equal(q.rows[0].baseSlotsElapsed,15);assert.equal(q.rows[0].coverageLag,true)
  assert.equal(q.rows[0].inProgress,false);assert.equal(q.rows[0].intervalEnded,false)
  assert.equal(q.rows[0].averageEligible,false)
  assert.deepEqual(eqHLC(q.rows[0]),[100,117,98,115,105])
})

test('gaps, including an entirely absent chunk, and untrusted provisional bars do not fill or count',()=>{
  const h=base1D()
  h.bars=h.bars.filter((_,i)=>i!==0&&(i<15||i>=30))
  h.bars[3]={time:h.bars[3].time,close:1000000,provisional:true,volume:null}
  const q=run('15Min',h)
  assert.equal(q.droppedProvisional,1);assert.equal(q.rows.length,25)
  assert.equal(q.rows[0].baseSlotsObserved,13);assert.equal(q.rows[0].slotsMissing,true)
  assert.equal(q.rows[0].averageEligible,false);assert.equal(q.rows[0].open,101)
  assert.equal(q.rows[0].volume,101);assert.equal(q.rows[0].high,117)
  assert.equal(q.rows[1].time,match(winterOpen,30))
  assert.equal(q.sessions[0].slotsMissing,true);assert.equal(q.sessions[0].baseSlotsObserved,373)
  assert.equal(q.rows[1].averageEligible,true)
})

test('empty observations stay empty and true zero volume of a present source slot stays zero',()=>{
  const r=run('intraday',base1D({bars:[mkBars(winterOpen,1)[0]]}))
  assert.equal(r.chartKind,'line');assert.equal(r.timeframe,'1Min');assert.equal(r.rows[0].volume,0)
  assert.equal(r.rows[0].origin,'regular_source_point')
  const empty=run('1Hour',base1D({bars:[]}))
  assert.equal(empty.status,'empty');assert.equal(empty.reason,'no_elapsed_regular_observations')
  assert.deepEqual(empty.rows,[]);assert.equal(empty.sessions[0].slotsMissing,true)
})

test('1W needs explicit per-day regular calendar: equal weekly window coverage does not prove an early close',()=>{
  const d='2026-11-30',op=d+'T14:30:00Z',cl=d+'T21:00:00Z'
  const early='2026-11-27',eo=early+'T14:30:00Z',ec=early+'T18:00:00Z'
  const h=base1D({range:'1W',timeframe:'5Min',tradingDate:d,requestedStart:'2026-11-24T05:00:00Z',
    requestedEnd:cl,fetchedThrough:cl,asOf:match(cl,21),postCloseReconciled:false,sparse:false,
    bars:[...mkBars(eo,42,5),...mkBars(op,78,5)]})
  delete h.regularCalendar
  assert.equal(run('4Hour',h).reason,'regular_calendar_unverified')
  assert.equal(run('intraday',h).reason,'regular_calendar_unverified')
  assert.equal(run('15Min',{...h,regularCalendar:null}).reason,'regular_calendar_unverified')
  assert.equal(run('15Min',{...h,requestedStart:'2026-11-24T04:00:00Z',
    regularCalendar:calendar(dateWindow(early,eo,ec),dateWindow(d,op,cl))}).reason,'regular_calendar_unverified')
  const x=run('4Hour',{...h,regularCalendar:calendar(
    dateWindow('2026-11-24','2026-11-24T14:30:00Z','2026-11-24T21:00:00Z'),
    dateWindow('2026-11-25','2026-11-25T14:30:00Z','2026-11-25T21:00:00Z'),
    // Thanksgiving Thursday is absent from the synthetic provider calendar.
    dateWindow(early,eo,ec),dateWindow(d,op,cl)
  )})
  assert.equal(x.rows.length,3);assert.equal(x.sessions.length,4);assert.equal(x.sessions[0].slotsMissing,true)
  assert.equal(x.rows[0].time,match(eo));assert.equal(x.rows[0].endTime,match(ec))
  assert.equal(x.rows[0].baseSlotsExpected,42);assert.equal(x.rows[0].shortSessionTail,true)
  assert.equal(x.rows[1].time,match(op));assert.equal(x.rows[1].shortSessionTail,false)
  assert.ok(x.rows.every(b=>!b.averageEligible))
})

test('1W periods attach to each NY DST opening and do not bridge weekend or session boundaries',()=>{
  const f='2026-03-06',fo=f+'T14:30:00Z',fc=f+'T21:00:00Z'
  const m='2026-03-09',mo=m+'T13:30:00Z',mc=m+'T20:00:00Z'
  const h=base1D({range:'1W',timeframe:'5Min',tradingDate:m,requestedStart:'2026-03-03T05:00:00Z',
    requestedEnd:mc,fetchedThrough:mc,asOf:match(mc,25),postCloseReconciled:false,
    bars:[...mkBars(fo,12,5),...mkBars(mo,12,5)],regularCalendar:calendar(dateWindow(f,fo,fc),dateWindow(m,mo,mc))})
  const q=run('1Hour',h)
  assert.equal(q.rows.length,2);assert.equal(q.baseTimeframe,'5Min')
  assert.deepEqual(q.rows.map(b=>b.time),[match(fo),match(mo)])
  assert.deepEqual(q.rows.map(b=>ny.format(Date.parse(b.time))),['Fri 09:30','Mon 09:30'])
  assert.deepEqual(q.rows.map(({volume})=>volume),[66,66])
  assert.deepEqual(q.rows.map(({open,close})=>[open,close]),[[100,112],[100,112]])
  assert.ok(q.sessions.every(x=>x.slotsMissing)) // volume/returns not inferred after our sparse morning
  const direct=run('5Min',h)
  assert.equal(direct.rows.length,24);assert.equal(direct.rows[1].time,match(fo,5))
  const line=run('intraday',h)
  assert.equal(line.chartKind,'line');assert.equal(line.timeframe,'5Min');assert.equal(line.intervalLabel,'5分钟')
})

test('a source-specific verified non-09:30 opening anchors the output instead of a round wall clock',()=>{
  const open=winter+'T14:35:00Z',h=base1D({requestedStart:open,bars:mkBars(open,385),
    regularCalendar:calendar(dateWindow(winter,open,winterClose))})
  const result=run('1Hour',h)
  assert.equal(result.rows[0].time,match(open));assert.equal(result.rows[1].time,match(open,60))
  assert.equal(result.rows.at(-1).baseSlotsExpected,25);assert.equal(result.rows.at(-1).shortSessionTail,true)
})

test('negative history, duplicate base, non-aligned or malformed source rows fail without emitting fabricated candles',()=>{
  for(const old of [{coverageStatus:'stale_calendar'},{coverageStatus:'cached_on_error'},
    {coverageStatus:'withheld'},{displayUnverifiedCalendarWindow:true},{isPartial:true},{refreshError:'unknown'}]){
    assert.equal(run('1Hour',base1D(old)).reason,'history_not_current')
  }
  for(const old of [{sessionFilter:'provider_bar'},{adjustment:'split'},{feed:'sip'},{source:'finnhub'}]){
    assert.equal(run('1Hour',base1D(old)).reason,'source_contract_mismatch')
  }
  for(const old of [{historyIntegrityPending:true},{historyIntegrityPending:null},{displayMaskedDays:[winter]},
    {historyAffectedTradingDates:['2026-02-30']},{historyPendingTradingDates:[winter]}]){
    assert.equal(run('1Hour',base1D(old)).reason,'history_integrity_unknown')
  }
  assert.equal(run('1Hour',base1D({asOf:'n/a'})).reason,'history_window_unverified')
  assert.equal(run('1Hour',base1D({regularCalendar:calendar(dateWindow(winter,winterOpen,match(winterClose,-5)))})).reason,'regular_calendar_unverified')
  const one=mkBars(winterOpen,1)[0]
  for(const bars of [[one,{...one,time:rawTime(Date.parse(one.time))}],
    [{...one,time:match(winterOpen,1)},one],[{...one,volume:1.1}],[{...one,high:10}],
    [{...one,time:winter+'T21:00:00Z'}],[{...one,time:winter+'T14:29:00Z'}]]){
    assert.equal(run('1Hour',base1D({bars})).reason,'invalid_source_rows')
  }
  assert.equal(run('1Hour',base1D({bars:[{...one,time:winter+'T14:30:00.000001Z'}]})).reason,'invalid_regular_source_slot')
  assert.equal(run('15Min',base1D({bars:[{...one,volume:Number.MAX_SAFE_INTEGER},{...one,time:match(winterOpen,1),volume:1}]})).reason,'volume_overflow')
})

test('an affected row can never enrich aggregate price or volume even when correction reports no longer pending',()=>{
  const q=run('4Hour',base1D({historyAffectedTradingDates:[winter]}))
  assert.equal(q.status,'empty');assert.equal(q.droppedAffected,390)
  assert.equal(q.sessions[0].withheldAfterCorrection,true);assert.equal(q.sessions[0].baseSlotsElapsed,null)
})

test('daily/weekly/monthly picks actual provider bars only; no conversion from window range or fake current proof',()=>{
  for(const [option,range] of [['1Day','3M'],['1Week','5Y'],['1Month','ALL']]){
    const t=winter+'T05:00:00Z',b=mkBars(t,1)[0]
    const h=base1D({requestedStart:t,requestedEnd:'2026-12-19T05:00:00Z',fetchedThrough:'2026-12-19T05:00:00Z',
      asOf:'2026-12-19T05:01:00Z',range,timeframe:option,sessionFilter:'provider_bar',postCloseReconciled:false,
      bars:[b],sparse:false})
    const q=run(option,h)
    assert.equal(q.status,'available');assert.equal(q.chartKind,'candles');assert.equal(q.baseTimeframe,option)
    assert.equal(q.rows[0].origin,'provider_bar');assert.equal(q.rows[0].averageEligible,false)
    assert.equal(q.rows[0].providerObservation,'raw_without_per_row_end_proof')
    assert.equal(q.rows[0].time,b.time);assert.deepEqual(eqHLC(q.rows[0]),eqHLC(b))
    assert.equal(run(option,{...h,timeframe:'1Min'}).reason,'source_contract_mismatch')
  }
})

test('a 5-minute input crossing a verified unusual close is excluded, never prorated or partly regularized',()=>{
  const d='2026-11-27',op=d+'T14:30:00Z',cl=d+'T18:02:00Z'
  const rows=mkBars(op,43,5)
  rows[42]={...rows[42],high:100000,close:100000,volume:1000000}
  const h=base1D({range:'1W',timeframe:'5Min',tradingDate:d,requestedStart:'2026-11-21T05:00:00Z',
    requestedEnd:cl,fetchedThrough:cl,asOf:match(cl,25),postCloseReconciled:false,
    bars:rows,regularCalendar:calendar(dateWindow(d,op,cl))})
  const x=run('4Hour',h)
  assert.equal(x.droppedCloseOverlap,1)
  assert.equal(x.rows.length,1)
  const [b]=x.rows
  assert.equal(b.endTime,match(cl));assert.equal(b.baseSlotsObserved,42)
  assert.equal(b.unusableCloseFraction,true);assert.equal(b.shortSessionTail,true)
  assert.equal(b.sourceRowsReconciled,false);assert.equal(b.averageEligible,false)
  assert.deepEqual(eqHLC(b),[100,144,98,142,861])
})

test('a different lookback cannot extend this provider window, even with purported post-day proof',()=>{
  const b=t=>mkBars(t,1)[0]
  const t=(d,h='05:00:00')=>'2026-12-'+d+'T'+h+'Z'
  const a=b(t('15')),outside=b(t('17'))
  const h=base1D({range:'3M',timeframe:'1Day',sessionFilter:'provider_bar',coverageStatus:'cached',
    requestedStart:t('14'),requestedEnd:t('18','20:00:00'),fetchedThrough:t('16','20:00:00'),
    asOf:t('16','20:01:00'),bars:[a,outside],
    dailyObservedAfterNyDay:{[a.time]:t('16'),[outside.time]:t('18')}})
  const result=run('1Day',h)
  assert.deepEqual(result.rows.map(x=>x.time),[a.time])
  assert.equal(result.rows[0].providerObservation,'observed_after_ny_day')
  assert.equal(result.rows[0].averageEligible,false);assert.equal(result.droppedBeyondCoverage,1)
  assert.equal(run('1Day',{...h,bars:[outside]}).reason,'no_source_rows_within_coverage')
  const unproven=run('1Day',{...h,dailyObservedAfterNyDay:{[a.time]:t('17')}})
  assert.equal(unproven.rows[0].providerObservation,'raw_without_per_row_end_proof')
})

test('provider daily range closes on the next NY date, including 23/25h DST and submillisecond edges',()=>{
  for(const [date,next] of [['2026-03-08T05:00:00Z','2026-03-09T04:00:00Z'],['2026-11-01T04:00:00Z','2026-11-02T05:00:00Z']]){
    const old=mkBars(date,1)[0],late=mkBars(next,1)[0]
    const t=(Date.parse(next)-1000)
    const justBefore=new Date(t).toISOString().replace('.000Z','.999999Z')
    const h=base1D({range:'3M',timeframe:'1Day',sessionFilter:'provider_bar',
      requestedStart:date,requestedEnd:match(next,60),fetchedThrough:match(next,60),asOf:justBefore,bars:[old,late]})
    const unfinished=run('1Day',h)
    assert.equal(unfinished.status,'empty');assert.equal(unfinished.droppedUnelapsedDay,1)
    const complete=run('1Day',{...h,asOf:next})
    assert.deepEqual(complete.rows.map(x=>x.time),[old.time]);assert.equal(complete.droppedBeyondCoverage,1)
    assert.equal(complete.rows[0].providerObservation,'raw_without_per_row_end_proof')
  }
})

test('weekly and monthly provider bars obey the strict through boundary, without implying whole-period finality',()=>{
  const t='2026-12-01T05:00:00Z',next=match(t,60*24*7),exact=match(next)
  for(const [option,range] of [['1Week','5Y'],['1Month','ALL']]){
    const first=mkBars(t,1)[0],atCoverageCut=mkBars(exact,1)[0]
    const h=base1D({range,timeframe:option,sessionFilter:'provider_bar',requestedStart:t,
      requestedEnd:match(next,60),fetchedThrough:exact,asOf:match(next,60),bars:[first,atCoverageCut]})
    const q=run(option,h)
    assert.equal(q.droppedBeyondCoverage,1);assert.deepEqual(q.rows.map(x=>x.time),[first.time])
    assert.equal(q.rows[0].providerObservation,'raw_without_per_row_end_proof')
    assert.equal(q.rows[0].averageEligible,false)
  }
})

test('readonly old caches and invalid evidence cannot masquerade as an independently verified read',()=>{
  const h=base1D()
  const unproven=buildWatchTimeframe({symbol:h.symbol,range:h.range,option:'15Min',history:h})
  assert.equal(unproven.reason,'regular_source_rows_unverified')
  assert.deepEqual(unproven.rows,[])
  const a=h.bars[0].time,b=h.bars[1].time
  for(const proof of [{asOf:match(h.asOf,-1),verifiedTimes:[a],conflictingTimes:[]},
    {asOf:h.asOf,verifiedTimes:[a,a],conflictingTimes:[]},
    {asOf:h.asOf,verifiedTimes:[b,a],conflictingTimes:[]},
    {asOf:h.asOf,verifiedTimes:[a],conflictingTimes:[a]},
    {asOf:h.asOf,verifiedTimes:[h.requestedEnd],conflictingTimes:[]}]) {
    const q=run('15Min',{...h,regularBarEvidence:proof})
    assert.equal(q.reason,'regular_source_rows_unverified')
    assert.deepEqual(q.rows,[])
  }
})

test('conflicting or unexplained present observations withhold their containing 15m block, not just one base slot',()=>{
  const h=base1D(),conflict=h.bars[7].time,unknown=h.bars[22].time
  h.bars[7]={...h.bars[7],high:5000,volume:100000}
  const withProof={...h,regularBarEvidence:{asOf:h.asOf,conflictingTimes:[conflict],
    verifiedTimes:h.bars.filter(b=>b.time!==conflict&&b.time!==unknown).map(b=>b.time)}}
  const q=run('15Min',withProof)
  assert.equal(q.status,'available');assert.equal(q.droppedConflicting,1);assert.equal(q.droppedUnverified,1)
  assert.deepEqual(q.withheldBuckets,[match(winterOpen),match(winterOpen,15)])
  assert.equal(q.rows[0].time,match(winterOpen,30))
  assert.deepEqual(eqHLC(q.rows[0]),[130,147,128,145,555])
  assert.equal(q.rows[0].averageEligible,true)
  const firstOnly=run('15Min',{...withProof,bars:h.bars.slice(0,15),regularBarEvidence:{asOf:h.asOf,
    conflictingTimes:[conflict],verifiedTimes:h.bars.slice(0,15).filter(b=>b.time!==conflict).map(b=>b.time)}})
  assert.equal(firstOnly.status,'empty');assert.equal(firstOnly.reason,'regular_source_conflict')
  assert.deepEqual(firstOnly.rows,[])
})

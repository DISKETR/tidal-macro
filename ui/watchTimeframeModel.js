import {utcKey} from './watchHistoryControl.js'

const MINUTE=60_000
const DAILY_LOOKBACKS=['1M','3M','6M','YTD','1Y']
const INTRADAY_LOOKBACKS=['1D','1W']
const BASE_STEPS={'1D':1,'1W':5}
const MINUTES={'5Min':5,'15Min':15,'1Hour':60,'4Hour':240}
const TRADE_FIELDS=['open','high','low','close']
const allowedStatus=new Set(['provider','cached'])
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const dayOK=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!!utcKey(d+'T00:00:00Z')
const nyDay=t=>ny.format(t)
const nyClock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const offsetDay=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86_400_000).toISOString().slice(0,10)
const at=t=>new Date(t).toISOString().replace('.000Z','.000000Z')
const asMinute=key=>key?.endsWith(':00.000000Z')?Date.parse(key):null
const validPrice=v=>typeof v==='number'&&Number.isFinite(v)&&v>0
const validShares=v=>Number.isSafeInteger(v)&&v>=0
const validBar=b=>TRADE_FIELDS.every(k=>validPrice(b?.[k]))&&
  b.low<=Math.min(b.open,b.close)&&Math.max(b.open,b.close)<=b.high&&validShares(b.volume)
const optionalDateList=x=>Array.isArray(x)&&x.every(dayOK)
const providerFrame=option=>['1Day','1Week','1Month'].includes(option)?option:null

/** A server request selects a lookback. It is not a chart interval. No fetching here. */
export function watchTimeframeLookbacks(option){
  if(option==='intraday'||Object.hasOwn(MINUTES,option))return [...INTRADAY_LOOKBACKS]
  if(option==='1Day')return [...DAILY_LOOKBACKS]
  if(option==='1Week')return ['5Y']
  if(option==='1Month')return ['ALL']
  return []
}

const intervalName=tf=>({'1Min':'1分钟','5Min':'5分钟','15Min':'15分钟','1Hour':'1小时','4Hour':'4小时',
  '1Day':'日K','1Week':'周K','1Month':'月K'})[tf]??null

function currentBounds(h){
  const requestedStart=utcKey(h.requestedStart),requestedEnd=utcKey(h.requestedEnd)
  const fetchedThrough=utcKey(h.fetchedThrough),asOf=utcKey(h.asOf)
  if(!requestedStart||!requestedEnd||!fetchedThrough||!asOf||
     requestedEnd<=requestedStart||fetchedThrough<=requestedStart||fetchedThrough>requestedEnd||
     asOf<=requestedStart)return null
  return {requestedStart,requestedEnd,fetchedThrough,asOf,through:[requestedEnd,fetchedThrough,asOf].sort()[0]}
}

/**
 * Optional private API projection of the already-retrieved, current provider
 * calendar. It contains precisely the regular sessions intersecting this
 * history request, not every provider calendar entry, and never stale guesses.
 */
function sessionsFor(h,range,bounds){
  // Missing metadata could be an older collector or an intentionally
  // withheld/stale calendar. Neither can support the new timeframe choices.
  const cal=h.regularCalendar,plural=range==='1W'
  if(cal?.timeZone!=='America/New_York'||!Array.isArray(cal.sessions)||!cal.sessions.length||
     cal.sessions.length>(plural?7:1)||!dayOK(h.tradingDate))return null
  const requestStart=Date.parse(bounds.requestedStart),requestEnd=Date.parse(bounds.requestedEnd)
  if(nyDay(requestEnd)!==h.tradingDate||
     plural&&(nyDay(requestStart)!==offsetDay(h.tradingDate,-6)||
       nyClock.format(requestStart)!=='00:00:00'||asMinute(bounds.requestedStart)===null))return null
  const sessions=[]
  for(const s of cal.sessions){
    const day=s?.tradingDate,opensAt=utcKey(s?.opensAt),closesAt=utcKey(s?.closesAt)
    const open=asMinute(opensAt),close=asMinute(closesAt),last=sessions.at(-1)
    if(!dayOK(day)||open===null||close===null||open>=close||nyDay(open)!==day||nyDay(close)!==day||
       opensAt<bounds.requestedStart||opensAt>=bounds.requestedEnd||
       last&&(last.day>=day||last.close>open))return null
    sessions.push({day,opensAt,closesAt,open,close})
  }
  const first=sessions[0],last=sessions.at(-1)
  if(last.day!==h.tradingDate||bounds.requestedEnd>last.closesAt||
     !plural&&first.opensAt!==bounds.requestedStart||
     !plural&&h.postCloseReconciled===true&&bounds.requestedEnd!==last.closesAt)return null
  return sessions
}

function sourceRows(h,bounds){
  let previous=null
  const entries=[]
  for(const bar of h.bars){
    const stamp=utcKey(bar?.time)
    // Do not fix malformed time/order or pick a winner for a duplicate
    // smaller source bar; a made-up order could silently change O/C or volume.
    if(!stamp||previous!==null&&stamp<=previous||stamp<bounds.requestedStart||stamp>=bounds.requestedEnd)
      return null
    previous=stamp
    if(!bar.provisional&&!validBar(bar))return null
    entries.push({bar,stamp,ms:Date.parse(stamp)})
  }
  return entries
}

function fromProvider(result,entries,h,bounds){
  let droppedProvisional=0,droppedBeyondCoverage=0,droppedUnelapsedDay=0,droppedInvalidDailyTime=0
  const rows=[],proof=h.dailyObservedAfterNyDay
  const daily=result.timeframe==='1Day',throughDay=daily?nyDay(Date.parse(bounds.through)):null
  const affected=daily?new Set(h.historyAffectedTradingDates):null
  for(const {bar,stamp,ms} of entries){
    if(bar.provisional){droppedProvisional++;continue}
    // Different lookbacks can share persisted rows of the same source and
    // grain. An observed db row is not evidence of *this* reply's coverage.
    if(stamp>=bounds.through){droppedBeyondCoverage++;continue}
    let providerObservation='raw_without_per_row_end_proof'
    if(daily){
      const day=nyDay(ms)
      if(asMinute(stamp)===null||nyClock.format(ms)!=='00:00:00'){
        droppedInvalidDailyTime++;continue
      }
      // Provider day bars are NY wall dates, not rolling or fixed UTC 24h.
      // Do not show today's incomplete candle in the new derived view.
      if(day>=throughDay){droppedUnelapsedDay++;continue}
      const seen=proof&&typeof proof==='object'&&!Array.isArray(proof)&&Object.hasOwn(proof,bar.time)?utcKey(proof[bar.time]):null
      if(seen&&seen<=bounds.asOf&&nyDay(Date.parse(seen))>day&&!affected.has(day))
        providerObservation='observed_after_ny_day'
    }
    rows.push({time:bar.time,open:bar.open,high:bar.high,low:bar.low,close:bar.close,volume:bar.volume,
      origin:'provider_bar',timeframe:result.timeframe,sourceStamp:stamp,providerObservation,averageEligible:false})
  }
  return {...result,rows,status:rows.length?'available':'empty',
    reason:rows.length?null:'no_source_rows_within_coverage',droppedProvisional,droppedBeyondCoverage,
    droppedUnelapsedDay,droppedInvalidDailyTime}
}

const MAX_REGULAR_PROOF_ROWS=720
function regularReadEvidence(h,bounds,entries){
  const evidence=h.regularBarEvidence
  if(utcKey(evidence?.asOf)!==bounds.asOf||!Array.isArray(evidence?.verifiedTimes)||
     !Array.isArray(evidence?.conflictingTimes)||
     evidence.verifiedTimes.length+evidence.conflictingTimes.length>MAX_REGULAR_PROOF_ROWS)return null
  const known=new Set(entries.map(x=>x.stamp)),used=new Set()
  const read=values=>{
    const out=new Set();let last=null
    for(const v of values){
      const stamp=utcKey(v)
      if(!stamp||!known.has(stamp)||stamp>=bounds.through||last!==null&&stamp<=last||used.has(stamp))return null
      used.add(stamp);out.add(stamp);last=stamp
    }
    return out
  }
  const checked=read(evidence.verifiedTimes),conflicting=read(evidence.conflictingTimes)
  return checked&&conflicting?{checked,conflicting}:null
}

/** Exact regular-session bars only; a derived candle is never a quote or an estimate. */
export function buildWatchTimeframe({symbol,range,option,history:h}={}){
  const chartKind=option==='intraday'?'line':'candles'
  const baseMinutes=BASE_STEPS[range]??null
  const base=baseMinutes?baseMinutes+'Min':providerFrame(option)
  const timeframe=option==='intraday'?base:option
  const barsFor=watchTimeframeLookbacks(option)
  const result={symbol,range,option,timeframe:barsFor.length?timeframe:null,chartKind,
    intervalLabel:intervalName(timeframe),baseTimeframe:base,
    status:'unavailable',reason:null,rows:[]}
  const unavailable=reason=>({...result,reason})
  if(!barsFor.includes(range))return unavailable(barsFor.length?'lookback_not_supported':'unsupported_interval')
  const sessionFilter=baseMinutes?'regular':'provider_bar'
  if(h?.symbol!==symbol||h.range!==range||h.timeframe!==base||h.sessionFilter!==sessionFilter||
     h.source!=='alpaca'||h.feed!=='iex'||h.adjustment!=='raw'||!Array.isArray(h.bars))
    return unavailable('source_contract_mismatch')
  if(!allowedStatus.has(h.coverageStatus)||h.isPartial!==false||h.refreshError||
     h.displayUnverifiedCalendarWindow||h.displayMaskAll)return unavailable('history_not_current')
  if(h.historyIntegrityPending!==false||!optionalDateList(h.historyAffectedTradingDates)||
     !optionalDateList(h.historyPendingTradingDates)||h.historyPendingTradingDates.length||
     h.displayMaskedDays?.length)return unavailable('history_integrity_unknown')
  const bounds=currentBounds(h)
  if(!bounds)return unavailable('history_window_unverified')
  const entries=sourceRows(h,bounds)
  if(!entries)return unavailable('invalid_source_rows')
  const verified={...result,source:h.source,feed:h.feed,adjustment:h.adjustment,sessionFilter,
    requestedStart:bounds.requestedStart,requestedEnd:bounds.requestedEnd,fetchedThrough:bounds.fetchedThrough,asOf:bounds.asOf}
  if(!baseMinutes)return fromProvider(verified,entries,h,bounds)

  const sessions=sessionsFor(h,range,bounds)
  if(!sessions)return unavailable('regular_calendar_unverified')
  const evidence=regularReadEvidence(h,bounds,entries)
  if(!evidence)return unavailable('regular_source_rows_unverified')
  const affected=new Set(h.historyAffectedTradingDates)
  const byDay=new Map(sessions.map(s=>[s.day,s]))
  const stepMs=baseMinutes*MINUTE,grainMs=(option==='intraday'?baseMinutes:MINUTES[option])*MINUTE
  if(grainMs%stepMs!==0)return unavailable('incompatible_base_interval')
  let droppedProvisional=0,droppedUnelapsed=0,droppedAffected=0,droppedCloseOverlap=0,droppedUnverified=0,droppedConflicting=0
  const groups=new Map(),withheld=new Set(),usedByDay=new Map()
  for(const {bar,stamp,ms} of entries){
    const day=nyDay(ms),session=byDay.get(day)
    if(!session||asMinute(stamp)===null||ms<session.open||(ms-session.open)%stepMs!==0||
       ms>=session.close)return unavailable('invalid_regular_source_slot')
    // A provider base candle that straddles a confirmed close cannot be
    // divided; even if its start was regular, its remaining activity is not.
    if(ms+stepMs>session.close){droppedCloseOverlap++;continue}
    if(affected.has(day)){droppedAffected++;continue}
    if(bar.provisional){droppedProvisional++;continue}
    // Ignore a still-forming input bar. A partially formed *output* candle
    // may still show what the already elapsed source slots actually observed.
    if(at(ms+stepMs)>bounds.through){droppedUnelapsed++;continue}
    const start=session.open+Math.floor((ms-session.open)/grainMs)*grainMs
    if(!evidence.checked.has(stamp)){
      if(evidence.conflicting.has(stamp))droppedConflicting++
      else droppedUnverified++
      // This is a present base observation with unknown integrity, not a
      // no-print gap. Avoid drawing a plausible partial aggregate over it.
      withheld.add(start);groups.delete(start);continue
    }
    if(withheld.has(start))continue
    let g=groups.get(start)
    if(!g){
      g={session,start,o:bar.open,h:bar.high,l:bar.low,c:bar.close,v:bar.volume,observed:1,firstSourceTime:stamp,lastSourceTime:stamp}
      groups.set(start,g)
    }else{
      g.h=Math.max(g.h,bar.high);g.l=Math.min(g.l,bar.low);g.c=bar.close;g.v+=bar.volume;g.observed++;g.lastSourceTime=stamp
    }
    if(!validShares(g.v))return unavailable('volume_overflow')
  }

  const rows=[]
  for(const g of groups.values()){
    const {session,start}=g
    usedByDay.set(session.day,(usedByDay.get(session.day)??0)+g.observed)
    const nominalEnd=start+grainMs
    const spanEnd=Math.min(nominalEnd,session.close)
    const shortSessionTail=spanEnd!==nominalEnd
    const intervalEnded=at(spanEnd)<=bounds.through
    const requestedReachedEnd=at(spanEnd)<=bounds.requestedEnd
    const baseSlotsExpected=Math.ceil((spanEnd-start)/stepMs)
    const baseSlotsElapsed=Math.max(0,Math.min(baseSlotsExpected,Math.floor((Date.parse(bounds.through)-start)/stepMs)))
    const slotsMissing=g.observed<baseSlotsElapsed
    // Window coverage is not per-row post-bucket proof: incremental 1D / 1W
    // only refetch recent slots. Only the 1D full, post-close atomically
    // reconciled response attests that all returned slots were reread.
    const sourceRowsReconciled=range==='1D'&&h.postCloseReconciled===true&&bounds.through>=session.closesAt
    const averageEligible=sourceRowsReconciled&&intervalEnded&&!shortSessionTail&&!slotsMissing&&g.observed===baseSlotsExpected
    rows.push({time:at(start),endTime:at(spanEnd),
      nominalEndTime:at(nominalEnd),tradingDate:session.day,open:g.o,high:g.h,low:g.l,close:g.c,volume:g.v,
      origin:chartKind==='line'?'regular_source_point':'regular_aggregation',timeframe,
      firstSourceTime:g.firstSourceTime,lastSourceTime:g.lastSourceTime,
      shortSessionTail,intervalEnded,
      inProgress:!requestedReachedEnd,coverageLag:requestedReachedEnd&&!intervalEnded,
      slotsMissing,unusableCloseFraction:session.close===spanEnd&&(spanEnd-start)%stepMs!==0,
      sourceRowsReconciled,
      baseSlotsExpected,baseSlotsElapsed,baseSlotsObserved:g.observed,averageEligible})
  }
  const reason=rows.length?null:droppedConflicting?'regular_source_conflict':
    droppedUnverified?'regular_source_rows_unverified':'no_elapsed_regular_observations'
  return {...verified,rows,status:rows.length?'available':'empty',reason,
    droppedUnverified,droppedConflicting,withheldBuckets:[...withheld].sort((a,b)=>a-b).map(at),
    droppedProvisional,droppedUnelapsed,droppedAffected,droppedCloseOverlap,affectedTradingDates:[...affected].sort(),
    sessions:sessions.map(({day,open,close,opensAt,closesAt})=>{
      const withheldAfterCorrection=affected.has(day)
      const elapsed=Math.max(0,Math.floor((Math.min(Date.parse(bounds.through),close)-open)/stepMs))
      const used=usedByDay.get(day)??0
      return {tradingDate:day,opensAt,closesAt,withheldAfterCorrection,
        baseSlotsElapsed:withheldAfterCorrection?null:elapsed,baseSlotsObserved:used,
        slotsMissing:!withheldAfterCorrection&&used<elapsed}
    })}

}

// A private 1D stream is a second observation channel, never a new REST proof.
// Keep REST evidence immutable. Only complete stream bars can fill a missing slot.
import {utcKey} from './watchHistoryControl.js'
import {completeOHLC} from './watchChartModel.js'
import {iexVenue,mergeQuote} from './watchlist.js'

const MIN=60_000
const grains=Object.freeze({intraday:1,'15Min':15,'1Hour':60,'4Hour':240})
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const minute=t=>Math.floor(t/MIN)*MIN
const stamp=t=>new Date(t).toISOString().replace('.000Z','.000000Z')
const shares=n=>Number.isSafeInteger(n)&&n>=0
// Only a minute built here from streamed trades carries this marker. A JSON
// snapshot cannot supply its own observedMinutes to create a live candle.
const streamed=Symbol('streamed minute')
const iex=x=>x?.source==='alpaca'&&x.feed==='iex'&&x.session==='regular'&&!x.isMock&&
  iexVenue(x)&&(!x.adjustment||x.adjustment==='raw')
const tradeKey=x=>{
  if(!iex(x)||x.type!=='trade'||x.currency!=='USD'||
     x.unavailable||x.isStale||x.isCached||x.invalidateQuote||x.error||x.tradeUpdate||
     !Number.isFinite(x.price)||x.price<=0)return null
  const event=utcKey(x.eventTime),received=utcKey(x.receivedAt)
  return event&&received&&event<=received&&Date.parse(received)-Date.parse(event)<=120_000&&
    ny.format(Date.parse(event))===x.tradingDate?event:null
}

// Store only the current and prior observed minute while awaiting IEX bars.
// The first observed price may be mid-minute. Never derive share volume from
// a trade nor use the day's OHLC values to fill an unconfirmed candle.
export function mergeLiveQuote(previous,item){
  const prior=utcKey(previous?.eventTime),next=utcKey(item?.eventTime)
  if(prior&&next&&(prior>next||prior===next&&(item.type==='trade'||item.isCached)&&item.price!==previous.price)&&(item.quoteRevision??0)===(previous.quoteRevision??0)&&
     !item.invalidateQuote&&previous.symbol===item.symbol&&previous.feed===item.feed)return previous
  const q=mergeQuote(previous,item)
  if(!q||q===previous)return q
  const same=previous?.symbol===q.symbol&&previous.tradingDate===q.tradingDate&&
    (previous.quoteRevision??0)===(q.quoteRevision??0)
  const pending=same?previous.observedMinutes||[]:[]
  const key=tradeKey(item)
  if(!key||q.eventTime!==item.eventTime||q.price!==item.price){
    // A normal cache hit after reconnect can repeat an already observed
    // trade. Keep its local OHLC without adding a print or reclassifying
    // the quote as live. Compare the full microsecond clock and revision.
    const keep=same&&prior&&utcKey(q.eventTime)===prior&&q.price===previous.price&&!q.invalidateQuote&&!q.error&&
      !q.unavailable&&!q.isStale&&(!q.isCached||(
        item.isStale===false&&iex(item)&&item.currency==='USD'&&!item.unavailable&&!item.tradeUpdate&&
        item.tradingDate===previous.tradingDate&&next===prior&&item.price===previous.price&&
        pending.at(-1)?.event===prior&&pending.at(-1).close===q.price))
    return {...q,observedMinutes:keep?pending:[]}
  }
  const time=minute(Date.parse(key)),last=pending.at(-1)
  if(last?.event>=key)return {...q,observedMinutes:pending}
  const update=last?.time===time
  const row=update?{...last,event:key,high:Math.max(last.high,q.price),low:Math.min(last.low,q.price),
    close:q.price,multiple:true}:{[streamed]:true,time,event:key,open:q.price,high:q.price,low:q.price,close:q.price,multiple:false}
  return {...q,observedMinutes:[...(update?pending.slice(0,-1):pending.slice(-1)),row]}
}

export function streamMinute(m,symbol,now=Date.now()){
  if(!iex(m)||m.type!=='bar'||m.symbol!==symbol||m.timeframe&&m.timeframe!=='1Min'||
     m.isStale||m.isCached||m.error||m.invalidateQuote||m.unavailable)return null
  const b=m.bar,at=utcKey(b?.time)
  if(!at?.endsWith(':00.000000Z')||b.timeframe&&b.timeframe!=='1Min'||b.provisional||!iexVenue(b)||
     !completeOHLC(b)||!shares(b.volume))return null
  const time=Date.parse(at)
  if(time+MIN>now||ny.format(time)!==m.tradingDate)return null
  return time
}

export function withLivePeriod({history:h,result,live=[],quote,now=Date.now()}){
  if(!h||!result||!['available','empty'].includes(result.status)||result.range!=='1D'||
     result.symbol!==h.symbol||result.baseTimeframe!=='1Min'||!Object.hasOwn(grains,result.option)||
     result.sessionFilter!=='regular'||result.feed!=='iex'||result.source!=='alpaca'||
     h.postCloseReconciled||h.historyIntegrityPending!==false||h.isPartial!==false||
     h.refreshError||h.displayMaskAll||h.displayUnverifiedCalendarWindow||h.historyAffectedTradingDates?.includes(h.tradingDate)||
     h.historyPendingTradingDates?.length||result.sessions?.length!==1||quote?.invalidateQuote)return result
  const session=result.sessions[0],day=session.tradingDate
  if(day!==h.tradingDate||session.withheldAfterCorrection)return result
  const open=Date.parse(session.opensAt),close=Date.parse(session.closesAt)
  const through=Math.min(...[result.fetchedThrough,result.asOf,result.requestedEnd].map(Date.parse))
  const first=minute(through)
  if(!Number.isFinite(through)||first>close)return result
  const grain=grains[result.option]*MIN
  const startFor=time=>open+Math.floor((time-open)/grain)*grain
  const withheld=new Set(result.withheldBuckets.map(Date.parse))
  for(const at of h.regularBarEvidence?.conflictingTimes||[])withheld.add(startFor(Date.parse(at)))
  const accepts=time=>time>=open&&time<close&&!withheld.has(startFor(time))
  const minutes=new Map()
  const restSlots=new Set(h.bars.map(b=>Date.parse(b.time)))
  for(const m of live||[]){
    const t=streamMinute(m,h.symbol,now)
    if(t===null||m.tradingDate!==day||!accepts(t))continue
    // A reconnected sparse snapshot may skip a complete minute observed
    // before disconnect. Keep it as a stream observation only. Do not
    // replace a REST row, a conflict, a cancellation or a reconciled day.
    if(t<first&&restSlots.has(t))continue
    minutes.set(t,{bar:m.bar,forming:false})
  }
  if(quote?.symbol===h.symbol&&quote.tradingDate===day&&iex(quote)&&!quote.error&&!quote.unavailable&&
     !quote.isStale&&quote.currency==='USD'){
    const pending=quote.observedMinutes??mergeLiveQuote(null,quote)?.observedMinutes??[]
    for(const b of pending){
      if(b[streamed]&&b.time>=first&&!minutes.has(b.time)&&accepts(b.time)&&Date.parse(b.event)<=now)
        minutes.set(b.time,{bar:b,forming:true})
    }
  }
  if(!minutes.size)return result

  // Only whole-source minutes can increment observed slots or volume. A
  // provider minute wins over every observed trade for that minute, even
  // if it was received while the initial REST request was in flight.
  const rows=new Map(result.rows.map(row=>[Date.parse(row.time),row]))
  const touched=new Set()
  let reached=through
  for(const [t,{bar,forming}] of [...minutes].sort(([a],[b])=>a-b)){
    const start=startFor(t),end=Math.min(start+grain,close),base=rows.get(start)
    touched.add(start)
    const sourceTime=stamp(t)
    const earlier=!base||sourceTime<base.firstSourceTime
    const later=!base||sourceTime>base.lastSourceTime
    const volume=forming||base?.formingTrade?null:(base?.volume??0)+bar.volume
    if(volume!==null&&!shares(volume))return result
    const formingTrade=!!(forming||base?.formingTrade)
    const observed=(base?.baseSlotsObserved??0)+(forming?0:1)
    const provisional=forming&&!base&&!bar.multiple
    reached=Math.max(reached,forming?Date.parse(bar.event):t+MIN)
    // A single uncorroborated trade is only a dot, not a full candle.
    rows.set(start,{
      time:stamp(start),endTime:stamp(end),nominalEndTime:stamp(start+grain),tradingDate:day,
      open:earlier?bar.open:base.open,close:later?bar.close:base.close,
      high:Math.max(base?.high??bar.high,bar.high),low:Math.min(base?.low??bar.low,bar.low),
      volume,provisional,formingTrade,origin:formingTrade?'observed_trades':'stream_minute',
      timeframe:result.timeframe,firstSourceTime:earlier?sourceTime:base.firstSourceTime,
      lastSourceTime:later?sourceTime:base.lastSourceTime,
      shortSessionTail:end!==start+grain,sourceRowsReconciled:false,averageEligible:false,
      unusableCloseFraction:false,coverageLag:false,baseSlotsObserved:observed,baseSlotsExpected:(end-start)/MIN
    })
  }
  const merged=[...rows].sort(([a],[b])=>a-b).map(([start,row])=>{
    if(start+grain<=first&&!touched.has(start))return row
    const end=Date.parse(row.endTime),elapsed=Math.max(0,Math.floor((Math.min(reached,end)-start)/MIN))
    const inProgress=!!row.formingTrade||reached<end
    if(row.provisional)row={...row,open:null,high:null,low:null}
    return {...row,intervalEnded:!inProgress,inProgress,baseSlotsElapsed:elapsed,slotsMissing:elapsed>row.baseSlotsObserved}
  })
  return {...result,status:'available',reason:null,rows:merged}
}

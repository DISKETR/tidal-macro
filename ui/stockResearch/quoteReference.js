import {completeOHLC} from '../watchChartModel.js'
import {utcKey} from '../watchHistoryControl.js'
import {marketDetail} from '../watchMarketDetailModel.js'
import {iexVenue} from '../watchlist.js'
import {marketPhase} from './marketClock.js'
import {listedUS} from './publicIexModel.js'
import {nextListedDay} from './usTradingDates.js'

const minute=60_000
const labels={post:'收盘',regular:'盘前',pre:'夜盘',overnight:'盘后'}
const bounds={overnight:['nightStart','preStart'],pre:['preStart','open'],regular:['open','close'],post:['close','end']}
const phases=['post','regular','pre','overnight']
const last=bars=>Array.isArray(bars)?bars.at(-1):null
function atMinute(value){
  const key=utcKey(value)
  return key?.endsWith(':00.000000Z')?Date.parse(key):NaN
}
function closesOn(day,time){
  const close=atMinute(time)
  return Number.isFinite(close)&&time.slice(0,10)===day&&
    marketPhase(close-minute)==='regular'&&marketPhase(close)==='post'
}
function matches(row,symbol,feed,session){
  return row&&(!Object.hasOwn(row,'symbol')||row.symbol===symbol)&&
    (!Object.hasOwn(row,'source')||row.source==='alpaca')&&
    (!Object.hasOwn(row,'feed')||row.feed===feed)&&(!Object.hasOwn(row,'session')||row.session===session)&&
    !row.withdrawn&&!row.invalidateQuote&&!row.isMock&&!row.inProgress&&!row.provisional&&!row.formingTrade
}
function traded(row,symbol,feed,session){
  // A valid chart placeholder with zero shares is not a trade.
  return matches(row,symbol,feed,session)&&!row.tradeUpdate&&completeOHLC(row)&&
    Number.isSafeInteger(row.volume)&&row.volume>0
}

// readIex verifies the source rows, but the displayed trade can arrive via
// the directory ahead of its chart. Join on trade date, never on view range.
export function iexClose(symbol,day,h){
  if(h?.symbol!==symbol||h.source!=='alpaca'||h.feed!=='iex'||h.tradingDate!==day||h.isMock||
    h.range!=='1D'||h.timeframe!=='1Min'||h.sessionFilter!=='regular'||h.adjustment!=='raw'||
    h.postCloseReconciled!==true||h.isPartial!==false||h.historyIntegrityPending!==false||
    h.refreshError||h.withdrawn||h.displayMaskAll||h.displayMaskedDays?.includes(day)||
    h.historyAffectedTradingDates?.includes(day)||h.historyPendingTradingDates?.length)return null
  const calendar=h.regularCalendar,s=calendar?.sessions?.[0]
  if(calendar?.timeZone!=='America/New_York'||calendar.sessions?.length!==1||s?.tradingDate!==day||
    !closesOn(day,s.closesAt))return null
  const close=atMinute(s.closesAt),bar=last(h.bars),proof=h.regularBarEvidence
  if(atMinute(h.requestedEnd)!==close||atMinute(h.fetchedThrough)!==close||!(Date.parse(utcKey(h.asOf))>=close)||
    !traded(bar,symbol,'iex','regular')||!iexVenue(bar)||atMinute(bar.time)!==close-minute||
    utcKey(proof?.asOf)!==utcKey(h.asOf)||utcKey(last(proof.verifiedTimes))!==utcKey(bar.time)||
    !Array.isArray(proof.conflictingTimes)||proof.conflictingTimes.some(t=>utcKey(t)===utcKey(bar.time)))return null
  return bar
}

// readSessions supplies only completed minutes. A previous phase is final
// only once the delayed watermark reaches its end, even for a sparse tape.
function sessionBar(data,phase,completed){
  const row=last(data.sessions?.[phase]),feed=phase==='overnight'?'boats':'sip'
  if(!traded(row,data.symbol,feed,phase))return null
  const [left,right]=bounds[phase],start=atMinute(data[left]),end=atMinute(data[right])
  const t=atMinute(row.time),through=atMinute(data.through)
  if(!(start<=t&&t<end&&t+minute<=through&&through<=atMinute(data.end)&&
    through+16*minute<=Date.parse(utcKey(data.generatedAt)))||completed&&through<end)return null
  if(phase==='regular'&&completed&&t+minute!==end)return null
  return row
}
function sameDay(data,symbol,day){
  return data?.version===1&&!data.withdrawn&&data.symbol===symbol&&data.tradeDate===day&&
    closesOn(day,data.close)&&atMinute(data.end)===atMinute(data.close)+240*minute
}
function actualPhase(session,data,summary){
  if(!data||!listedUS(data.symbol)||!sameDay(data,data.symbol,data.tradeDate))return null
  const phase=session==='all'?phases.find(p=>last(data.sessions?.[p])):session
  if(!phases.includes(phase))return null
  const bar=sessionBar(data,phase,false)
  if(!bar)return null
  if(summary!==undefined&&(!matches(summary,data.symbol,phase==='overnight'?'boats':'sip',phase)||
    summary.time!==bar.time||summary.price!==bar.close))return null
  return phase
}

// May run before sessionSeries builds the summary. Only an actual overnight
// trade can need the optional previous-day file, never a bid/ask indication.
export function needsPreviousSession(session,data,summary){
  return (session==='overnight'||session==='all')&&actualPhase(session,data,summary)==='overnight'
}

function priorPost(symbol,data,days){
  if(!Array.isArray(days)||!nextListedDay(data.previousDate,data.tradeDate))return null
  const previous=days.filter(d=>d?.tradeDate===data.previousDate)
  if(previous.length!==1||!sameDay(previous[0],symbol,data.previousDate)||
    !(utcKey(previous[0].generatedAt)<=utcKey(data.generatedAt)))return null
  return sessionBar(previous[0],'post',true)
}

export function quoteReference({symbol,q,history,session,data,days,summary}={}){
  if(!listedUS(symbol))return null
  const iex=session==='regular'
  let phase,day
  if(iex){
    if(!iexVenue(q)||!marketDetail(symbol,q).price||q.withdrawn||q.isMock!==false||
      q.tradeUpdate!==undefined&&q.tradeUpdate!=='corrected'||
      !['pre','regular','post'].includes(q.session)||marketPhase(Date.parse(utcKey(q.eventTime)))!==q.session)return null
    phase=q.session
    day=q.tradingDate
  }else{
    if(!summary||data?.symbol!==symbol)return null
    phase=actualPhase(session,data,summary)
    if(!phase)return null
    day=data.tradeDate
  }
  const label=labels[phase]
  let bar=null,source='SIP'
  if(iex&&phase==='post'){
    source='IEX'
    bar=iexClose(symbol,day,history)
  }else if(sameDay(data,symbol,day)){
    if(phase==='overnight')bar=priorPost(symbol,data,days)
    else{
      const prior={post:'regular',regular:'pre',pre:'overnight'}[phase]
      if(prior==='overnight')source='BOATS'
      bar=sessionBar(data,prior,true)
    }
  }
  return bar?{label,price:bar.close,source,time:bar.time}:{label,price:null,source:'',time:null}
}

import {nextListedDay,tradingCalendar} from './usTradingDates.js'
import {listedUS} from './publicIexModel.js'
import {completeOHLC} from '../watchChartModel.js'
import {utcKey} from '../watchHistoryControl.js'

const minute=60000,open=9*60+30
const dates=new Set(tradingCalendar.dates),short=new Set(tradingCalendar.short)
const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',
  hourCycle:'h23',hour:'2-digit',minute:'2-digit'})
const source={source:'alpaca',feed:'iex',adjustment:'raw',range:'1W',
  sessionFilter:'regular',session:'regular',baseTimeframe:'5Min'}

function minuteTime(value){
  const key=utcKey(value)
  return key?.endsWith(':00.000000Z')?Date.parse(key):NaN
}

// The enclosing readLongHistory/pageSeries call verifies the symbol, source
// and individual five-minute receipts. Projected candles normally omit the
// envelope, but conflicting identity metadata cannot extend a study.
function sample(row,minutes){
  if(row?.origin!=='regular_aggregation'||row.intervalEnded!==true||row.inProgress||row.coverageLag||
     row.slotsMissing||row.unusableCloseFraction||row.provisional||row.formingTrade||row.isMock||
     row.historyIntegrityPending||row.withdrawn||row.invalidateQuote||row.tradeUpdate||
     !completeOHLC(row)||!Number.isSafeInteger(row.volume)||row.volume<0)return null
  if(row.symbol!==undefined&&!listedUS(row.symbol))return null
  for(const key in source)if(row[key]!==undefined&&row[key]!==source[key])return null
  const span=minutes?minutes.span:row.timeframe==='1Hour'?60:row.timeframe==='4Hour'?240:0
  if(minutes&&(row.timeframe!==minutes.mode||row.symbol!==undefined&&row.symbol!==minutes.symbol||
     minutes.blocked.has(row.tradingDate)))return null
  const day=row.tradingDate,time=minuteTime(row.time)
  // New York's regular session always falls within the same UTC date.
  if(!span||!dates.has(day)||!Number.isFinite(time)||row.time.slice(0,10)!==day)return null
  const [hour,part]=clock.format(time).split(':').map(Number)
  const start=hour*60+part,close=(short.has(day)?13:16)*60
  if(start<open||start>=close||(start-open)%span!==0)return null

  const duration=Math.min(span,close-start),end=time+duration*minute,slots=duration/5
  if(row.shortSessionTail!==(duration<span)||minuteTime(row.endTime)!==end||
     minuteTime(row.nominalEndTime)!==time+span*minute||minuteTime(row.firstSourceTime)!==time||
     minuteTime(row.lastSourceTime)!==end-5*minute||row.baseSlotsExpected!==slots||
     row.baseSlotsElapsed!==slots||row.baseSlotsObserved!==slots)return null
  return {row,time,end,opens:start===open,closes:start+duration===close}
}

function adjacent(a,b,minutes){
  if(a.row.timeframe!==b.row.timeframe||a.row.symbol!==b.row.symbol||a.row.feed!==b.row.feed)return false
  if(a.row.tradingDate===b.row.tradingDate)return !b.row.gapBefore&&a.end===b.time&&!minutes?.breaks?.has(b.time)
  // regularBreaks marks every overnight boundary for rendering. Only a
  // verified closing candle followed by the next listed open crosses it.
  return !(minutes&&b.row.gapBefore)&&a.closes&&b.opens&&nextListedDay(a.row.tradingDate,b.row.tradingDate)
}

function verifiedRuns(rows,minutes){
  const runs=[]
  if(!Array.isArray(rows))return runs
  let previous=null
  for(const row of rows){
    const current=sample(row,minutes)
    if(!current){previous=null;continue}
    if(!previous||!adjacent(previous,current,minutes))runs.push([])
    runs.at(-1).push({row,time:current.time})
    previous=current
  }
  return runs
}

export function hourStudyRuns(rows){
  return verifiedRuns(rows)
}

// Opt in only for the verified, regular IEX five-minute source. A one-day
// chart uses one-minute slots even when the selected interval is identical.
export function minuteStudyRuns(rows,{symbol,mode,affectedDates},breaks){
  const span=mode==='5Min'?5:mode==='15Min'?15:0
  if(!span||!listedUS(symbol)||!Array.isArray(affectedDates))return []
  return verifiedRuns(rows,{symbol,mode,span,breaks,blocked:new Set(affectedDates)})
}

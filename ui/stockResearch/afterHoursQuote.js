import {utcKey} from '../watchHistoryControl.js'
import {validQuote} from './directoryFeed.js'
import {marketPhase} from './marketClock.js'
import {quoteReference} from './quoteReference.js'
import {sessionSeries} from './sessionModel.js'
import {nextListedDay} from './usTradingDates.js'

// Compare trades on the same exchange day. A weekend clock can legitimately
// show Friday's final quote. Never advance the IEX chart or mix its baseline in.
export function afterHoursQuote({symbol,q,data,state,now=Date.now()}={}){
  if(state!=='ready'||q?.session!=='regular'||q.isStale||q.isCached||
    !data||data.symbol!==symbol||data.tradeDate!==q.tradingDate||
    !nextListedDay(data.previousDate,data.tradeDate)||
    !Number.isFinite(now)||!Number.isFinite(new Date(now).getTime()))return null
  const clock=utcKey(new Date(now).toISOString())
  if(!clock||!validQuote(symbol,q,clock)||marketPhase(Date.parse(q.eventTime))!=='regular'||
    !(Date.parse(data.generatedAt)<=now))return null

  // The summary retains the last minute's timestamp even with a single
  // four-hour bucket. sessionSeries checks all minutes and the delay watermark.
  let values
  try{values=sessionSeries(data,'post','4Hour').summary}
  catch{return null}
  if(!values||utcKey(values.time)<=utcKey(q.eventTime)||
    data.sessions.post.some(row=>row.volume===0))return null
  const reference=quoteReference({symbol,session:'post',data,summary:values})
  return reference?.source==='SIP'&&reference.price>0?{values,reference}:null
}

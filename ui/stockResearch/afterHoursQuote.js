import {utcKey} from '../watchHistoryControl.js'
import {validQuote} from './directoryFeed.js'
import {marketPhase} from './marketClock.js'
import {compactPost,validPostRow} from './postDirectory.js'
import {readSessions} from './sessionModel.js'

// Remove subtraction noise at the published price precision, before
// computing percentages. Do not round either input to display cents.
export function dailyMove(price,baseline){
  if(!(Number.isFinite(price)&&price>0&&Number.isFinite(baseline)&&baseline>0))
    return {change:null,percent:null,baseline:null}
  const decimals=n=>{
    const [value,exponent]=String(n).split('e')
    return Math.max(0,(value.split('.')[1]?.length??0)-Number(exponent??0))
  }
  const digits=Math.max(decimals(price),decimals(baseline))
  const change=digits<=100?Number((price-baseline).toFixed(digits)):price-baseline
  const percent=change/baseline*100
  return {change,percent:Number.isFinite(percent)?percent:null,baseline}
}

// Compare trades on the same exchange day. A weekend clock can legitimately
// show Friday's final quote. Never advance the IEX chart or mix its baseline in.
export function afterHoursQuote({symbol,q,data,postRow,state,now=Date.now()}={}){
  if(state!=='ready'||q?.session!=='regular'||q.isStale||q.isCached||
    !Number.isFinite(now)||!Number.isFinite(new Date(now).getTime()))return null
  const clock=utcKey(new Date(now).toISOString())
  if(!clock||!validQuote(symbol,q,clock)||marketPhase(Date.parse(q.eventTime))!=='regular')return null
  let row=postRow
  if(!row||data&&data.generatedAt>=row.generatedAt){
    // A full withdrawal and a same-generation summary must never be
    // combined. A more recent checked projection supersedes the older one.
    if(row&&data.generatedAt===row.generatedAt&&(!row.post||!row.regularClose))return null
    try{row=compactPost(readSessions(symbol,data))}
    catch{return null}
  }
  if(!validPostRow(symbol,row,now)||row.tradeDate!==q.tradingDate||
    !row.post||!row.regularClose||utcKey(row.post.time)<=utcKey(q.eventTime))return null
  const {price,time}=row.regularClose
  const move=dailyMove(row.post.price,row.previousClose)
  return {values:{...row.post,...move,baselineDay:move.baseline?row.previousDate:null},reference:{label:'收盘',price,source:'SIP',time}}
}

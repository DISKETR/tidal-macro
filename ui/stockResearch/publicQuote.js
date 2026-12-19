import {marketDetail} from '../watchMarketDetailModel.js'
import {afterHoursQuote,postMove} from './afterHoursQuote.js'
import {marketPhase} from './marketClock.js'
import {validIexClose} from './postDirectory.js'
import {quoteReference} from './quoteReference.js'

function iexReference(symbol,q,history,directory,data){
  if(q?.session!=='post'||!directory)
    return quoteReference({symbol,q,history,session:'regular',data})
  const h=directory.history,bar=directory.regularClose
  if(directory.quote===q&&h?.tradingDate===q.tradingDate&&marketPhase(Date.parse(q.eventTime))==='post'&&
    validIexClose(h,bar))
    return {label:'收盘',source:'IEX',price:bar.price,time:bar.time}
  return {label:'收盘',source:'',price:null,time:null}
}

// Feed clocks and withdrawals are reconciled before this pure selection.
// A chart's last bucket (or a sampled sparkline) is never a price fallback.
export function selectPublicQuote({symbol,q,history,directory,data,state,delayedState,postRow,now=Date.now()}={}){
  const quote=marketDetail(symbol,q)
  const ready=state==='synced'&&delayedState==='ready'
  const shared=postRow&&state!=='offline'&&delayedState!=='offline'
  const after=(ready||shared)&&afterHoursQuote({symbol,q,data,postRow,state:'ready',now})
  if(after){
    const {reference,values:v}=after
    const values={...v,day:q.tradingDate,baselineDay:q.tradingDate,observed:v.time,status:null}
    return {source:'SIP',session:'post',time:v.time,delayed:true,reference,values}
  }
  const reference=quote.price?iexReference(symbol,q,history,directory,data):null
  const session=quote.price?q.session:null
  let values=quote
  if(session==='post'){
    const move=postMove(quote.price,reference?.source==='IEX'?reference.price:null)
    values={...quote,...move,baselineDay:move.baseline?q.tradingDate:null}
  }
  return {source:'IEX',session,time:quote.observed??null,delayed:false,reference,values}
}

// Explicit session charts retain the selected phase's range statistics.
// In "all", only a final post-market trade changes the basis for the move.
export function sessionValues({symbol,session,data,days,summary}={}){
  if(!summary)return null
  if(session!=='post'&&!(session==='all'&&data?.sessions?.post?.length))return summary
  const reference=quoteReference({symbol,session,data,days,summary})
  const base=reference?.label==='收盘'&&reference.source==='SIP'?reference.price:null
  return {...summary,...postMove(summary.price,base)}
}

import {utcKey} from '../watchHistoryControl.js'
import {validQuote} from './directoryFeed.js'
import {readSessions} from './sessionModel.js'
import {marketDetail} from '../watchMarketDetailModel.js'
import {afterHoursQuote,dailyMove} from './afterHoursQuote.js'
import {nextListedDay} from './usTradingDates.js'
import {marketPhase} from './marketClock.js'
import {nightDay} from './nightDirectory.js'
import {nightWithdrawn} from './sessionFeed.js'
import {completedDay} from './dailyFeed.js'
import {compactPost,validIexClose,validPostRow} from './postDirectory.js'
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

// A newer full session can revoke a cached post summary. The final
// regular minute need not exist when the SIP daily close is verified.
function sameDayPost(symbol,day,postRow,data,now){
  let r=postRow
  if(data&&(!r||data.generatedAt>=r.generatedAt)){
    if(r&&data.generatedAt===r.generatedAt&&!r.post)return null
    try{r=compactPost(readSessions(symbol,data))}catch{return null}
  }
  return validPostRow(symbol,r,now)&&r.tradeDate===day?r.post:null
}

function activePost(symbol,row,post,q,state,now){
  const iex=state!=='offline'&&q?.session==='post'&&q.tradingDate===row.tradeDate&&
    !q.isCached&&!q.isStale&&validQuote(symbol,q,utcKey(new Date(now).toISOString()))&&
    marketPhase(Date.parse(q.eventTime))==='post'
  if(!iex&&!post)return null
  // The minute is time-stamped at its start. Prefer a precisely timed
  // trade if both observations fall within that same minute.
  const useIex=iex&&(!post||utcKey(q.eventTime)>=utcKey(post.time))
  const quote=useIex?marketDetail(symbol,q):post
  const time=useIex?q.eventTime:post.time
  const move=dailyMove(quote.price,useIex?
    (nextListedDay(quote.baselineDay,row.tradeDate)?quote.baseline:null):row.previousClose)
  const values={...quote,...move,baselineDay:move.baseline?row.previousDate:null,
    day:row.tradeDate,observed:time,status:null}
  return {values,source:useIex?'IEX':'SIP',delayed:!useIex,session:'post',time,
    reference:{label:'收盘',source:'SIP',price:row.close,time:row.time,daily:true}}
}

// Feed clocks and withdrawals are reconciled before this pure selection.
// A chart's last bucket (or a sampled sparkline) is never a price fallback.
export function selectPublicQuote({symbol,q,history,directory,data,state,delayedState,postRow,daily,now=Date.now()}={}){
  const row=daily?.rows?.[symbol]
  const overnight=daily&&nightDay(now)
  if(overnight){
    const r=daily.night?.rows?.[symbol]
    if(r?.overnight&&r.symbol===symbol&&r.tradeDate===overnight&&!nightWithdrawn(symbol,overnight,r.generatedAt)){
      const n=r.overnight,move=dailyMove(n.price,r.previousClose)
      const values={...n,...move,baselineDay:move.baseline?r.previousDate:null,
        day:overnight,observed:n.time,status:'BOATS 夜盘'}
      return {source:'BOATS',session:'overnight',time:n.time,delayed:true,values,
        reference:{label:'盘后',source:'SIP',price:r.previousPost?.price??null,time:r.previousPost?.time??null}}
    }
    if(!row||row.tradeDate!==completedDay(now))return {source:null,session:null,time:null,reference:null,delayed:false,
      values:{price:null,change:null,percent:null,volume:null,day:null,status:'夜盘及昨收待核实'}}
  }
  if(row&&row.tradeDate===completedDay(now)&&(overnight||!(q?.tradingDate>row.tradeDate))){
    const move=dailyMove(row.close,row.previousClose)
    const values={price:row.close,low:row.low,high:row.high,open:row.open,volume:row.volume,
      ...move,baselineDay:move.baseline?row.previousDate:null,day:row.tradeDate,observed:row.time,status:'SIP 收盘'}
    const night=daily.night?.rows?.[symbol]
    const post=overnight?
      (night?.tradeDate===overnight&&night.previousDate===row.tradeDate?night.previousPost:null):
      delayedState==='offline'?null:sameDayPost(symbol,row.tradeDate,postRow,data,now)
    if(marketPhase(now)==='post'){
      const live=activePost(symbol,row,post,q,state,now)
      if(live)return live
    }
    const settlement={post:post?{...post,...dailyMove(post.price,row.close)}:null}
    return {values,settlement,source:'SIP',delayed:true,session:'regular',time:row.time,
      reference:{label:'盘后',source:'SIP',price:post?.price??null,time:post?.time??null}}
  }
  const quote=marketDetail(symbol,q)
  const ready=state==='synced'&&delayedState==='ready'
  const shared=postRow&&state!=='offline'&&delayedState!=='offline'
  const after=(ready||shared)&&afterHoursQuote({symbol,q,data,postRow,state:'ready',now})
  if(after){
    const {reference,values:v}=after
    const values={...v,day:q.tradingDate,observed:v.time,status:null}
    return {source:'SIP',session:'post',time:v.time,delayed:true,reference,values}
  }
  const reference=quote.price?iexReference(symbol,q,history,directory,data):null
  const session=quote.price?q.session:null
  const move=dailyMove(quote.price,nextListedDay(quote.baselineDay,quote.day)?quote.baseline:null)
  const values={...quote,...move,baselineDay:move.baseline?quote.baselineDay:null}
  return {source:'IEX',session,time:quote.observed??null,delayed:false,reference,values}
}

// The selected session controls the trade and statistics, never the daily basis.
export function sessionValues({symbol,data,summary}={}){
  if(!summary)return null
  const valid=data?.symbol===symbol&&nextListedDay(data.previousDate,data.tradeDate)
  const move=dailyMove(summary.price,valid?data.previousClose:null)
  return {...summary,...move,baselineDay:move.baseline?data.previousDate:null}
}

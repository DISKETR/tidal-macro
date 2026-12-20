import {marketDetail} from '../watchMarketDetailModel.js'
import {afterHoursQuote,dailyMove} from './afterHoursQuote.js'
import {nextListedDay} from './usTradingDates.js'
import {marketPhase} from './marketClock.js'
import {completedDay} from './dailyFeed.js'
import {validIexClose,validPostRow} from './postDirectory.js'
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
export function selectPublicQuote({symbol,q,history,directory,data,state,delayedState,postRow,daily,now=Date.now()}={}){
  const row=daily?.rows[symbol]
  if(row&&row.tradeDate===completedDay(now)&&!(q?.tradingDate>row.tradeDate)){
    const move=dailyMove(row.close,row.previousClose)
    const values={price:row.close,low:row.low,high:row.high,open:row.open,volume:row.volume,
      ...move,baselineDay:move.baseline?row.previousDate:null,day:row.tradeDate,observed:row.time,status:'SIP 收盘'}
    const post=delayedState!=='offline'&&validPostRow(symbol,postRow,now)&&
      postRow.tradeDate===row.tradeDate&&postRow.post
    const settlement={post:post?{...post,...dailyMove(post.price,row.close)}:null}
    return {values,settlement,source:'SIP',delayed:true,session:'regular',time:row.time,
      reference:{label:'昨收',source:'SIP',price:move.baseline,time:null}}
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

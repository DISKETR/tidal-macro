import {STOCK_CODES} from '../stockDirectory.js'
import {classifyPeriods} from '../watchPeriodPresentation.js'
import {marketDetail} from '../watchMarketDetailModel.js'
import {utcKey} from '../watchHistoryControl.js'
import {directoryRow,shareDetail,validQuote,olderQuote,olderHistory,withdrawal,
  rememberWithdrawal,maskDetailWithdrawals,predatesWithdrawal} from './directoryFeed.js'

export function listedUS(symbol){
  return STOCK_CODES.includes(symbol)&&symbol!=='000660.KS'
}
export function publicIexUrl(symbol,now){
  if(!listedUS(symbol))throw Error('symbol')
  return 'https://raw.githubusercontent.com/DISKETR/tidal-macro/public-iex-v1/'+symbol+'.json?v='+Math.floor(now/60000)
}
// A new publication can withdraw a quote or a history independently. A failed
// download, in contrast, must never replace the last verified view.
export function readIex(symbol,input){
  const {version,symbol:id,generatedAt,quote:q,history:h}=input
  const generated=utcKey(generatedAt)
  if(!listedUS(symbol)||id!==symbol||version!==1||!generated)throw Error('identity')
  if(q!==null&&!validQuote(symbol,q,generated))throw Error('quote')
  const quote=marketDetail(symbol,q)
  let periods=null
  if(h!==null){
    if(!Array.isArray(h.bars)||h.bars.length>720||h.symbol!==symbol||h.feed!=='iex'||h.source!=='alpaca'||
       h.isMock||h.historyIntegrityPending!==false||h.isPartial!==false||h.refreshError||
       h.adjustment!=='raw'||h.sessionFilter!=='regular'||h.timeframe!=='1Min'||h.range!=='1D'||
       !utcKey(h.asOf)||utcKey(h.asOf)>generated)throw Error('history')
    periods=classifyPeriods(symbol,'1D',h)
    if(periods.intraday.status!==(h.bars.length?'available':'empty'))throw Error('evidence')
  }
  return {generatedAt,q,quote,history:h,periods,chartBehind:false,quoteFromDirectory:false}
}
export function acceptIex(previous,next){
  if(utcKey(next.generatedAt)<utcKey(previous.generatedAt))return false
  if(next.history&&previous.summaryHistory&&olderHistory(next.history,previous.summaryHistory))return false
  if(next.history&&previous.history){
    if(olderHistory(next.history,previous.history))return false
    if(next.history.tradingDate===previous.history.tradingDate&&
       utcKey(next.history.fetchedThrough)<utcKey(previous.history.fetchedThrough))return false
  }
  return !(next.q&&previous.q&&olderQuote(next.q,previous.q))
}
// An explicit withdrawal still applies if the opposite channel went back
// in time in the same publication. Keep the newer value of that channel.
export function reconcileIex(previous,next){
  if(acceptIex(previous,next))return next
  if(utcKey(next.generatedAt)<utcKey(previous.generatedAt))return null
  if(!next.q&&previous.q)return {...next,history:previous.history,periods:previous.periods}
  if(!next.history&&previous.history)return {...next,q:previous.q,quote:previous.quote}
  return null
}

export function createIexCache(initial){
  const details=new Map()
  function startingPoint(symbol,online=true){
    if(!online)return readIex(symbol,initial[symbol])
    if(!details.has(symbol))details.set(symbol,readIex(symbol,initial[symbol]))
    const data=maskDetailWithdrawals(symbol,details.get(symbol))
    const row=directoryRow(initial,symbol)
    if(!row||utcKey(row.generatedAt)<utcKey(data.generatedAt))return data
    const newer=utcKey(row.generatedAt)>utcKey(data.generatedAt)
    const chartBehind=!!row.history&&(!data.history||olderHistory(data.history,row.history))
    if(!newer&&!chartBehind)return data
    // Only the quote is identical in the two feeds. Keep the last complete
    // chart with its own asOf until the detail request catches up.
    const q=newer?row.quote:data.q
    return {...data,generatedAt:row.generatedAt,q,quote:marketDetail(symbol,q),directory:row,
      quoteFromDirectory:newer&&!!q,chartBehind,summaryHistory:chartBehind?row.history:null}
  }
  function receive(symbol,input){
    const next=readIex(symbol,input),prior=startingPoint(symbol)
    const stop=withdrawal(symbol)
    if(predatesWithdrawal(next.generatedAt,stop))return null
    const safe=maskDetailWithdrawals(symbol,next)
    let candidate=next
    if(safe!==next){
      // Old observations cannot advance a withdrawal clock. A simultaneous
      // explicit withdrawal on the other channel must still take effect.
      if(next.q&&next.history)return null
      candidate=next.q?{...next,q:prior.q,quote:prior.quote}:
        {...next,history:prior.history,periods:prior.periods}
    }
    const data=reconcileIex(prior,candidate)
    if(!data)return null
    rememberWithdrawal(symbol,next.generatedAt,next.q,next.history)
    details.set(symbol,data)
    shareDetail(initial,symbol,data,next)
    return startingPoint(symbol)
  }
  return {startingPoint,receive}
}

import {STOCK_CODES} from '../stockDirectory.js'
import {classifyPeriods} from '../watchPeriodPresentation.js'
import {iexVenue} from '../watchlist.js'
import {marketDetail} from '../watchMarketDetailModel.js'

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
  if(!listedUS(symbol)||id!==symbol||version!==1||!Number.isFinite(Date.parse(generatedAt)))throw Error('identity')
  const quote=marketDetail(symbol,q)
  if(q!==null&&(!quote.price||q.isMock!==false||!iexVenue(q)||Date.parse(q.eventTime)>Date.parse(generatedAt)))throw Error('quote')
  let periods=null
  if(h!==null){
    if(!Array.isArray(h.bars)||h.bars.length>720||h.symbol!==symbol||h.feed!=='iex'||h.source!=='alpaca'||
       h.isMock||h.historyIntegrityPending!==false||h.isPartial!==false||h.refreshError||
       h.adjustment!=='raw'||h.sessionFilter!=='regular'||h.timeframe!=='1Min'||h.range!=='1D'||
       !Number.isFinite(Date.parse(h.asOf))||Date.parse(h.asOf)>Date.parse(generatedAt))throw Error('history')
    periods=classifyPeriods(symbol,'1D',h)
    if(h.bars.length&&periods.intraday.status!=='available')throw Error('evidence')
  }
  return {generatedAt,q,quote,history:h,periods}
}
export function acceptIex(previous,next){
  if(Date.parse(next.generatedAt)<Date.parse(previous.generatedAt))return false
  if(next.history&&previous.history){
    if(next.history.tradingDate<previous.history.tradingDate)return false
    if(next.history.tradingDate===previous.history.tradingDate&&
      ['asOf','fetchedThrough'].some(key=>Date.parse(next.history[key])<Date.parse(previous.history[key])))return false
  }
  if(next.q&&previous.q&&Date.parse(next.q.eventTime)<Date.parse(previous.q.eventTime)&&
    !(next.q.quoteIntegrity==='verified'&&next.q.quoteRevision>(previous.q.quoteRevision??0)))return false
  return true
}
// An explicit withdrawal still applies if the opposite channel went back
// in time in the same publication. Keep the newer value of that channel.
export function reconcileIex(previous,next){
  if(acceptIex(previous,next))return next
  if(Date.parse(next.generatedAt)<Date.parse(previous.generatedAt))return null
  if(!next.q&&previous.q)return {...next,history:previous.history,periods:previous.periods}
  if(!next.history&&previous.history)return {...next,q:previous.q,quote:previous.quote}
  return null
}

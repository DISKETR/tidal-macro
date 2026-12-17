// Control timestamps, not trade timestamps, order withdrawal/reverification of an
// IEX closing reference. An ordinary trade must not release a held reference.
export function mergeCloseIntegrity(row,prior,incoming){
  if(!incoming||incoming.isMock===true)return row
  const date=x=>Number.isFinite(Date.parse(x))?Date.parse(x):null
  const nt=date(incoming.regularCloseIntegrityAt)
  const pending=incoming.regularCloseUnavailableReason==='history_trade_reverification_pending'
  const pure=pending&&nt!=null&&!Object.hasOwn(incoming,'price')&&!Object.hasOwn(incoming,'eventTime')&&
    (!incoming.source||incoming.source==='alpaca')&&(!incoming.feed||incoming.feed==='iex')
  if(!row&&pure)row={symbol:incoming.symbol}
  if(!row||row.symbol!==incoming.symbol)return row
  if(prior?.symbol!==row.symbol)prior=null
  const pt=date(prior?.regularCloseIntegrityAt),hold=prior?.regularCloseUnavailableReason==='history_trade_reverification_pending'
  if(!pure&&(incoming.invalidateQuote||row.invalidateQuote))
    return hold?{...row,regularCloseUnavailableReason:prior.regularCloseUnavailableReason,regularCloseIntegrityAt:prior.regularCloseIntegrityAt}:row
  if(!pure&&((incoming.quoteRevision??0)<(prior?.quoteRevision??0)||incoming.source!=='alpaca'||incoming.feed!=='iex'))return row
  const nextClear=incoming.regularCloseUnavailableReason===null&&nt!=null&&!incoming.error&&Number.isFinite(incoming.regularClose)&&incoming.regularClose>0
  const sameTradingDay=prior?.tradingDate===row.tradingDate
  let picked
  if(pending&&(pt==null||nt==null||nt>=pt))picked=incoming
  else if(nextClear&&(pt==null||nt>pt||(!hold&&nt===pt)))picked=incoming
  else if(hold||pt!=null)picked=(hold||sameTradingDay)?prior:null
  else return row
  const out={...row};for(const key of Object.keys(out))if(key.startsWith('regularClose'))delete out[key]
  if(picked?.regularCloseUnavailableReason){
    out.regularCloseUnavailableReason=picked.regularCloseUnavailableReason
    if(picked.regularCloseIntegrityAt)out.regularCloseIntegrityAt=picked.regularCloseIntegrityAt
  }else if(picked)for(const [k,v] of Object.entries(picked))if(k.startsWith('regularClose'))out[k]=v
  return Object.keys(row).length===Object.keys(out).length&&Object.keys(out).every(k=>Object.is(row[k],out[k]))?row:out
}

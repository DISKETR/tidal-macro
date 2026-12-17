// Control timestamps, not trade timestamps, order withdrawal/reverification of an
// IEX closing reference. An ordinary trade must not release a held reference.
const holds=new Set(['history_trade_reverification_pending','history_original_minute_unverified'])
export function mergeCloseIntegrity(row,prior,incoming){
  if(!incoming||incoming.isMock===true)return row
  // Backend clocks use UTC microseconds. Date.parse alone collapses distinct
  // review decisions made inside one millisecond; compare normalized UTC keys.
  const date=x=>{const m=typeof x==='string'&&/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(x)
    if(!m||!Number.isFinite(Date.parse(x))||new Date(Date.parse(x)).toISOString().slice(0,19)!==m[1])return null
    return m[1]+'.'+(m[2]||'').padEnd(6,'0')+'Z'
  }
  const nt=date(incoming.regularCloseIntegrityAt)
  const pending=holds.has(incoming.regularCloseUnavailableReason)
  const pure=pending&&nt!=null&&!Object.hasOwn(incoming,'price')&&!Object.hasOwn(incoming,'eventTime')&&
    (!incoming.source||incoming.source==='alpaca')&&(!incoming.feed||incoming.feed==='iex')
  if(!row&&pure)row={symbol:incoming.symbol}
  if(!row||row.symbol!==incoming.symbol)return row
  if(prior?.symbol!==row.symbol)prior=null
  const pt=date(prior?.regularCloseIntegrityAt),hold=holds.has(prior?.regularCloseUnavailableReason)
  if(!pure&&(incoming.invalidateQuote||row.invalidateQuote))
    return hold?{...row,regularCloseUnavailableReason:prior.regularCloseUnavailableReason,regularCloseIntegrityAt:prior.regularCloseIntegrityAt}:row
  if(!pure&&((incoming.quoteRevision??0)<(prior?.quoteRevision??0)||incoming.source!=='alpaca'||incoming.feed!=='iex'))return row
  const nextClear=incoming.regularCloseUnavailableReason===null&&nt!=null&&!incoming.error&&Number.isFinite(incoming.regularClose)&&incoming.regularClose>0
  const sameTradingDay=prior?.tradingDate===row.tradingDate
  let picked
  if(pending&&nt!=null&&(pt==null||nt>=pt))picked=incoming
  else if(nextClear&&(pt==null||nt>pt||(!hold&&nt===pt)))picked=incoming
  else if(hold||pt!=null)picked=(hold||sameTradingDay)?prior:null
  else if(pending&&nt==null)picked=prior||null
  else return row
  const out={...row};for(const key of Object.keys(out))if(key.startsWith('regularClose'))delete out[key]
  if(picked?.regularCloseUnavailableReason){
    out.regularCloseUnavailableReason=picked.regularCloseUnavailableReason
    if(picked.regularCloseIntegrityAt)out.regularCloseIntegrityAt=picked.regularCloseIntegrityAt
  }else if(picked)for(const [k,v] of Object.entries(picked))if(k.startsWith('regularClose'))out[k]=v
  return Object.keys(row).length===Object.keys(out).length&&Object.keys(out).every(k=>Object.is(row[k],out[k]))?row:out
}

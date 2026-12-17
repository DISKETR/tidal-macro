import {num,timeLabel} from './watchlist.js'
const day=/^\d{4}-\d{2}-\d{2}$/
const ny=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const obsDay=value=>Number.isFinite(Date.parse(value))?ny.format(Date.parse(value)):null
const bases={iex_last_regular_minute:'IEX 常规时段最后已观测的分钟线收价', last_known_iex_regular_minute:'IEX 最后已知的常规分钟线（收盘分钟未核实）',last_known_iex_regular_trade:'IEX 最后已知常规成交'}
export function regularReference(q){
  if(q?.regularCloseUnavailableReason||q?.feed!=='iex'||q?.source!=='alpaca'||!num(q.regularClose)||q.regularClose<=0||
    !day.test(q.regularCloseDate||'')||!Object.hasOwn(bases,q.regularCloseBasis)||
    obsDay(q.regularClosePriceTime)!==q.regularCloseDate)return null
  return {value:q.regularClose,date:q.regularCloseDate,observed:q.regularClosePriceTime,basis:bases[q.regularCloseBasis],
    checked:q.regularCloseReconciled===true,at:q.regularCloseAsOf}
}
export function extendedChange(q){
  if(q?.source!=='alpaca'||q?.feed!=='iex'||!num(q.price)||q.price<=0||!day.test(q.tradingDate||'')||obsDay(q.eventTime)!==q.tradingDate||!['pre','post'].includes(q.session))return null
  const ref=regularReference(q),pre=q.session==='pre'
  const ok=pre?num(q.previousClose)&&q.previousClose>0&&day.test(q.baselineDate||'')&&q.baselineDate<q.tradingDate:
    ref && ref.checked && q.regularCloseBasis==='iex_last_regular_minute' && ref.date===q.tradingDate && obsDay(ref.at)===ref.date && Date.parse(ref.at)>Date.parse(ref.observed) && Date.parse(ref.at)-Date.parse(ref.observed)<=5*60000 && Date.parse(ref.at)<=Date.parse(q.eventTime)
  if(!ok)return null
  const base=pre?q.previousClose:ref.value
  return {value:(q.price/base-1)*100,baseline:pre?'前一交易日同源昨收':'同日 IEX 常规收盘参考',date:pre?q.baselineDate:ref.date}
}
export function historyCoverage(h){
  if(h?.historyIntegrityPending===true)return ['来源正在重新核验历史成交；暂不显示走势或区间统计']
  if(!h || !Object.hasOwn(h,'coverageStatus'))return []
  const s=({provider:'来源已返回',cached:'已缓存',cached_on_error:'未能刷新，显示缓存',stale_calendar:'交易日历未核实，显示历史缓存'})[h.coverageStatus]||'覆盖状态未核实'
  return [s,h.isPartial===true?'请求区间仅部分覆盖':null,h.sparse===true?'成交稀疏；缺点不等于断线':null,
    h.fetchedThrough?'覆盖至 '+timeLabel(h.fetchedThrough):null,h.asOf?'最近核查 '+timeLabel(h.asOf):null,
    h.postCloseReconciled===true?'已做收盘后校正':null].filter(Boolean)
}
export function valueDescription(profile){
  if(!num(profile?.marketCapitalization)||profile.marketCapitalization<=0||profile.marketCapUnit!=='million'||!(/^[A-Z]{3}$/.test(profile.currency||'')))return null
  return profile.marketCapitalization.toLocaleString('zh-CN',{maximumFractionDigits:2})+' 百万 '+profile.currency
}
export const COLOR_KEY='tidal:private-watch:color-v1'
export function colorPreference(){
  try{return localStorage.getItem(COLOR_KEY)==='red-up'?'red-up':'green-up'}catch{return 'green-up'}
}
export function saveColor(v){
  try{localStorage.setItem(COLOR_KEY,v==='red-up'?'red-up':'green-up')}catch{/* storage may be disabled */}
}

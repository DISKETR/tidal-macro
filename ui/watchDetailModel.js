import {utcKey} from './watchHistoryControl.js'
import {num,timeLabel,normalBars} from './watchlist.js'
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
// Re-read the authoritative quote once if the just-loaded 1D regular history
// established a newer closing reference. Never synthesize a close from chart bars.
export function closeSyncKey(id,h,q){
  if(h?.symbol!==id||q?.symbol!==id||h.source!=='alpaca'||h.feed!=='iex'||q.source!=='alpaca'||q.feed!=='iex'||
     h.range!=='1D'||h.sessionFilter!=='regular'||h.timeframe!=='1Min'||!['cached','provider'].includes(h.coverageStatus)||
     h.isPartial!==false||h.refreshError||h.postCloseReconciled!==true||h.historyIntegrityPending!==false||
     !h.bars?.length||!['post','regular'].includes(q.session)||q.invalidateQuote||q.tradingDate!==h.tradingDate||!day.test(h.tradingDate||''))return null
  const at=utcKey(h.asOf),anchor=utcKey(q.regularCloseIntegrityAt)
  if(!at||anchor&&anchor>=at)return null
  return id+'|'+h.tradingDate+'|'+at
}
function sampleScope(h){
  if(h?.source!=='alpaca'||h.feed!=='iex')return []
  const tf=({ '1Min':'1分钟','5Min':'5分钟','1Day':'日','1Week':'周','1Month':'月'})[h.timeframe]
  const mode=h.sessionFilter==='regular'?'仅常规交易时段':h.sessionFilter==='provider_bar'?'供应商聚合时段，未按常规盘另行筛选':'时段口径未核实'
  const basis=h.adjustment==='raw'?'未复权':'复权口径未核实'
  const series=normalBars(h.bars),date=t=>ny.format(Date.parse(t))
  const extent=series.length?'历史接口数据（不含实时追加）：'+(tf||'时间')+'线 '+series.length+' 根；历史数据首末日期（美东）'+date(series[0].time)+' 至 '+date(series.at(-1).time):'历史接口在此区间没有可展示的数据桶（不含实时追加）'
  return ['Alpaca IEX · '+mode+' · '+basis,extent,h.range==='ALL'?'全部仅指来源可用历史，不代表上市以来的完整记录':null].filter(Boolean)
}
export function historyCoverage(h){
  if(h?.displayUnverifiedCalendarWindow)return ['交易日历未核实，缓存交易日或范围不一致，暂不显示旧走势']
  if(h?.historyIntegrityPending&&h.refreshError==='history_original_minute_unverified')return ['来源不能证实原成交分钟；相关交易日或聚合区间暂不显示，其他已核数据保留',...sampleScope(h)]
  if(h?.historyIntegrityPending===true)return ['来源正在重新核验历史成交；受影响时段暂不显示，其余已核数据保留',...sampleScope(h)]
  if(!h || !Object.hasOwn(h,'coverageStatus'))return []
  const s=({provider:'来源已返回',cached:'已缓存',cached_on_error:'未能刷新，显示缓存',stale_calendar:'交易日历未核实，显示历史缓存'})[h.coverageStatus]||'覆盖状态未核实'
  return [s,h.coverageStatus==='stale_calendar'&&h.tradingDate?'缓存交易日 '+h.tradingDate:null,h.isPartial===true?'请求区间仅部分覆盖':null,h.sparse===true?'成交稀疏；缺点不等于断线':null,
    h.fetchedThrough?'覆盖至 '+timeLabel(h.fetchedThrough):null,h.asOf?'最近核查 '+timeLabel(h.asOf):null,
    h.postCloseReconciled===true?'已做收盘后校正':null,...sampleScope(h)].filter(Boolean)
}
export const COLOR_KEY='tidal:private-watch:color-v1'
export function colorPreference(){
  try{return localStorage.getItem(COLOR_KEY)==='red-up'?'red-up':'green-up'}catch{return 'green-up'}
}
export function saveColor(v){
  try{localStorage.setItem(COLOR_KEY,v==='red-up'?'red-up':'green-up')}catch{/* storage may be disabled */}
}

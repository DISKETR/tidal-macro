import {buildWatchTimeframe,watchTimeframeLookbacks} from './watchTimeframeModel.js'
import {utcKey} from './watchHistoryControl.js'
import {mergeIntraday} from './watchlist.js'
const easternDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const easternClock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})

const rangeLabels=Object.freeze({
  '1D':'单个交易日','1W':'近 7 天','1M':'近 31 天','3M':'近 93 天','6M':'近 186 天',
  YTD:'年初至今','1Y':'近 366 天','5Y':'近 1827 天',ALL:'2016 年起可用记录'
})
const option=(id,label,span,actualLabel,limits)=>{
  const admitted=watchTimeframeLookbacks(id)
  const windows=(limits||admitted).filter(r=>admitted.includes(r)).map(id=>Object.freeze({id,label:rangeLabels[id]}))
  return Object.freeze({id,label,span,actualLabel,windows:Object.freeze(windows)})
}
export const primaryPeriods=Object.freeze([
  option('intraday','分时','1分钟','IEX 常规 1 分钟',['1D']),
  option('15Min','15分','15分钟','IEX 常规 15 分钟'),
  option('1Hour','1小时','1小时','IEX 常规 1 小时'),
  option('4Hour','4小时','4小时','IEX 常规 4 小时'),
  option('1Day','1天','1日','IEX 供方日K')
])
export const morePeriods=Object.freeze([
  option('5Min','5分','5分钟','IEX 常规 5 分钟',['1W']),
  option('1Week','周K','1周','IEX 供方周K'),
  option('1Month','月K','1月','IEX 供方月K')
])
export const defaults=Object.freeze({periodId:'intraday',windowId:'1D'})
const catalog=Object.freeze([...primaryPeriods,...morePeriods])
export const findPeriod=id=>catalog.find(item=>item.id===id)||null
export const isDerived=id=>['15Min','1Hour','4Hour'].includes(id)
export function getPeriodWindow(selection){
  const item=findPeriod(selection?.periodId), window=item?.windows.find(x=>x.id===selection?.windowId)
  return window?{item,window}:null
}
export function classifyPeriods(symbol,range,history){
  return Object.fromEntries(catalog.filter(item=>item.windows.some(w=>w.id===range)).map(({id})=>
    [id,buildWatchTimeframe({symbol,range,option:id,history})]))
}
export const optionEnabled=(item,result)=>!isDerived(item?.id)||result?.[item.id]?.status==='available'
export function periodChange(periodId,windowId,selection,results){
  const found=getPeriodWindow({periodId,windowId})
  if(!found)return null
  // An already selected derived interval may explicitly choose another native raw lookback.
  // Switching intervals never gives an unproven derivation permission to fetch/show a different grain.
  if(!optionEnabled(found.item,results)&&selection?.periodId!==periodId)return null
  return {periodId,windowId,backendRange:windowId}
}
export function suggestedWindow(item,selection){
  return item.windows.find(w=>w.id===selection?.windowId)?.id??item.windows[0]?.id
}

const exactNative=(symbol,range,item,history)=>{
  const intraday=item.id==='intraday'||item.id==='5Min'
  const frame=item.id==='intraday'?'1Min':item.id
  return !isDerived(item.id)&&history?.symbol===symbol&&history.range===range&&history.timeframe===frame&&
    history.source==='alpaca'&&history.feed==='iex'&&history.adjustment==='raw'&&
    history.sessionFilter===(intraday?'regular':'provider_bar')&&
    Array.isArray(history.bars)&&!history.displayMaskAll&&!history.displayUnverifiedCalendarWindow
}
// A declared native source may still have missing quantities/OHLC. Never let
// duplicate, malformed or escaped times through the ordinary native fallback.
function nativeDomain(h,frame){
  const begin=utcKey(h.requestedStart),end=utcKey(h.requestedEnd),fetch=utcKey(h.fetchedThrough),asOf=utcKey(h.asOf)
  if(!begin||!end||!fetch||!asOf||begin>=end||fetch>end||fetch<=begin||asOf<=begin)return null
  const through=[end,fetch,asOf].sort()[0]
  const step=frame==='1Min'?60000:frame==='5Min'?300000:0
  let prior=null
  const admitted=h.bars.every(row=>{
    const at=utcKey(row?.time),numeric=Date.parse(at)
    if(!at||at<begin||at>=through||(prior&&prior>=at)||step&&numeric%step!==0||
      !Number.isFinite(row?.close)||row.close<=0||
      (h.range==='1D'&&easternDay.format(numeric)!==h.tradingDate)||
      (!step&&easternClock.format(numeric)!=='00:00:00'))return false
    prior=at
    return true
  })
  return admitted?{begin,through,symbol:h.symbol,date:h.tradingDate}:null
}
export function nativeLegacyPoints({history,live,quote,domain}){
  if(!domain)return []
  const own=(symbol,time,day)=>{
    const at=utcKey(time)
    return symbol===domain.symbol&&at&&at>=domain.begin&&at<domain.through&&
      day===domain.date&&day===easternDay.format(Date.parse(at))
  }
  return mergeIntraday(history,live.filter(m=>own(m.symbol,m.bar?.time,m.tradingDate)),
    own(quote?.symbol,quote?.eventTime,quote?.tradingDate)?quote:null)
}
const report=(mode,label,extras={})=>({mode,label,shown:false,preciseRegular:false,...extras})
export function periodPresentation({symbol,selection,history,error,result}){
  const selected=getPeriodWindow(selection)
  if(!selected)return report('unavailable','此粒度与回看范围不匹配。')
  const {item,window}=selected,range=window.id,native=exactNative(symbol,range,item,history)
  if(error&&!history)return report('unavailable',error)
  if(!history)return report('loading','正在读取并核验所选行情。')
  if(result?.status==='available'&&result.symbol===symbol&&result.range===range&&result.option===item.id){
    const preciseRegular=result.sessionFilter==='regular'
    const partial=preciseRegular&&(result.withheldBuckets.length>0||result.droppedAffected>0||result.droppedCloseOverlap>0||
      result.sessions.some(s=>s.slotsMissing||s.withheldAfterCorrection)||result.rows.some(x=>x.inProgress||x.coverageLag||x.slotsMissing))
    const cached=history.coverageStatus==='cached'
    const forming=result.rows.at(-1)?.formingTrade
    return report(partial?'partial':'verified',item.actualLabel+(forming?' · 盘中暂记':partial?' · 仅绘已核实的观察':cached?' · 已核缓存':''),
      {shown:true,rows:result.rows,preciseRegular,withheld:result.withheldBuckets})
  }
  // Backwards compatibility is expressly unverified. A source mismatch, a bad
  // new proof, a failed date fence or a proven empty reply never substitutes raw
  // content under a wide-period label. The existing guard has already removed affected native days.
  const noRegularProof=history.regularCalendar==null&&history.regularBarEvidence==null
  const guardedNativePartial=history.historyIntegrityPending===true||
    ['cached_on_error','stale_calendar'].includes(history.coverageStatus)
  const domain=native&&history.bars.length?nativeDomain(history,history.timeframe):null
  if(domain&&(guardedNativePartial||
      (noRegularProof&&result?.reason!=='invalid_regular_source_slot'&&result?.status!=='empty'))){
    const old=history.refreshError||history.coverageStatus==='stale_calendar'||history.coverageStatus==='cached_on_error'
    return report(old?'stale':'partial',item.actualLabel+(old?' · 旧记录，非最新':' · 原生记录，完整性待核'),
      {shown:true,nativeFallback:true,domain})
  }
  const reason=result?.reason
  const detail=history.isPartial?'完整覆盖待核，不补画缺桶。':
    history.historyIntegrityPending?'历史订正待核，受影响数据不显示。':
    result?.status==='empty'?'该窗口暂无已核实观察。':
    reason==='source_contract_mismatch'?'返回来源或粒度不符，未显示其他行情。':
    reason==='regular_source_conflict'||reason==='regular_source_rows_unverified'?'来源行有冲突或缺少核验凭据。':
    '此粒度缺少足够的日历或来源证据。'
  return report('unavailable',detail)
}

// Known skips between *actual* closed bucket bounds, independent of lookback.
export function regularBreaks(rows,withheld=[]){
  const denied=withheld.map(x=>Date.parse(x)).filter(Number.isFinite).sort((a,b)=>a-b)
  const breaks=new Set()
  let prior=null,j=0
  for(const row of rows){
    const start=Date.parse(row.time)
    if(prior){
      const left=Date.parse(prior.time),end=Date.parse(prior.endTime)
      while(j<denied.length&&denied[j]<=left)j++
      if(prior.tradingDate!==row.tradingDate||!Number.isFinite(end)||end!==start||
        prior.inProgress||prior.coverageLag||prior.slotsMissing||row.slotsMissing||denied[j]<=start)
        breaks.add(start)
    }
    prior=row
  }
  return breaks
}

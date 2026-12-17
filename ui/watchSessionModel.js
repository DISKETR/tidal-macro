import {eventRelation,eventWindow} from './watchEventOrder.js'
import {utcKey} from './watchHistoryControl.js'
// A session slot is not inferred from the latest print or a listing exchange.
const names=['pre','regular','post']
const positive=x=>Number.isFinite(x)&&x>0
const stamp=x=>typeof x==='string'?Date.parse(x):NaN
const date=/^\d{4}-\d{2}-\d{2}$/
const ny=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const stampDay=t=>Number.isFinite(t)?ny.format(t):null
const unavailable={
 trade_reverification_pending:'原成交已撤销，等待来源复核',unverified_trade_identity:'旧成交缺少可核验身份',conflicting_observation:'相同时刻的来源证据冲突，暂不显示',
 calendar_unavailable:'交易日历不可用',no_verified_session:'没有可核实的交易日',no_observed_iex_trade:'未记录到该时段的 IEX 成交',
 unsupported_iex_instrument:'此标的不在 IEX 覆盖范围',special_session_window_unverified:'该特殊交易日的时段未核实',session_not_started:'此交易日的该时段尚未开始'
}
const why={
 baseline_reverification_pending:'常规基准正在重新核验，本时段成交仍单独有效',
 no_prior_verified_session:'前一交易日未核实',baseline_after_event:'基准晚于成交',baseline_not_available:'没有可用基准',
 baseline_not_near_regular_close:'未取得接近常规收盘的基准',baseline_not_reconciled:'常规末笔尚未校正',
 no_regular_close_reference:'没有常规收盘参考',nonfinite_comparison:'涨跌不可计算'
}
export function sessionPanel(q){
  if(!q?.sessionQuotes||!q?.sessionQuoteStatus)return null // v1 backend fallback
  const known=q.sessionProvider==='alpaca'&&q.sessionFeed==='iex'&&q.sessionVenue==='IEXG'&&q.sessionZone==='America/New_York'
  const sd=date.test(q.sessionDate||'')?q.sessionDate:null, at=utcKey(q.sessionQuotesAt)
  const topAt=utcKey(q.eventTime)
  const comparable=topAt&&q.venueCode==='V'&&q.source==='alpaca'&&q.feed==='iex'&&q.currency==='USD'&&
    !q.invalidateQuote&&q.isMock!==true&&positive(q.price)&&names.includes(q.session)&&stampDay(stamp(q.eventTime))===q.tradingDate
  const newDay=!!(known&&comparable&&sd&&q.tradingDate>sd)
  const slots=names.map(phase=>{
    const status=q.sessionQuoteStatus[phase],o=q.sessionQuotes[phase],t=stamp(o?.eventTime),tk=utcKey(o?.eventTime)
    const fail=s=>({phase,price:null,status:s})
    if(!known)return fail('来源或成交场所未核实')
    if(newDay)return fail('已出现新交易日成交，等待新分时核验')
    if(status!=='observed')return fail(unavailable[status]||'时段状态未核实')
    const lastEvent=comparable&&tk?eventWindow(q):null, slotEvent=tk?eventWindow(o):null
    const relation=eventRelation(lastEvent,slotEvent)
    const corrected=relation===0&&lastEvent.marker?.sameExecutionCorrected===true&&
      lastEvent.start===slotEvent.start&&lastEvent.end===slotEvent.end&&
      slotEvent.marker?.sameExecutionCorrected!==true&&q.price!==o.price
    if(comparable&&sd===q.tradingDate&&phase===q.session&&tk&&(relation===null?topAt>tk:relation>0||corrected))
      return fail('本时段已有较新成交，等待分时核验')
    if(!sd||!tk||!o||o.tradingDate!==sd||o.session!==phase||stampDay(t)!==sd||!positive(o.price)||
      o.source!=='alpaca'||o.feed!=='iex'||o.venue!=='IEXG'||o.currency!=='USD'||o.basis!=='observed_iex_trade')return fail('成交日期、价格或来源未核实')
    const bt=stamp(o.baselineTime),bk=utcKey(o.baselineTime),bd=o.baselineDate
    const eligible=o.baselineKind==='iex_reconciled_last_regular_minute'&&positive(o.baselinePrice)&&date.test(bd||'')&&
      stampDay(bt)===bd&&bk&&bk<=tk&&(phase==='post'?bd===sd:bd<sd)&&o.comparisonUnavailableReason===null
    const delta=o.price-o.baselinePrice,pct=delta/o.baselinePrice*100
    const consistent=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b))
    const agreed=eligible&&consistent(o.change,delta)&&consistent(o.changePercent,pct)
    return {phase,price:o.price,observed:o.eventTime,date:sd,baseline:agreed?o.baselinePrice:null,baselineDate:agreed?bd:null,
      change:agreed?o.change:null,percent:agreed?o.changePercent:null,reason:agreed?null:(why[o.comparisonUnavailableReason]||'基准日期、价格或计算口径未核实')}
  })
  return {date:known?sd:null,previous:known&&q.sessionDateBasis==='previous_calendar_session',checkedAt:known?at:null,newDay,slots}
}

const sessionFields=['sessionDate','sessionDateBasis','sessionFeed','sessionProvider','sessionVenue','sessionZone','sessionQuotes','sessionQuoteStatus','sessionQuotesAt']
const verifiedEnvelope=q=>q?.sessionProvider==='alpaca'&&q.sessionFeed==='iex'&&q.sessionVenue==='IEXG'&&q.sessionZone==='America/New_York'&&
 q.sessionQuoteStatus&&q.sessionQuotes&&names.every(n=>typeof q.sessionQuoteStatus[n]==='string'&&Object.hasOwn(q.sessionQuotes,n))
export function mergeSessionEvidence(row,prior,msg){
  if(!msg||msg.isMock===true)return row
  if(prior?.symbol!==msg.symbol)prior=null
  const pt=utcKey(prior?.sessionQuotesAt),nt=utcKey(msg.sessionQuotesAt),has=nt&&verifiedEnvelope(msg)
  const voided=msg.invalidateQuote===true&&row?.invalidateQuote===true,hold=prior?.sessionEvidenceHeld===true
  const rev=msg.quoteRevision??0,prevRev=prior?.quoteRevision??0
  if(msg.quoteRevision!=null&&rev<prevRev)return row
  if(!row&&!has)return row
  if(!row)row={symbol:msg.symbol}
  let chosen=null,mask=false
  if(has&&(!pt||nt>pt)){
    const explicit=names.some(k=>['trade_reverification_pending','baseline_reverification_pending'].includes(msg.sessionQuoteStatus[k])||
      msg.sessionQuotes[k]?.comparisonUnavailableReason==='baseline_reverification_pending')
    if(!hold||explicit||msg.quoteRevision>=prevRev)chosen=msg
    else mask=true
  }else if(has&&nt===pt&&verifiedEnvelope(prior)){
    chosen=prior
    const slots={...prior.sessionQuotes},states={...prior.sessionQuoteStatus}
    for(const n of names)if(states[n]!==msg.sessionQuoteStatus[n]||JSON.stringify(slots[n])!==JSON.stringify(msg.sessionQuotes[n])){
      slots[n]=null;states[n]='conflicting_observation'
    }
    chosen={...prior,sessionQuotes:slots,sessionQuoteStatus:states}
  }else if(voided||hold){mask=true}
  else if(pt)chosen=prior
  else return row // older server with a complete untimestamped v1 view
  const out={...row};for(const k of sessionFields)delete out[k];delete out.sessionEvidenceHeld
  if(mask){if(pt)out.sessionQuotesAt=prior.sessionQuotesAt;out.sessionEvidenceHeld=true}
  else if(chosen)for(const k of sessionFields)if(Object.hasOwn(chosen,k))out[k]=chosen[k]
  return Object.keys(out).length===Object.keys(row).length&&Object.keys(out).every(k=>Object.is(out[k],row[k]))?row:out
}

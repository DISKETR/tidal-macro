import {stamp} from './closed.js'
import {instrumentSource,matchesInstrument} from './evidence.js'
import {cashSession,closeMinutes,day,dayTime,freshness,researchDate,utcDate,validDay,weekday} from './freshness.js'
import {cachedAt,marketSeriesName} from './market.js'
import {observation} from './observation.js'

// Only public market instruments. Neither report text, practice results nor
// URLs from local storage can introduce a data source or a navigation target.
const units={btc:'USD',eth:'USD',nasdaq:'点',spx:'点',vix:'点',us2y:'%',us10y:'%',real:'%',
  usd:'点',gold:'USD/盎司',oil:'USD/桶'}
export const evidenceMetrics=Object.freeze(Object.entries(units).map(([id,unit])=>
  Object.freeze({id,label:marketSeriesName(id),unit,...instrumentSource(id)})))
const known=id=>typeof id==='string' && Object.hasOwn(units,id)
const lastMinute=Date.parse('9999-12-31T23:59:59.999+08:00')
const clock=t=>Number.isSafeInteger(t) && t>=0 && t<=lastMinute
const rate=id=>units[id]==='%'
const fields=['metric','date','value','asOf','retrievedAt','snapshotAt']
const observed=p=>p.asOf===p.date ? dayTime(p.date) : stamp(p.asOf)

// Validate receipts at their original save time, never against today's
// market. Only a review can use a historical day in place of a quote clock.
export function evidenceOK(point,metric,now,dueAt) {
  if (!known(metric) || !clock(now) || !point || Object.keys(point).length!==fields.length ||
      !fields.every(key=>Object.hasOwn(point,key)) || point.metric!==metric) return false
  const {date,value,asOf,retrievedAt,snapshotAt}=point
  const source=observed(point), collected=stamp(retrievedAt), batch=stamp(snapshotAt)
  if (!validDay(date) || !Number.isFinite(value) || (!rate(metric) && value<=0) ||
      !(source<=collected && collected<=batch && batch<=now && now-collected<=2*day) ||
      utcDate(source)!==date) return false
  if (rate(metric) && (asOf!==date || !weekday(date) || date>researchDate(collected))) return false
  if (Object.hasOwn(closeMinutes,metric) && !cashSession(date)) return false
  if (dueAt!==undefined) {
    if (!clock(dueAt) || source<dueAt) return false
    if (asOf===date) return rate(metric) || date<utcDate(collected)
  }
  return freshness(metric,{asOf,retrievedAt,points:[[date,value]]},now).usable
}

export function evidencePairOK(baseline,point) {
  return !!baseline && !!point && known(baseline.metric) && baseline.metric===point.metric &&
    observed(baseline)<observed(point) && stamp(baseline.retrievedAt)<stamp(point.retrievedAt) &&
    stamp(baseline.snapshotAt)<stamp(point.snapshotAt)
}

function read(series,metric,now) {
  if (!known(metric)) return {issue:'未选择可核对指标'}
  const s=series?.[metric]
  if (!Array.isArray(s?.points) || !s.points.length) return {issue:'行情缺测，等待可核实的批次'}
  if (!clock(now) || s.derived || !matchesInstrument(metric,s) ||
      (s.failedYears!=null && !Array.isArray(s.failedYears) && typeof s.failedYears!=='string'))
    return {issue:'指标来源或口径待核实'}
  const record=observation(metric,s,now)
  if (!record.usable) return {issue:record.issue || (record.expired || record.cached || record.previous
    ? record.label : record.reason || record.label)}
  return {s,points:record.points}
}

function receipt(metric,s,[date,value]) {
  return {metric,date,value,asOf:date===s.points.at(-1)[0] ? s.asOf : date,
    retrievedAt:s.retrievedAt,snapshotAt:s.snapshotAt}
}

export function captureEvidence(series,metric,now) {
  const {s,points,issue}=read(series,metric,now)
  if (issue) return {point:null,issue}
  const row=points.at(-1)
  const point=receipt(metric,s,row)
  return row.length===2 && evidenceOK(point,metric,now)
    ? {point,issue:''} : {point:null,issue:'事前观测或时点待核实'}
}

export function evidenceChange(metric,baseline,point,dueAt) {
  if (!clock(dueAt) || !evidencePairOK(baseline,point) || metric!==point.metric ||
      observed(point)<dueAt) return ''
  const delta=(point.value-baseline.value)*100/(rate(metric) ? 1 : baseline.value)
  if (!Number.isFinite(delta)) return ''
  const change=delta===0 ? '持平' : (Math.abs(delta)<.01 ? (delta>0 ? '升幅' : '降幅')+'不足 0.01'
    : (delta>0 ? '+' : '−')+Math.abs(delta).toFixed(2))+(rate(metric) ? ' bp' : '%')
  const minutes=Math.floor((observed(point)-dueAt)/60000)
  const lag=point.asOf===point.date
    ? '日值 · 距到期日 '+((dayTime(point.date)-dayTime(utcDate(dueAt)))/day)+' 天（UTC）'
    : minutes>=1440 ? '到期后 '+Math.floor(minutes/1440)+' 天 '+Math.floor(minutes%1440/60)+' 小时'
    : minutes ? '到期后 '+minutes+' 分钟' : '到期当分钟'
  const reference=['btc','eth','usd','gold','oil'].includes(metric) ? ' · 快照参考' : ''
  return '较事前 '+change+' · '+lag+reference
}

export function compareEvidence(series,metric,baseline,createdAt,dueAt,now) {
  const missing=issue=>({point:null,change:'',issue})
  if (!clock(now) || !clock(dueAt) || !clock(createdAt) || dueAt<=createdAt) return missing('复查时点待核实')
  if (now<dueAt) return missing('尚未到期')
  if (!baseline) return missing('未留事前基准，不作事后补录')
  if (!evidenceOK(baseline,metric,createdAt)) return missing('事前基准待核实')
  const {s,points,issue}=read(series,metric,now)
  if (issue) return missing(issue)
  // A daily history provides no intraday timestamp. A same-day observation
  // may predate the deadline. Only the live endpoint carries a quote clock.
  if (dayTime(points[0][0])>dueAt+day) return missing('到期附近缺档，无法确定首个观测')
  const row=s.points.find(entry=>Array.isArray(entry) && (dayTime(entry[0])>=dueAt ||
    (entry===s.points.at(-1) && stamp(s.asOf)>=dueAt)))
  if (!row) return missing('尚无到期后可核实的观测')
  if (!points.includes(row)) return missing('首个到期观测缺测或重复，暂不比较')
  const point=receipt(metric,s,row)
  if (cachedAt(s,point.date)) return missing('到期观测沿用缓存，暂不比较')
  if (row.length!==2 || !evidenceOK(point,metric,now,dueAt) || !evidencePairOK(baseline,point))
    return missing('到期观测或批次待核实')
  const change=evidenceChange(metric,baseline,point,dueAt)
  return change ? {point,change,issue:''} : missing('变化无法核实')
}

import {common, pct} from '../lib/research.ts'
import {day,validDay} from './freshness.js'
import {comparisonNote} from './observation.js'

export function chartLock(from,to,days) {
  return validDay(from) && validDay(to) && from<to && (Date.parse(to)-Date.parse(from))/day<=days
    ? {chartFrom:from,chartTo:to} : null
}

export const dateSpan=dates=>dates.length>=2 ? [dates[0],dates.at(-1)] : null
export const dateIndexText=(date,index,length)=>date+' · 第 '+(index+1)+' / '+length+' 期'

export function calendarDependencyNote(records,hidden,dates,locked,name) {
  if (!locked || !hidden.length) return ''
  const status=comparisonNote(records,hidden,dates)
  return '未绘制的 '+hidden.map(name).join('、')+' 仅约束锁定日历'+(status?' · '+status:'')
}

export function chartRebaseNote(all,dates,mixed) {
  const changes=[]
  if (all[0]!==dates[0]) changes.push((mixed?'起点':'基准')+' '+all[0]+' → '+dates[0])
  if (all.at(-1)!==dates.at(-1)) changes.push('末日 '+all.at(-1)+' → '+dates.at(-1))
  if (!changes.length) changes.push('首末日不变，中间共同观测日有变')
  changes.push('共同观测 '+all.length+' → '+dates.length+' 期')
  return changes.join('；')
}

export function plotWindow(series,assets,visible,{days,chartFrom,chartTo}) {
  const lock=chartLock(chartFrom,chartTo,days)
  // Selection is distinct from availability. A locked calendar still needs
  // hidden legs; an unlocked chart only needs the currently visible legs.
  const unavailable=(lock ? assets : visible).filter(key=>!series[key]?.points?.length)
  if (unavailable.length) return {dates:[],values:[],unavailable,...(lock ? {lockMissing:true} : {})}
  if (!lock) return common(visible.map(key=>series[key]),days)
  // Only the sorted intersection of real observations can be drawn. A
  // locked window uses the whole selected basket for the calendar, then
  // projects those rows onto the visible series without renormalizing.
  const bounded=assets.map(key=>{
    const {points=[]}=series[key] || {}
    return {points:points.filter(([d])=>d>=chartFrom && d<=chartTo)}
  })
  const base=common(bounded,days)
  if (base.dates[0]!==chartFrom || base.dates.at(-1)!==chartTo) {
    return {dates:[],values:[],lockMissing:true}
  }
  return {dates:base.dates,values:visible.map(key=>base.values[assets.indexOf(key)])}
}

export function mainRecovery(series,visible,days,ranges) {
  for (const [size,name] of ranges) {
    if (size<=days) continue
    const result=common(visible.map(k=>series[k]),size)
    if (result.dates.length>=2) return {days:size,name,count:result.dates.length}
  }
}

export function lowFrequencySubset(series,visible,days) {
  const removed=visible.filter(key=>['月度','周度','不定期'].includes(series[key]?.frequency))
  const remaining=visible.filter(key=>!removed.includes(key))
  if (removed.length && common(remaining.map(k=>series[k]),days).dates.length>=2) return removed
  return []
}

function standardScores(row) {
  // common() has already kept only finite observations. A translation and
  // a positive scale leave the population standard score unchanged. Taking
  // differences first avoids rounding a large mean away from the inputs.
  const first=row[0]
  let offsets=row.map(v=>v-first)
  const peakOf=values=>values.reduce((peak,v)=>Math.max(peak,Math.abs(v)),0)
  let peak=peakOf(offsets)
  if (peak===0) return row.map(()=>0) // Exact equality, not a tolerance.
  if (!Number.isFinite(peak)) {
    // Opposite-sign finite endpoints can overflow on subtraction. Only in
    // that case halve them first, so genuine subnormal differences survive.
    offsets=row.map(v=>v/2-first/2)
    peak=peakOf(offsets)
  }
  const scaled=offsets.map(v=>v/peak)
  const mean=scaled.reduce((sum,v)=>sum+v,0)/row.length
  const sd=Math.sqrt(scaled.reduce((sum,v)=>sum+(v-mean)**2,0)/row.length)
  return scaled.map(v=>+((v-mean)/sd).toFixed(3))
}

export function plotValues(values,mixed) {
  return values.map(row=>mixed ? standardScores(row) : row.map(v=>+pct(row[0],v).toFixed(4)))
}

import {stamp} from './closed.js'
import {storyAssets,storyWindow} from './eventContext.js'
import {cashSession,day,dayTime,researchDate,utcDate,validDay,weekday} from './freshness.js'
import {cachedAt} from './market.js'
import {observation} from './observation.js'

// Choose dates independently of the available rows. Missing observations
// must not lengthen a comparison or shift it to another trading day.
function adjacent(date,step,session) {
  const start=dayTime(date)
  for (let i=1;i<=7;i++) {
    const candidate=utcDate(start+step*i*day)
    if (validDay(candidate) && session(candidate)) return candidate
  }
}

export function newsWindow(id,series,iso,now) {
  const time=stamp(iso)
  const empty={date:null,before:null,across:null}
  if (!Number.isFinite(time) || !Number.isFinite(now) || !Number.isFinite(new Date(now).getTime()) ||
      time>now || iso.slice(11,13)==='24')
    return {...empty,notice:'报道时间待核实。'}
  const date=utcDate(time)
  if (!storyAssets.includes(id) || !validDay(date) ||
      (series?.failedYears!=null && !Array.isArray(series.failedYears)))
    return {...empty,date,notice:'行情口径待核实。'}

  const source=stamp(series?.asOf)
  const sourceDay=Number.isFinite(source) ? utcDate(source) : series?.asOf
  const collected=stamp(series?.retrievedAt)
  if (!((Number.isFinite(source) ? source : dayTime(sourceDay))<=collected))
    return {...empty,date,notice:'行情时点待核实。'}
  const record=observation(id,series,now)
  const {points}=storyWindow(record.points,iso)
  const cash=id==='nasdaq' || id==='mstr'
  const bond=id==='us2y'
  // Use the original collection time, even when a newer snapshot embeds
  // an older Treasury reading. The feed discloses a date, not a quote time.
  const bondCutoff=bond && researchDate(collected)
  // Cash holidays do not certify closures for Treasury, FX or futures.
  const session=cash ? cashSession : id==='btc' || id==='eth' ? ()=>true : weekday
  const p=adjacent(date,-1,session)
  const b=p && adjacent(p,-1,session)
  const a=adjacent(date,1,session)
  const values=new Map(points)
  const today=utcDate(now)
  let cached=false

  function value(d) {
    if (!values.has(d) || d>=today) return
    if (bond && (d>bondCutoff || (d===sourceDay && series.asOf!==d))) return
    // observation already excludes unsettled cash quotes. For 24h feeds
    // even an old last quote cannot establish that day's final value.
    if (d===sourceDay && !cash && !bond) return
    if (cachedAt(series,d)) {
      cached=true
      return
    }
    return values.get(d)
  }
  function interval(from,to) {
    const start=value(from),end=value(to)
    if (!Number.isFinite(start) || !Number.isFinite(end) || dayTime(to)-dayTime(from)>7*day) return null
    const change=bond ? (end-start)*100 : (end-start)/start*100
    if (!Number.isFinite(change)) return null
    return {from,to,start,end,change,unit:bond?'bp':'%'}
  }
  const before=interval(b,p),across=interval(p,a)
  const notice=[
    cached && '缓存端点不参与计算。',
    record.expired && '采集已过期，仅供历史参考。',
    (!before || !across) && '缺少完整日线的区间暂不计算。'
  ].filter(Boolean).join('')
  return {date,before,across,notice}
}

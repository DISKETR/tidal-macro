import {bj} from '../lib/events.ts'
import {cachedAt} from './market.js'

export const day = 86400000
const minute = 60000
const ny = new Intl.DateTimeFormat('en-US',{
  timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',
})
export const utcDate = time => new Date(time).toISOString().slice(0,10)
// The same UTC dates recur across charts and cards. Reuse only the
// round-tripped day, never the quote, its session or the viewing clock.
const dayTimes=new Map()
export function dayTime(date) {
  if (typeof date!=='string') return NaN
  const hit=dayTimes.get(date)
  if (hit!==undefined) return hit
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return NaN
  const time=Date.parse(date)
  if (!Number.isFinite(time) || utcDate(time)!==date) return NaN
  if (dayTimes.size>=4096) dayTimes.clear()
  dayTimes.set(date,time)
  return time
}
export const validDay = date => Number.isFinite(dayTime(date))
export const weekday = date => ![0,6].includes(new Date(date).getUTCDay())
export function previousWeekday(date) {
  let cursor = Date.parse(date)
  do { cursor-=day } while (!weekday(cursor))
  return utcDate(cursor)
}

export function newYork(time) {
  const parts = Object.fromEntries(ny.formatToParts(time).map(p=>[p.type,p.value]))
  return {date: [parts.year,parts.month,parts.day].join('-'), minutes:Number(parts.hour)*60 + Number(parts.minute)}
}

// Conservative comparison cutoff, not an exchange calendar. On a holiday or
// early close we can miss an alert. We never infer a close or fill a price.
export function researchDate(now) {
  const {date,minutes} = newYork(now)
  return weekday(date) && minutes>=17*60 ? date : previousWeekday(date)
}

const timed = stamp => typeof stamp==='string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(stamp) &&
  Number.isFinite(Date.parse(stamp))
export const bjTime = stamp => timed(stamp) ? bj(stamp,true) : '时刻未收录'

const sessionKeys = ['nasdaq','spx','vix','us10y','us2y','real']
// New York regular-session thresholds. VIX dissemination runs 15 minutes longer.
export const closeMinutes = {nasdaq:16*60, spx:16*60, vix:16*60+15}

// Confirmed common early closes for Nasdaq and NYSE / NYSE Arca cash markets.
// https://www.nasdaq.com/market-activity/stock-market-holiday-schedule
// https://www.nyse.com/trade/hours-calendars
// Do not apply these to the VIX index, options, or the 17:00 research cutoff.
const cashEarly=new Set(['2026-11-27','2026-12-24','2027-11-26'])
export const marketCloseMinutes=(key,date)=>key!=='vix' && cashEarly.has(date) ? 13*60 : closeMinutes[key]

// Conservative closure exclusions for ETF flows and the intraday screen.
// See README for the official calendars and the 2025 day of mourning.
// Retain the conservative 17:00 ET cutoff even on early-close days.
const closures={
  2024:'01-01 01-15 02-19 03-29 05-27 06-19 07-04 09-02 11-28 12-25',
  2025:'01-01 01-09 01-20 02-17 04-18 05-26 06-19 07-04 09-01 11-27 12-25',
  2026:'01-01 01-19 02-16 04-03 05-25 06-19 07-03 09-07 11-26 12-25',
  2027:'01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 11-25 12-24',
  2028:'01-17 02-21 04-14 05-29 06-19 07-04 09-04 11-23 12-25',
}

export function knownSession(date) {
  if (!validDay(date) || !weekday(date)) return false
  const holidays=closures[date.slice(0,4)]
  return !!holidays && !holidays.includes(date.slice(5))
}

export const cashSession=date=>validDay(date) &&
  (date>='2024-01-01' && date<'2029-01-01' ? knownSession(date) : weekday(date))

// Special VIX publication sessions can supply a historical observation,
// but a cash-market holiday is not proof of that index's closing time.
export const confirmedClose=(key,date,quote)=>Object.hasOwn(closeMinutes,key) &&
  cashSession(date) && quote?.date===date && quote.minutes>=marketCloseMinutes(key,date)

export function flowIssue(s,now) {
  const date=s?.points?.at(-1)?.[0]
  if (!knownSession(date) || date<'2024-01-11') return '交易日待核实'
  const collected=timed(s.retrievedAt) ? Date.parse(s.retrievedAt) : NaN
  const batch=s.snapshotAt===undefined ? now : timed(s.snapshotAt) ? Date.parse(s.snapshotAt) : NaN
  // Waiting or reusing a cache cannot turn a morning reading into a final.
  if (!(collected<=batch && batch<=now) || date>researchDate(collected) ||
      (s.asOf!==undefined && s.asOf!==date)) return '披露时间待核实'
  return ''
}

// Keep the period, source quote and retrieval timestamps independent. A
// successful fetch must never promote an older observation to today's value.
export function freshness(key, s, now) {
  const [date,value] = s?.points?.at(-1) ?? []
  const {frequency,asOf,retrievedAt} = s || {}
  const fallback = cachedAt(s,date) ? '缓存 · ' : cachedAt(s,s?.points?.at(-2)?.[0]) ? '前值缓存 · ' : ''
  const monthly = frequency==='月度'
  const isFlow = key==='etf' || key.endsWith('Flow')
  const pendingFlow = isFlow && flowIssue(s,now)
  const period = !validDay(date) ? '日期未收录' : monthly ? '统计月 '+date.slice(0,7)
    : isFlow ? (pendingFlow?'待核实日期 ':'已披露交易日 ')+date : frequency==='周度' ? '周度观测 '+date : date
  const status = (label,usable=false) => ({date,period,usable:usable && !fallback,
    label:fallback+label})
  if (!Number.isFinite(value) || !validDay(date)) return status('缺测')
  if (pendingFlow) return status(pendingFlow)
  const sourceTime = timed(asOf) ? Date.parse(asOf) : null
  const collected = timed(retrievedAt) ? Date.parse(retrievedAt) : null
  if (Date.parse(date)>now || sourceTime>now || collected>now ||
      (asOf && (sourceTime===null ? asOf!==date : utcDate(sourceTime)!==date))) return status('时点待核实')
  const ageDays = (Date.parse(utcDate(now))-Date.parse(date))/day
  if (monthly) {
    const when=new Date(now), month=new Date(date)
    const age=(when.getUTCFullYear()-month.getUTCFullYear())*12+when.getUTCMonth()-month.getUTCMonth()
    return status(age>2 ? '超过两个月' : '按月披露')
  }
  if (frequency==='周度') return status(ageDays>14 ? '超过两周' : '周度数据')
  if (isFlow) {
    const cutoff=researchDate(now)
    if (date===cutoff) return status('日终披露')
    return status(date<previousWeekday(previousWeekday(cutoff)) ? '披露滞后 · 待核实' : '跨日披露')
  }
  if (sessionKeys.includes(key)) {
    const cutoff=researchDate(now)
    if (!weekday(date)) return status('交易日待核实')
    if (date>cutoff) return status('当日参考 · 暂不比较')
    if (date<cutoff) return status('较早交易日')
    if (Object.hasOwn(closeMinutes,key)) {
      if (sourceTime===null) return status('收盘时点待核实')
      const quote=newYork(sourceTime)
      if (!cashSession(date)) return status(key==='vix' ? '特殊交易日 · 收盘待核实' : '交易日待核实')
      if (!confirmedClose(key,date,quote)) return status('盘中读数')
    }
    return status('最近交易日',true)
  }
  if (key==='btc' || key==='eth' || frequency==='滚动 24h' || frequency==='最新快照') {
    if (sourceTime===null) return status(ageDays>1 ? '已过期' : '报价时刻未收录')
    const age=now-sourceTime
    if (age>=day) return status('已过期')
    if (age>45*minute) return status('延迟')
    return status('近 45 分钟快照',true)
  }
  if (key==='usd' || key==='gold' || key==='oil' || key==='oi') {
    if (ageDays>1) return status('较早观测')
    if (sourceTime===null) return status('时刻未收录')
    if (now-sourceTime>=day) return status('已过期')
    return status(ageDays ? '昨日观测' : '当日快照',true)
  }
  if (frequency==='不定期') return status('不定期披露')
  return status(ageDays>1 ? '较早观测' : ageDays ? '昨日观测' : '当日观测')
}

// The BTC page and the report use the same observation cutoff. Daily crypto
// bars run every day. The macro screen permits the intervening weekends and
// cash-market holidays, without inferring any missing observations.
function follows(key,start,end) {
  const delta=dayTime(end)-dayTime(start)
  if (delta===day) return true
  if (!['real','usd','nasdaq'].includes(key) || !(delta>day && delta<=7*day)) return false
  for (let t=dayTime(start)+day;t<dayTime(end);t+=day)
    if (cashSession(utcDate(t))) return false
  return true
}

export function btcEvidenceIssue(m,key,now) {
  const s=m[key],date=s?.points?.at(-1)?.[0]
  if (!validDay(date) || !Number.isFinite(s.points.at(-1)[1])) return '观测缺失'
  const clock=t=>timed(t) && validDay(t.slice(0,10)) ? Date.parse(t) : NaN
  const collected=clock(s.retrievedAt),batch=clock(s.snapshotAt)
  const source=s.asOf===date ? dayTime(date) : clock(s.asOf)
  if (!(source<=collected && collected<=batch && batch<=now)) return '时点待核实'
  if (cachedAt(s,date)) return '沿用缓存'
  if (key==='etf') {
    const pending=flowIssue(s,now)
    if (pending) return pending
    if (date!==researchDate(now)) return freshness(key,s,now).label
  }
  if (date!==m.btc?.points.at(-1)?.[0]) return '与 BTC 跨日'
  if (key==='etf') return ''
  if (['longliq','shortliq','liquidations'].includes(key)) {
    if (s.frequency!=='滚动 24h' || s.asOf!==m.liquidations?.asOf || s.points.at(-1)[1]<0)
      return '清算窗口待核实'
  } else {
    const [start,prior]=s.points.at(-2) || []
    if (!Number.isFinite(prior) || (key!=='real' && !prior) || cachedAt(s,start) ||
        !follows(key,start,date)) return '前值缺失或不连续'
  }
  if (key==='stable'||key==='fear') return s.asOf===date && s.frequency==='日度' ? '' : '统计期待核实'
  const status=freshness(key,s,now)
  return status.usable ? '' : status.label
}

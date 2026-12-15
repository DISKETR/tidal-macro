import {pct} from '../lib/research.ts'
import {stamp} from './closed.js'
import {matchesInstrument} from './evidence.js'
import {knownSession,newYork,utcDate} from './freshness.js'
import {cachedAt} from './market.js'

const minute=60000
const keys=['gold','usd']
export const goldRule={gold:50,usd:20,skew:15,age:30,min:10,max:45,cutoff:13}

// The collector stores at most eight fractional digits. Compare basis points
// before formatting, including equality at each threshold.
const units=value=>Math.round(value*1e8)
function reached(from,to,bps) {
  const base=BigInt(units(from))
  return (BigInt(units(to))-base)*10000n>=base*BigInt(bps)
}

function read(key,s,now) {
  if (!matchesInstrument(key,s) || s.derived) return {reason:'来源或计价口径待核实'}
  const rows=s.points
  const row=Array.isArray(rows) && rows.at(-1)
  if (!Array.isArray(row)) return {reason:'缺少最新报价'}
  const [date,value]=row
  if (cachedAt(s,date)) return {reason:'沿用缓存，暂停比较'}
  if (!(Number.isFinite(value) && value>0 && Number.isSafeInteger(units(value)) &&
      units(value)/1e8===value) || rows.slice(0,-1).some(p=>p?.[0]>=date)) {
    return {reason:'价格无效或观测日重复、乱序'}
  }
  // Only the last daily value has an associated regularMarketTime. Previous
  // daily rows, settlement prices and retrieval times are never baselines.
  const time=stamp(s.asOf), retrieved=stamp(s.retrievedAt), batch=stamp(s.snapshotAt)
  if (!(time<=retrieved && retrieved<=batch && batch<=now) || date!==utcDate(time) ||
      !/T\d\d:\d\d:\d\d(?:\.000)?Z$/.test(s.asOf)) return {reason:'缺少可信的源端报价或采集时刻'}
  const ny=newYork(time)
  // Exclude known US closures and stop before the afternoon. This is a
  // deliberately narrow screen, not a futures exchange trading calendar.
  if (!knownSession(date) || ny.date!==date || ny.minutes>=goldRule.cutoff*60)
    return {reason:'不在纽约同日观察时段'}
  const bucket=Math.floor(time/minute)
  const until=Math.min(time+goldRule.age*minute,(bucket+goldRule.cutoff*60-ny.minutes)*minute)
  if (now>=until) return {reason:'报价已过期或观察时段已结束'}
  return {date,value,time,retrieved,batch,bucket,until,unit:s.unit}
}

// Advance once for each incoming snapshot, independent of which page is open.
// Keep only the two paired readings in memory. Repeated syncs and clock ticks
// cannot create a pair or extend the lifetime of a quote.
export function observeGoldDollar(previous,market,now) {
  const gold=read('gold',market.gold,now), usd=read('usd',market.usd,now)
  if (gold.reason || usd.reason) return {reason:gold.reason || usd.reason}
  if (gold.batch!==usd.batch || gold.bucket!==usd.bucket ||
      Math.abs(gold.time-usd.time)>goldRule.skew*1000) return {reason:'两项报价未在同一分钟对齐'}
  const end={gold,usd}
  const until=Math.min(gold.until,usd.until)
  const start=previous?.end
  const waiting={end,until,reason:'保持网站打开，等待下一组报价'}
  if (!start || start.gold.date!==gold.date) return waiting
  if (gold.batch>=start.gold.batch && keys.every(k=>start[k].time===end[k].time &&
      start[k].value===end[k].value && end[k].retrieved>=start[k].retrieved)) return {...previous,end}
  // Revisions, reversed clocks and gaps break the run. A stale or partial
  // incoming pair never resurrects a previous hit.
  if (gold.batch<=start.gold.batch || keys.some(k=>end[k].retrieved<=start[k].retrieved ||
      end[k].time<=start[k].time)) return {reason:'报价未同步前进，等待新起点'}
  if (keys.some(k=>{
    const span=end[k].time-start[k].time
    return span<goldRule.min*minute || span>goldRule.max*minute
  })) return {...waiting,reason:'观测间隔不符，重新取起点'}
  const moves=keys.map(k=>pct(start[k].value,end[k].value))
  const passed=keys.map(k=>reached(start[k].value,end[k].value,goldRule[k]))
  const hit=passed.every(Boolean)
  return {start,end,until,moves,passed,hit,valid:(previous.valid || 0)+1,
    matches:(previous.matches || 0)+Number(hit),streak:hit ? (previous.streak || 0)+1 : 0}
}

export function currentGoldDollar(observation,now) {
  if (!observation?.end) return observation || {reason:'等待快照'}
  if (!(observation.end.gold.batch<=now && now<observation.until))
    return {reason:'报价已过期或观察时段已结束'}
  return observation
}

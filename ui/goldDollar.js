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

// An interrupted session retains timestamps only. Replaying an old quote in
// a later envelope must not establish even the first post-recovery baseline.
export function interruptGoldDollar(previous,market,now,reason='同步中断，暂停盘中比较') {
  const fence={...previous?.fence}
  for (const k of keys) {
    const last=previous?.end?.[k] || previous?.anchor?.[k]
    const source=market?.[k]
    const time=stamp(source?.asOf), retrieved=stamp(source?.retrievedAt), batch=stamp(source?.snapshotAt)
    const ordered=time<=retrieved && retrieved<=batch && batch<=now
    fence[k]={
      time:Math.max(fence[k]?.time || 0,last?.time || 0,ordered ? time : 0),
      retrieved:Math.max(fence[k]?.retrieved || 0,last?.retrieved || 0,ordered ? retrieved : 0)
    }
    fence.batch=Math.max(fence.batch || 0,last?.batch || 0,batch<=now ? batch : 0)
  }
  return {reason,fence}
}

// Advance once for each incoming snapshot, independent of which page is open.
// Keep only the two paired readings in memory. Repeated syncs and clock ticks
// cannot create a pair or extend the lifetime of a quote.
export function observeGoldDollar(previous,market,now,tick=performance.now()) {
  previous=currentGoldDollar(previous,now,tick)
  const pause=reason=>interruptGoldDollar(previous,market,now,reason)
  const gold=read('gold',market.gold,now), usd=read('usd',market.usd,now)
  if (gold.reason || usd.reason) return pause(gold.reason || usd.reason)
  if (gold.batch!==usd.batch || gold.bucket!==usd.bucket ||
      Math.abs(gold.time-usd.time)>goldRule.skew*1000) return pause('两项报价未在同一分钟对齐')
  const end={gold,usd}
  const fence=previous.fence
  if (fence && (gold.batch<=fence.batch || keys.some(k=>
      end[k].time<=fence[k].time || end[k].retrieved<=fence[k].retrieved)))
    return {fence,reason:'等待两项新报价，旧报价不参与比较'}
  const until=Math.min(gold.until,usd.until)
  const deadline=tick+(until-now)
  const start=previous.end || previous.anchor
  const waiting={end,until,deadline,reason:'保持网站打开，等待下一组报价'}
  if (!start || start.gold.date!==gold.date) return waiting
  if (gold.batch>=start.gold.batch && keys.every(k=>start[k].time===end[k].time &&
      start[k].value===end[k].value && end[k].retrieved>=start[k].retrieved)) {
    // A repeat cannot reset the monotonic budget or undo a latched expiry.
    return previous.anchor ? previous : {...previous,end}
  }
  // Revisions, reversed clocks and gaps break the run. A stale or partial
  // incoming pair never resurrects a previous hit.
  if (gold.batch<=start.gold.batch || keys.some(k=>end[k].retrieved<=start[k].retrieved ||
      end[k].time<=start[k].time)) return pause('报价未同步前进，等待新起点')
  if (keys.some(k=>{
    const span=end[k].time-start[k].time
    return span<goldRule.min*minute || span>goldRule.max*minute
  })) return {...waiting,reason:'观测间隔不符，重新取起点'}
  const moves=keys.map(k=>pct(start[k].value,end[k].value))
  const passed=keys.map(k=>reached(start[k].value,end[k].value,goldRule[k]))
  const hit=passed.every(Boolean)
  return {start,end,until,deadline,moves,passed,hit,valid:(previous.valid || 0)+1,
    matches:(previous.matches || 0)+Number(hit),streak:hit ? (previous.streak || 0)+1 : 0}
}

export function currentGoldDollar(observation,now,tick=performance.now()) {
  if (!observation?.end) return observation || {reason:'等待快照'}
  if (now<observation.end.gold.batch)
    return interruptGoldDollar(observation,null,now,'浏览器时钟待核实，等待新报价')
  if (now<observation.until && tick<observation.deadline) return observation
  // Latch the expiry. The last observed prices may still start a 10–45 minute
  // window with a genuinely newer pair, but never display the previous move.
  const {end:anchor,valid,matches,streak}=observation
  return {anchor,valid,matches,streak,reason:'报价已过期或观察时段已结束'}
}

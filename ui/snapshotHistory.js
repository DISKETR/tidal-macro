import {homeKeys,matchesInstrument} from './evidence.js'
import {cashSession,day,dayTime,knownSession,utcDate,validDay} from './freshness.js'
import {stamp} from './closed.js'
import {globalInfo,globalSeriesCheck} from './globalMarkets.js'
import {cachedAt} from './market.js'
import {observation} from './observation.js'

const prices=['nasdaq','spx','usd','vix','gold','oil']

// The optional bars are a separate layer. Never infer an open or a missing
// close, and do not rescue an invalid set by trimming the requested window.
function barsFor(item) {
  const bars=item.ohlc
  if (!Array.isArray(bars) || !bars.length || bars.length>1400) return null
  const quotes=new Map(item.points.filter(row=>Array.isArray(row)))
  const byDay=new Map()
  let last=''
  for (const row of bars) {
    if (!Array.isArray(row) || row.length!==5) return null
    const [date,open,high,low,close]=row
    if (!validDay(date) || date<=last || quotes.get(date)!==close ||
        ![open,high,low,close].every(v=>Number.isFinite(v) && v>0 && v<=1e9) ||
        low>Math.min(open,close) || high<Math.max(open,close)) return null
    byDay.set(date,row)
    last=date
  }
  return byDay
}

function missedSession(key,start,end) {
  const elapsed=dayTime(end)-dayTime(start)
  if (elapsed>5*day) return true
  // Only flag isolated missing sessions when the calendar is known.
  if (!['etf','nasdaq','spx'].includes(key)) return false
  for (let t=dayTime(start)+day;t<dayTime(end);t+=day) {
    const date=utcDate(t)
    if (date>='2024-01-01' && date<'2029-01-01' && cashSession(date)) return true
  }
  return false
}

export function snapshotHistory(m,key,now,observed) {
  const item=m?.[key],flow=key==='etf',price=prices.includes(key)
  const empty={points:[],breaks:new Set(),candles:null}
  if (!homeKeys.includes(key) || !matchesInstrument(key,item) || item.derived ||
      !Array.isArray(item.points) || !Number.isFinite(now) ||
      (item.failedYears && !Array.isArray(item.failedYears) && typeof item.failedYears!=='string')) return empty
  const check=globalSeriesCheck(m,key,now) ?? observation(key,item,now)
  const accepted=new Set(check.points)
  const points=[],breaks=new Set()
  let interrupted=false,omitted=false
  for (const row of item.points) {
    // The ETF source carries zero placeholders on market holidays.
    if (flow && Array.isArray(row) && row.length===2 && row[1]===0 &&
        validDay(row[0]) && row[0]>='2024-01-11' && row[0]<'2029-01-01' && !knownSession(row[0])) continue
    if (!accepted.has(row) || row.length!==2 || !validDay(row[0]) ||
        (flow && (row[0]<'2024-01-11' || !knownSession(row[0]))) ||
        !Number.isSafeInteger(Math.round(row[1]*1e8)) || Math.round(row[1]*1e8)/1e8!==row[1]) {
      interrupted=omitted=true
      continue
    }
    const previous=points.at(-1)?.[0]
    if (previous && previous>=row[0]) return empty
    if (previous && (interrupted || missedSession(key,previous,row[0]))) breaks.add(row[0])
    points.push(row)
    interrupted=false
  }
  if (!points.length || (observed!==undefined && (points.at(-1)[0]!==observed ||
      item.points.at(-1)!==points.at(-1)))) return empty
  const bars=price && barsFor(item)
  return {points,breaks,omitted,price,flow,
    candles:bars ? points.map(([date])=>bars.get(date) ?? null) : null,
    cached:points.some(([date])=>cachedAt(item,date))}
}

// Calendar windows end on the actual observed day, including month-end
// clamping for February. The all-history choice never fabricates coverage.
export function historyWindow(history,months) {
  const {points,candles,breaks}=history
  let start=0
  if (months && points.length) {
    const end=new Date(points.at(-1)[0])
    const first=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-months+1,0))
    first.setUTCDate(Math.min(end.getUTCDate(),first.getUTCDate()))
    const from=utcDate(first)
    start=points.findIndex(([date])=>date>=from)
  }
  const rows=points.slice(start),bars=candles?.slice(start)
  const count=bars?.filter(Boolean).length ?? 0
  return {rows,bars:count>=2 ? bars : null,missing:rows.length-count,gaps:rows.some(([date],i)=>i>0 && breaks.has(date))}
}

// Match globalMarkets.read's UTC cutoff, which may be later than the
// last verified point. Calendar months can be longer than 30/90 days.
export function historyDeskPatch(id,item,months,selected) {
  if (!homeKeys.includes(id) || !globalInfo(id) || !validDay(selected)) return null
  const collected=stamp(item?.retrievedAt),source=stamp(item?.asOf)
  if (!Number.isFinite(collected)) return null
  const sourceDay=Number.isFinite(source) ? utcDate(source) : item?.asOf
  const anchor=Math.min(dayTime(sourceDay),dayTime(utcDate(collected)))
  const age=(anchor-dayTime(selected))/day
  const min={1:30,3:90,12:365,0:1825}[months]
  const days=[30,90,365,1095,1825].find(n=>n>=min && n>=age)
  return days && age>=0 ? {days,deskDay:selected,through:null,chartFrom:null,chartTo:null} : null
}

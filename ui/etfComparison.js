import {matchesInstrument} from './evidence.js'
import {day,dayTime,knownSession,researchDate,utcDate,validDay,weekday} from './freshness.js'
import {compareReportClocks,workflowReportMicros} from './reportClock.js'

const first='2024-01-11'
const tftc={
  name:'美国现货 BTC ETF 净流量（TFTC 对照）',frequency:'美股交易日',unit:'百万美元',
  source:'The Commoner Bitcoin ETF Tracker by TFTC · Data provided by SoSoValue',
  url:'https://www.tftc.io/bitcoin-etf-flows',
  delay:'TFTC 合计 · CC BY 4.0 · 截取近期交易日，美元换算为百万美元并四舍五入，可能修订，不计入归因'
}
const keys=new Set([...Object.keys(tftc),'points','asOf','retrievedAt','snapshotAt','cached'])
const absent=(issue,status='invalid')=>({date:null,value:null,retrievedAt:null,snapshotAt:null,status,issue})

// Bound the search even when the viewing clock is outside the known calendar.
function recent(now) {
  const dates=[]
  if (!Number.isSafeInteger(now) || now<dayTime(first) || now>=Date.UTC(2029,0,1,5)) return dates
  let cursor=dayTime(researchDate(now))
  for (let i=0;i<30 && dates.length<10;i++,cursor-=day) {
    const date=utcDate(cursor)
    if (date>=first && knownSession(date)) dates.push(date)
  }
  return dates
}

function read(s,reference,now,cutoff) {
  if (s==null) return absent('未收录','missing')
  const matches=reference ? Object.entries(tftc).every(([k,v])=>s[k]===v)
    : matchesInstrument('etf',s) && s.delay==='仅采纳完整日终净申购，收盘后汇总。空白非零，不能用于当日盘中回测'
  if (!matches || Object.keys(s).some(k=>!keys.has(k)) ||
      (Object.hasOwn(s,'cached') && typeof s.cached!=='boolean'))
    return absent('来源或口径待核实')
  const {points,asOf,retrievedAt,snapshotAt,cached}=s
  if (!Array.isArray(points)) return absent('数据格式待核实')
  if (!points.length) return absent('未收录','missing')
  const collected=workflowReportMicros(retrievedAt)
  if (!cutoff || collected===undefined || workflowReportMicros(snapshotAt)===undefined ||
      compareReportClocks(retrievedAt,snapshotAt)>0 || compareReportClocks(snapshotAt,new Date(now).toISOString())>0)
    return absent('采集或快照时刻待核实')
  // Match feeds/market.py tftc_series. The 22:00 UTC publication guard
  // still applies in summer, separately from the 17:00 New York cutoff.
  if (reference && (!knownSession(asOf) || asOf<'2026-11-25' || asOf>'2028-12-31' ||
      compareReportClocks(retrievedAt,asOf+'T22:00:00Z')<0)) return absent('TFTC 截止时点待核实')
  let previous=''
  for (const row of points) {
    if (!Array.isArray(row) || row.length!==2) return absent('数据格式待核实')
    const [date,value]=row
    if (!validDay(date) || date<first || date<=previous || !Number.isFinite(value) ||
        !Number.isSafeInteger(Math.round(value*1e8)) || Math.round(value*1e8)/1e8!==value)
      return absent('日期或金额待核实')
    if (reference && (date<'2026-11-25' || dayTime(date)<dayTime(asOf)-29*day ||
        Math.abs(value)>=1000000 || !Number.isInteger(value*10))) return absent('TFTC 日期或金额待核实')
    previous=date
    // The original Farside archive included weekday holiday placeholders
    // through June 2025. They never qualify as a session or a latest value.
    if (!knownSession(date) && (reference || date>'2025-06-19' || !weekday(date) || value!==0))
      return absent('交易日待核实')
  }
  if (asOf!==previous || !knownSession(asOf) || asOf>cutoff ||
      asOf>researchDate(Number(collected/1000n))) return absent('披露日期或时刻待核实')
  const stale=asOf<cutoff
  return {date:asOf,value:points.at(-1)[1],retrievedAt,snapshotAt,
    status:cached ? 'cached' : stale ? 'stale' : 'current',
    issue:[cached && '沿用缓存',stale && '较早交易日'].filter(Boolean).join(' · ')}
}

function distance(a,b) {
  if (!a || !b) return null
  if (a>b) return -distance(b,a)
  let count=0
  for (let t=dayTime(a)+day;t<=dayTime(b);t+=day) if (knownSession(utcDate(t))) count++
  return count
}

// The two receipts stay separate. Never merge a reference into the series
// consumed by BTC attribution, the ETF detail page or report generation.
export function etfComparison(m,now) {
  const dates=recent(now),cutoff=dates[0] || null
  const primary=read(m?.etf,false,now,cutoff)
  let reference=read(m?.etfTftc,true,now,cutoff)
  if (primary.date && reference.date && compareReportClocks(primary.snapshotAt,reference.snapshotAt)!==0)
    reference=absent('快照批次不一致')
  const gap=distance(primary.date,reference.date)
  const left=new Map(primary.date ? m.etf.points : [])
  const right=new Map(reference.date ? m.etfTftc.points : [])
  const rows=reference.date ? dates.map(date=>({date,primary:left.get(date)??null,reference:right.get(date)??null})) : []
  return {primary,reference,cutoff,gap,rows}
}

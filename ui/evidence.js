import {bj} from '../lib/events.ts'
import {stamp} from './closed.js'
import {reportSourceClock} from './reportClock.js'
import {closeMinutes,confirmedClose,flowIssue,newYork,researchDate,validDay,utcDate,weekday} from './freshness.js'
import {routeHash} from './state.js'
import {version} from './version.js'

// The Treasury links identify curves, not their individual maturities.
// Require the full label emitted by feeds/market.py as well as the key.
const yahoo=(name,ticker,unit='点')=>[name,'Yahoo Finance · '+ticker,
  'https://finance.yahoo.com/quote/'+ticker.replace('^','%5E')+'/',unit,'日线']
const treasury=(name,kind)=>[name,'美国财政部',
  'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type='+kind,'%','交易日']
const contracts={
  btc:yahoo('比特币','BTC-USD','USD'), eth:yahoo('以太坊','ETH-USD','USD'),
  nasdaq:yahoo('纳斯达克综合','^IXIC'), spx:yahoo('标普 500','^GSPC'),
  gold:yahoo('黄金期货','GC=F','USD/盎司'), oil:yahoo('WTI 原油期货','CL=F','USD/桶'),
  usd:yahoo('美元指数 DXY','DX-Y.NYB'), vix:yahoo('VIX','^VIX'),
  us2y:treasury('美国2年期国债收益率','daily_treasury_yield_curve'),
  us10y:treasury('美国10年期国债收益率','daily_treasury_yield_curve'),
  real:treasury('美国10年期实际收益率','daily_treasury_real_yield_curve'),
  etf:['美国现货 BTC ETF 净流量','Farside · Bitcoin Almanack',
    'https://bitcoinalmanack.com/etfs/bitcoin-etf-flow-tracker/','百万美元','美股交易日']
}

export const headlineKeys=['us2y','real','usd','vix','nasdaq','spx']
export const homeKeys=[...headlineKeys,'etf','gold','oil']
export const provisionalQuote=key=>['usd','gold','oil'].includes(key)

export function sourceUrl(url) {
  if (typeof url!=='string' || !/^https?:\/\/[^\s<>\\]+$/i.test(url)) return ''
  try {
    const link=new URL(url)
    return link.username || link.password ? '' : url
  } catch { return '' }
}

// Canonical source pages can still be checked while quotes are unavailable.
export function instrumentSource(key) {
  const [,source,url]=contracts[key]
  return {source,url}
}

export function matchesInstrument(key,data) {
  if (!data || !Object.hasOwn(contracts,key)) return false
  const [name,source,url,unit,frequency]=contracts[key]
  return data.name===name && data.source===source && data.url===url &&
    data.unit===unit && data.frequency===frequency
}

function traceable(key,data,date,cutoff) {
  if (!matchesInstrument(key,data) || !validDay(date) || !(Date.parse(date)<=cutoff)) return false
  if (key==='real' || key==='us10y' || key==='us2y') {
    return data.asOf===date && weekday(date) && date<=researchDate(cutoff)
  }
  if (data.asOf===date) return true // Only the observation day is known.
  const time=stamp(data.asOf)
  if (!(time<=cutoff) || utcDate(time)!==date) return false
  return !Object.hasOwn(closeMinutes,key) || newYork(time).date===date
}

export function evidenceHref(page,id,selection,params={}) {
  const hash=routeHash(page,id,selection)
  const extra=new URLSearchParams(params).toString()
  return extra ? hash+(hash.includes('?')?'&':'?')+extra : hash
}

export function snapshotRecord(key,s,now) {
  if (!homeKeys.includes(key) || s?.derived || !Array.isArray(s?.points)) return
  const points=s.points
  if (!Array.isArray(points.at(-1))) return
  const [date,value]=points.at(-1)
  const snapshot=stamp(s.snapshotAt), retrieved=stamp(s.retrievedAt)
  if (!Number.isFinite(value) || !(retrieved<=snapshot && snapshot<=now) ||
      !traceable(key,s,date,retrieved)) return
  if (key==='etf' && (s.asOf!==date || flowIssue(s,now) ||
      points.some((row,i)=>i<points.length-1 && row?.[0]>=date))) return
  // An undated intraday price cannot establish a quote clock, even if the
  // batch was just downloaded. These markets have no verified close here.
  if (provisionalQuote(key) && !Number.isFinite(stamp(s.asOf))) return
  if (Object.hasOwn(closeMinutes,key)) {
    const time=stamp(s.asOf)
    if (!Number.isFinite(time) || date>researchDate(now) || !confirmedClose(key,date,newYork(time))) return
  }
  if (key!=='etf') {
    const previous=points.at(-2)
    if (!Array.isArray(previous)) return
    const [start,prior]=previous
    if (!validDay(start) || start>=date || !Number.isFinite(prior)) return
    if (s.frequency==='日线' && (value<=0 || prior<=0)) return
    if (s.frequency==='交易日' && !weekday(start)) return
    if (points.some((row,i)=>i<points.length-2 && row?.[0]>=start)) return
  }
  // Bind the key, origin, cache flags and exact inputs to both the level
  // and the change. Do not invalidate on unrelated older price revisions.
  // Optional OHLC is checked independently against the current batch.
  const {ohlc,...quote}=s
  const hash=version('asset',[key,{...quote,points:points.slice(-2)}])
  return {observed:date,snapshot:s.snapshotAt,hash}
}

export function validIssue(report) {
  const time=stamp(report?.created)
  return Number.isFinite(time) && bj(time).slice(0,10)===report.day && reportSourceClock(report.asOf)?.millis<=time
}

export function issueRecord(report) {
  if (validIssue(report)) return {issued:report.created,hash:version('report',report)}
}

// feeds/market.py stamps the batch before network reads. Quotes can
// legitimately postdate that marker. The dated issue itself is the bound
// for a value actually stored in that issue, never for the homepage.
export function validMetric(report,metric) {
  return !!metric && validIssue(report) && !['etf','real','us2y','oil'].includes(metric.key) &&
    traceable(metric.key,metric,metric.date,stamp(report.created)) &&
    Array.isArray(report.metrics) && report.metrics.includes(metric) &&
    report.metrics.filter(m=>m?.key===metric.key || m?.url===metric.url).length===1 &&
    typeof metric.value==='string' && /^-?(?:\d{1,3}(?:,\d{3})*|\d+)\.\d{2}%?$/.test(metric.value) &&
    metric.value.endsWith('%')===(metric.unit==='%')
}

export function reportRecord(report,metric) {
  if (!validMetric(report,metric)) return
  return metricPin(issueRecord(report),metric)
}

function metricPin(issue,metric) {
  return {issued:issue.issued,metric:metric.key,observed:metric.date,
    hash:version('metric',[issue.hash,metric.key])}
}

// Compute the full issue digest once per render, including its narrative,
// chart, source links and every stored price. The UI memoizes by issue.
export function reportLinks(report) {
  const issue=issueRecord(report)
  const quotes=new Map()
  if (issue && Array.isArray(report.metrics)) for (const m of report.metrics) {
    if (validMetric(report,m)) quotes.set(m.key,metricPin(issue,m))
  }
  return {issue,quotes}
}

// A malformed or incomplete pin is never equivalent to an unpinned route.
const fields=['observed','issued','metric','snapshot','hash']
export function hasPin(query) {
  return [...new URLSearchParams(query).keys()].some(key=>fields.includes(key.toLowerCase()))
}
export function matchesRecord(query,record) {
  const params=new URLSearchParams(query)
  return !!record && /^[0-9a-f]{64}$/.test(record.hash) &&
    ![...params.keys()].some(key=>fields.includes(key.toLowerCase()) && !fields.includes(key)) &&
    fields.every(name=>Object.hasOwn(record,name)
      ? params.getAll(name).length===1 && params.get(name)===record[name] : !params.has(name))
}

export function selectArchive(reports,day,query) {
  const params=new URLSearchParams(query)
  const matches=reports.filter(r=>r.day===(day || reports[0]?.day))
  if (matches.length!==1 || !validDay(matches[0].day)) return {}
  const report=matches[0]
  if (Number.isFinite(stamp(report.created)) && bj(report.created).slice(0,10)!==report.day) return {}
  if (!hasPin(query)) return {report}
  if (!day) return {}
  if (params.has('metric')) {
    const metric=Array.isArray(report.metrics) && report.metrics.find(m=>m?.key===params.get('metric'))
    return matchesRecord(query,reportRecord(report,metric)) ? {report,metric} : {}
  }
  return matchesRecord(query,issueRecord(report)) ? {report} : {}
}

export function linkedMetric(report,row,link) {
  // Require a citation saved with the row. Never match free text, topic,
  // provider alone (e.g. real vs nominal yields), or a scenario template.
  if (!['事实','推断'].includes(row.kind) || row.title==='模型解读') return
  const metric=report.metrics.find(m=>m.source===link.name && m.url===link.url)
  // The Treasury's nominal curve URL covers multiple maturities.
  if (metric?.key!=='us10y' && validMetric(report,metric)) return metric
}

export function linkedRelease(report,row,link,events,now) {
  if (!validIssue(report) || !['报道','事实','推断'].includes(row.kind) || row.title==='模型解读') return
  const matches=events.filter(e=>e.url===link.url && e.result && ['cpi','fed'].includes(e.topic))
  if (matches.length===1 && stamp(matches[0].iso)<=Math.min(stamp(report.created),now)) return matches[0]
}

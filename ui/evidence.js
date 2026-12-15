import {bj} from '../lib/events.ts'
import {stamp} from './closed.js'
import {validDay,utcDate} from './freshness.js'
import {routeHash} from './state.js'

// Only the fields persisted by the producer identify a report edition.
// Never reconstruct an older issue or one of its prices from market.json.
const yahoo=(ticker,unit='点')=>['Yahoo Finance · '+ticker,
  'https://finance.yahoo.com/quote/'+ticker.replace('^','%5E')+'/',unit,'日线']
const treasury=kind=>['美国财政部',
  'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type='+kind,'%','交易日']
const contracts={
  btc:yahoo('BTC-USD','USD'), eth:yahoo('ETH-USD','USD'), nasdaq:yahoo('^IXIC'), spx:yahoo('^GSPC'),
  gold:yahoo('GC=F','USD/盎司'), usd:yahoo('DX-Y.NYB'), vix:yahoo('^VIX'),
  us10y:treasury('daily_treasury_yield_curve'), real:treasury('daily_treasury_real_yield_curve'),
  etf:['Farside · Bitcoin Almanack','https://bitcoinalmanack.com/etfs/bitcoin-etf-flow-tracker/','百万美元','美股交易日']
}

export function sourceUrl(url) {
  if (typeof url!=='string' || !/^https?:\/\/[^\s<>\\]+$/i.test(url)) return ''
  try {
    const link=new URL(url)
    return link.username || link.password ? '' : url
  } catch { return '' }
}

function traceable(key,data,date,cutoff) {
  if (!Object.hasOwn(contracts,key) || typeof data?.name!=='string' || !data.name.trim() || !validDay(date) || !(Date.parse(date)<=cutoff)) return false
  const [source,url,unit,frequency]=contracts[key]
  if (data.source!==source || data.url!==url || data.unit!==unit || data.frequency!==frequency) return false
  if (data.asOf===date) return true // Only the observation day is known.
  const time=stamp(data.asOf)
  return time<=cutoff && utcDate(time)===date
}

export function evidenceHref(page,id,selection,params={}) {
  const hash=routeHash(page,id,selection)
  const extra=new URLSearchParams(params).toString()
  return extra ? hash+(hash.includes('?')?'&':'?')+extra : hash
}

export function snapshotRecord(key,s,now) {
  if (!['nasdaq','vix','real','etf'].includes(key)) return
  const points=s?.points
  const [date,value]=points?.at(-1) || []
  const snapshot=stamp(s?.snapshotAt), retrieved=stamp(s?.retrievedAt)
  if (!Number.isFinite(value) || !(retrieved<=snapshot && snapshot<=now) ||
      !traceable(key,s,date,retrieved)) return
  const [start,prior]=points.at(-2) || []
  if (key!=='etf' && (!validDay(start) || start>=date || !Number.isFinite(prior))) return
  return {observed:date,snapshot:s.snapshotAt}
}

export function validIssue(report) {
  const time=stamp(report?.created)
  return Number.isFinite(time) && bj(time).slice(0,10)===report.day && stamp(report.asOf)<=time
}

// feeds/market.py stamps the batch before network reads. Quotes can
// legitimately postdate that marker. The dated issue itself is the bound
// for a value actually stored in that issue, never for the homepage.
export function reportRecord(report,metric) {
  if (!metric || !validIssue(report) || ['etf','real'].includes(metric.key) ||
      !traceable(metric.key,metric,metric.date,stamp(report.created)) ||
      report.metrics.filter(m=>m.key===metric.key || m.url===metric.url).length!==1) return
  if (typeof metric.value!=='string' || !/^-?(?:\d{1,3}(?:,\d{3})*|\d+)\.\d{2}%?$/.test(metric.value) ||
      metric.value.endsWith('%')!==(metric.unit==='%')) return
  return {issued:report.created,metric:metric.key,observed:metric.date}
}

// A malformed or incomplete pin is never equivalent to an unpinned route.
export function matchesRecord(query,fields) {
  const params=new URLSearchParams(query)
  return !!fields && ['observed','issued','metric','snapshot'].every(name=>
    Object.hasOwn(fields,name) ? params.getAll(name).length===1 && params.get(name)===fields[name] : !params.has(name))
}

export function selectArchive(reports,day,query) {
  const params=new URLSearchParams(query)
  const detail=['metric','observed','snapshot'].some(key=>params.has(key))
  const matches=reports.filter(r=>r.day===(day || reports[0]?.day))
  if (matches.length!==1 || !validDay(matches[0].day)) return {}
  const report=matches[0]
  if (Number.isFinite(stamp(report.created)) && bj(report.created).slice(0,10)!==report.day) return {}
  if (detail) {
    const metric=report.metrics.find(m=>m.key===params.get('metric'))
    const record=reportRecord(report,metric)
    if (!day || !matchesRecord(query,record)) return {}
    return {report,metric}
  }
  if (params.has('issued') && (!day || !validIssue(report) ||
      !matchesRecord(query,{issued:report.created}))) return {}
  return {report}
}

export function linkedMetric(report,row,link) {
  // Require a citation saved with the row. Never match free text, topic,
  // provider alone (e.g. real vs nominal yields), or a scenario template.
  if (!['事实','推断'].includes(row.kind) || row.title==='模型解读') return
  const metric=report.metrics.find(m=>m.source===link.name && m.url===link.url)
  // The Treasury's nominal curve URL covers multiple maturities.
  if (metric?.key!=='us10y' && reportRecord(report,metric)) return metric
}

export function linkedRelease(report,row,link,events,now) {
  if (!validIssue(report) || !['报道','事实','推断'].includes(row.kind) || row.title==='模型解读') return
  const matches=events.filter(e=>e.url===link.url && e.result && ['cpi','fed'].includes(e.topic))
  if (matches.length===1 && stamp(matches[0].iso)<=Math.min(stamp(report.created),now)) return matches[0]
}

import {bj} from '../lib/events.ts'
import {archivedDays,containsSourceProof,dailyEditions,hasEditions,recoveredIssues,reportInstant,verifyReportAdvance,verifyReportArchive} from '../lib/reportArchive.js'
import {stamp} from './closed.js'
import {closeMinutes,confirmedClose,flowIssue,newYork,researchDate,validDay,utcDate,weekday} from './freshness.js'
import {routeHash} from './state.js'
import {sha256,version} from './version.js'

// The Treasury links identify curves, not their individual maturities.
// Require the full label emitted by feeds/market.py as well as the key.
const yahoo=(name,ticker,unit='点')=>[name,'Yahoo Finance · '+ticker,
  'https://finance.yahoo.com/quote/'+ticker.replace('^','%5E')+'/',unit,'日线']
const treasury=(name,kind)=>[name,'美国财政部',
  'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type='+kind,'%','交易日']
const contracts={
  btc:yahoo('比特币','BTC-USD','USD'), eth:yahoo('以太坊','ETH-USD','USD'),
  nasdaq:yahoo('纳斯达克综合','^IXIC'), spx:yahoo('标普 500','^GSPC'),
  gold:yahoo('黄金期货','GC=F','USD/盎司'), usd:yahoo('美元指数 DXY','DX-Y.NYB'), vix:yahoo('VIX','^VIX'),
  us10y:treasury('美国10年期国债收益率','daily_treasury_yield_curve'),
  real:treasury('美国10年期实际收益率','daily_treasury_real_yield_curve'),
  etf:['美国现货 BTC ETF 净流量','Farside · Bitcoin Almanack',
    'https://bitcoinalmanack.com/etfs/bitcoin-etf-flow-tracker/','百万美元','美股交易日']
}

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
  if (key==='real' || key==='us10y') {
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
  if (!['nasdaq','vix','real','etf'].includes(key)) return
  const points=s?.points
  const [date,value]=points?.at(-1) || []
  const snapshot=stamp(s?.snapshotAt), retrieved=stamp(s?.retrievedAt)
  if (!Number.isFinite(value) || !(retrieved<=snapshot && snapshot<=now) ||
      !traceable(key,s,date,retrieved)) return
  if (key==='etf' && (s.asOf!==date || flowIssue(s,now))) return
  if (Object.hasOwn(closeMinutes,key)) {
    const time=stamp(s.asOf)
    if (!Number.isFinite(time) || date>researchDate(now) || !confirmedClose(key,date,newYork(time))) return
  }
  const [start,prior]=points.at(-2) || []
  if (key!=='etf' && (!validDay(start) || start>=date || !Number.isFinite(prior))) return
  // Bind the key, origin, cache flags and exact inputs to both the level
  // and the change. Do not invalidate on unrelated older price revisions.
  const hash=version('asset',[key,{...s,points:points.slice(-2)}])
  return {observed:date,snapshot:s.snapshotAt,hash}
}

export function validIssue(report) {
  const time=stamp(report?.created)
  return Number.isFinite(time) && bj(time).slice(0,10)===report.day && stamp(report.asOf)<=time
}

export function issueRecord(report) {
  if (validIssue(report)) return {issued:report.created,hash:version('report',report)}
}

function identifyRecovered(report) {
  const original=recoveredIssues.find(r=>r.day===report.day && r.created===report.created)
  if (original && issueRecord(report)?.hash===original.hash) return original.created
}

// The older date index stays readable, but cannot replace an already
// validated revision directory. New manifests are accepted only as a whole.
export function readReportArchive(data,previous,{built}={}) {
  let next
  if (hasEditions(data)) {
    if (!Number.isFinite(reportInstant(built))) throw new Error('Unverified report publication')
    next=verifyReportArchive(data,{complete:true,identifyRecovered,built})
  } else {
    if (!Array.isArray(data?.reports) || Object.keys(data).some(k=>k!=='reports')) throw new Error('Invalid legacy archive')
    if (data.reports.some(containsSourceProof)) throw new Error('Source proofs require a verified versioned report archive')
    const reports=archivedDays(data.reports)
    if (!reports.length) throw new Error('Empty legacy archive')
    next={reports,revisions:[],recovered:[],retained:false,versioned:false}
  }
  if (Number.isFinite(reportInstant(built))) next.built=built
  verifyReportAdvance(previous,next)
  return next
}

const digest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)

// A UTC build clock is a bound only for the bytes its same-origin marker
// identifies. A server Date (if provided) guards against an impossible build
// timestamp without trusting the device's time or locale.
export function reportRelease(meta,serverDate) {
  if (!digest(meta?.hash)) throw new Error('Invalid report publication marker')
  if (!Object.hasOwn(meta,'reportHash')) return undefined
  const built=reportInstant(meta.built),served=Date.parse(serverDate)
  const hasServerDate=Number.isFinite(served) && new Date(served).toUTCString()===serverDate
  if (!digest(meta.reportHash) || !Number.isFinite(built) || (hasServerDate && built>served+120000))
    throw new Error('Invalid report publication clock or checksum')
  return {built:meta.built,reportHash:meta.reportHash}
}

export async function decodeReportRelease(raw,release,subtle=globalThis.crypto?.subtle) {
  const bytes=raw instanceof Uint8Array?raw:new Uint8Array(raw)
  let text
  try { text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes) }
  catch { throw Error('Invalid report UTF-8') }
  if (release) {
    let hash
    if (typeof subtle?.digest==='function') try {
      const actual=await subtle.digest('SHA-256',bytes)
      hash=Array.from(new Uint8Array(actual),byte=>byte.toString(16).padStart(2,'0')).join('')
    } catch { /* Continue with the audited byte-equivalent fallback. */ }
    if (hash===undefined) {
      // In insecure HTTP previews Web Crypto may be unavailable. Require
      // byte-for-byte UTF-8 roundtrip before using the existing text digest.
      const encoded=new TextEncoder().encode(text)
      if (encoded.length!==bytes.length || encoded.some((byte,i)=>byte!==bytes[i]))
        throw new Error('Report is not lossless UTF-8')
      hash=sha256(text)
    }
    if (hash!==release.reportHash) throw new Error('Report snapshot checksum mismatch')
  }
  return {data:JSON.parse(text.replace(/^\uFEFF/,'')),built:release?.built}
}

// feeds/market.py stamps the batch before network reads. Quotes can
// legitimately postdate that marker. The dated issue itself is the bound
// for a value actually stored in that issue, never for the homepage.
export function validMetric(report,metric) {
  return !!metric && validIssue(report) && !['etf','real'].includes(metric.key) &&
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

export function selectArchive(reports,day,query,revisions=[]) {
  const params=new URLSearchParams(query)
  const matches=reports.filter(r=>r.day===(day || reports[0]?.day))
  if (matches.length!==1 || !validDay(matches[0].day)) return {}
  const report=matches[0]
  if (Number.isFinite(stamp(report.created)) && bj(report.created).slice(0,10)!==report.day) return {}
  if (!hasPin(query)) return {report}
  if (!day || !params.has('issued')) return {}
  // A correction may retain the timestamp. Check the complete stored bytes
  // of every candidate at that instant, and accept exactly one match.
  const found=[]
  for (const candidate of dailyEditions(report,revisions)) {
    if (candidate.created!==params.get('issued')) continue
    if (params.has('metric')) {
      const metric=Array.isArray(candidate.metrics) && candidate.metrics.find(m=>m?.key===params.get('metric'))
      if (matchesRecord(query,reportRecord(candidate,metric))) found.push({report:candidate,metric})
    } else if (matchesRecord(query,issueRecord(candidate))) found.push({report:candidate})
  }
  return found.length===1 ? found[0] : {}
}

export function archiveFailure(reports,day,query,revisions) {
  const params=new URLSearchParams(query)
  if (!day || !validDay(day)) return '日报日期缺失或格式有误。'
  const heads=reports.filter(r=>r.day===day)
  if (!heads.length) return '现有存档中没有这一天的日报。'
  if (heads.length!==1) return '当天存在多份最新版，无法确定对应内容。'
  const issued=params.get('issued')
  if (!hasPin(query) || !Number.isFinite(stamp(issued)) || !/^[a-f0-9]{64}$/.test(params.get('hash')) ||
      fields.some(key=>params.getAll(key).length>1) || params.has('metric')!==params.has('observed'))
    return '版本或行情凭据不完整、重复或格式有误。'
  if (bj(issued).slice(0,10)!==day) return '签发时间和日报日期不符。'
  if (!dailyEditions(heads[0],revisions).some(r=>r.created===issued))
    return '当前存档未保留这一签发时刻的版本，可能已超出保留范围。'
  return '同一签发时刻未找到唯一匹配的原稿或行情凭据。请核对链接，不能用现有版本代替。'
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

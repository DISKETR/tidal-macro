import {change, names, tickers} from '../lib/research.ts'
import {cachedAt,marketSeriesName,sectorStocks as stocks,stockListedOn} from './market.js'
import {stamp} from './closed.js'
import {isCpiMonthStart} from './compareReadiness.js'
import {day, freshness, validDay, dayTime, weekday, cashSession, utcDate, newYork, closeMinutes, confirmedClose, flowIssue} from './freshness.js'

// Contracts for the daily instruments on the board. An alias, similarly
// named page or another currency cannot stand in for the requested series.
const quotes={
  ...Object.fromEntries(Object.entries(stocks).map(([key,symbol])=>[key,[symbol,'USD']])),
  btc:['BTC-USD','USD'],eth:['ETH-USD','USD'],nasdaq:['^IXIC','点'],spx:['^GSPC','点'],
  vix:['^VIX','点'],usd:['DX-Y.NYB','点'],gold:['GC=F','USD/盎司'],oil:['CL=F','USD/桶']
}

function matches(key,s) {
  if (Object.hasOwn(quotes,key)) {
    const [symbol,unit]=quotes[key]
    return !s.derived && s.frequency==='日线' && s.unit===unit &&
      s.source==='Yahoo Finance · '+symbol &&
      s.url==='https://finance.yahoo.com/quote/'+encodeURIComponent(symbol).replace('%3D','=')+'/'
  }
  if (['real','us2y','us10y'].includes(key)) {
    const curve=key==='real' ? 'daily_treasury_real_yield_curve' : 'daily_treasury_yield_curve'
    return s.source==='美国财政部' && s.unit==='%' && s.frequency==='交易日' &&
      s.url==='https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type='+curve &&
      s.name==='美国'+(key==='us2y'?'2':'10')+'年期'+(key==='real'?'实际':'国债')+'收益率'
  }
  return true
}

// VIX has published observations on some cash-equity holidays. A cash
// calendar can veto unverified current comparison, not rewrite its history.
export function available(s) {
  const row=Array.isArray(s?.points) && s.points.at(-1)
  return Array.isArray(row) && validDay(row[0]) && Number.isFinite(row[1])
}

// Authorize the original endpoint BEFORE any date slicing. A date cut or a
// clock tick cannot promote an old partial quote to a close. Keep a readable
// history separate from eligibility for a current two-point comparison.
export function observation(key,s,now) {
  const hasRows=Array.isArray(s?.points)
  const rows=hasRows ? s.points : []
  const last=rows.at(-1), prior=rows.at(-2)
  const date=Array.isArray(last) ? last[0] : undefined
  const from=Array.isArray(prior) ? prior[0] : undefined
  const stock=Object.hasOwn(stocks,key)
  const marketKey=stock ? 'nasdaq' : key
  const close=Object.hasOwn(closeMinutes,marketKey) && closeMinutes[marketKey]
  const price=Object.hasOwn(quotes,key)
  const cpi=key==='cpi'
  const cpiDateIssue=cpi && typeof date==='string' && !isCpiMonthStart(date) ? '统计月时点待核实' : ''
  const missing=!available(s)
  const status=cpiDateIssue ? {period:cpiDateIssue} : missing ? {period:validDay(date)?date:'观测日未收录',label:'缺测'}
    : freshness(marketKey,s,now)
  const cached=cachedAt(s,date), previous=cachedAt(s,from)
  const collected=stamp(s?.retrievedAt), batch=stamp(s?.snapshotAt), source=stamp(s?.asOf)
  const expired=now-collected>2*day
  const warned=cached ? '缓存' : previous ? '前值缓存' : ''
  const timed=Number.isFinite(source)
  const sourceDay=timed ? utcDate(source) : s?.asOf
  const daily=s?.frequency==='日线'
  const dateOnly=daily && !timed && validDay(sourceDay)
  const order=collected<=batch && batch<=now
  const origin=!!s && matches(key,s)
  const regular=close && timed && newYork(source)
  const session=d=>key==='vix' ? weekday(d) : cashSession(d)
  const special=key==='vix' && validDay(sourceDay) && weekday(sourceDay) && !cashSession(sourceDay)
  const closeMatches=regular && regular.date===sourceDay
  const afterClose=confirmedClose(marketKey,sourceDay,regular)
  const unsettled=!!close && !afterClose
  const flow=key==='etf' || key.endsWith('Flow')
  const flowProblem=flow && (hasRows ? flowIssue(s,now) : '交易日待核实')
  // Daily feeds may intentionally omit the time when a source tick and
  // the observation date disagree. The day is still a usable historical
  // observation, not evidence the latest reading is a final close.
  const sourceOK=validDay(sourceDay) && (!timed || source<=collected)
  const seen=new Set(), duplicates=new Set()
  let unordered=false, before
  for (const row of rows) {
    // A malformed append is not an observation or a duplicate of a real row.
    if (!Array.isArray(row) || !validDay(row[0]) || (cpi && !isCpiMonthStart(row[0]))) continue
    const date=row[0]
    if (before>date) unordered=true
    if (seen.has(date)) duplicates.add(date)
    seen.add(date)
    before=date
  }
  const issue=!s ? '快照暂缺' : !origin ? '来源或口径待核实'
    : cpiDateIssue ? cpiDateIssue
    : missing ? '缺测'
    : unordered || duplicates.has(date) ? '序列待核实'
    : !order || !sourceOK || Date.parse(date)>collected || sourceDay!==date ||
      (regular && !closeMatches) ? '时点待核实'
    : price && last[1]<=0 ? '价格待核实'
    : close && !session(date) ? '交易日待核实'
    : flowProblem || ''
  const unverified=!!issue && !!s && !missing
  // For crypto / FX / futures a same-date source quote does not prove
  // settlement. Collection after midnight cannot change that quote's status.
  const provisional=!issue && daily && (!close || unsettled)
  let label=issue || (expired ? '采集已过期' : special ? '特殊交易日 · 收盘待核实' : status.label)
  if (warned && !label.includes('缓存')) label=warned+' · '+label
  if (issue && expired) label+=' · 采集已过期'
  if (!issue && dateOnly) label+=' · 源端时刻未收录，收盘未确认'
  else if (provisional && !special && !label.includes('盘中')) label+=' · 盘中参考'

  // Bound history by the metadata, independently of the raw last row.
  // A malformed or future append must not evict the last trustworthy point.
  const metadataDay=Date.parse(sourceDay)
  const sourceCutoff=sourceOK && !unsettled && !flowProblem ? metadataDay
    : Date.parse(regular?.date && !closeMatches ? regular.date : sourceDay)-day
  const historyLimit=origin && order && !unordered && validDay(sourceDay)
    ? Math.min(Date.parse(utcDate(collected)),sourceCutoff) : NaN
  const usableRows=rows.filter(row=>{
    if (!Array.isArray(row)) return false
    const [d,v]=row
    return dayTime(d)<=historyLimit && !duplicates.has(d) && (!cpi || isCpiMonthStart(d)) &&
      Number.isFinite(v) && (!price || v>0) && (!close || session(d)) &&
      stockListedOn(key,d)
  })
  const paired=!!(usableRows.length>=2 && usableRows.at(-1)===last && usableRows.at(-2)===prior)
  const delta=paired && !dateOnly ? change(s) : '—'
  const reason=issue || (dateOnly ? '源端时刻未收录，收盘未确认'
    : unsettled ? (special ? '特殊交易日，收盘时点待核实' : '盘中读数，未到核验收盘时点')
    : !paired?'缺少相邻的有效观测'
    : delta==='—'?'前值为零或变化无法计算':'')
  const usable=!!status.usable && !expired && !reason && !warned
  return {key,date,period:status.period,from,label,issue,reason,cached,previous,expired,
    provisional,dateOnly,missing,unverified,usable,points:usableRows,delta,
    asOf:s?.asOf,retrievedAt:s?.retrievedAt,snapshotAt:s?.snapshotAt,
    failedYears:s?.failedYears, name:stocks[key] || tickers[key] || names[key] || s?.name || marketSeriesName(key) || key}
}

// Use the exact same filtered inputs for plotting and pair calculations.
// A missing requested stock stays missing, rather than changing the basket.
export function comparisonInputs(market,keys,now,through) {
  const series={...market}, records={}
  for (const key of keys) {
    const entry=records[key]=observation(key,market[key],now)
    series[key]={name:entry.name,...market[key],points:through
      ? entry.points.filter(([date])=>date<=through) : entry.points}
  }
  return {series,records}
}

export function comparisonNote(records,keys,dates) {
  const end=dates.at(-1)
  const items=keys.map(key=>records[key])
  const list=rows=>rows.map(item=>item.name).join('、')
  const warnings=[]
  const gap=items.filter(item=>item.issue)
  const expired=items.some(item=>item.expired)
  const delayed=items.filter(item=>!item.issue && !item.expired && !item.cached && !item.previous &&
    /过期|延迟|较早|滞后|超过|跨日|待核实/.test(item.label))
  const cached=items.filter(item=>item.cached || item.previous ||
    item.failedYears && dates.some(d=>item.failedYears.includes(d.slice(0,4))))
  const partial=items.filter(item=>item.provisional && !item.dateOnly && item.date===end)
  const dateOnly=items.filter(item=>item.dateOnly && item.date===end)
  const deferred=items.filter(item=>item.provisional && item.points.at(-1)?.[0]!==item.date)
  if (expired) warnings.push('过期快照'+(end?'，截止 '+end:''))
  if (delayed.length) warnings.push(delayed.map(item=>item.name+' '+item.label).join('、'))
  if (cached.length) warnings.push(list(cached)+(end?' · 缓存历史':' · 缓存'))
  if (gap.length) warnings.push(gap.map(item=>item.name+' '+item.issue).join('、')+(end?'，仅用较早观测':''))
  if (dateOnly.length) warnings.push(list(dateOnly)+' 源端时刻未收录，收盘未确认')
  if (partial.length) warnings.push(list(partial)+' 含盘中参考，非收盘')
  if (deferred.length) warnings.push(list(deferred)+' 收盘待核实，未纳入末次观测')
  return warnings.join(' · ')
}

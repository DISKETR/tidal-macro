import {stamp} from './closed.js'
import {originClock,planPublication,publicationLimit} from './publicationClock.js'
import {readableSnapshotSlices} from './snapshotShape.js'
import {compareReportClocks,reportSourceClock,workflowReportMicros} from './reportClock.js'

export const sourceFiles=Object.freeze(['market','news','calendar'])
export const isHash=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value)
const obj=x=>x && typeof x==='object' && !Array.isArray(x)
const finiteTime=x=>Number.isFinite(stamp(x))

// The official project (including GitHub's double-slash path normalization)
// requires a sequential bracket of named digests. A separately opted-in
// publication may do the same; serving public/ locally is not an opt-in.
export function requiresFileReceipts(current,explicit=false) {
  if (explicit===true) return true
  let url
  try { url=new URL(typeof current==='string'?current:current?.href) }
  catch { return false }
  return /^https?:$/.test(url.protocol) && url.hostname==='disketr.github.io' &&
    !url.port && !url.username && !url.password &&
    /^\/tidal-macro(?:\/(?:index\.html)?)?$/.test(url.pathname.replace(/\/+/g,'/'))
}
export function validSnapshotMarker(meta) {
  return obj(meta) && isHash(meta.hash) &&
    (!Object.hasOwn(meta,'reportHash') || isHash(meta.reportHash)) &&
    (!Object.hasOwn(meta,'files') || (obj(meta.files) && Object.keys(meta.files).length===sourceFiles.length &&
      finiteTime(meta.built) && isHash(meta.reportHash) &&
      sourceFiles.every(key=>Object.hasOwn(meta.files,key) && isHash(meta.files[key])))) &&
    (meta.built===undefined || finiteTime(meta.built)) &&
    [meta.marketAt,meta.newsAt,meta.freshAt].every(t=>t===undefined ||
      (meta.files ? !!reportSourceClock(t) : finiteTime(t)))
}
export function snapshotReceipt(meta, date) {
  if (!validSnapshotMarker(meta)) throw Error('Invalid release')
  if (stamp(meta.built)>publicationLimit(date)) throw Error('Invalid snapshot publication clock')
  return {meta,date,served:originClock(date),verified:!!meta.files}
}
export function sameReceipt(a,b) {
  return a?.hash===b?.hash && a?.reportHash===b?.reportHash &&
    sourceFiles.every(k=>a?.files?.[k]===b?.files?.[k])
}
const legacyTime=(value,observed)=>value===undefined || stamp(value)===stamp(observed)
const exactTime=(value,observed)=>value===undefined || compareReportClocks(value,observed)===0
export function receiptMatchesInputs(v,market,news) {
  if (!v.files) return legacyTime(v.marketAt,market?.asOf) && legacyTime(v.newsAt,news?.checked) &&
    (v.freshAt===undefined || stamp(v.freshAt)===Math.min(stamp(market?.asOf),stamp(news?.checked)))

  const marketAt=market?.asOf, newsAt=news?.checked
  if (!exactTime(v.marketAt,marketAt) || !exactTime(v.newsAt,newsAt)) return false
  // An explicit cutoff carry must provide the same shared source clocks
  // as the report reader. Its report-only metadata is not a dashboard vote.
  if (v.reportCarry?.kind==='cutoff' && (v.marketAt===undefined || v.newsAt===undefined || v.freshAt===undefined ||
      workflowReportMicros(marketAt)===undefined || workflowReportMicros(newsAt)===undefined)) return false
  if (v.freshAt===undefined) return true

  // Derive the label as Pages does with Python datetime, independent of the
  // full-precision source equality above. On a tie retain the news text.
  const declaredMarket=v.marketAt ?? marketAt, declaredNews=v.newsAt ?? newsAt
  const marketMicros=workflowReportMicros(declaredMarket),newsMicros=workflowReportMicros(declaredNews)
  return marketMicros!==undefined && newsMicros!==undefined &&
    v.freshAt===(marketMicros<newsMicros ? declaredMarket : declaredNews)
}
const canAdvance=(next,prior)=>!!reportSourceClock(next) &&
  (!reportSourceClock(prior) || compareReportClocks(next,prior)>=0)
export function admissibleSlices(market,news,calendar,prior) {
  return readableSnapshotSlices(market,news,calendar) &&
    canAdvance(market.asOf,prior.market?.asOf) && canAdvance(news.checked,prior.news?.checked) &&
    canAdvance(calendar.checked,prior.calendar?.checked)
}
function witnessIdentity({meta,verified}) {
  // Clocks corroborate the three named files this reader actually checks.
  // A report-only or aggregate retag isn't an independent dashboard body.
  // Keep weak identity and the strict marker bracket separate from this vote.
  const files=sourceFiles.map(key=>meta.files?.[key]).join(':')
  return verified ? 'dashboard∕'+files : meta.hash+'∕'+meta.reportHash+'∕'+files
}

// Bracket heads and tails each guard their own built clock. Only agreeing
// origins corroborate a build; don't add two successive grace intervals.
// Ordinary old mirrors lacking digests remain readable but unverified.
export function composeSnapshotReceipt(first,tail,previous) {
  if (!sameReceipt(first.meta,tail.meta)) throw Error('Mixed releases')
  const latest=stamp(tail.meta.built)>stamp(first.meta.built)?tail:first
  const peer=latest===tail?first:tail
  const proof=planPublication(previous?.clock,latest.meta.built,latest.date,
    {otherDate:peer.date,identity:witnessIdentity(latest),strong:latest.verified})
  return {version:latest.meta,clock:proof.clock,paired:!!proof.paired}
}

// Old marker stability is still safe for an already visible identical
// release, but an unrelated retag must not overwrite a verified generation.
export function observeStableReceipt(receipt,previous) {
  const proof=planPublication(previous?.clock,receipt.meta.built,receipt.date,
    {identity:witnessIdentity(receipt),strong:receipt.verified})
  return {version:receipt.meta,clock:proof.clock,paired:!!previous?.paired}
}

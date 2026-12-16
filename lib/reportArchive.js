import {validSourceProof} from './sourceRecords.js'

// Daily heads are never trimmed. Only superseded intraday editions roll off.
export const revisionHours=48
export const revisionLimit=192
export const recoveredIssues=[
  {day:'2026-12-16',created:'2026-12-16T02:11:53.536Z',
    hash:'23838133cbf2e463ecfbfd7c5909d30e5f6c6f26478a1e3b33c8eafd00c964b9'},
  {day:'2026-12-16',created:'2026-12-16T02:26:53.307Z',
    hash:'cbcb02de1aeaa7e9e067c38f7d6621b44532bad1dcf3c41f02e54dcad23db218'}
]

const fields=(obj,keys)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).every(key=>keys.includes(key))
const strings=(obj,keys)=>keys.every(key=>typeof obj[key]==='string')
const dayValid=day=>typeof day==='string' && /^\d{4}-\d\d-\d\d$/.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day
const stamp=value=>{
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN
  return dayValid(value.slice(0,10))?Date.parse(value):NaN
}
export const reportInstant=stamp
const url=value=>{
  if (typeof value!=='string' || !/^https?:\/\/[^\s<>\\]+$/i.test(value)) return false
  try {const u=new URL(value); return !u.username && !u.password} catch {return false}
}
const metricKeys=['key','name','value','unit','move','date','source','url','asOf','delay','frequency']
const metric=m=>fields(m,metricKeys) && strings(m,metricKeys) && (!m.url || url(m.url))
function link(l,context,index) {
  if (!fields(l,['name','url','proof']) || typeof l.name!=='string' || !url(l.url)) return false
  if (!Object.hasOwn(l,'proof')) return true
  const {issued,batch,seen}=context
  if (!validSourceProof(l,issued,index,batch) || seen.has(l.proof.kind)) return false
  seen.add(l.proof.kind)
  return true
}
const row=(r,context,index)=>fields(r,['title','kind','body','check','links']) && strings(r,['title','kind','body','check']) &&
  Array.isArray(r.links) && r.links.every(l=>link(l,context,index))
const section=(s,context,index)=>fields(s,['title','hint','rows']) && strings(s,['title','hint']) &&
  Array.isArray(s.rows) && s.rows.length && s.rows.every(r=>row(r,context,index))
const header=['day','created','asOf','newsAsOf','mode','note','theme','lead']

// Do not project or repair unknown data: changing even one field invalidates
// the original issue and every metric pin derived from it.
export function validReport(r) {
  const issued=stamp(r?.created), batch=stamp(r?.asOf)
  const context={issued,batch,seen:new Set()}
  return Number.isFinite(issued) && fields(r,[...header,'metrics','sections','chart']) && strings(r,header) &&
    r.day===new Date(issued+8*3600000).toISOString().slice(0,10) &&
    batch<=issued && stamp(r.newsAsOf)<=issued &&
    Array.isArray(r.metrics) && r.metrics.length>=2 && r.metrics.every(metric) &&
    Array.isArray(r.sections) && r.sections.length===7 && r.sections.every((s,index)=>section(s,context,index)) &&
    Array.isArray(r.chart) && r.chart.every(p=>Array.isArray(p) && p.length===2 &&
      typeof p[0]==='string' && Number.isFinite(p[1]) && !Object.is(p[1],-0))
}

const byTime=(a,b)=>Date.parse(b.created)-Date.parse(a.created)
const byDay=(a,b)=>b.day.localeCompare(a.day)
const formatFields=['revisions','recovered','retained']
export const hasEditions=archive=>!!archive && formatFields.some(k=>Object.hasOwn(archive,k))
// The static/old date indexes may contain incomplete records. They can keep
// being read, but a new source proof is only published with a verified
// versioned directory, never as part of the permissive reports-only format.
export const containsSourceProof=r=>Array.isArray(r?.sections) && r.sections.some(s=>
  Array.isArray(s?.rows) && s.rows.some(row=>Array.isArray(row?.links) &&
    row.links.some(l=>l && typeof l==='object' && Object.hasOwn(l,'proof'))))
export const archivedDays=reports=>Array.isArray(reports)?reports.filter(r=>dayValid(r?.day) &&
  Array.isArray(r.sections) && r.sections.length===7).sort(byDay):[]

function requireArchive(ok,message) {
  if (!ok) throw new Error(message)
}

// Exact JSON equality, ignoring only object key order as the issue digest
// does. A different body issued in the same millisecond is not a duplicate.
function sameData(left,right) {
  if (Object.is(left,right)) return true
  if (!left || !right || typeof left!=='object' || typeof right!=='object' ||
      Array.isArray(left)!==Array.isArray(right)) return false
  if (Array.isArray(left)) return left.length===right.length && left.every((value,i)=>sameData(value,right[i]))
  const keys=Object.keys(left)
  return keys.length===Object.keys(right).length &&
    keys.every(key=>Object.hasOwn(right,key) && sameData(left[key],right[key]))
}

export const sameReport=(left,right)=>left?.created===right?.created && sameData(left,right)

// Use the same directory relationship checks in both the publishing tool and
// the reader. The publisher can repair missing recovery rows from its vetted
// local copies; an HTTP consumer cannot infer or add this missing history.
export function verifyReportArchive(archive,{identifyRecovered,complete=false,built}={}) {
  requireArchive(fields(archive,['reports',...formatFields]),'Invalid report archive fields')
  const {reports,revisions=[],recovered=[],retained}=archive
  const versioned=hasEditions(archive)
  requireArchive(!Object.hasOwn(archive,'retained') || retained===true,'Invalid retained flag')
  requireArchive(!complete || !versioned || (Object.hasOwn(archive,'revisions') && Object.hasOwn(archive,'recovered')),
    'Incomplete versioned directory')
  requireArchive(Array.isArray(reports) && (!complete || reports.length>0) && reports.every(validReport),'Invalid daily issues')
  requireArchive(Array.isArray(revisions) && revisions.length<=revisionLimit && revisions.every(validReport),'Invalid revisions')
  requireArchive(Array.isArray(recovered) && recovered.length<=recoveredIssues.length && recovered.every(r=>
    validReport(r) && identifyRecovered?.(r)===r.created),'Unknown restored issue')
  const heads=new Map(reports.map(r=>[r.day,r]))
  requireArchive(heads.size===reports.length,'Duplicate daily head')
  const seen=new Map()
  const released=built===undefined?Infinity:stamp(built)
  for (const r of [...reports,...revisions,...recovered]) {
    requireArchive(heads.has(r.day) && byTime(heads.get(r.day),r)<=0,'Missing or outdated daily head')
    requireArchive(Date.parse(r.created)<=released,'Issue is later than the published build')
    const group=seen.get(r.created) || []
    requireArchive(!group.some(a=>sameReport(a,r)),'Duplicate edition')
    group.push(r)
    seen.set(r.created,group)
  }
  if (complete && versioned) for (const original of recoveredIssues) {
    const head=heads.get(original.day)
    if (head && byTime(head,original)<=0) requireArchive(
      identifyRecovered?.(head)===original.created || recovered.some(r=>r.created===original.created),
      'Missing protected original')
  }
  return {reports:[...reports].sort(byDay),revisions,recovered,retained:retained===true,versioned}
}

// Legacy compatibility may show imperfect rows, but only unique, complete,
// chronologically plausible heads can become obligations on a newer archive.
export function continuityHeads(previous,published) {
  if (previous.versioned) return previous.reports
  const priorBuilt=stamp(previous.built)
  const counts=new Map()
  for (const r of previous.reports) counts.set(r.day,(counts.get(r.day) || 0)+1)
  return previous.reports.filter(r=>counts.get(r.day)===1 && validReport(r) && stamp(r.created)<=published &&
    (!Number.isFinite(priorBuilt) || stamp(r.created)<=priorBuilt))
}

export const openReportDay=reports=>reports.reduce((latest,r)=>r.day>latest?r.day:latest,'')

export function verifyReportAdvance(previous,next) {
  if (!previous) return
  if (!next.versioned) {
    requireArchive(!previous.versioned,'Refusing a legacy downgrade')
    return
  }
  const published=stamp(next.built),priorBuilt=stamp(previous.built)
  requireArchive(!Number.isFinite(priorBuilt) || published>=priorBuilt,'Older report publication')
  const earlier=continuityHeads(previous,published)
  const openDay=openReportDay(earlier)
  const heads=new Map(next.reports.map(r=>[r.day,r]))
  for (const report of earlier) {
    const current=heads.get(report.day)
    requireArchive(current && byTime(current,report)<=0,'Missing or older daily head')
    // A day that was already closed in the previous directory cannot be
    // rewritten. Its then-open day may still get a final edition at rollover.
    requireArchive(report.day===openDay || sameReport(current,report),'Changed closed daily head')
  }

  const latest=next.reports.reduce((time,r)=>Math.max(time,Date.parse(r.created)),-Infinity)
  const cutoff=latest-revisionHours*3600000
  const capped=next.revisions.length===revisionLimit
  const oldest=next.revisions.reduce((time,r)=>Math.min(time,Date.parse(r.created)),Infinity)
  const kept=new Map()
  for (const report of [...next.reports,...next.revisions,...next.recovered]) {
    if (Date.parse(report.created)<cutoff) continue
    const group=kept.get(report.created) || []
    group.push(report)
    kept.set(report.created,group)
  }
  for (const report of [...earlier,...previous.revisions]) {
    const time=Date.parse(report.created)
    if (time<cutoff || (capped && time<=oldest)) continue
    requireArchive(kept.get(report.created)?.some(r=>sameReport(r,report)),'Missing retained edition')
  }
}

export function dailyEditions(latest,revisions) {
  if (!latest) return []
  return [latest,...revisions.filter(r=>r.day===latest.day && byTime(latest,r)<=0).sort(byTime)]
}

// Daily heads are never trimmed. Only superseded intraday editions roll off.
export const revisionHours=48
export const revisionLimit=192

const fields=(obj,keys)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).every(key=>keys.includes(key))
const strings=(obj,keys)=>keys.every(key=>typeof obj[key]==='string')
const stamp=value=>{
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN
  const day=value.slice(0,10)
  return Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day ? Date.parse(value) : NaN
}
const url=value=>{
  if (typeof value!=='string' || !/^https?:\/\/[^\s<>\\]+$/i.test(value)) return false
  try {const u=new URL(value); return !u.username && !u.password} catch {return false}
}
const metricKeys=['key','name','value','unit','move','date','source','url','asOf','delay','frequency']
const metric=m=>fields(m,metricKeys) && strings(m,metricKeys) && (!m.url || url(m.url))
// New frozen source records, if added, must get their own explicit schema here.
const link=l=>fields(l,['name','url']) && typeof l.name==='string' && url(l.url)
const row=r=>fields(r,['title','kind','body','check','links']) && strings(r,['title','kind','body','check']) &&
  Array.isArray(r.links) && r.links.every(link)
const section=s=>fields(s,['title','hint','rows']) && strings(s,['title','hint']) &&
  Array.isArray(s.rows) && s.rows.length && s.rows.every(row)
const header=['day','created','asOf','newsAsOf','mode','note','theme','lead']

// Do not project or repair unknown data: changing even one field invalidates
// the original issue and every metric pin derived from it.
export function validReport(r) {
  const issued=stamp(r?.created)
  return Number.isFinite(issued) && fields(r,[...header,'metrics','sections','chart']) && strings(r,header) &&
    r.day===new Date(issued+8*3600000).toISOString().slice(0,10) &&
    stamp(r.asOf)<=issued && stamp(r.newsAsOf)<=issued &&
    Array.isArray(r.metrics) && r.metrics.length>=2 && r.metrics.every(metric) &&
    Array.isArray(r.sections) && r.sections.length===7 && r.sections.every(section) &&
    Array.isArray(r.chart) && r.chart.every(p=>Array.isArray(p) && p.length===2 &&
      typeof p[0]==='string' && Number.isFinite(p[1]) && !Object.is(p[1],-0))
}

const byTime=(a,b)=>Date.parse(b.created)-Date.parse(a.created)
export function dailyEditions(latest,revisions) {
  if (!latest) return []
  return [latest,...revisions.filter(r=>r.day===latest.day && byTime(latest,r)<=0).sort(byTime)]
}

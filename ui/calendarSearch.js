import {bj} from '../lib/events.ts'
import {stamp} from './closed.js'
import {scheduleOrder} from './eventContext.js'
import {validDay} from './freshness.js'

export const normalizeSearchTerm=value=>String(value ?? '').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ')

function dateParts(word) {
  const numeric=/^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.exec(word)
  if (numeric) return [numeric[1],numeric[3],numeric[4]]
  return /^(\d{4})年(\d{1,2})月(\d{1,2})日$/.exec(word)?.slice(1)
}

// Only recognize a whole token at either end. Free text, statistical months
// and device-local clocks are not publication dates.
export function parseCalendarQuery(query) {
  const term=normalizeSearchTerm(query)
  if (!term) return {kind:'empty',day:'',words:[]}
  const words=term.split(' ')
  for (const index of [0,words.length-1]) {
    const parts=dateParts(words[index])
    if (!parts) continue
    const day=parts.map(n=>n.padStart(2,'0')).join('-')
    const rest=words.filter((_,i)=>i!==index)
    if (rest.some(word=>dateParts(word))) return {kind:'partial',day:'',words}
    return validDay(day) ? {kind:'date',day,words:rest} : {kind:'invalid',day:'',words:rest}
  }
  if ((words.length===1 && /^\d{4}$/.test(term)) || words.some(w=>/^\d{4}[-/年][\d年月日/-]*$/.test(w)))
    return {kind:'partial',day:'',words}
  return {kind:'keyword',day:'',words}
}

export function reviewedBls(event,stale=false) {
  if (event?.source!=='BLS' || event.fallback!=='reviewed') return ''
  const date=typeof event.reviewed==='string' && validDay(event.reviewed) ? event.reviewed : '日期待核'
  return 'BLS '+(stale?'未更新 · ':'')+'官网摘录 · '+date+' 核对 · 非实时'
}

const stars=['','一星','二星','三星','四星','五星']
function publicMatch(event,words) {
  // No notes, release values, forecast, article URLs, or opaque route IDs.
  const topics=normalizeSearchTerm(event.topic)
  const fields=[event.title,event.source,topics].map(normalizeSearchTerm)
  const decision=topics==='fed' && /议息|利率决议/i.test(event.title)
  return words.every(word=>word==='fomc' ? decision : fields.some(field=>field.includes(word)))
}

export function calendarGroup(calendar,parsed,now) {
  if (!Array.isArray(calendar) || !['keyword','date'].includes(parsed.kind)) return
  const seen=new Set(),found=[]
  for (const event of calendar) {
    if (typeof event?.id!=='string' || !event.id.trim() || seen.has(event.id)) continue
    // Calendar first finds by ID among records Date.parse can locate. Don't let
    // an incomplete first row "borrow" a better title or time from a duplicate.
    if (typeof event.iso!=='string' || !Number.isFinite(Date.parse(event.iso))) continue
    seen.add(event.id)
    const at=stamp(event.iso)
    if (!Number.isFinite(at) || typeof event.title!=='string' || !event.title.trim()) continue
    const beijing=bj(at)
    if ((parsed.day && beijing.slice(0,10)!==parsed.day) || !publicMatch(event,parsed.words)) continue
    found.push({event,at,beijing})
  }
  if (!found.length) return
  const clock=Number.isFinite(now)
  found.sort((a,b)=>{
    if (parsed.day || !clock) return scheduleOrder(a.event,b.event)
    const future=a.at>now
    return future!==(b.at>now) ? (future?-1:1) : scheduleOrder(a.event,b.event,future)
  })
  const matches=found.map(({event,at,beijing})=>{
    const source=reviewedBls(event) || typeof event.source==='string' && event.source.trim() || '来源未收录'
    const importance=Number.isInteger(event.score) && stars[event.score] || '重要程度未收录'
    const status=!clock?'时点待核实':at>now?'即将公布':'历史日程'
    return {kind:'calendar',page:'calendar',id:event.id,name:event.title,label:'经济日程',
      beijing,source,importance,status,identity:[beijing,source,importance,status].join(' · ')}
  })
  return {kind:'calendar',label:'经济日程 · 北京时间',matches}
}

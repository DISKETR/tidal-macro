import {day,knownSession,previousWeekday,researchDate} from './freshness.js'
import {globalMarket} from './globalMarkets.js'
import {cachedAt} from './market.js'
import {compareReportClocks,reportSourceClock,workflowReportMicros} from './reportClock.js'

const keys=['us10y','us2y','curve']

// Use the desk's conservative 17:00 ET cutoff. A scheduled closure can
// explain a missing weekday, but never authorizes an invented observation.
function session(date) {
  for (let i=0;i<7;i++) {
    if (knownSession(date)) return date
    date=previousWeekday(date)
  }
  return null
}

export function overviewLead(m,now) {
  if (!Number.isSafeInteger(now) || now<Date.UTC(2024,0) || now>=Date.UTC(2029,0)) return null
  const to=session(researchDate(now))
  if (!to) return null
  const from=session(previousWeekday(to))
  if (!from) return null

  const {us10y,us2y,curve}=m??{}
  const batch=curve?.snapshotAt
  if (workflowReportMicros(batch)===undefined || compareReportClocks(batch,new Date(now).toISOString())>0 ||
      us10y?.retrievedAt!==us2y?.retrievedAt) return null
  for (const item of [us10y,us2y,curve]) {
    if (item?.snapshotAt!==batch || item.asOf!==to || !Array.isArray(item.points) ||
        item.points.at(-1)?.[0]!==to || item.points.at(-2)?.[0]!==from ||
        (item.cached!==undefined && typeof item.cached!=='boolean') ||
        (item.derived!==undefined && typeof item.derived!=='boolean') ||
        (item.failedYears!==undefined && (!Array.isArray(item.failedYears) ||
          !item.failedYears.every(y=>typeof y==='string' && /^\d{4}$/.test(y)))) ||
        cachedAt(item,from) || cachedAt(item,to) ||
        workflowReportMicros(item.retrievedAt)===undefined ||
        compareReportClocks(item.retrievedAt,batch)>0 ||
        now-reportSourceClock(item.retrievedAt).millis>2*day) return null
  }
  if (compareReportClocks(us10y.retrievedAt,curve.retrievedAt)>0) return null

  // Require the very same source rows the linked chart accepts, including
  // both published spreads. Never skip a rejected last or penultimate point.
  const {rows}=globalMarket({us10y,us2y,curve},'curve',90,now)
  for (const key of keys) {
    const row=rows.find(r=>r.id===key)
    if (row.issue || row.points.at(-1)?.[0]!==to || row.points.at(-2)?.[0]!==from) return null
  }
  const spread=i=>+((us10y.points.at(i)[1]-us2y.points.at(i)[1])*100).toFixed(8)
  const prior=spread(-2),current=spread(-1)
  if (prior!==curve.points.at(-2)[1] || current!==curve.points.at(-1)[1]) return null
  const delta=+(current-prior).toFixed(8)
  const move=delta===0?'持平':(delta>0?'走阔 ':'收窄 ')+Math.abs(delta)+' bp'
  return {title:'美债 10 年与 2 年名义利差'+move,from,to,prior,current,delta,
    href:'#asset/desk-curve?days=90&on='+to}
}

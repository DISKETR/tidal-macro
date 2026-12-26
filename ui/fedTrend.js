import {fedDistribution} from '../lib/sourceRecords.js'

const summary=({date,base},{cut,hold,hike})=>({date,base,cut,hold,hike})
const change=(a,b)=>Number((a-b).toFixed(2)) || 0

// snapshotWatch admits the whole series before it reaches this view. Resolve
// the meeting again by US date so a previous selection cannot supply prices.
export function fedTrend(watch,selected) {
  if (!selected || !Array.isArray(watch?.meetings) ||
      !Number.isSafeInteger(watch.base) || !Number.isSafeInteger(watch.base+25)) return null
  const latest=watch.meetings.find(m=>m?.meeting===selected.meeting)
  // A summary-only legacy meeting remains readable in WatchEvidence. It
  // cannot substantiate a comparison against a historical policy band.
  if (!Array.isArray(latest?.dist) || !latest.dist.length || !fedDistribution({...latest,date:watch.date})) return null
  const current=summary(watch,latest)
  const rows=[]
  for (const day of watch.history ?? []) {
    const prior=day.meetings.find(m=>m.meeting===latest.meeting)
    if (!prior) continue
    const delta=day.base===current.base ? {
      cut:change(current.cut,prior.cut),hold:change(current.hold,prior.hold),hike:change(current.hike,prior.hike)
    } : null
    rows.push({...summary(day,prior),delta})
  }
  return {current,rows}
}

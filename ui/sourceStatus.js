import {freshness,validDay,day} from './freshness.js'
import {cachedAt} from './market.js'
import {sourceStamp} from '../lib/sourceRecords.js'

// A successful request may return a stale observation. Conversely, monthly
// statistics should not be treated as missing a daily market close.
export function sourceStatus(id,series,now) {
  const state=freshness(id,series,now)
  const date=validDay(state.date) ? state.date : ''
  const cached=cachedAt(series,date) || cachedAt(series,series.points.at(-2)?.[0])
  const collected=sourceStamp(series.retrievedAt),batch=sourceStamp(series.snapshotAt)
  const order=date && Date.parse(date)<=collected && collected<=batch && batch<=now
  const stale=now-collected>2*day
  const label=!order ? '时点待核实' : state.label.replace(/^(前值)?缓存 · /,'')
  const delayed=stale || /过期|较早|滞后|延迟|超过|跨日/.test(label)
  const unknown=!order || /待核实|缺测|未收录/.test(label)
  return {date,cached,delayed,unknown,label,stale}
}

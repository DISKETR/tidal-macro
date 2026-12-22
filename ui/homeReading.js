import {change} from '../lib/research.ts'
import {stamp} from './closed.js'
import {cashSession,closeMinutes,confirmedClose,day,freshness,newYork} from './freshness.js'
import {provisionalQuote,snapshotRecord} from './evidence.js'

export const expiredCollection=(item,now)=>now-stamp(item?.retrievedAt)>2*day

function unavailableLabel(key,item,status) {
  if (status.label.includes('待核实')) return status.label
  // A previous session can still contain an intraday quote. In that case
  // show why the price is withheld, even after the research day rolls over.
  const source=stamp(item.asOf)
  if (Object.hasOwn(closeMinutes,key) && Number.isFinite(source) && cashSession(status.date)) {
    const quote=newYork(source)
    if (quote.date===status.date && !confirmedClose(key,status.date,quote) && !status.label.includes('盘中读数'))
      return status.label+' · 盘中读数 · 待核实'
  }
  return status.usable || key==='etf' ? '待核实' : status.label+' · 待核实'
}

// An old, correctly identified snapshot can still be inspected. Only a
// current reading can contribute a headline change or a market assessment.
export function homeReading(key,item,now) {
  const record=snapshotRecord(key,item,now)
  const status=freshness(key,item,now)
  const missing=!Number.isFinite(item?.points?.at(-1)?.[1])
  const flow=key==='etf'
  const expired=expiredCollection(item,now)
  const usable=!!record && status.usable && !expired
  const kind=provisionalQuote(key) ? '快照参考' : item?.unit==='%' ? '日终' : key==='vix' ? '收盘快照' : '收盘'
  let label=flow || !usable ? status.label : ''
  if (missing) label='缺测'
  else if (!record) label=unavailableLabel(key,item,status)
  else if (expired) {
    const warning=flow ? status.label+' · ' : status.label.includes('缓存') ? '缓存 · ' : ''
    label=warning+'采集已过期'
  }
  return {record,status,kind,missing,usable,label,
    delta:usable ? change(item) : '—',
    from:usable ? item.points.at(-2)[0] : ''}
}

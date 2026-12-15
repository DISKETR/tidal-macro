import {bj} from '../lib/events.ts'
import {pct} from '../lib/research.ts'
import {barMinutes,chartRows,marketWindow} from './cpi.js'
import {validDay} from './freshness.js'

const minute=60000

// Give the timeline only fully closed, visible bars. Never compress a hole
// on the category axis or substitute a neighbouring close for a known cutoff.
export function candleSeries(event,record,minutes,now,revealed,manifest) {
  if (!timed(event.iso) || Date.parse(event.iso)%minute!==0) return []
  const rows=chartRows(event,record,minutes,now,revealed,manifest)
  const width=barMinutes[minutes]
  const {base,from,to}=marketWindow(event,record,minutes,now,revealed,manifest)
  if (!base || rows.length<2 || rows[0][0]!==-20*width || !rows.some(([offset])=>offset===-width)) return []
  const check=new Map([[-minutes,from],[0,base],[minutes,to]])
  const anchor=Date.parse(event.iso)
  if (revealed) {
    // Two seven-day records genuinely end early. Retain their closed prefix,
    // but never trim an invalid edge and present its neighbour as an endpoint.
    const complete=Math.floor(Math.min(minutes,(now-anchor)/minute)/width)
    if (rows.length!==Math.min(20+complete,record.marks[minutes].candles.length) ||
        (to && rows.at(-1)[0]+width!==minutes)) return []
  }
  const bars=[]
  for (const row of rows) {
    const offset=row[0], end=offset+width
    if (bars.length && bars.at(-1).row[0]+width!==offset) return []
    if (check.has(end) && check.get(end)?.value!==row[2]) return []
    bars.push({row,start:anchor+offset*minute,end:anchor+end*minute,close:row[2]})
  }
  return bars
}

export function measure(bars) {
  if (bars.length<2 || bars.some((bar,i)=>!Number.isFinite(bar.close) || bar.close<=0 ||
      (i>0 && bar.start!==bars[i-1].end))) return NaN
  return pct(bars[0].close,bars.at(-1).close)
}

export function intervalText({start,end}) {
  const left=bj(start), right=bj(end)
  return left+' 至 '+(left.slice(0,10)===right.slice(0,10) ? right.slice(11) : right)
}

function safeLink(value) {
  try {
    const url=new URL(value)
    return url.protocol==='https:' && !url.username && !url.password ? url.href : null
  } catch { return null }
}
const timed=iso=>typeof iso==='string' && validDay(iso.slice(0,10)) &&
  /^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(iso)

export function markerTime(stamp) {
  const clock=bj(stamp,stamp%minute!==0)
  return stamp%1000 ? clock+new Date(stamp).toISOString().slice(19,23) : clock
}

// Associate an event with its containing [open, close) candle. The marker
// identifies the bar, not a price or an interpolated time within the bar.
export function markerGroups(events,schedule,eventId,bars,revealed) {
  if (!revealed || !bars.length) return []
  const markers=[]
  function add(item,scheduled) {
    if (!timed(item?.iso) || typeof item.title!=='string') return
    const stamp=Date.parse(item.iso)
    const slot=bars.findIndex(bar=>bar.start<=stamp && stamp<bar.end)
    if (slot<0) return
    const anchor=!scheduled && item.id===eventId
    const kind=scheduled ? '快照日程 · 计划时刻' : item.id==='tariff' ? '观察锚点 · 非首次报道时间'
      : item.id==='etp24' ? '开盘锚点 · 来源为批准公告' : '历史日历'
    markers.push({stamp,slot,anchor,kind,title:item.title,
      source:typeof item.source==='string' ? item.source : '来源未收录',url:safeLink(item.url)})
  }
  events.forEach(item=>add(item,false))
  schedule.forEach(item=>add(item,true))
  // Keep labels at least a third of the plot apart, even at 320 px.
  // Every unique bar retains its line and every item retains its source.
  const groups=[]
  for (const item of markers.sort((a,b)=>a.stamp-b.stamp)) {
    let group=groups.at(-1)
    if (!group || (item.slot-group.items.at(-1).slot)*3>=bars.length) {
      group={items:[],slot:item.slot,label:String(groups.length+1)}
      groups.push(group)
    }
    if (item.anchor) {
      group.label='事件'
      group.slot=item.slot
    }
    group.items.push(item)
  }
  return groups
}

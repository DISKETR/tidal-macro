import {pct} from '../lib/research.ts'
import {cachedAt} from './market.js'
import {observation} from './observation.js'

const indicators=[
  ['us2y','2 年美债','bp'],['us10y','10 年美债','bp'],['real','10 年实际利率','bp'],
  ['usd','美元指数 DXY','%'],['gold','黄金期货','%'],['btc','比特币','%'],
]

// Same dates only. Non-equity daily observations do not promise the same
// closing time as New York cash equities. Never shift just one endpoint.
export function sectorContext(m,now,result) {
  if (result.fixed || result.issue || !result.rows || !result.dates?.length) return []
  const from=result.dates[0], to=result.dates.at(-1)
  return indicators.map(([key,label,unit])=>{
    const item=m?.[key]
    const record=observation(key,item,now)
    const cached=cachedAt(item,from) || cachedAt(item,to)
    const historyOnly=!!(result.historyOnly || cached || !record.usable)
    const row={key,label,unit,historyOnly,cached,change:null}
    if (record.issue) return {...row,issue:record.issue}
    const start=record.points.find(([d])=>d===from)?.[1]
    const end=record.points.find(([d])=>d===to)?.[1]
    if (start==null || end==null) return {...row,issue:(start==null ? from : to)+' 缺测'}
    if (record.date===to && record.provisional) return {...row,issue:to+' 收盘未确认'}
    const change=unit==='bp' ? (end-start)*100 : pct(start,end)
    return Number.isFinite(change) ? {...row,issue:'',change} : {...row,issue:'区间变化无法计算'}
  })
}

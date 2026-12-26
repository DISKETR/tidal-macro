import {bj} from '../lib/events.ts'
import {fmt} from '../lib/research.ts'
import {validDay} from './freshness.js'
import {globalInfo,globalMarket} from './globalMarkets.js'
import {sectorStocks} from './market.js'
import {releaseCalendar,releaseIdentity,releaseStudy} from './releaseStudy.js'
import {sectorBasket,sectorGroupForSymbol} from './sectors.js'
import {readRoute} from './state.js'
import {stockDirectoryRecord,stockShortName} from './stockDirectory.js'
import {trackingSourceOK} from './tracking.js'
import {visitIdentity} from './visit.js'

// A navigation receipt, not the most recent button click, owns a prefill.
// Only public, read-only defaults live here. No form data or record IDs.
const visits=new Map()
export function trackingSeed() {
  const visit=visits.get(visitIdentity())
  return visit && visit.hash===location.hash ? visit.seed : null
}

export function startTracking(go,seed) {
  if (!seed?.source || !trackingSourceOK(seed.source)) return
  const {kind,id}=seed.source
  const [page,focus]=readRoute(location.hash)
  if (kind==='release' && (page!=='graph' || focus!=='release:'+id) ||
      kind==='market' && (page!=='asset' || focus!=='desk-'+id) ||
      kind==='stock' && (page!=='market-stock' || focus!==id)) return
  openTrackingSeed(go,seed,'tracking:'+kind)
}

export function openTrackingSeed(go,seed,key) {
  const origin=visitIdentity()
  const visit=go('asset','tracking',undefined,key,true)
  if (!visit?.entry || visit.entry===origin || visit.entry!==visitIdentity() ||
      visit.hash!==location.hash || visit.hash.split('?')[0]!=='#asset/tracking') return
  if (seed.source) Object.freeze(seed.source)
  visits.set(visit.entry,{hash:visit.hash,seed:Object.freeze(seed)})
  if (visits.size>32) visits.delete(visits.keys().next().value)
}

export function trackingDestination(source,calendar) {
  if (!source || !trackingSourceOK(source)) return null
  const {kind,id}=source
  if (kind==='stock') return {page:'market-stock',id,label:'查看 '+id+' 个股详情'}
  if (kind==='market') return {page:'asset',id:'desk-'+id,label:'查看'+globalInfo(id).name,
    patch:{days:source.days,deskDay:source.deskDay,through:null,chartFrom:null,chartTo:null}}
  // Scheduled rows can disappear. Never substitute a simultaneous event
  // or a different edition, and never navigate to a URL from stored data.
  const event=releaseIdentity(releaseCalendar(calendar).find(e=>e.id===id))
  return event ? {page:'graph',id:'release:'+id,label:'查看 '+event.topic.toUpperCase()+' 本次传导'} : null
}

export function stockSeed(id) {
  const row=stockDirectoryRecord(id)
  if (!row) return null
  const group=sectorGroupForSymbol(id)
  const basket=group && sectorBasket(group,id)
  const benchmark=basket ? [sectorStocks[basket.benchmark],'QQQ'].filter(Boolean).join('、') : ''
  return {source:{kind:'stock',id},topic:id+' · '+stockShortName(row),benchmark,evidence:''}
}

export function marketSeed(series,id,days,selected,now=Date.now()) {
  // Recheck freshness at click time. A missing pin must not fall through
  // to today's headline, nor may a cursor preview replace a selected day.
  const model=globalMarket(series,id,days,now,selected)
  if (!model) return null
  const {active,pinned}=model
  const deskDay=selected ? validDay(selected) ? selected : null : active.date
  const source={kind:'market',id,days:model.days,deskDay}
  const comparison=active.comparison || (selected ? pinned?.change : active.change)
  const topic=active.name
  if (!comparison || comparison.to!==deskDay) {
    const reason=selected && !pinned ? deskDay ? '此日缺测' : '日期无效'
      : active.issue || active.comparisonIssue || '读数待核实'
    const notice=(deskDay ? deskDay+' · ' : '')+reason+'，请补充可核实的比较基准和证据。'
    return {source,topic,benchmark:'',evidence:'',notice}
  }
  const level=value=>fmt(value,active.digits)+(active.unit==='%'?'':' ')+active.unit
  const provisional=active.provisional && deskDay===active.date ? '（日线未确认收盘）' : ''
  return {source,topic,benchmark:comparison.from+' · '+topic+' '+level(comparison.base),
    evidence:deskDay+' · '+topic+' '+level(comparison.value)+provisional+' · '+active.source}
}

export function releaseSeed(event,batchState,now=Date.now()) {
  // Ask for the pre-release readings even on a published graph. Do not
  // transfer an actual, a later revision, a market response or a replay note.
  const study=releaseStudy(event,{now})
  if (!study) return null
  const {id,iso,period,version,title,topic,measures}=study
  const {label,prior,forecast}=measures.find(row=>row.key===(topic==='pce'?'coreMom':'realGdp'))
  const when=bj(iso)
  const fact=item=>item.value+'（'+item.date+' · '+item.source+'）'
  const lines=['BEA · '+period+' · '+version+' · 计划 '+when+' 北京时间']
  if (batchState!=='synced') lines.push('本地快照，最新排期待核实。')
  if (prior) lines.push(label+'前值 '+fact(prior))
  const benchmark=forecast ? label+'预期 '+fact(forecast) : prior ? label+'前值 '+fact(prior) : ''
  return {source:{kind:'release',id},topic:when.slice(0,10)+' · '+title,benchmark,evidence:lines.join('\n')}
}

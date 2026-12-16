import {bj,events} from '../lib/events.ts'
import {isCpiCase,priorFacts,releaseFacts} from './cpi.js'
import {day,newYork,utcDate} from './freshness.js'
import {stamp} from './closed.js'
import {observation} from './observation.js'
import {sourceUrl} from './evidence.js'

// A release date is not a statistical month. The same profile drives news,
// lessons, calendar and both historical views (including the blind preview).
export function cpiLabel(event) {
  const known=priorFacts(event)
  if (!known?.aligned) return 'CPI 口径待核实'
  const {period,measure}=known.profile
  return period+' · '+measure
}

function eventIdentity(story) {
  if (!story) return
  return events.find(event=>event.id===story.id && event.topic===story.topic &&
    event.iso===story.iso && event.source===story.source && event.url===story.url)
}

export function cpiIdentity(story) {
  const source=eventIdentity(story)
  if (isCpiCase(source) && priorFacts(source)?.aligned) return source
}

export function pricingContext(story,now) {
  const source=cpiIdentity(story)
  // The IMF report documents a post-release move but not the exact tick
  // times. Make the same-day retrospect available only after that ET day.
  if (source?.id!=='cpi26' || story.result!==source.result || !releaseFacts(story,now) ||
      !(now>=Date.parse('2026-11-11T05:00Z'))) return null
  return {
    url:'https://www.imfconnect.org/content/dam/imf/News%20and%20Generic%20Content/GMM/archive/GMM%20November%2010%2C%202026.pdf#page=2',
    text:'IMF 11 月 10 日报告记录：12 月美联储加息的市场定价概率，前一交易日（11 月 9 日）为 80%，CPI 公布后升至 98%。这是当时的市场定价，不是公布前的 CPI 共识，也不是 IMF 或美联储的预测。时间先后不能证明这一变化完全由 CPI 引起。',
    label:'IMF 当日报告第 2 页 · 市场定价与 CPI 共识（转引 Bloomberg）',
    coreComparison:'同页转引的 Bloomberg 核心 CPI 环比一致预期为 +0.2%；BLS 公布的季调值为 +0.3%，高出 0.1 个百分点。整体 CPI 共识另列于上方的 TD 调查。'
  }
}

export function storyRelease(story,now) {
  const source=eventIdentity(story)
  const time=stamp(source?.iso)
  const validTime=Number.isFinite(time) && Number.isFinite(now)
  const cpi=isCpiCase(source)
  const comparison=source && {...story,forecast:story.forecast===source.forecast ? story.forecast : undefined}
  const prior=cpi && validTime ? priorFacts(comparison,now) : null
  const priorAmount=prior?.aligned && stamp(prior.profile.priorIso)<=now ? prior.profile.prior : null
  const proof=validTime && time<=now && source?.result && story.result===source.result
  const released=proof && (cpi ? releaseFacts(comparison,now) : {result:source.result})
  const phase=!validTime ? 'unknown' : time>now ? 'pending' : released ? 'published' : 'missing'
  const status={
    unknown:'发布时点待核实',pending:'尚未公布',published:'已公布',missing:'缺少可核实的公布读数'
  }[phase]
  return {phase,status,cpi,period:prior?.aligned ? cpiLabel(source) : '',
    prior:priorAmount && {value:priorAmount,url:prior.profile.priorUrl,date:prior.profile.priorIso.slice(0,10)},
    consensus:prior?.forecast && {value:prior.forecast,url:prior.profile.surveyUrl,date:prior.profile.date,source:prior.profile.survey},
    released:released || null, actual:released ? source.actual : '',
    before:released && !cpi ? source.before : '',
    market:released ? pricingContext(story,now) : null}
}
export const storyAssets=['btc','eth','nasdaq','gold','usd','us2y','mstr']

// Restore a selection only on the entry and release that made it. Never pick
// the first archive case when an article's event cannot be established.
export function storySelection(story,entry) {
  const origin=cpiIdentity(story)
  const saved=entry?.url===story?.url && entry?.origin===story?.id ? entry : null
  const asset=storyAssets.includes(saved?.asset) ? saved.asset : 'btc'
  const alternative=origin && events.find(e=>isCpiCase(e) && e.id===saved?.id)
  return {url:story?.url,origin:story?.id,id:alternative?.id || origin?.id,asset}
}

export function releaseDescription(event) {
  return bj(event.iso).slice(0,10)+' 公布，统计期 '+cpiLabel(event)
}

// Publication times can cross midnight or a month boundary in Beijing.
export function storyWindow(points,iso) {
  const time=stamp(iso)
  if (!Number.isFinite(time)) return {points:[]}
  const date=utcDate(time)
  const rows=points ?? []
  // These are the shared observation contract's usable rows. Only choose a
  // display window here; never re-interpret source, close, time or cache.
  const reference=Date.parse(date)
  const timestamps=rows.map(([d])=>Date.parse(d))
  const following=timestamps.findIndex(t=>t>=reference)
  const cursor=following<0 ? rows.length : following
  const distance=i=>Math.abs(timestamps[i]-reference)
  const anchor=cursor>0 && (following<0 || distance(cursor-1)<=distance(cursor)) ? cursor-1 : cursor
  const maxGap=7*day
  if (!(distance(anchor)<=maxGap)) return {date,points:[]}
  const from=Math.max(0,cursor-30), through=Math.min(rows.length-1,cursor+7)
  let first=anchor,last=anchor,largest=0
  while (first>from && timestamps[first]-timestamps[first-1]<=maxGap) {
    largest=Math.max(largest,timestamps[first]-timestamps[--first])
  }
  while (last<through && timestamps[last+1]-timestamps[last]<=maxGap) {
    largest=Math.max(largest,timestamps[last+1]-timestamps[last++])
  }
  // Never connect a single relevant observation to another era just so the
  // plotting library has two points. Return its real coverage to the UI.
  return {date,points:rows.slice(first,last+1),hasDate:rows[anchor]?.[0]===date,
    gapDays:largest/day,cutGap:first>from || last<through}
}

export function storyObservation(id,series,iso,now) {
  const record=observation(id,series,now)
  return {...storyWindow(record.points,iso),status:record.label}
}

// Stable identities resolve coincident releases (e.g. GDP + PCE).
export function scheduleOrder(a,b,ascending=true) {
  return (Date.parse(a.iso)-Date.parse(b.iso))*(ascending?1:-1) ||
    (a.id===b.id ? 0 : a.id<b.id ? -1 : 1)
}

const beaCalendar='https://www.bea.gov/news/schedule'
const beaNextYear=beaCalendar+'/next-year'

// Only rewrite the known schedule-list URL, never a publication or archive.
// BEA's pages roll annually; publication years are New York years, not
// statistical periods or UTC/Beijing display dates.
export function calendarSource(event,now,release=false) {
  const href=sourceUrl(event?.url)
  if (!href) return null
  if (event.source!=='BEA') return {href,label:release?'发布机构原文':'发布机构日程'}
  if (![beaCalendar,beaNextYear].includes(href)) return {href,label:release?'发布机构原文':'BEA 来源入口'}
  const publication=stamp(event.iso)
  if (!release && Number.isFinite(now) && publication>now) {
    const year=Number(newYork(publication).date.slice(0,4))
    const current=Number(newYork(now).date.slice(0,4))
    if (year===current || year===current+1) {
      return {href:year===current?beaCalendar:beaNextYear,label:'BEA '+year+' 年发布日程'}
    }
  }
  return {href,label:'BEA 官方日程入口（不定位该项）'}
}

// The feed's topic is a broad classification; it is NOT a graph key. Only
// named, relevant analogues are offered and none opens without an opt-in.
export function scheduleDetail(event) {
  const canonical=events.find(e=>e.id===event.id && e.iso===event.iso && e.source===event.source && e.url===event.url)
  if (canonical?.id==='xm') return {
    scope:'统计期 2026-11。进出口价格衡量跨境交易价格，不是居民消费价格。本站没有对应的专门情景。',
    related:[['ppi','生产者成本传导（仅比较价格传递）']]
  }
  if (canonical?.id==='ecec') return {
    scope:'统计期 2026-09（三季度）。雇主每小时薪酬成本含工资和福利，不是新增就业人数。本站没有对应的专门情景。',
    related:[['corepce','核心 PCE（仅比较服务通胀压力）']]
  }
  if (canonical?.id==='jobs12') return {
    scope:'统计期 2026-11。各州就业与失业数据不等于全国新增非农岗位。本站没有对应的专门情景。',
    related:[['unemployment','全国失业率（地区范围不同）']]
  }
  if (canonical?.id==='ppi12') return {
    scope:'统计期 2026-11。生产者价格与居民消费价格口径不同；当前未收录该期行情复盘。',
    related:[['ppi','生产者价格传导假设']],
    release:'https://www.bls.gov/news.release/archives/ppi_12152026.htm'
  }
  if (canonical?.id==='ecb26') return {
    scope:'欧元区利率决议。需对比同次会议预期及发布会指引。',
    related:[['ecb','欧洲央行利率传导假设']]
  }
  if (event.source==='BEA' && event.topic==='trade') return {
    scope:'这是商品与服务贸易统计，不是关税或出口管制决定。本站没有对应的专门情景。',
    related:[['gdp','GDP 中的净出口（仅比较增长贡献）']]
  }
  if (event.source==='BEA' && event.topic==='gdp') return {
    scope:'按标题所列季度和估算版本核对增长、库存及修订，不能将修订值当初值。',
    related:[['gdp','实际 GDP 与需求假设']]
  }
  if (event.source==='BEA' && event.topic==='pce') return {
    scope:'个人收入和支出包含多个指标。整体与核心 PCE、环比与同比需分开核对。',
    related:[['pce','整体 PCE 价格假设'],['corepce','核心 PCE 价格假设']]
  }
  if (event.source==='美联储' && event.topic==='fed') return {
    scope:'同一次议息需区分利率决定和未来指引。以下两种假设不代表已公布结果。',
    related:[['fed','宽松信号'],['hike','加息或指引偏鹰']]
  }
  return {scope:'暂未建立与这项发布相符的传导情景。请核对发布机构、统计期和数据口径。',related:[]}
}

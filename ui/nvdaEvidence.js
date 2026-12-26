import {classifyNvda} from './nvdaSignals.js'
import {nvdaFinancials} from './nvdaFinancials.js'
import {workflowReportMicros} from './reportClock.js'
import {newYork} from './freshness.js'
import {tradingCalendar} from './stockResearch/usTradingDates.js'

function closeTime(date) {
  const noon=Date.parse(date+'T12:00:00Z')
  const minutes=tradingCalendar.short.includes(date)?780:960
  return noon+(minutes-newYork(noon).minutes)*60000
}

function windows(now) {
  if (!Number.isSafeInteger(now) || now<Date.UTC(2021,0) || now>=Date.UTC(2030,0)) return []
  const {date}=newYork(now)
  if (date<tradingCalendar.from || date>tradingCalendar.to) return []
  return tradingCalendar.dates.filter(d=>d<=date).slice(-12)
    .map(date=>({date,time:closeTime(date)})).filter(d=>d.time<=now).slice(-11)
}

const paths={
  nvidia:['investor.nvidia.com/news/press-release-details/'],
  blog:['blogs.nvidia.com/blog/'],media:['finance.yahoo.com/news/'],
  wire:['news.google.com/rss/articles/'],
  policy:['www.federalregister.gov/documents/','www.federalregister.gov/public-inspection/'],
  micron:['investors.micron.com/news/press-release/'],sk:['news.skhynix.com/en/'],
  arm:['newsroom.arm.com/blog/','newsroom.arm.com/news/']
}
const names={nvidia:'英伟达公告',blog:'英伟达博客',media:'雅虎财经',wire:'聚合报道',
  policy:'联邦公报',micron:'美光',sk:'SK 海力士',arm:'Arm'}
const publisher=/ - (Reuters|Bloomberg\.com|CNBC|WSJ|Financial Times|AP News|Yahoo Finance|Tom's Hardware)$/
const results=/^NVIDIA Announces Financial Results for (?:(?:First|Second|Third|Fourth) Quarter|Fourth Quarter and) Fiscal 20[0-9]{2}$/
const object=x=>!!x && typeof x==='object' && !Array.isArray(x)
const fields=(x,list)=>object(x) && Object.keys(x).every(k=>list.includes(k))
const second=t=>typeof t==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(t) &&
  t>='2020-01-01' && workflowReportMicros(t)!==undefined
const money=x=>Number.isInteger(x) && x>0 && x<=1e7
const articleKey=item=>item.url.replace(/\/$/,'')
const disclosure=item=>item.source==='nvidia' && results.test(item.title)

function validItem(item) {
  if (!fields(item,['source','title','url','iso','facts'])) return false
  const {source,title,url,iso,facts}=item
  if (typeof source!=='string' || !Object.hasOwn(paths,source) || !second(iso) ||
      typeof title!=='string' || !title || title.length>600 || [...title].length>300 ||
      title.trim()!==title || title.includes('://') || /[<>\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(title) ||
      typeof url!=='string' || url.length>1500) return false
  const prefix=paths[source].find(p=>url.startsWith('https://'+p))
  if (!prefix) return false
  const path=url.slice(8+prefix.length)
  if (!/^[a-zA-Z0-9._~/-]+$/.test(path) || path.startsWith('/') || path.includes('//') ||
      path.split('/').some(part=>part==='.' || part==='..')) return false
  if (source==='wire' && (!/^[A-Za-z0-9_-]+$/.test(path) || !publisher.test(title) ||
      !title.replace(publisher,'').trim())) return false
  return !Object.hasOwn(item,'facts') || (disclosure(item) && fields(facts,['revenueM','yoyPct','outlookM']) &&
    money(facts.revenueM) && Number.isInteger(facts.yoyPct) && facts.yoyPct>=-100 && facts.yoyPct<=10000 &&
    (!Object.hasOwn(facts,'outlookM') || money(facts.outlookM)))
}

function collect(feed,now,issues) {
  const {nvda,checked}=feed??{}
  if (nvda===undefined) {
    issues.push('快照未收录英伟达专用新闻。')
    return []
  }
  const batch=typeof checked==='string' && checked.replace(/\+00:00$/,'Z')
  if (!second(batch) || Date.parse(batch)>now ||
      !fields(nvda,['sources','items']) || !fields(nvda.sources,Object.keys(paths)) ||
      !Object.keys(nvda.sources).length || !Array.isArray(nvda.items) || nvda.items.length>360) {
    issues.push('专用新闻格式或采集时间无效。')
    return []
  }
  const missing=[],cached=[],stale=[],accepted=new Map()
  for (const [id,name] of Object.entries(names)) {
    const state=nvda.sources[id]
    if (!fields(state,['at','ok']) || typeof state.ok!=='boolean' ||
        !(state.ok===false && state.at===null || second(state.at) && state.at<=batch)) {
      missing.push(name)
      continue
    }
    if (!state.ok) cached.push(name)
    else if (now-Date.parse(state.at)>86400000) stale.push(name)
    if (state.at) accepted.set(id,state)
  }
  if (missing.length) issues.push('未覆盖或来源无效：'+missing.join('、')+'。')
  if (cached.length) issues.push('未更新，旧条目标为缓存：'+cached.join('、')+'。')
  if (stale.length) issues.push('采集已超过 24 小时，仅供历史回看：'+stale.join('、')+'。')
  let prior='',invalid=false
  const items=[],urls=new Map()
  for (const item of nvda.items) {
    const state=accepted.get(item?.source)
    if (!state || !validItem(item) || item.iso>state.at) {
      invalid=true
      continue
    }
    if (prior && item.iso>prior) {
      issues.push('新闻时间顺序异常，未采用该批条目。')
      return []
    }
    prior=item.iso
    const url=articleKey(item)
    const other=urls.get(url)
    if (other && (other.title!==item.title || JSON.stringify(other.facts)!==JSON.stringify(item.facts))) {
      issues.push('同一原文包含冲突记录，未采用该批条目。')
      return []
    }
    urls.set(url,item)
    items.push(item)
  }
  if (invalid) issues.push('已排除来源、时间或字段无法核实的报道。')
  return items
}

// Prefer verified reports to failed-source copies. Within each group use
// first publication, including items before the first visible session.
function unique(items,sources,now,last) {
  const status=item=>{
    const state=sources[item.source]
    if (!state.ok) return '来源未更新，沿用缓存'
    if (Date.parse(item.iso)>last && now-Date.parse(state.at)>86400000) return '采集已过期'
    return ''
  }
  const ordered=[...items].sort((a,b)=>Number(!!status(a))-Number(!!status(b)) ||
    a.iso.localeCompare(b.iso) || Number(!!b.facts)-Number(!!a.facts) ||
    Number(b.source==='nvidia')-Number(a.source==='nvidia') || a.url.localeCompare(b.url))
  const seen=new Set(),actions=new Map(),events=[]
  for (const item of ordered) {
    // Match classifyNvda's issuer aliases before dropping punctuation.
    const title=item.title.replace(publisher,'').normalize('NFKC').toLowerCase()
      .replace(/\bu\.s\.?/g,'us')
      .replace(/\bnvidia (?:corporation |corp\.? )?\((?:nasdaq: *)?nvda\)|\bnvda\b/g,'nvidia')
      .replace(/[^\p{L}\p{N}]+/gu,'')
    const url=articleKey(item)
    const signal=classifyNvda(item)
    const agency=signal?.topic==='credit' && /\b(s&p|moody|fitch)\b/i.exec(item.title)?.[1].toLowerCase()
    const repeat=seen.has(url) || (!agency && seen.has(title))
    seen.add(url)
    seen.add(title)
    if (repeat || !signal) continue
    const issue=status(item)
    if (agency && signal.direction && !issue) {
      // Anchor to the first report, not to the latest echo. A reversal
      // resets this agency's window even within the same trading session.
      const previous=actions.get(agency),time=Date.parse(item.iso)
      if (previous?.direction===signal.direction && time-previous.time<=36*3600000) continue
      actions.set(agency,{time,direction:signal.direction})
    }
    events.push(issue ? {...item,...signal,direction:0,topic:'unconfirmed',reason:issue+'，仅供回看。'}
      : {...item,...signal})
  }
  return events.sort((a,b)=>b.iso.localeCompare(a.iso))
}

// Group by mechanism, never by headline count. Different legislative
// stages remain traceable while repetitions cannot amplify their direction.
function explanation(events) {
  const reasons=new Map()
  for (const e of events) {
    const key=e.category+'/'+e.topic
    if (!reasons.has(key)) reasons.set(key,e.reason)
  }
  return [...new Set(reasons.values())].join('')
}

function assess(events) {
  const up=explanation(events.filter(e=>e.direction>0))
  const down=explanation(events.filter(e=>e.direction<0))
  const mixed=events.find(e=>e.topic==='mixed')
  const pending=explanation(events.filter(e=>!e.direction))
  if (up && down) return {verdict:'分歧',reason:up,counter:down+pending}
  if (mixed) return {verdict:'分歧',reason:up+down+pending,counter:'同一报道包含相反影响，不能按报道数量抵消。'}
  if (up || down) return {verdict:up?'利多':'利空',reason:up || down,
    counter:pending || '已收录事件未见明确反向证据，其他来源可能有遗漏。'}
  const flat=events.find(e=>e.facts?.yoyPct===0 && e.topic==='results')
  if (flat) return {verdict:'中性',reason:pending,counter:'同比持平不能说明是否符合市场预期。'}
  return {verdict:'证据不足',reason:pending || '该时段未收录可核实的相关事件。',
    counter:pending?'仅有背景或待核实信息，尚不能确认对经营的方向。':'收录有空档，不能据此认定没有事件。'}
}

export function nvdaEvidence(feed,now) {
  const sessions=windows(now)
  if (sessions.length<2) return {rows:[],live:null,issues:['查看时刻超出可核交易日历。']}
  const issues=[]
  const background=nvdaFinancials.filter(validItem)
  const items=collect(feed,now,issues).filter(item=>!disclosure(item) ||
    !background.some(f=>f.title===item.title && f.iso<item.iso))
  const last=sessions.at(-1).time
  const events=unique(items,feed?.nvda?.sources,now,last)
  const filings=[...items.filter(disclosure),...background]
    .sort((a,b)=>b.iso.localeCompare(a.iso) || Number(!!b.facts)-Number(!!a.facts))
  issues.push('按原始发布时间回看，可能含后来收录的资料。来源仅覆盖部分报道。')
  function row(date,start,end) {
    const inWindow=events.filter(e=>Date.parse(e.iso)>start && Date.parse(e.iso)<=end)
    const financial=filings.find(f=>Date.parse(f.iso)<=end)??null
    return {date,from:new Date(start).toISOString(),to:new Date(end).toISOString(),
      ...assess(inWindow),events:inWindow,financial}
  }
  const rows=sessions.slice(1).map(({date,time},i)=>row(date,sessions[i].time,time)).reverse()
  return {rows,live:now>last?row('live',last,now):null,issues}
}

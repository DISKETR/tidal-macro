import {archiveReleaseId,batches} from './releaseStudyArchive.js'
import {day,newYork,marketCloseMinutes,utcDate} from './freshness.js'
import {stamp} from './closed.js'
import {cachedAt} from './market.js'
import {observation} from './observation.js'
import {tradingCalendar} from './stockResearch/usTradingDates.js'

const guidance={
  pce:{
    focus:'先看核心 PCE 环比相对预期的差距，再看整体、同比和实际消费支出。',
    evidence:'核心价格剔除食品与能源。若核心月率超预期且实际支出仍强，观察两年期美债收益率和美元是否走高。',
    counter:'若仅整体上涨、前月核心读数下修，或实际支出走弱，持续通胀的判断就要打折。短端收益率未走高也值得复核。',
    labels:{mom:'整体 PCE 环比',coreMom:'核心 PCE 环比',yoy:'整体 PCE 同比',coreYoy:'核心 PCE 同比',realSpending:'实际消费支出环比'}
  },
  gdp:{
    focus:'核对实际 GDP 季环比折年率与同版预期，再拆分消费、投资、库存和净出口。',
    evidence:'若增长超预期且私人最终需求增强，观察两年期和十年期美债收益率是否同步走高。',
    counter:'若主要靠库存增加或进口减少，内需走强的判断就缺少支持。收益率回落也提示要复查增长预期。',
    labels:{realGdp:'实际 GDP 季环比折年率'}
  }
}

// Calendar rows carry no answers. A scheduled release and its later
// archival entry must never offer two different routes to the same study.
function calendarEntry({iso,...batch},topic) {
  const {period,version,url}=batch[topic]
  const year=period.slice(0,4)
  const title=topic==='pce' ? '美国 '+year+' 年 '+Number(period.slice(5))+' 月个人收入与 PCE'
    : '美国 '+year+' 年第 '+period.slice(-1)+' 季度 GDP '+version
  return Object.freeze({id:archiveReleaseId(topic,iso),topic,title,iso,source:'BEA',url,
    score:topic==='pce' || version==='初值' ? 5 : 4,before:guidance[topic].focus})
}

export const historicalReleases=Object.freeze(batches.filter(b=>!b.baseline)
  .flatMap(b=>['gdp','pce'].filter(topic=>b[topic]?.url && b[topic].values)
    .map(topic=>calendarEntry(b,topic))))

export function releaseCalendar(calendar=[]) {
  const rows=Array.isArray(calendar) ? calendar : []
  const ids=new Set(historicalReleases.map(e=>e.id))
  const kept=new Map()
  for (const e of rows) {
    if (!e || ids.has(e.id)) continue
    if (e.source==='BEA' && historicalReleases.some(a=>a.iso===e.iso && a.topic===e.topic && a.title===e.title)) continue
    const existing=kept.get(e.id)
    if (!existing || (!releaseIdentity(existing) && releaseIdentity(e))) kept.set(e.id,e)
  }
  return [...kept.values(),...historicalReleases]
}

// Only accept the two national releases, identified by the feed's exact
// title, edition, agency and release clock. Topic alone includes state GDP.
export function releaseIdentity(event) {
  if (event?.source!=='BEA' || typeof event.topic!=='string' || typeof event.title!=='string' ||
      !Object.hasOwn(guidance,event.topic)) return null
  const {id,topic,iso,title,source,url}=event
  const time=stamp(iso)
  if (!Number.isFinite(time) || newYork(time).minutes!==510 || !/T1[23]:30Z$/.test(iso)) return null
  const date=iso.slice(0,10)
  const batch=batches.find(b=>b.iso===iso)?.[topic]
  let period,version
  if (id==='auto-'+topic+'-'+date && url==='https://www.bea.gov/news/schedule') {
    if (batch?.url && id!==archiveReleaseId(topic,iso)) return null
    const match=topic==='pce' ? /^美国 (\d{4}) 年 ([1-9]|1[0-2]) 月个人收入与 PCE$/.exec(title)
      : /^美国 (\d{4}) 年第 ([1-4]) 季度 GDP (初值|第二次估算|第三次估算)$/.exec(title)
    if (!match) return null
    period=match[1]+'-'+(topic==='pce' ? match[2].padStart(2,'0') : 'Q'+match[2])
    version=match[3] || '月度首发'
    if (batch && (period!==batch.period || version!==batch.version)) return null
  } else {
    if (!batch || !historicalReleases.some(e=>e.id===id && e.topic===topic && e.iso===iso &&
        e.url===url && e.title===title)) return null
    period=batch.period
    version=batch.version
  }
  if ((event.period!=null && event.period!==period) || (event.version!=null && event.version!==version)) return null
  return {id,topic,iso,title,source,url:batch?.url || url,period,version}
}

function fact(value,source) {
  return Number.isFinite(value) ? {...source,value:value.toFixed(1)+'%'} : null
}

function difference(value,base) {
  if (!Number.isFinite(value) || !Number.isFinite(base)) return null
  const delta=Math.round((value-base)*10)/10
  return (delta>0?'+':'')+delta.toFixed(1)+' 个百分点'
}

function official(batch,topic,period=batch[topic].period) {
  const {version,url}=batch[topic]
  return {source:'BEA · '+version,date:batch.iso.slice(0,10),period,url}
}

function previousSource(batch,topic,period,key) {
  const url=batch[topic].previousUrls?.[key]
  return url ? {url,source:'BEA · 价格指数回列（滚动页）',date:batch.iso.slice(0,10),period}
    : official(batch,topic,period)
}

function readings({iso,topic,period,version},now,shown) {
  const index=batches.findIndex(batch=>batch.iso===iso)
  const batch=batches[index]
  const priorBatch=batches[index-1]
  const prior=priorBatch && stamp(priorBatch.iso)<=now ? priorBatch[topic] : null
  const current=shown ? batch?.[topic] : null
  const survey=batch?.survey
  // A dated survey is usable only after the end of its publication day in
  // New York. The extra hour in summer is a conservative eastern cutoff.
  const surveyed=survey && survey.date<iso.slice(0,10) && Date.parse(survey.date+'T05:00Z')+day<=now
  const sameQuarter=topic==='gdp' && prior?.period===period && version!=='初值'
  const next=batches[index+1]
  const later=current && next && stamp(next.iso)<=now ? next[topic] : null
  return Object.entries(guidance[topic].labels).map(([key,label])=>{
    const before=prior?.values?.[key]
    const estimate=surveyed ? survey.values[key] : undefined
    const surveySource=key==='realSpending' ? survey?.spendingSource : survey?.source
    const actual=current?.values?.[key]
    const revised=sameQuarter ? actual : current?.previous?.[key]
    const subsequent=topic==='pce' ? later?.previous?.[key] : later?.period===period ? later.values?.[key] : undefined
    return {key,label,
      prior:prior && fact(before,official(priorBatch,topic)),
      forecast:fact(estimate,{...surveySource,period}),
      actual:current ? fact(actual,official(batch,topic)) : null,
      revised:current && prior ? fact(revised,previousSource(batch,topic,prior.period,key)) : null,
      revision:difference(revised,before),surprise:difference(actual,estimate),
      later:later ? fact(subsequent,previousSource(next,topic,period,key)) : null}
  })
}

export function releaseStudy(event,{now,market,calendar=[],revealed=false}={}) {
  const identity=releaseIdentity(event)
  if (!identity || !Number.isFinite(now) || !Number.isFinite(new Date(now).valueOf())) return null
  const {topic,iso,id}=identity
  const peers=releaseCalendar(calendar).filter(e=>e.iso===iso && e.id!==id)
    .map(releaseIdentity).filter(Boolean)
  const phase=now<stamp(iso) ? 'pending' : revealed!==true ? 'blind'
    : historicalReleases.some(e=>e.id===id) ? 'published' : 'missing'
  const status={pending:'尚未公布',blind:'待揭晓',published:'已公布',missing:'计划时间已过，未收录正式读数'}[phase]
  const {focus,evidence,counter}=guidance[topic]
  const batch=phase==='published' && batches.find(b=>b.iso===iso)
  return {...identity,phase,status,focus,evidence,counter,peers,
    note:batch?.[topic]?.note || null,concurrent:batch?.concurrent || [],
    measures:readings(identity,now,phase==='published'),
    review:phase==='published' || phase==='missing' ? dailyReview(iso,market,now,phase) : null}
}

const assets=[
  ['us2y','美债 2 年期','bp'],['us10y','美债 10 年期','bp'],
  ['usd','美元指数 DXY','%'],['gold','黄金期货','%'],
  ['nasdaq','纳斯达克综合指数','%'],['btc','BTC/USD','%']
]

// A final quote can be historical even in an old snapshot. Waiting for the
// clock to advance, however, cannot turn a partial row into a close.
function closedBy(key,date,collected) {
  if (key==='nasdaq' || key==='us2y' || key==='us10y') {
    const ny=newYork(collected)
    const minutes=key==='nasdaq' ? marketCloseMinutes(key,date) : 17*60
    return date<ny.date || (date===ny.date && ny.minutes>=minutes)
  }
  return date<utcDate(collected)
}

function direction(move,follow) {
  if (move===0) return '首日持平'
  if (follow===0) return '回到前收'
  if (Math.sign(move)!==Math.sign(follow)) return move>0 ? '由涨转跌' : '由跌转涨'
  return Math.abs(follow)<Math.abs(move) ? '同向收窄' : Math.abs(follow)>Math.abs(move) ? '同向扩大' : '同向持平'
}

function dailyRow([key,label,unit],series,now,dates) {
  const [from,date,through]=dates
  const empty=status=>({key,label,unit,move:null,follow:null,status,persistence:'无法判断'})
  if (!series || !Array.isArray(series.points)) return empty('快照暂缺')
  if (series.derived) return empty('来源或口径待核实')
  const record=observation(key,series,now)
  if (record.issue) return empty(record.issue)
  if (unit==='bp' && series.asOf!==record.date) return empty('日终收益率日期待核实')
  const collected=stamp(series.retrievedAt)
  const values=new Map(record.points.filter(([d])=>dates.includes(d)))
  function gap(d) {
    if (!closedBy(key,d,now)) return d+' 日线未结束'
    if (cachedAt(series,d)) return d+' 沿用缓存'
    if (d>record.date) return d+' 缺测'
    if (!closedBy(key,d,collected) || (d===record.date && record.provisional)) return d+' 收盘未确认'
    if (!values.has(d)) return d+' 缺测或重复'
    return ''
  }
  const issue=gap(from) || gap(date)
  if (issue) return empty(issue)
  const base=values.get(from)
  const change=d=>unit==='bp' ? Number(((values.get(d)-base)*100).toFixed(8)) : (values.get(d)/base-1)*100
  const move=change(date)
  if (!Number.isFinite(move)) return empty('变化无法核实')
  const pending=gap(through)
  const follow=pending ? null : change(through)
  const complete=Number.isFinite(follow)
  return {key,label,unit,move,follow:complete ? follow : null,
    status:complete ? '已核验' : pending || '次日变化无法核实',
    persistence:complete ? direction(move,follow) : '无法判断',
    source:series.source,url:series.url,snapshotAt:series.snapshotAt}
}

function dailyReview(iso,market,now,phase) {
  const date=newYork(stamp(iso)).date
  const sessions=tradingCalendar.dates
  const index=sessions.indexOf(date)
  const note=(phase==='missing' ? '仅作计划日对照，实际公布时间与读数未核实。' : '')+
    '两列均从前一美股交易日算起。美债取日终收益率，黄金为连续期货，BTC 按 UTC 日线。'+
    '各市场收盘时刻不同，日线无法还原发布瞬间或拆分同刻事件的影响。'
  if (index<1 || !sessions[index+1]) return {from:null,date,through:null,rows:[],note:note+'交易日待核实。'}
  const dates=sessions.slice(index-1,index+2)
  const rows=assets.map(asset=>dailyRow(asset,market?.[asset[0]],now,dates))
  const snapshots=new Set(rows.map(row=>row.snapshotAt).filter(Boolean))
  const history=[...snapshots].map(t=>utcDate(stamp(t))).sort()
  const asOf=history.length ? '历史快照日期（UTC）为 '+[...new Set(history)].join('、')+'。' : ''
  return {from:dates[0],date,through:dates[2],rows,note:note+asOf}
}

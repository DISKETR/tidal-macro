import archive from '../content/sector-closes.json' with {type:'json'}
import {events} from '../lib/events.ts'
import {pct} from '../lib/research.ts'
import {sectorStocks as stocks} from './market.js'
import {stockDirectoryRecord,stockShortName} from './stockDirectory.js'
import {tradingCalendar} from './stockResearch/usTradingDates.js'
import {dailyPrices,stockDay,stamp} from './closed.js'
import {observation} from './observation.js'
import {day,utcDate,weekday,validDay,newYork} from './freshness.js'
export {sectorContext} from './sectorContext.js'

export const industryGroups={
  memory:{title:'存储芯片',keys:['mu','sndk','soxx','qqq'],benchmark:'soxx'},
  tech:{title:'科技与算力',keys:['nvda','tech','qqq'],benchmark:'tech'},
  crypto:{title:'加密相关',keys:['mstr','ibit','qqq'],benchmark:'ibit'},
}
const subjects=Object.entries(stocks).filter(([,symbol])=>stockDirectoryRecord(symbol))
export const stockNames={...Object.fromEntries(subjects.map(([key,symbol])=>
  [key,stockShortName(stockDirectoryRecord(symbol))])),
  mu:'美光科技',sndk:'闪迪',soxx:'半导体 ETF',qqq:'纳指 100 ETF',
  nvda:'英伟达',tech:'科技板块 ETF',mstr:'Strategy 股票',ibit:'比特币现货 ETF'}

export function sectorGroupForSymbol(symbol) {
  const key=subjects.find(([,code])=>symbol===code)?.[0]
  if (!key) return null
  return Object.keys(industryGroups).find(group=>industryGroups[group].keys.includes(key)) || 'stock'
}

// A thematic reference is not a claim of fund membership. Use QQQ alone
// where the published ETFs do not provide a close sector comparison.
export function sectorBasket(group,subject) {
  if (subject!=null && sectorGroupForSymbol(subject)!==group) return null
  if (Object.hasOwn(industryGroups,group)) return industryGroups[group]
  if (group!=='stock' || !subject) return null
  const key=subject.toLowerCase()
  const benchmark=['intc','tsm','skhy','amd','soxl','ram','mrvl','avgo'].includes(key) ? 'soxx'
    : ['aapl','cohr','nok','pltr','orcl','smci','crwv','ant'].includes(key) ? 'tech' : null
  const title=benchmark==='soxx' ? '半导体对照' : benchmark ? '科技板块对照' : '大盘对照'
  return {title,keys:benchmark ? [key,benchmark,'qqq'] : [key,'qqq'],benchmark}
}
export const releases=events.filter(e=>['cpi26','nov26'].includes(e.id)).sort((a,b)=>a.iso.localeCompare(b.iso))
export const horizons=[1,5,20]
export const checked=archive.checked
const spans=[7,30,90,365,1095,1825]

export function sectorOptions(q) {
  const subject=q.get('subject')
  const selected=sectorGroupForSymbol(subject)
  const requested=q.get('group')
  const group=requested || selected || 'memory'
  // Never let an invalid or contradictory stock link open another basket.
  const invalid=q.has('subject') && (!selected || selected!==group || q.getAll('subject').length!==1)
  return {
    group:invalid ? 'stock' : Object.hasOwn(industryGroups,group) || group==='stock' ? group : 'memory',
    ...(!invalid && selected ? {subject} : {}),
    basis:releases.some(e=>e.id===q.get('basis')) ? q.get('basis') : 'snapshot',
    ...(!spans.includes(+q.get('days')) ? {sectorDays:30} : {}),
    sessions:horizons.includes(+q.get('sessions')) ? +q.get('sessions') : 5,
  }
}

const url=symbol=>'https://finance.yahoo.com/quote/'+symbol+'/'
const time=date=>Date.parse(date)
const quote=value=>Number.isFinite(value) && value>0

// Fixed, reviewed sessions. Never shift an event endpoint to make up for
// a missing session. The day after Thanksgiving is a shortened session.
function eventDays() {
  const sessions=[]
  for (let t=time('2026-11-09');t<=time('2026-12-14');t+=day) {
    const date=utcDate(t)
    if (weekday(date) && date!=='2026-11-26') sessions.push(date)
  }
  return sessions
}
const expected=eventDays()

function fixedSeries(key,record) {
  const symbol=stocks[key]
  const lines=record?.assets?.[symbol]?.closes
  const info={key,symbol,url:url(symbol)}
  if (record?.source!=='Yahoo Finance' || record.field!=='indicators.quote[0].close' ||
    !Array.isArray(record.dates) || record.dates.join()!==expected.join() ||
    !Array.isArray(lines) || lines.length!==expected.length) {
    return {...info,prices:new Map(),issue:'档案或日期未通过核验'}
  }
  return {...info,prices:new Map(expected.map((date,i)=>[time(date),lines[i]]))}
}

function coverage(source,limit) {
  const dates=[...source.prices.keys()].filter(t=>t<=time(limit)).sort((a,b)=>a-b).map(utcDate)
  return {...source,dates,first:dates[0],last:dates.at(-1)}
}

function aligned(inputs,dates,benchmark) {
  const from=dates[0], to=dates.at(-1)
  const rows=[]
  for (const s of inputs) {
    const actual=s.dates.filter(d=>d>=from && d<=to)
    const prices=dates.map(d=>s.prices.get(time(d)))
    if (actual.join()!==dates.join() || !prices.every(quote)) {
      return {issue:s.symbol+' 与共同窗口的交易日不一致或缺价，未补值'}
    }
    for (let i=1;i<prices.length;i++) {
      const ratio=prices[i]/prices[i-1]
      if (ratio>=1.5 || ratio<=1/1.5) {
        return {issue:s.symbol+' 在 '+dates[i]+' 前后价差过大，请先核对拆股及价格口径'}
      }
    }
    const splits=archive.assets[s.symbol]?.splits.filter(([date])=>date>from && date<=to) || []
    const values=prices.map(p=>pct(prices[0],p))
    if (!values.every(Number.isFinite)) return {issue:s.symbol+' 区间涨跌无法计算'}
    rows.push({key:s.key,symbol:s.symbol,splits,prices,values,change:values.at(-1)})
  }
  const baseline=key=>rows.find(r=>r.key===key)?.change
  const qqq=baseline('qqq'),reference=baseline(benchmark)
  if (!Number.isFinite(qqq) || (benchmark && !Number.isFinite(reference))) return {issue:'缺少已核验的基准'}
  return {dates,rows:rows.map(row=>({...row,relative:row.change-qqq,
    industry:benchmark && row.key!==benchmark && row.key!=='qqq' ? row.change-reference : null}))}
}

// The strict current quote API still rejects caches outright. The separately
// labelled historical view uses only eligible observations, and independently
// bounds the last close by ALL FOUR clocks. A pin never blesses a live price.
function stockHistory(key,s,now) {
  const status=observation(key,s,now)
  const symbol=stocks[key]
  const input={key,symbol,url:url(symbol),status,prices:new Map()}
  if (!s) return {...input,issue:'快照未收录'}
  const limit=Math.min(now,stamp(s.asOf),stamp(s.retrievedAt),stamp(s.snapshotAt))
  if (!Number.isFinite(limit) || !status.points.length) return {...input,issue:status.issue || '没有可核对的收盘日'}
  const last=stockDay(limit)
  for (const [date,value] of status.points) {
    if (date<=last) input.prices.set(time(date),value)
  }
  return input
}

export function compareStocks(m,now,selection,record=archive) {
  return evaluate(m,now,selection,record,dailyPrices)
}

export function sectorComparison(m,now,selection) {
  const result=evaluate(m,now,selection,archive,stockHistory)
  if (result.fixed) return {...result,current:false}
  const inputs=result.inputs
  const historyOnly=!!(result.staggered || result.older || (result.limit && result.limit<stockDay(now)) ||
    inputs.some(input=>!input.status.usable))
  const cached=inputs.some(({status})=>status.cached || status.previous)
  return {...result,historyOnly,cached,current:!!result.rows && !historyOnly}
}

function evaluate(m,now,selection,record,prices) {
  const {group,basis='snapshot',sessions,through,subject}=selection
  const days=selection.sectorDays ?? selection.days ?? 30
  const basket=sectorBasket(group,subject)
  const fixed=basis!=='snapshot'
  if (!basket || !Number.isFinite(now) || (through && !validDay(through)))
    return {issue:'标的、组合或日期无效',inputs:[],fixed}
  if (fixed && group==='stock') return {issue:'该标的没有固定事件档案',inputs:[],fixed}
  const today=stockDay(now)
  const limit=through && through<today ? through : today
  const inputs=basket.keys.map(key=>coverage(fixed ? fixedSeries(key,record) : prices(key,m?.[key],now),limit))
  const result={inputs,limit,fixed,benchmark:stocks[basket.benchmark] || null}
  const problems=inputs.filter(s=>s.issue).map(s=>s.symbol+' · '+s.issue)
  if (problems.length) return {...result,issue:problems.join('，')}
  if (fixed) {
    const event=releases.find(e=>e.id===basis)
    if (!event || !horizons.includes(sessions)) return {...result,issue:'未收录该事件窗口'}
    const release=newYork(time(event.iso))
    const index=expected.indexOf(release.date)
    if (index<1 || release.minutes!==510) return {...result,issue:'未核实盘前公布时间'}
    const available=expected.slice(index).filter(d=>d<=limit)
    const dates=expected.slice(index-1,index+sessions)
    const base={...result,event,baseline:expected[index-1],available:available.length}
    if (available.length<sessions) return {...base,issue:'含公布日仅有 '+available.length+' 个已收盘交易日，不能计算第 '+sessions+' 日表现'}
    return {...base,...aligned(inputs,dates,basket.benchmark)}
  }

  if (!spans.includes(days)) return {...result,issue:'区间无效'}
  const invalid=inputs.filter(({status})=>status && validDay(status.date) && status.date<=limit &&
    ['缺测','序列待核实','价格待核实'].includes(status.issue))
  if (invalid.length) return {...result,issue:invalid.map(s=>s.symbol+' · '+s.status.issue).join('，')}
  const empty=inputs.filter(s=>!s.dates.length)
  if (empty.length) return {...result,issue:empty.map(s=>s.symbol).join('、')+' 没有可核对的收盘日'}
  const ends=inputs.map(s=>s.last).sort()
  const end=ends[0]
  if (time(ends.at(-1))-time(end)>4*day)
    return {...result,issue:inputs.map(s=>s.symbol+' '+s.last).join('，')+'。末日相差超过 4 天，暂停比较'}
  // Independently check even QQQ. A shared missing row must not shorten
  // the window or make a missing trading day invisible.
  const floor=time(end)-days*day
  const start=utcDate(floor)
  const dates=tradingCalendar.dates.filter(d=>d>=start && d<=end)
  const short=inputs.filter(s=>s.first>dates[0]).map(s=>s.symbol)
  if (start<tradingCalendar.from || dates.length<2 || dates.at(-1)!==end || short.length) {
    return {...result,issue:(short.length ? short.join('、')+' · ' : '')+'共同历史不足或交易日未核实，请查看覆盖范围或缩短区间'}
  }
  return {...result,staggered:ends.at(-1)!==end,older:time(limit)-time(end)>4*day,
    ...aligned(inputs,dates,basket.benchmark)}
}

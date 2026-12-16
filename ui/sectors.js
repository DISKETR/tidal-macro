import archive from '../content/sector-closes.json' with {type:'json'}
import {events} from '../lib/events.ts'
import {pct} from '../lib/research.ts'
import {stocks} from './market.js'
import {dailyPrices,stockDay,stamp} from './closed.js'
import {observation} from './observation.js'
import {day,utcDate,weekday,validDay,newYork} from './freshness.js'

export const industryGroups={
  memory:{title:'存储芯片',keys:['mu','sndk','soxx','qqq']},
  tech:{title:'科技与算力',keys:['nvda','tech','qqq']},
  crypto:{title:'加密相关',keys:['mstr','ibit','qqq']},
}
export const stockNames={mu:'美光科技',sndk:'闪迪',soxx:'半导体 ETF',qqq:'纳指 100 ETF',
  nvda:'英伟达',tech:'科技板块 ETF',mstr:'Strategy 股票',ibit:'比特币现货 ETF'}
export const releases=events.filter(e=>['cpi26','nov26'].includes(e.id)).sort((a,b)=>a.iso.localeCompare(b.iso))
export const horizons=[1,5,20]
export const checked=archive.checked

export function sectorOptions(q) {
  return {
    group:Object.hasOwn(industryGroups,q.get('group')) ? q.get('group') : 'memory',
    basis:['snapshot',...releases.map(e=>e.id)].includes(q.get('basis')) ? q.get('basis') : 'cpi26',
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

function aligned(inputs,dates) {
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
    const splits=archive.assets[s.symbol].splits.filter(([date])=>date>from && date<=to)
    const values=prices.map(p=>pct(prices[0],p))
    rows.push({key:s.key,symbol:s.symbol,splits,prices,values,change:values.at(-1)})
  }
  const baseline=key=>rows.find(r=>r.key===key)?.change
  const qqq=baseline('qqq'),soxx=baseline('soxx')
  return {dates,rows:rows.map(row=>({...row,relative:row.change-qqq,
    industry:Number.isFinite(soxx)?row.change-soxx:null}))}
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
  if (result.fixed) return result
  const inputs=result.inputs
  const historyOnly=inputs.some(input=>!input.status.usable)
  const cached=inputs.some(({status})=>status.cached || status.previous)
  return {...result,historyOnly,cached}
}

function evaluate(m,now,selection,record,prices) {
  const {group,basis,sessions,days,through}=selection
  const basket=Object.hasOwn(industryGroups,group) && industryGroups[group]
  if (!basket || !Number.isFinite(now) || (through && !validDay(through))) return {issue:'组合或日期无效',inputs:[]}
  const today=stockDay(now)
  const limit=through && through<today ? through : today
  const fixed=basis!=='snapshot'
  const inputs=basket.keys.map(key=>coverage(fixed ? fixedSeries(key,record) : prices(key,m[key],now),limit))
  const result={inputs,limit,fixed}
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
    return {...base,...aligned(inputs,dates)}
  }

  if (inputs.some(s=>!s.dates.length)) return {...result,issue:'没有可核对的收盘日'}
  const ends=inputs.map(s=>s.last).sort()
  const end=ends[0]
  if (time(ends.at(-1))-time(end)>4*day) return {...result,issue:'各标的末日相差超过 4 天，暂停比较'}
  // QQQ defines the reference dates. Check every member against the entire
  // list rather than taking an intersection that silently hides missing days.
  const floor=time(end)-days*day
  const dates=inputs.find(s=>s.key==='qqq').dates.filter(d=>d<=end && time(d)>=floor)
  if (dates.length<2 || dates.at(-1)!==end || time(dates[0])-floor>4*day ||
      inputs.some(s=>s.first>dates[0]) || dates.some((d,i)=>i>0 && time(d)-time(dates[i-1])>4*day)) {
    return {...result,issue:'共同历史不足或存在长缺口，请查看覆盖范围或缩短区间'}
  }
  return {...result,staggered:ends.at(-1)!==end,older:time(limit)-time(end)>4*day,...aligned(inputs,dates)}
}

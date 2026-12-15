import {day, newYork, closeMinutes, weekday, previousWeekday, utcDate, validDay} from './freshness.js'
import {pct as move} from '../lib/research.ts'

export const horizons = [1,7,30]
const lookback = 7
const separation = lookback + Math.max(...horizons) + 1
const instruments = {btc:'BTC-USD', vix:'^VIX', nasdaq:'^IXIC'}
// Caps are in percentage points, except for the VIX level (index points).
export const factors = [
  {name:'BTC 1 日', cap:3},
  {name:'BTC 7 日', cap:6},
  {name:'7 日波动', cap:2},
  {name:'VIX', cap:8, points:true},
  {name:'纳指单期', cap:2},
]
const stamp = value => typeof value==='string' && validDay(value.slice(0,10)) &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN

// The last row can still be live. An old intraday quote does not become a
// close by waiting. Bound the input by its own timestamps, never by the
// existence, price or quality of a subsequent row.
export function dailyPrices(key, series, end) {
  const symbol=instruments[key]
  const prices=new Map()
  const url='https://finance.yahoo.com/quote/'+encodeURIComponent(symbol)+'/'
  const info={key,symbol,url,prices}
  if (!series || series.derived || series.source!=='Yahoo Finance · '+symbol ||
    series.frequency!=='日线' || series.unit!==(key==='btc'?'USD':'点') ||
    series.url!==url || !Array.isArray(series.points)) return {...info,issue:'来源或口径缺失'}
  if (series.cached) return {...info,issue:'快照沿用缓存'}
  const limit=Math.min(end,stamp(series.asOf),stamp(series.retrievedAt),stamp(series.snapshotAt))
  if (!Number.isFinite(limit)) return {...info,issue:'时点未核实'}
  let last=utcDate(limit-day)
  if (key!=='btc') {
    const {date,minutes}=newYork(limit)
    last=minutes>=closeMinutes[key] ? date : previousWeekday(date)
  }
  const seen=new Set()
  for (const row of series.points) {
    if (!Array.isArray(row)) continue
    const [date,value]=row
    if (typeof date!=='string' || !validDay(date) || date>last || (key!=='btc' && !weekday(date))) continue
    const t=Date.parse(date)
    if (seen.has(t) || !Number.isFinite(value) || value<=0) prices.delete(t)
    else prices.set(t,value)
    seen.add(t)
  }
  return {...info,last,asOf:series.asOf,retrieved:series.retrievedAt}
}

const mean = xs => xs.reduce((sum,x)=>sum+x,0)/xs.length

// Each raw vector depends only on dates t-7 through t. A missing close
// invalidates the interval. Never fill weekends with Friday's index level.
export function featureAt({btc,vix,nasdaq},t,btcOnly) {
  const daily=[]
  for (let i=lookback;i>0;i--) {
    const from=t-i*day
    daily.push(move(btc.get(from),btc.get(from+day)))
  }
  const avg=mean(daily)
  const sigma=Math.sqrt(mean(daily.map(value=>(value-avg)**2)))
  const values=[daily.at(-1),move(btc.get(t-lookback*day),btc.get(t)),sigma]
  const date=utcDate(t)
  if (!btcOnly) {
    const previous=Date.parse(previousWeekday(date))
    values.push(vix.get(t),move(nasdaq.get(previous),nasdaq.get(t)))
  }
  return values.every(Number.isFinite) ? {t,date,values,price:btc.get(t)} : null
}

// Map BOTH raw vectors onto the same empirical distribution strictly
// preceding this candidate. A moving percentile computed at the query date
// would let the candidate's own outcome change its score.
export function compareDay(candidate,target,history) {
  const {t,values}=candidate
  if (t+separation*day>target.t || values.length!==target.values.length) return null
  const sample=history.filter(row=>row.t>=t-365*day && row.t<t)
  const n=sample.length
  if (n<(values.length===3 ? 300 : 180)) return null
  const gaps=[]
  for (const [i,v] of values.entries()) {
    const q=target.values[i]
    let left=0,right=0,varies=false
    for (const row of sample) {
      const x=row.values[i]
      if (x!==sample[0].values[i]) varies=true
      left+=x<v ? 1 : x===v ? .5 : 0
      right+=x<q ? 1 : x===q ? .5 : 0
    }
    if (!varies) return null
    const delta=v-q
    // Beyond the range of the reference, both percentiles can saturate.
    // A raw gap equal to the feature's cap already costs 40 points.
    const gap=Math.max(100*Math.abs(left-right)/n,40*Math.abs(delta)/factors[i].cap)
    gaps.push({i,delta,gap,rank:100*left/n,targetRank:100*right/n})
  }
  const distance=mean(gaps.map(g=>g.gap))
  const qualifies=Math.sign(values[0])===Math.sign(target.values[0]) &&
    distance<=20 && gaps.every(g=>g.gap<=40)
  return {...candidate,n,gaps,distance,score:100-distance,qualifies}
}

export function nonOverlapping(rows) {
  const chosen=[]
  const ordered=rows.filter(row=>row.qualifies).sort((a,b)=>a.distance-b.distance || a.t-b.t)
  for (const row of ordered) {
    if (chosen.every(x=>Math.abs(row.t-x.t)>=separation*day)) chosen.push(row)
    if (chosen.length===10) break
  }
  return chosen
}

export function outcome(prices,t,days,through) {
  const end=t+days*day
  if (end>through) return null
  let peak=0,drawdown=0
  for (let cursor=t;cursor<=end;cursor+=day) {
    const price=prices.get(cursor)
    if (!Number.isFinite(price) || price<=0) return null
    peak=Math.max(price,peak)
    drawdown=Math.max(drawdown,-move(peak,price))
  }
  const change=move(prices.get(t),prices.get(end))
  return Number.isFinite(change) ? {date:utcDate(end),price:prices.get(end),change,drawdown} : null
}

export function distribution(rows,days) {
  const observations=rows.map(row=>row.outcomes[days]).filter(Boolean)
  const returns=observations.map(o=>o.change).sort((a,b)=>a-b)
  const n=returns.length
  if (!n) return {days,n,returns}
  const up=returns.filter(r=>r>0).length
  const median=mean([returns[Math.floor((n-1)/2)],returns[Math.floor(n/2)]])
  return {days,n,returns,median,min:returns[0],max:returns.at(-1),up,share:100*up/n,
    worst:Math.max(...observations.map(o=>o.drawdown))}
}

export function analogs(series,now,{matchDate,btcOnly=false}={}) {
  const invalid=matchDate!=null && !validDay(matchDate)
  const end=invalid ? NaN : Math.min(now,matchDate ? Date.parse(matchDate)+day : now)
  const keys=btcOnly ? ['btc'] : ['btc','vix','nasdaq']
  const inputs=keys.map(key=>dailyPrices(key,series[key],end))
  const prices=Object.fromEntries(inputs.map(s=>[s.key,s.prices]))
  const history=[...prices.btc.keys()].sort((a,b)=>a-b)
    .map(t=>featureAt(prices,t,btcOnly)).filter(Boolean)
  const target=matchDate!=null ? history.find(r=>r.date===matchDate) : history.at(-1)
  const base={inputs,first:history[0]?.date,available:history.length,target,rows:[]}
  if (invalid) return {...base,issue:'查询日格式无效'}
  const problems=inputs.filter(s=>s.issue).map(s=>s.symbol+' · '+s.issue)
  if (problems.length) return {...base,issue:'数据源或时间未通过核验（'+problems.join('，')+'）'}
  if (!target) return {...base,issue:'查询日尚未收盘、缺测或不满足连续观测要求'}
  const eligible=history.filter(row=>row.t+separation*day<=target.t)
  const compared=eligible.map(row=>compareDay(row,target,eligible)).filter(Boolean)
  const selected=nonOverlapping(compared)
  // Only read forward returns once the ranking and exclusions are final.
  // Incomplete outcomes keep their slots, but not their window denominators.
  const rows=selected.map(row=>({...row,outcomes:Object.fromEntries(horizons.map(days=>
    [days,outcome(prices.btc,row.t,days,target.t)]))}))
  return {...base,rows,eligible:eligible.length,compared:compared.length,
    qualified:compared.filter(row=>row.qualifies).length,
    distributions:horizons.map(days=>distribution(rows,days))}
}

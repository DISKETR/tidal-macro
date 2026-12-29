// Public daily rules from NVDA_Reserach 3428ead, assets/bias.js and
// assets/evidence.js. No archive events, financials, live quote or outcomes.
import {nextListedDay,tradingCalendar} from './stockResearch/usTradingDates.js'

const average=values=>values.reduce((sum,value)=>sum+value,0)/values.length
const ratio=(value,base)=>value/base-1
const fmt=value=>value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const price=n=>Number.isFinite(n) && n>0 && n<=Number.MAX_SAFE_INTEGER

function validBar(row) {
  return row && [row.close,row.open,row.low,row.high,row.sox,row.ixic].every(price) &&
    row.low<=Math.min(row.open,row.close) && row.high>=Math.max(row.open,row.close) &&
    Number.isSafeInteger(row.volume) && row.volume>0
}

// Replay the independent IXIC regime (modules/regime/index.js v1.0.0).
// An unconfirmed trend keeps the previous state. A shock takes precedence;
// two calm closes return to range before another trend can be confirmed.
function marketRegimes(prices) {
  let state='未分类',previous,streak=0,cooling=0
  const volatility=[]
  function update(i) {
    const daily=prices.slice(i-4,i+1).map((p,k)=>ratio(p,prices[i-5+k]))
    const rv=Math.sqrt(average(daily.map(x=>x*x))*252)
    volatility.push(rv)
    if (i<54) return
    // Forty earlier 5-day observations, ending at least five sessions ago.
    const baseline=volatility.slice(-45,-5).sort((a,b)=>a-b)[29]
    const close=prices[i], drawdown=ratio(close,Math.max(...prices.slice(i-5,i+1)))
    if (drawdown<=-0.05 && daily.filter(x=>x<=-0.01).length>=2 && rv>=Math.max(0.30,1.5*baseline)) {
      state='恐慌'
      streak=cooling=0
      return
    }
    if (state==='恐慌') {
      cooling=drawdown>-0.03 && rv<Math.max(0.24,1.1*baseline) ? cooling+1 : 0
      if (cooling>=2) state='震荡'
      return
    }
    const ma=(n,lag=0)=>average(prices.slice(i+1-lag-n,i+1-lag))
    const fast=ma(20), slow=ma(50), sign=Math.sign(close-fast)
    const trend=sign*ratio(fast,slow)>0 && sign*ratio(fast,ma(20,5))>=0.0015 &&
      sign*ratio(slow,ma(50,5))>=0.0005 && sign*ratio(close,prices[i-20])>=0.005
    const candidate=trend ? (sign>0?'上涨趋势':'下跌趋势') : '震荡'
    streak=candidate===previous?streak+1:1
    previous=candidate
    if (streak>=2 || (state==='未分类' && candidate==='震荡')) state=candidate
  }
  return prices.map((_,i)=>{
    if (i>=5) update(i)
    return state
  })
}

// The loader checks the as-of clock. Only use a consecutive prefix ending at
// the selected close. Twenty preceding sessions are required for the range.
export function nvdaClose(rows,index) {
  if (!Array.isArray(rows) || !Number.isInteger(index) || index<20 || index>=rows.length) return null
  const regimes=regimeHistory(rows,index+1)
  return regimes.length===index+1 ? analysis(rows,index,regimes[index]) : null
}

// Stop at the first broken observation. An older missing session must not
// shift the dates of the later moving averages or the outcome checkpoints.
function regimeHistory(rows,length) {
  const prices=[]
  for (let i=0;i<length;i++) {
    const row=rows[i]
    if (!validBar(row) || !(i ? nextListedDay(rows[i-1].date,row.date) : tradingCalendar.dates.includes(row.date))) break
    prices.push(row.ixic)
  }
  return marketRegimes(prices)
}

export function nvdaCloseHistory(rows) {
  const regimes=regimeHistory(rows,rows.length)
  return regimes.map((regime,i)=>i<20 ? null : analysis(rows,i,regime))
}

function analysis(rows,index,regime) {
  const {open,close,high,low,volume}=rows[index]
  const prior=rows.slice(index-20,index)
  const hi=Math.max(...prior.map(r=>r.high)), lo=Math.min(...prior.map(r=>r.low))
  const volumeRatio=volume/average(prior.map(r=>r.volume))
  // Match the original precision: round MAs before comparison, never returns or volume.
  const ma=n=>Number(average(rows.slice(index+1-n,index+1).map(r=>r.close)).toFixed(2))
  const ma5=ma(5), ma20=ma(20)
  const comparisons=[1,3,5,20].map(days=>{
    const change=key=>ratio(rows[index][key],rows[index-days][key])*100
    return {days,nvda:change('close'),sox:change('sox'),ixic:change('ixic')}
  })
  if (comparisons.some(w=>![w.nvda,w.sox,w.ixic].every(Number.isFinite))) return null
  const [today,,five]=comparisons
  const trend=close>ma5 && ma5>ma20 ? 1 : close<ma5 && ma5<ma20 ? -1 : 0
  const soxEdge=today.nvda-today.sox, ixicEdge=today.nvda-today.ixic
  const result={ma5,ma20,volumeRatio,comparisons,regime}
  let reason
  if (!trend) reason='收盘与两条均线尚未形成一致趋势。'
  else if (trend*soxEdge<=0 || trend*ixicEdge<=0) reason='个股相对两项指数的表现没有确认均线趋势。'
  else if (trend*today.nvda<=0) reason='当日涨跌与短期趋势相反。'
  else if (trend*five.sox<0 && trend*five.ixic<0) reason='两项指数近五日的方向均与个股相反。'
  if (reason) return {...result,stop:null,verdict:'中性',reason,
    condition:'等待收盘、均线次序和相对两项指数的强弱同向。',invalid:'方向待确认'}

  const up=trend>0
  const breakout=up?close>hi:close<lo
  const edge=up?Math.max(hi,high):Math.min(lo,low)
  const stop=breakout?(up?hi:lo):ma5
  const level=breakout?(up?'前 20 日高点':'前 20 日低点'):'当日 MA5'
  const lead=breakout?(up?'收盘突破前 20 日高点':'收盘跌破前 20 日低点'):(up?'收盘高于两条均线':'收盘低于两条均线')
  reason=lead+'，当日'+(up?'跑赢':'跑输')+'费半 '+fmt(Math.abs(soxEdge))+' 个百分点。'
  const invalid='收盘'+(up?'跌破':'高于')+' $'+fmt(stop)
  let condition
  if ((close-open)*trend<0) {
    condition=(up?'收盘低于开盘':'收盘高于开盘')+'，观察'+level+' $'+fmt(stop)+(up?' 能否守住。':' 能否压制反弹。')
  } else if (Math.abs(edge-close)<Math.abs(close-stop)) {
    condition='距离区间边界小于到失效位的距离，等待新的价格结构。'
  } else if (volumeRatio<1 || !breakout) {
    const multiple=volumeRatio<1 && volumeRatio>=0.995?'略低于 1×':fmt(volumeRatio)+'×'
    condition='收盘'+(up?'高于':'低于')+' $'+fmt(edge)+'，量比需达到 1×，当日为 '+multiple+'。'
  } else {
    condition='量价和相对强弱同向，下一交易日复核区间能否维持。'
  }
  return {...result,stop,verdict:up?'偏多':'偏空',reason,condition,invalid}
}

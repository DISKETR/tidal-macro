import {day,newYork,utcDate,validDay} from './freshness.js'
import {cachedAt} from './market.js'
import {compareReportClocks,reportSourceClock,workflowReportMicros} from './reportClock.js'
import {tradingCalendar} from './stockResearch/usTradingDates.js'

const instruments={
  nvda:['NVDA','英伟达','USD'],
  soxx:['SOXX','iShares 半导体 ETF SOXX','USD'],
  nasdaq:['^IXIC','纳斯达克综合','点']
}
const keys=Object.keys(instruments)
const sessions=new Set(tradingCalendar.dates)
const close=date=>tradingCalendar.short.includes(date) ? 13*60 : 16*60
const price=value=>Number.isFinite(value) && value>0 && value<=1e9
const clock=value=>workflowReportMicros(value)!==undefined

// The viewing clock chooses the scheduled window, never the last available
// price. A delayed or missing observation therefore leaves its own gap.
function completed(now) {
  if (!Number.isSafeInteger(now) || now<0 || now>=Date.UTC(10000,0,1)) return []
  const {date,minutes}=newYork(now)
  const {dates,from,to}=tradingCalendar
  if (date<from || date>to) return []
  return dates.filter(d=>d<date || (d===date && minutes>=close(d))).slice(-11)
}

function receipt(key,s,now,end) {
  const [symbol,name,unit]=instruments[key]
  const source='Yahoo Finance · '+symbol
  const url='https://finance.yahoo.com/quote/'+encodeURIComponent(symbol)+'/'
  const prices=new Map()
  const fail=issue=>({prices:new Map(),proof:{source,url,asOf:null,retrievedAt:null,snapshotAt:null,issue}})
  if (!s) return fail('日线未收录')
  if (s.source!==source || s.url!==url || s.unit!==unit || s.name!==name || s.frequency!=='日线' ||
      (Object.hasOwn(s,'derived') && s.derived!==false)) return fail('来源或口径待核实')
  if (Object.hasOwn(s,'cached') && s.cached!==false) return fail('沿用缓存')
  if (Object.hasOwn(s,'failedYears') && (!Array.isArray(s.failedYears) ||
      !s.failedYears.every(y=>typeof y==='string' && /^\d{4}$/.test(y)))) return fail('缓存状态待核实')
  const {points,asOf,retrievedAt,snapshotAt}=s
  if (!Array.isArray(points) || !points.length) return fail('日线缺失')
  const last=points.at(-1)
  if (!Array.isArray(last) || last.length!==2 || !sessions.has(last[0]) || !price(last[1]))
    return fail('末笔日期或价格无效')
  const tail=last[0]
  if (![asOf,retrievedAt,snapshotAt].every(clock) ||
      compareReportClocks(asOf,retrievedAt)>0 || compareReportClocks(retrievedAt,snapshotAt)>0 ||
      compareReportClocks(snapshotAt,new Date(now).toISOString())>0) return fail('来源或快照时刻待核实')
  const time=reportSourceClock(asOf).millis
  const quote=newYork(time)
  if (quote.date!==tail || utcDate(time)!==tail) return fail('报价与末笔日期不符')
  const settled=quote.minutes>=close(tail)
  let previous=''
  for (const row of points) {
    if (!Array.isArray(row) || !validDay(row[0])) continue
    const [date,value]=row
    if (date<previous) return fail('日期顺序异常')
    if (date===previous) {
      if (date===tail) return fail('末笔日期重复')
      prices.delete(date)
      continue
    }
    previous=date
    if (row.length===2 && sessions.has(date) && date<=end && price(value) &&
        !cachedAt(s,date) && (date!==tail || settled)) prices.set(date,value)
  }
  const issue=tail<end ? '观测仅至 '+tail : tail===end && !settled ? '末笔未确认收盘'
    : now-reportSourceClock(retrievedAt).millis>2*day ? '采集已过期，仅供历史对照' : ''
  return {prices,proof:{source,url,asOf,retrievedAt,snapshotAt,issue}}
}

function compare(record,from,date) {
  const {prices,proof}=record
  const a=prices.get(from),b=prices.get(date)
  if (a===undefined || b===undefined)
    return {value:null,issue:proof.issue || (b===undefined?'当日收盘缺失':'前一交易日收盘缺失')}
  // Same discontinuity check as the existing daily sector comparison.
  const ratio=b/a
  if (ratio>=1.5 || ratio<=1/1.5) return {value:null,issue:'价差异常，需核对拆股口径'}
  return {value:(b-a)/a*100,issue:''}
}

function spread(stock,benchmark) {
  if (stock===null || benchmark===null) return null
  // Decimal closes with the same return can differ by machine rounding.
  const difference=stock-benchmark
  return Math.abs(difference)<=4*Number.EPSILON*100 ? 0 : difference
}

function performance({nvda,soxx,nasdaq},vsSoxx,vsNasdaq,issue) {
  if (issue) return {verdict:'证据不足',reason:issue,counter:'缺少完整对照，不能判断强弱是否一致。'}
  const up=[],down=[],flat=[]
  for (const [value,positive,negative,tie] of [
    [nvda,'英伟达上涨','英伟达下跌','英伟达收平'],
    [vsSoxx,'跑赢 SOXX','跑输 SOXX','与 SOXX 持平'],
    [vsNasdaq,'跑赢纳指','跑输纳指','与纳指持平']
  ]) (value>0 ? up : value<0 ? down : flat).push(value>0 ? positive : value<0 ? negative : tie)
  if (up.length===3 || down.length===3) {
    const contrary=[]
    const direction=nvda>0?'下跌':'上涨'
    if (nvda*soxx<0) contrary.push('SOXX 当日'+direction+'，行业与个股方向不同')
    if (nvda*nasdaq<0) contrary.push('纳指当日'+direction+'，大盘与个股方向不同')
    return {
      verdict:up.length===3?'走强':'走弱',reason:[...up,...down].join('，'),
      counter:contrary.length ? contrary.join('；')+'。' : 'SOXX 与纳指均未与个股反向变动。'
    }
  }
  if (up.length && down.length) return {verdict:'分化',reason:up.join('，'),counter:[...down,...flat].join('，')}
  return {verdict:'持平',reason:flat.join('，'),counter:[...up,...down].join('，') || '三项均持平。'}
}

export function nvdaDaily(m,now) {
  const dates=completed(now)
  if (dates.length<2) return {end:null,issue:'交易日历或查看时刻待核实',rows:[],sources:{}}
  const end=dates.at(-1)
  const records=Object.fromEntries(keys.map(k=>[k,receipt(k,m?.[k],now,end)]))
  const sources=Object.fromEntries(keys.map(k=>[k,records[k].proof]))
  const batch=sources.nvda.snapshotAt
  for (const key of ['soxx','nasdaq']) {
    if (batch && sources[key].snapshotAt && compareReportClocks(sources[key].snapshotAt,batch)!==0) {
      records[key].prices.clear()
      sources[key].issue='快照批次不一致'
    }
  }
  const rows=dates.slice(1).map((date,i)=>{
    const from=dates[i],row={date,from,close:records.nvda.prices.get(date) ?? null},issues=[]
    for (const key of keys) {
      const {value,issue}=compare(records[key],from,date)
      row[key]=value
      if (issue) issues.push((key==='nasdaq'?'纳指':instruments[key][0])+' '+issue)
    }
    const issue=issues.join('；')
    const vsSoxx=spread(row.nvda,row.soxx)
    const vsNasdaq=spread(row.nvda,row.nasdaq)
    return {...row,vsSoxx,vsNasdaq,issue,...performance(row,vsSoxx,vsNasdaq,issue)}
  }).reverse()
  const issue=rows[0].issue || keys.map(k=>sources[k].issue).find(Boolean) || ''
  return {end,issue,rows,sources}
}

import {marketSource,netflowInputs} from '../lib/sourceRecords.js'
import {etfComparison} from './etfComparison.js'
import {matchesInstrument} from './evidence.js'
import {day,dayTime,knownSession,researchDate,utcDate,validDay,weekday} from './freshness.js'
import {cachedAt} from './market.js'
import {observation} from './observation.js'
import {compareReportClocks,workflowReportMicros} from './reportClock.js'

const columns=['btc','real','usd','nasdaq','etf','etfTftc','stable','netflow','oi','fear']
const inputs=['inflow','outflow']
const flow=['netflow',...inputs]
const names={oi:'BTC 合约持仓量',netflow:'交易所净流入',inflow:'交易所流入',outflow:'交易所流出'}
const missing=issue=>({value:null,issue})
const reading=value=>Number.isFinite(value) ? {value,issue:''} : missing('数值待核实')
const empty=issue=>({end:null,issue,rows:[]})
const dateOK=d=>validDay(d) && !d.startsWith('0000')
function clock(t) {
  const micros=workflowReportMicros(t)
  return micros===undefined ? NaN : Number(micros/1000n)
}

function instrument(key,s) {
  if (key==='stable') return s.name==='美元稳定币流通量' && s.frequency==='日度' &&
    s.unit==='十亿美元' && s.source==='DefiLlama' && s.url==='https://defillama.com/stablecoins'
  if (key==='fear') return s.name==='恐惧与贪婪指数' && s.frequency==='日度' &&
    s.unit==='分' && s.source==='Alternative.me' && s.url==='https://alternative.me/crypto/fear-and-greed-index/'
  if (Object.hasOwn(names,key)) return s.name===names[key] && !!marketSource(key,s)
  return matchesInstrument(key,s)
}

function validValue(key,v) {
  if (!Number.isFinite(v) || Object.is(v,-0)) return false
  if (key==='fear') return Number.isInteger(v) && v>=0 && v<=100
  if (inputs.includes(key)) return v>=0
  return key==='real' || key==='netflow' || v>0
}

// Authorize the unsliced series. Only then look up individual calendar days.
// A failure in one input must not promote its previous point or another feed.
function prepare(key,s,batch,now) {
  if (!s) return {issue:'未收录'}
  if (s.cached===true) return {issue:'沿用缓存'}
  if ((Object.hasOwn(s,'cached') && s.cached!==false) ||
      (Object.hasOwn(s,'failedYears') && (!Array.isArray(s.failedYears) ||
        !s.failedYears.every(y=>typeof y==='string' && /^\d{4}$/.test(y)))) ||
      (key==='netflow' ? s.derived!==true : Object.hasOwn(s,'derived') && s.derived!==false))
    return {issue:'数据标记待核实'}
  if (!Array.isArray(s.points) || !s.points.length) return {issue:'缺少观测'}
  const collected=clock(s.retrievedAt)
  if (!Number.isFinite(collected) || !Number.isFinite(clock(s.snapshotAt)) ||
      compareReportClocks(s.snapshotAt,batch)!==0 || compareReportClocks(s.retrievedAt,batch)>0 ||
      compareReportClocks(batch,new Date(now).toISOString())>0)
    return {issue:'采集或快照时点待核实'}
  const last=s.points.at(-1)
  if (!Array.isArray(last) || last.length!==2 || !dateOK(last[0])) return {issue:'末日日期待核实'}
  const date=last[0]
  if (key==='btc' && cachedAt(s,date)) return {issue:'末日沿用缓存'}
  if (key==='etf' || key==='etfTftc') {
    // Validate separately: the primary may lag, be missing or belong to a
    // different batch. Neither receipt supplies a value for the other.
    const proof=etfComparison({[key]:s},now)[key==='etf'?'primary':'reference']
    if (!proof.date) return {issue:proof.issue}
    return {s,date,values:new Map(s.points)}
  }
  if (!instrument(key,s)) return {issue:'来源或单位待核实'}
  const timed=['btc','usd','nasdaq','oi'].includes(key)
  const source=timed ? clock(s.asOf) : dayTime(s.asOf)
  if (!(source<=collected) || utcDate(source)!==date ||
      (timed && compareReportClocks(s.asOf,s.retrievedAt)>0)) return {issue:'源端时点待核实'}
  if (!validValue(key,last[1])) return {issue:'末值待核实'}
  const record=observation(key,s,now)
  if (record.issue) return {issue:record.issue}
  const values=new Map()
  for (const row of record.points) {
    if (row.length===2 && validValue(key,row[1])) values.set(row[0],row[1])
  }
  return {s,date,values,collected,provisional:record.provisional}
}

function endpoint(key,series,date) {
  const {s,issue,values,collected}=series
  if (issue) return missing(issue)
  if (cachedAt(s,date)) return missing('该日沿用缓存')
  if (['nasdaq','etf','etfTftc'].includes(key) && !knownSession(date))
    return missing('非已核验美股交易日')
  if ((key==='usd'||key==='real') && !weekday(date)) return missing('周末无可用观测')
  if (date>series.date) return missing('仅至 '+series.date)
  if (date===series.date && (key==='btc'||key==='usd'||key==='oi'||series.provisional))
    return missing('末点未确认完结')
  if (key==='real' && date>researchDate(collected)) return missing('发布时点待核实')
  if ((flow.includes(key)||key==='stable') && dayTime(date)+day>collected)
    return missing('采集时该日未结束')
  if (!values.has(date)) return missing('当日缺测或无效')
  return reading(values.get(date))
}

function cell(key,records,m,date,prior,now) {
  const end=endpoint(key,records[key],date)
  if (end.issue || key==='etf' || key==='etfTftc') return end
  if (key==='netflow') {
    for (const id of inputs) {
      const point=endpoint(id,records[id],date)
      if (point.issue) return missing(names[id]+' · '+point.issue)
      if (compareReportClocks(m[id].retrievedAt,m.netflow.retrievedAt)>0)
        return missing('净额早于分项采集')
    }
    return netflowInputs(m,[date,end.value],now) ? end : missing('同日流入流出未对平')
  }
  const start=endpoint(key,records[key],prior)
  if (start.issue) return missing('前日 · '+start.issue)
  const delta=end.value-start.value
  return reading(key==='real' ? delta*100 : key==='fear' ? delta : delta/start.value*100)
}

export function btcHistory(m,now,days=7) {
  if (![7,30].includes(days) || !Number.isSafeInteger(now) || now<0 || now>=Date.UTC(10000,0,1))
    return empty('日期或区间待核实')
  const batch=m?.btc?.snapshotAt
  const btc=prepare('btc',m?.btc,batch,now)
  if (btc.issue) return empty('BTC · '+btc.issue)
  const through=dayTime(btc.date)-day
  if (through-days*day<dayTime('0001-01-01')) return empty('BTC 日期待核实')
  const end=utcDate(through)
  const records={btc}
  for (const key of [...columns.slice(1),...inputs]) records[key]=prepare(key,m[key],batch,now)
  const rows=Array.from({length:days},(_,i)=>{
    const date=utcDate(through-i*day),prior=utcDate(through-(i+1)*day)
    const row={date}
    for (const key of columns) row[key]=cell(key,records,m,date,prior,now)
    return row
  })
  const issue=end<utcDate(now-day) ? 'BTC 观测滞后，历史仅截至 '+end : ''
  return {end,issue,rows}
}

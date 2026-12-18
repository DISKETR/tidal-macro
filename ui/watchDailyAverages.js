import {completeOHLC} from './watchChartModel.js'
import {utcKey} from './watchHistoryControl.js'
import {num} from './watchlist.js'

const daySpans=new Set(['1M','3M','6M','YTD','1Y'])
const dateParts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
const priceFields=['open','high','low','close']
function nyTime(utc){
  const parts=Object.fromEntries(dateParts.formatToParts(Date.parse(utc)).map(({type,value})=>[type,value]))
  return {day:parts.year+'-'+parts.month+'-'+parts.day,clock:parts.hour+':'+parts.minute+':'+parts.second}
}
const empty=reason=>({segments:[],label:'1Day',reason})

/** N observed post-day IEX bars, not N calendar/exchange sessions, and not an official close. */
function dailySeries({symbol,range,history,rows,period,measure}, compare){
  const periods=compare?[5,20,60]:measure==='shares'?[5,10]:[5,20]
  if(!daySpans.has(range)||!['shares','close'].includes(measure)||!periods.includes(period))
    return empty('该范围没有供方原始日桶比较。')
  if(history?.symbol!==symbol||history.range!==range||history.timeframe!=='1Day'||history.sessionFilter!=='provider_bar'||
     history.source!=='alpaca'||history.feed!=='iex'||history.adjustment!=='raw'||
     !['provider','cached'].includes(history.coverageStatus)||history.isPartial!==false||history.historyIntegrityPending!==false||
     !Array.isArray(history.historyAffectedTradingDates)||!Array.isArray(history.historyPendingTradingDates)||
     history.historyPendingTradingDates.length>0||history.refreshError||history.displayUnverifiedCalendarWindow||history.displayMaskAll||!Array.isArray(history.bars)||!Array.isArray(rows))
    return empty('缺少完整、同来源且未待核的日桶快照。')
  const [start,end,through,asOf]=[history.requestedStart,history.requestedEnd,history.fetchedThrough,history.asOf].map(utcKey)
  if(!start||!end||!through||!asOf||end<=start||through<=start||asOf<=start)
    return empty('缺少窗口覆盖证明。')
  const proof=history.dailyObservedAfterNyDay
  if(!proof||typeof proof!=='object'||Array.isArray(proof))return empty('来源尚未证明在美东日界之后再次提供这些原始日桶。')
  const throughDay=nyTime([through,end].sort()[0]).day
  const affected=new Set(history.historyAffectedTradingDates)
  if([...affected].some(d=>typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)))return empty('历史订正日期无法定位。')
  const backendBars=new Map()
  let priorKey=null
  for(const b of history.bars){
    const t=utcKey(b?.time)
    if(!t||priorKey&&t<=priorKey)return empty('返回的原始日桶不能唯一按时间定位。')
    priorKey=t
    backendBars.set(t,b)
  }

  let segment=[],samples=[],lastDay=null,lastAcceptedDate=null,lastKey=null
  const segments=[]
  const reset=()=>{if(segment.length)segments.push(segment);segment=[];samples=[];lastDay=null;lastAcceptedDate=null}
  for(const row of rows){
    const t=utcKey(row?.time)
    if(!t||lastKey&&t<=lastKey)return empty('图中日桶不能唯一按时间定位。')
    lastKey=t
    const src=backendBars.get(t),seen=src&&Object.hasOwn(proof,src.time)?utcKey(proof[src.time]):null
    if(!seen||seen>asOf||t<start||t>=end||src.provisional||row.provisional||!completeOHLC(src)||
      priceFields.some(k=>src[k]!==row[k])){reset();continue}
    const date=nyTime(t)
    if(date.clock!=='00:00:00'||!t.endsWith('.000000Z')||nyTime(seen).day<=date.day||throughDay<=date.day||affected.has(date.day)){
      reset();continue
    }
    const value=measure==='close'?src.close:row.volume===src.volume?src.volume:null
    if(!num(value)||value<0){reset();continue}
    const seq=Date.parse(date.day)/86_400_000
    // Skip observed holiday/no-print dates, but never imply an uninterrupted
    // line over a long break or a displayed bucket without a receipt.
    const crossesKnownWithdrawal=lastAcceptedDate!==null&&[...affected].some(d=>lastAcceptedDate<d&&d<date.day)
    if(crossesKnownWithdrawal||lastDay!==null&&(seq<=lastDay||seq-lastDay>5))reset()
    lastDay=seq;lastAcceptedDate=date.day;samples.push({time:Date.parse(t),value})
    if(samples.length>period)samples.shift()
    if(samples.length===period){
      const first=samples[0]
      const result=compare?(value/first.value-1)*100:samples.reduce((s,x)=>s+x.value/period,0)
      if(num(result))segment.push({time:Date.parse(t),value:result,...(compare?{first:first.time,firstClose:first.value,lastClose:value}:{})})
    }
  }
  reset()
  return segments.length?{segments,label:'1Day',reason:null}:empty('可核、已结束的日桶不足；缺值不补零。')
}

export const stockDailyMean=opts=>dailySeries(opts,false)

// Compare first/last *raw* IEX closes, with the same per-row proof and
// interruption policy as the daily averages. Never reuse a prior run of
// observations when the latest completed endpoint is not yet supported.
export function stockDailyMove(opts){
  const result=dailySeries({...opts,measure:'close'},true).segments.at(-1)?.at(-1)
  if(!result)return null
  const asOf=utcKey(opts.history?.asOf),now=asOf&&nyTime(asOf).day
  if(!now)return null
  const ended=nyTime(new Date(result.time).toISOString()).day
  const since=opts.rows.filter(b=>Date.parse(b?.time)>result.time)
  if(opts.history.historyAffectedTradingDates.some(d=>d>ended)||
     since.length>1||since.length===1&&nyTime(since[0].time).day!==now)return null
  return {...result,ended,started:nyTime(new Date(result.first).toISOString()).day,period:opts.period}
}

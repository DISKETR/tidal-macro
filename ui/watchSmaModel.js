import {completeOHLC} from './watchChartModel.js'
import {num} from './watchlist.js'
import {utcKey} from './watchHistoryControl.js'

const modes={'1D':['1Min',60_000],'1W':['5Min',300_000]}
const ny=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/New_York'})
function slot(t){
  const k=utcKey(t)
  return k?.endsWith(':00.000000Z')?Date.parse(k):null
}
const fields=['open','high','low','close']
function verifiedMinutes({symbol,range,history,rows}){
  const mode=modes[range],unavailable=reason=>({reason})
  if(!mode)return unavailable('目前只计算1日/1周常规时段的连续分钟桶。')
  const [timeframe,step]=mode
  if(history?.symbol!==symbol||history.range!==range||history.timeframe!==timeframe||history.source!=='alpaca'||history.feed!=='iex'||
     history.adjustment!=='raw'||history.sessionFilter!=='regular'||!['provider','cached'].includes(history.coverageStatus)||
     history.historyIntegrityPending!==false||history.isPartial!==false||history.refreshError||history.displayUnverifiedCalendarWindow||
     !Array.isArray(history.bars))return unavailable('没有已核实的同范围历史数据，暂不计算。')
  const [start,end,through,asOf]=[history.requestedStart,history.requestedEnd,history.fetchedThrough,history.asOf].map(utcKey)
  if(!start||!end||!through||!asOf||end<=start||through<=start||asOf<=start)return unavailable('缺少可核实的时间覆盖，暂不计算。')
  const boundary=Math.min(...[end,through,asOf].map(Date.parse)),startTime=Date.parse(start),evidence=new Map(),dupes=new Set(),seen=new Set()
  for(const b of history.bars){
    const t=slot(b?.time)
    if(t===null||t%step!==0||t<startTime||t+step>boundary)continue
    if(seen.has(t))dupes.add(t)
    else seen.add(t)
    if(!b.provisional&&completeOHLC(b))evidence.set(t,b)
  }
  return {step,timeframe,points:rows.map(b=>{
    const t=slot(b?.time),v=evidence.get(t)
    return t!==null&&!b.provisional&&!b.formingTrade&&!dupes.has(t)&&v&&fields.every(k=>b[k]===v[k])?{t,bar:v,shown:b}:null
  })}
}

function meanSeries(opts,periods,select,unit){
  const {period}=opts,{points,step,timeframe,reason}=verifiedMinutes(opts)
  const unavailable=reason=>({segments:[],reason,label:timeframe||null})
  if(!points||!periods.includes(period))return unavailable(reason||'不可核实指定均线。')
  const segments=[];let group=[],window=[],last=null,lastDay=null
  const reset=()=>{if(group.length)segments.push(group);group=[];window=[];last=null;lastDay=null}
  for(const item of points){
    const value=item&&select(item)
    if(!num(value)){reset();continue}
    const {t}=item,day=ny.format(t)
    if(last!==null&&(t-last!==step||day!==lastDay))reset()
    last=t;lastDay=day;window.push(value)
    if(window.length>period)window.shift()
    if(window.length===period){
      const avg=window.reduce((sum,v)=>sum+v/period,0)
      if(Number.isFinite(avg))group.push({time:t,value:avg})
    }
  }
  reset()
  return segments.length?{segments,reason:null,label:timeframe}:unavailable('缺少 '+period+' 根连续、已核实并结束的'+unit+'桶。')
}

// Source arithmetic means, not elapsed minutes, provisional trades or viewport aggregates.
export const stockSma=opts=>meanSeries(opts,[5,20],({bar})=>bar.close,'收盘')
// A zero-share source bucket is still an observation. Missing/resynthesized volume
// breaks continuity independently from OHLC and is never replaced with zero.
export const stockVolumeSma=opts=>meanSeries(opts,[5,10],({bar,shown})=>
  num(bar.volume)&&bar.volume>=0&&bar.volume===shown.volume?bar.volume:null,'成交量')

// Observable first/last change; not a continuous or dividend-adjusted return.
export function periodMove(opts){
  const points=verifiedMinutes(opts).points?.filter(Boolean)??[]
  if(points.length<2||points[0].t>=points.at(-1).t)return null
  const first=points[0].bar,last=points.at(-1).bar,value=(last.close/first.close-1)*100
  return Number.isFinite(value)?{first:first.time,last:last.time,value}:null
}

import {buildWatchTimeframe} from '../watchTimeframeModel.js'
import {completeOHLC} from '../watchChartModel.js'
import {utcKey} from '../watchHistoryControl.js'

const minute=60_000
const spans={'1Min':1,'5Min':5,'15Min':15,'1Hour':60,'4Hour':240}

// Use the same regular-session calendar, evidence and conflict rules as the
// existing 15-minute view. Keep the private 1W / 5Min selector independent.
export function deskPeriods(data){
  const history=data?.history,periods=data?.periods
  const symbol=periods?.intraday?.symbol??history?.symbol??data?.q?.symbol??null
  const five=buildWatchTimeframe({symbol,history,range:'1D',option:'5Min'})
  if(five.status==='available'){
    // The private chart can show an in-progress aggregate. Publish a 5-minute
    // candle only after its end, with actual (possibly sparse) observed volume.
    five.rows=five.rows.filter(row=>row.intervalEnded&&!row.inProgress&&!row.coverageLag&&!row.shortSessionTail)
    if(!five.rows.length){
      five.status='empty'
      five.reason='no_elapsed_regular_observations'
    }
  }
  return {...periods,'5Min':five}
}

function closedSlot(row){
  const span=spans[row?.timeframe]
  // Public projections prove individual closed minutes even before the full
  // day has been reconciled. Require every minute of this specific interval.
  if(!span||row.origin!==(span===1?'regular_source_point':'regular_aggregation')||
     row.intervalEnded!==true||row.inProgress||row.coverageLag||row.shortSessionTail||
     row.provisional||row.formingTrade||row.slotsMissing||row.unusableCloseFraction||
     row.baseSlotsExpected!==span||row.baseSlotsElapsed!==span||row.baseSlotsObserved!==span||
     !completeOHLC(row)||!Number.isSafeInteger(row.volume)||row.volume<0)return null
  const start=utcKey(row.time),end=utcKey(row.endTime)
  if(!start?.endsWith(':00.000000Z')||!end?.endsWith(':00.000000Z')||
     Date.parse(end)-Date.parse(start)!==span*minute||!row.tradingDate)return null
  return {time:Date.parse(start),end:Date.parse(end)}
}

// The chart clips these full-resolution samples to its viewport. Never use a
// viewport boundary, an unobserved slot or an unfinished candle as a sample.
export function deskMeans(rows,n,measure='close'){
  const segments=[]
  if(!Array.isArray(rows)||![5,10,20].includes(n)||!['close','volume'].includes(measure))return {n,segments}
  let samples=[],line=[],previous=null
  function reset(){
    if(line.length)segments.push(line)
    samples=[];line=[];previous=null
  }
  for(const row of rows){
    const slot=closedSlot(row)
    if(!slot){reset();continue}
    if(previous&&(previous.end!==slot.time||previous.day!==row.tradingDate||previous.span!==row.timeframe))reset()
    previous={end:slot.end,day:row.tradingDate,span:row.timeframe}
    samples.push(row[measure])
    if(samples.length>n)samples.shift()
    if(samples.length===n){
      const sum=samples.reduce((a,b)=>a+b,0)
      if(!Number.isFinite(sum)||measure==='volume'&&!Number.isSafeInteger(sum)){reset();continue}
      line.push({time:slot.time,value:sum/n})
    }
  }
  reset()
  return {n,segments}
}

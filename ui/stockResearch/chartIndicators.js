import {nextListedDay} from './usTradingDates.js'
import {hourStudyRuns,minuteStudyRuns} from './hourStudyRuns.js'
import {completeOHLC} from '../watchChartModel.js'
import {utcKey} from '../watchHistoryControl.js'

const colors=['#B77900','#DB3A87','#7357DC']
export const studyDefaults={MA:[7,25,99],EMA:[7,25,99],BOLL:[20],VWAP:[14]}
const spans={'1Min':1,'5Min':5,'15Min':15,'1Hour':60,'4Hour':240}
const sessions=['overnight','pre','regular','post']
const dayMs=86400000,minute=60000

// Single-session studies require the entire nominal interval. The multi-day
// hourly view independently verifies exchange boundaries in hourStudyRuns.
function sample(row){
  if(row?.intervalEnded!==true||row.inProgress||row.provisional||row.formingTrade||row.coverageLag||
     row.shortSessionTail||row.slotsMissing||row.unusableCloseFraction||!completeOHLC(row)||
     !Number.isSafeInteger(row.volume)||row.volume<0)return null
  const stamp=utcKey(row.time),date=row.tradingDate,frame=row.timeframe
  if(!stamp||typeof date!=='string'||!utcKey(date+'T00:00:00Z'))return null
  const time=Date.parse(stamp)
  if(row.origin==='provider_bar'){
    if(stamp.slice(0,10)!==date||!['1Day','1Week','1Month'].includes(frame)||
       frame==='1Day'&&row.providerObservation!=='observed_after_ny_day')return null
    return {row,time,day:Date.parse(date)}
  }
  if(!Object.hasOwn(spans,frame))return null
  const span=spans[frame],slots=row.baseSlotsExpected
  if(row.session!=null){
    if(!sessions.includes(row.session)||slots!==span)return null
  }else{
    // IEX 1D uses one-minute base slots, 1W uses five-minute base slots.
    if(row.origin!==(span===1?'regular_source_point':'regular_aggregation')||
       slots!==span&&slots!==span/5)return null
  }
  const end=utcKey(row.endTime)
  if(!Number.isSafeInteger(slots)||row.baseSlotsElapsed!==slots||row.baseSlotsObserved!==slots||
     !stamp.endsWith(':00.000000Z')||!end?.endsWith(':00.000000Z')||Date.parse(end)-time!==span*minute)return null
  return {row,time,end:Date.parse(end),slots}
}

function consecutive(a,b){
  const x=a.row,y=b.row
  if(b.time<=a.time||x.timeframe!==y.timeframe||x.origin!==y.origin||x.session!==y.session||
     x.feed!==y.feed||x.symbol!==y.symbol)return false
  if(a.end!=null)return x.tradingDate===y.tradingDate&&a.end===b.time&&a.slots===b.slots
  // Calendar dates keep the NY midnight count independent of DST changes.
  const date=new Date(a.day)
  if(x.timeframe==='1Month'){
    date.setUTCMonth(date.getUTCMonth()+1)
    return date.getTime()===b.day
  }
  if(x.timeframe==='1Day'&&nextListedDay(x.tradingDate,y.tradingDate))return true
  const days=x.timeframe==='1Week'?7:date.getUTCDay()===5?3:1
  return b.day-a.day===days*dayMs
}

function uninterrupted(rows,breaks){
  const runs=[]
  let last=null
  for(const row of rows){
    const current=sample(row)
    if(!current){last=null;continue}
    if(!last||row.gapBefore||breaks?.has(current.time)||!consecutive(last,current))runs.push([])
    runs.at(-1).push(current)
    last=current
  }
  return runs
}

function values(run,i,kind,n,ema){
  const first=i-n+1
  if(kind==='VWAP'){
    let weighted=0,volume=0
    for(let j=first;j<=i;j++){
      const b=run[j].row
      weighted+=(b.high+b.low+b.close)/3*b.volume
      volume+=b.volume
    }
    return [volume&&Number.isSafeInteger(volume)?weighted/volume:NaN]
  }
  // Seed each new EMA with a full SMA. No previous value crosses a break.
  if(kind==='EMA'&&ema!==null)return [ema+(run[i].row.close-ema)*(2/(n+1))]
  let sum=0
  for(let j=first;j<=i;j++)sum+=run[j].row.close
  const mean=sum/n
  if(kind!=='BOLL')return [mean]
  // Use centered differences instead of subtracting two large squares.
  let squared=0
  for(let j=first;j<=i;j++)squared+=(run[j].row.close-mean)**2
  const width=2*Math.sqrt(squared/n)
  return [mean,mean+width,mean-width]
}

export function chartIndicators(rows,kind,options={}){
  if(!Array.isArray(rows)||!Object.hasOwn(studyDefaults,kind))return []
  const breaks=options?.breaks instanceof Set?options.breaks:null
  const runs=options?.regularMinutes&&(kind==='MA'||kind==='EMA')
    ? minuteStudyRuns(rows,options.regularMinutes,breaks)
    : uninterrupted(rows,breaks)
  return studyLines(runs,kind,options?.periods)
}

function studyLines(runs,kind,custom){
  if(!Object.hasOwn(studyDefaults,kind))return []
  const single=kind==='BOLL'||kind==='VWAP'
  const requested=Array.isArray(custom)&&(!single||custom.length===1)?custom:studyDefaults[kind]
  const periods=[...new Set(requested.filter(n=>Number.isSafeInteger(n)&&n>0))]
  return periods.flatMap((n,index)=>{
    const labels=kind==='BOLL'?[ `BOLL(${n},2)`,'UP','DN' ]:
      [kind==='VWAP'?`VWAP估算(${n})`:`${kind}(${n})`]
    const lines=labels.map((label,j)=>({n,label,color:colors[(index+j)%colors.length],segments:[]}))
    for(const run of runs){
      let ema=null,start=true
      for(let i=n-1;i<run.length;i++){
        const output=values(run,i,kind,n,ema)
        // A zero-share window has no volume-weighted price. Break the line
        // but keep observed zeroes in subsequent rolling windows.
        if(!output.every(Number.isFinite)){start=true;ema=null;continue}
        if(kind==='EMA')ema=output[0]
        for(const [j,line] of lines.entries()){
          if(start)line.segments.push([])
          line.segments.at(-1).push({time:run[i].time,value:output[j]})
        }
        start=false
      }
    }
    return lines
  })
}

// One verified sequence drives both panels. A short final bar counts once
// at its actual close. No overnight prices or volume are interpolated.
export function hourlyStudies(rows,indicators){
  return studiesForRuns(hourStudyRuns(rows),indicators)
}

export function studiesForRuns(runs,indicators){
  const {kind}=indicators
  const price=kind==='SMA'
    ? studyLines(runs,'MA',[5,10,20].filter(n=>indicators[n])).map(({n,segments})=>({n,segments}))
    : studyLines(runs,kind,indicators[kind])
  const volume=[5,10].map(n=>{
    const segments=[]
    for(const run of runs){
      let line=[]
      for(let i=n-1;i<run.length;i++){
        let sum=0
        for(let j=i-n+1;j<=i;j++)sum+=run[j].row.volume
        if(!Number.isSafeInteger(sum)){line=[];continue}
        if(!line.length)segments.push(line)
        line.push({time:run[i].time,value:sum/n})
      }
    }
    return {n,segments}
  })
  return {price,volume}
}

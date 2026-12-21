import {completeOHLC} from '../watchChartModel.js'
import {listedUS} from './publicIexModel.js'

const minute=60_000
const bounds={overnight:['nightStart','preStart'],pre:['preStart','open'],regular:['open','close'],post:['close','end']}
const names=Object.keys(bounds)
const spans={'1Min':1,'5Min':5,'15Min':15,'1Hour':60,'4Hour':240,'1Day':1440}
const fields=['version','symbol','generatedAt','tradeDate','previousDate','previousClose','nightStart',
  'preStart','open','close','end','through','reference','sessions']
const barFields=['time','open','high','low','close','volume']
const nyClock=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',
  day:'2-digit',hourCycle:'h23',hour:'2-digit',minute:'2-digit'})
const positive=x=>Number.isFinite(x)&&x>0
const shares=x=>Number.isSafeInteger(x)&&x>=0
const iso=ms=>new Date(ms).toISOString()
const check=ok=>{if(!ok)throw Error('Invalid public stock sessions')}
function shape(obj,keys){
  check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&
    keys.every(k=>Object.hasOwn(obj,k)))
}
function stamp(time,whole=false){
  const ms=typeof time==='string'?Date.parse(time):NaN
  check(Number.isFinite(ms)&&time.length===24&&iso(ms)===time&&(!whole||ms%minute===0))
  return ms
}
function weekday(day){
  check(typeof day==='string'&&/^(?!0000)\d{4}-\d\d-\d\d$/.test(day))
  const ms=stamp(day+'T00:00:00.000Z'),dow=new Date(ms).getUTCDay()
  check(dow>0&&dow<6)
  return ms
}
function wall(time){
  const p=Object.fromEntries(nyClock.formatToParts(stamp(time,true)).map(({type,value})=>[type,value]))
  return p.year+'-'+p.month+'-'+p.day+' '+p.hour+':'+p.minute
}

export function readSessions(symbol,p){
  shape(p,fields)
  check(listedUS(symbol)&&p.symbol===symbol&&p.version===1)
  const date=p.tradeDate,day=weekday(date)
  // The exchange calendar, not subtraction of a business day, identifies
  // the previous close. The night session starts on the previous civil day.
  check(weekday(p.previousDate)<day&&(p.previousClose===null||positive(p.previousClose)))
  check(wall(p.nightStart)===iso(day-86400000).slice(0,10)+' 20:00'&&
    wall(p.preStart)===date+' 04:00'&&wall(p.open)===date+' 09:30')
  const close=wall(p.close),early=close===date+' 13:00'
  check((early||close===date+' 16:00')&&wall(p.end)===date+(early?' 17:00':' 20:00'))
  const generated=stamp(p.generatedAt),night=Date.parse(p.nightStart),through=stamp(p.through,true)
  const cutoff=Math.floor((generated-16*minute)/minute)*minute
  check(generated>=night&&through===Math.max(night,Math.min(Date.parse(p.end),cutoff)))
  if(p.reference!==null){
    const q=p.reference
    shape(q,['time','bid','ask'])
    const time=stamp(q.time)
    check(time>=night&&time<Date.parse(p.preStart)&&time<=generated&&positive(q.bid)&&positive(q.ask)&&q.ask>=q.bid)
  }
  shape(p.sessions,names)
  let volume=0
  for(const name of names){
    const bars=p.sessions[name]
    if(bars===null)continue
    const [start,end]=bounds[name].map(k=>Date.parse(p[k]))
    check(Array.isArray(bars)&&bars.length<=(end-start)/minute)
    let previous=start-minute
    for(const bar of bars){
      shape(bar,barFields)
      const time=stamp(bar.time,true)
      check(time>previous&&time>=start&&time<end&&time+minute<=through&&
        completeOHLC(bar)&&shares(bar.volume))
      previous=time
      volume+=bar.volume
      check(shares(volume))
    }
  }
  return p
}

function candleMode(session,mode){
  return mode==='1Day'?session==='all':['1Min','5Min','15Min','1Hour','4Hour'].includes(mode)
}

export function sessionSeries(payload,session,mode){
  const rows=[],breaks=new Set()
  let summary=null
  if(!payload||session!=='all'&&!names.includes(session)||
    !['line','intraday'].includes(mode)&&!candleMode(session,mode))return {rows,breaks,summary}
  const p=readSessions(payload.symbol,payload),through=Date.parse(p.through)
  const timeframe=mode==='line'||mode==='intraday'?'1Min':mode,span=spans[timeframe]*minute
  // The exchange day is a single timeline. In particular, the 09:00
  // bucket continues across the 09:30 open even when either side is sparse.
  const all=session==='all',phases=all?names:[session]
  const [timeStart,endTime]=all?[p.nightStart,p.end]:bounds[session].map(k=>p[k])
  const start=Date.parse(timeStart),end=Date.parse(endTime)
  const missingSessions=phases.filter(name=>p.sessions[name]===null&&Date.parse(p[bounds[name][0]])<through)
  const sourceSessions=[]
  let row=null,observed=0
  for(const name of phases){
    for(const b of p.sessions[name]??[]){
      if(!b.volume)continue
      observed++
      if(sourceSessions.at(-1)!==name)sourceSessions.push(name)
      // The quote reference is never a trade. Keep the last observed minute
      // in the summary even when the display bucket starts much earlier.
      if(!summary)summary={open:b.open,high:b.high,low:b.low,volume:0}
      summary.price=b.close
      summary.time=b.time
      summary.volume+=b.volume
      summary.high=Math.max(summary.high,b.high)
      summary.low=Math.min(summary.low,b.low)
      const time=Date.parse(b.time)
      if(!row||time>=Date.parse(row.endTime)){
        const left=start+Math.floor((time-start)/span)*span
        const right=Math.min(left+span,end),elapsed=(Math.min(right,through)-left)/minute
        row={time:iso(left),endTime:iso(right),nominalEndTime:iso(left+span),tradingDate:p.tradeDate,
          session:mode==='1Day'?'all':name,feed:name==='overnight'?'boats':'sip',timeframe,
          sourceSessions:[name],previousClose:p.previousClose,
          missingSessions:missingSessions.filter(phase=>{
            const [a,z]=bounds[phase]
            return Date.parse(p[a])<right&&Date.parse(p[z])>left
          }),
          open:b.open,high:b.high,low:b.low,volume:0,firstSourceTime:b.time,
          intervalEnded:right<=through,inProgress:right>through,shortSessionTail:right<left+span,
          baseSlotsExpected:(right-left)/minute,baseSlotsElapsed:elapsed,baseSlotsObserved:0}
        rows.push(row)
      }else if(row.sourceSessions.at(-1)!==name){
        row.sourceSessions.push(name)
        row.session='all'
        if(row.feed==='boats')row.feed='boats+sip'
      }
      row.lastSourceTime=b.time
      row.close=b.close
      row.high=Math.max(row.high,b.high)
      row.low=Math.min(row.low,b.low)
      row.volume+=b.volume
      row.baseSlotsObserved++
      row.slotsMissing=row.baseSlotsObserved<row.baseSlotsElapsed
    }
  }
  if(summary){
    summary.change=p.previousClose===null?null:summary.price-p.previousClose
    const percent=summary.change===null?null:summary.change/p.previousClose*100
    summary.percent=Number.isFinite(percent)?percent:null
  }
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i]
    if(a.session==='all'||a.session!==b.session||a.endTime!==b.time||a.slotsMissing||b.slotsMissing)breaks.add(Date.parse(b.time))
  }
  const elapsed=Math.max(0,Math.min(through,end)-start)/minute
  const coverage=[{tradingDate:p.tradeDate,time:timeStart,endTime,through:p.through,
    inProgress:through<end,slotsMissing:observed<elapsed,missingSessions,sourceSessions}]
  return all?{rows,breaks,summary,coverage}:{rows,breaks,summary}
}

export function sessionWeek(payloads,session,mode){
  const rows=[],breaks=new Set()
  let summary=null
  const coverage=[]
  if(!payloads||!candleMode(session,mode))return {rows,breaks,summary}
  check(Array.isArray(payloads)&&payloads.length<=5)
  let previous=null
  for(const payload of payloads){
    check(payload&&(!previous||payload.symbol===previous.symbol&&payload.tradeDate>previous.tradeDate))
    const day=sessionSeries(payload,session,mode)
    if(day.coverage)coverage.push(...day.coverage)
    if(rows.length&&day.rows.length){
      // Sparse minutes still define a traded daily close. Never bridge a
      // missing phase or an intervening trading day with no observed trades.
      const last=rows.at(-1),first=day.rows[0]
      if(mode!=='1Day'||payload.previousDate!==previous.tradeDate||last.tradingDate!==previous.tradeDate||
         last.missingSessions.length||first.missingSessions.length)breaks.add(Date.parse(first.time))
    }
    for(const time of day.breaks)breaks.add(time)
    rows.push(...day.rows)
    summary=day.summary
    previous=payload
  }
  return session==='all'?{rows,breaks,summary,coverage}:{rows,breaks,summary}
}

function eligible(row){
  const expected=spans[row?.timeframe]
  return expected&&names.includes(row.session)&&row.intervalEnded===true&&!row.inProgress&&!row.slotsMissing&&
    !row.shortSessionTail&&!row.provisional&&!row.formingTrade&&!row.coverageLag&&
    row.baseSlotsExpected===expected&&row.baseSlotsElapsed===expected&&row.baseSlotsObserved===expected&&
    Date.parse(row.endTime)-Date.parse(row.time)===expected*minute&&completeOHLC(row)&&shares(row.volume)
}

export function sessionMeans(rows,n,field='close'){
  const segments=[]
  if(!Array.isArray(rows)||![5,10,20].includes(n)||!['close','volume'].includes(field))return {n,segments}
  let samples=[],line=[],previous=null
  function reset(){
    if(line.length)segments.push(line)
    samples=[];line=[];previous=null
  }
  for(const row of rows){
    if(!eligible(row)){reset();continue}
    if(previous&&(previous.session!==row.session||previous.tradingDate!==row.tradingDate||
      previous.endTime!==row.time||previous.timeframe!==row.timeframe))reset()
    previous=row
    samples.push(row[field])
    if(samples.length>n)samples.shift()
    if(samples.length===n){
      const sum=samples.reduce((a,b)=>a+b,0)
      if(!Number.isFinite(sum)||field==='volume'&&!shares(sum)){reset();continue}
      line.push({time:Date.parse(row.time),value:sum/n})
    }
  }
  reset()
  return {n,segments}
}

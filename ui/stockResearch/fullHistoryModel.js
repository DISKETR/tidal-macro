import {listedUS} from './publicIexModel.js'
import {listingStart} from './longPeriods.js'
import {nextListedDay,tradingCalendar} from './usTradingDates.js'
import {sessionSeries} from './sessionModel.js'
import {studiesForRuns} from './chartIndicators.js'

const minute=60000,spans={'5Min':5,'15Min':15,'1Hour':60,'4Hour':240}
const first='2021-12-01',minimumEnd='2026-12-18',boats='2024-09-16'
const listing={ANT:'2026-11-19',CRCL:'2025-06-05',CRWV:'2025-03-28',FRVO:'2026-05-13',
  SKHY:'2026-07-10',SNDK:'2025-02-13',TEM:'2024-06-14'}
const dates=new Set(tradingCalendar.dates),early=new Set(tradingCalendar.short)
const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hourCycle:'h23',hour:'2-digit'})
const quarterOf=day=>day.slice(0,5)+['01','04','07','10'][Math.floor((Number(day.slice(5,7))-1)/3)]
const duration=day=>early.has(day)?1260:1440
const iso=ms=>new Date(ms).toISOString()
const manifests=new WeakSet(),parents=new WeakMap()
const check=ok=>{if(!ok)throw Error('Invalid full-session archive')}

// On exchange weekdays the previous 20:00 ET is on the same UTC date.
// Resolve each trading date separately across the two DST weekends.
function nightStart(day){
  const utc=Date.parse(day)
  return clock.format(utc)==='20'?utc:utc+60*minute
}

function shape(obj,keys){
  check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&
    keys.every(k=>Object.hasOwn(obj,k)))
}
function header(raw,symbol,extra){
  shape(raw,['version','symbol','source','adjustment','currency','timeframe',...extra])
  check(raw.version===1&&raw.symbol===symbol&&raw.source==='alpaca'&&raw.adjustment==='raw'&&
    raw.currency==='USD'&&raw.timeframe==='5Min')
}

function bar(row,size){
  check(Array.isArray(row)&&row.length===size)
  const [,o,h,l,c,v]=row
  check([o,h,l,c].every(Number.isFinite)&&l>0&&l<=Math.min(o,c)&&h>=Math.max(o,c)&&
    Number.isSafeInteger(v)&&v>0)
}

export function readFullManifest(symbol,raw,now=Date.now()){
  check(listedUS(symbol))
  header(raw,symbol,['first','last','daily','quarters','overnightFrom'])
  const {daily,quarters}=raw,listed=listing[symbol]||listingStart(symbol,'1Day')||first
  check(Array.isArray(daily)&&daily.length>0&&daily.length<=dates.size&&Array.isArray(quarters))
  const ids=new Set()
  let previous='',night=null
  for(const row of daily){
    bar(row,7)
    const day=row[0]
    check(dates.has(day)&&day>=listed&&day>previous&&(row[6]===0||row[6]===1&&day>=boats))
    if(row[6]&&!night)night=day
    ids.add(quarterOf(day))
    previous=day
  }
  check(raw.first===listed&&raw.first===daily[0][0]&&raw.last===previous&&previous>=minimumEnd&&raw.overnightFrom===night)
  check(nightStart(previous)+(duration(previous)+16)*minute<=now)
  check(quarters.length===ids.size)
  for(const [i,id] of [...ids].reverse().entries()){
    const item=quarters[i]
    check(Array.isArray(item)&&item.length===2&&item[0]===id&&typeof item[1]==='string'&&/^[a-f0-9]{64}$/.test(item[1]))
  }
  manifests.add(raw)
  return raw
}

export function readFullQuarter(manifest,quarter,raw){
  check(manifests.has(manifest)&&manifest.quarters.some(([id])=>id===quarter))
  header(raw,manifest.symbol,['quarter','days'])
  const expected=manifest.daily.filter(([day])=>quarterOf(day)===quarter)
  check(raw.quarter===quarter&&Array.isArray(raw.days)&&raw.days.length===expected.length)
  for(const [i,entry] of raw.days.entries()){
    shape(entry,['tradeDate','overnight','sip'])
    const {tradeDate:day,overnight,sip}=entry
    const [date,o,h,l,c,v,night]=expected[i]
    check(day===date&&(day<boats?overnight===null:Array.isArray(overnight))&&Array.isArray(sip))
    check(Number(!!overnight?.length)===night)
    let open,close,high=0,low=Infinity,volume=0
    for(const [bars,start,end] of [[overnight??[],0,480],[sip,480,duration(day)]]){
      check(bars.length<=(end-start)/5)
      let prior=start-5
      for(const row of bars){
        bar(row,6)
        const [offset,a,b,d,e,f]=row
        check(Number.isInteger(offset)&&offset%5===0&&offset>prior&&offset<end)
        prior=offset
        open??=a
        high=Math.max(high,b)
        low=Math.min(low,d)
        close=e
        volume+=f
      }
    }
    check(open===o&&high===h&&low===l&&close===c&&volume===v)
  }
  parents.set(raw,manifest)
  return raw
}

function appendDay(rows,entry,timeframe){
  const {tradeDate:day,overnight,sip}=entry
  const start=nightStart(day),length=duration(day),span=spans[timeframe]
  const at=offset=>iso(start+offset*minute)
  let row,until=0
  for(const bars of [overnight??[],sip]){
    for(const [offset,open,high,low,close,volume] of bars){
      const name=offset<480?'overnight':offset<810?'pre':offset<length-240?'regular':'post'
      if(offset>=until){
        const left=Math.floor(offset/span)*span
        until=Math.min(left+span,length)
        const count=(until-left)/5
        row={time:at(left),endTime:at(until),nominalEndTime:at(left+span),tradingDate:day,timeframe,
          session:name,sourceSessions:[name],missingSessions:[],feed:name==='overnight'?'boats':'sip',
          intervalEnded:true,inProgress:false,shortSessionTail:until<left+span,previousClose:null,
          baseTimeframe:'5Min',baseSlotsExpected:count,baseSlotsElapsed:count,baseSlotsObserved:0,
          firstSourceTime:at(offset),open,high,low,volume:0}
        rows.push(row)
      }else if(row.sourceSessions.at(-1)!==name){
        row.sourceSessions.push(name)
        row.session='all'
      }
      row.high=Math.max(row.high,high)
      row.low=Math.min(row.low,low)
      row.close=close
      row.volume+=volume
      row.lastSourceTime=at(offset)
      row.slotsMissing=++row.baseSlotsObserved<row.baseSlotsExpected
    }
  }
}

function series(rows,mode,overnightFrom,missing=new Set()){
  const breaks=new Set()
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i]
    const gap=mode==='1Day'?!nextListedDay(a.tradingDate,b.tradingDate)||a.missingSessions.length||b.missingSessions.length:
      a.tradingDate!==b.tradingDate||a.session==='all'||a.session!==b.session||a.endTime!==b.time||a.slotsMissing||b.slotsMissing
    if(gap)breaks.add(Date.parse(b.time))
  }
  const seen=new Set(rows.map(r=>r.tradingDate))
  const begin=rows[0]?.tradingDate,end=rows.at(-1)?.tradingDate
  const affectedDates=tradingCalendar.dates.filter(day=>missing.has(day)||day>begin&&day<end&&!seen.has(day))
  return {rows,breaks,affectedDates,overnightFrom}
}

export function fullSeries(manifest,file,mode){
  check(manifests.has(manifest))
  const rows=[]
  if(mode==='1Day'){
    check(file==null)
    for(const [day,open,high,low,close,volume,night] of manifest.daily){
      const start=nightStart(day)
      // The daily index attests to BOATS activity, not individual SIP
      // phases or minute counts. Never substitute a post-market close
      // for the official prior regular close.
      rows.push({time:iso(start),endTime:iso(start+duration(day)*minute),tradingDate:day,timeframe:mode,
        session:'all',sourceSessions:night?['overnight']:[],missingSessions:[],previousClose:null,
        intervalEnded:true,inProgress:false,open,high,low,close,volume})
    }
  }else{
    check(typeof mode==='string'&&Object.hasOwn(spans,mode)&&parents.get(file)===manifest)
    for(const entry of file.days)appendDay(rows,entry,mode)
  }
  return series(rows,mode,manifest.overnightFrom)
}

// Replace whole trading dates, including an empty or withdrawn day. A
// five-minute archive is never spliced inside a rolling one-minute candle.
export function mergeFullHistory(data,manifest,mode,days){
  if(!days?.length)return data
  const id=quarterOf(data.rows[0].tradingDate)
  const updates=new Map(),missing=new Set()
  for(const day of days){
    if(day.symbol!==manifest.symbol||day.tradeDate<manifest.first||
      mode!=='1Day'&&quarterOf(day.tradeDate)!==id)continue
    const part=sessionSeries(day,'all',mode)
    if(part.coverage[0].missingSessions.length||!part.rows.length&&day.through===day.end)missing.add(day.tradeDate)
    updates.set(day.tradeDate,part.rows)
  }
  if(!updates.size)return data
  const rows=data.rows.filter(row=>!updates.has(row.tradingDate))
  for(const part of updates.values())rows.push(...part)
  rows.sort((a,b)=>a.time<b.time?-1:a.time>b.time?1:0)
  let night=manifest.daily.find(row=>row[6]&&!updates.has(row[0]))?.[0]??null
  for(const [day,part] of updates){
    if((!night||day<night)&&part.some(row=>row.sourceSessions.includes('overnight')))night=day
  }
  return series(rows,mode,night,missing)
}

export function fullStudies(data,indicators){
  const runs=[]
  let start=true
  for(const row of data.rows){
    if(!row.intervalEnded||row.inProgress||row.slotsMissing||row.shortSessionTail||row.missingSessions.length||
        row.timeframe!=='1Day'&&row.session==='all'){start=true;continue}
    const time=Date.parse(row.time)
    if(start||data.breaks.has(time))runs.push([])
    runs.at(-1).push({row,time})
    start=false
  }
  return studiesForRuns(runs,indicators)
}

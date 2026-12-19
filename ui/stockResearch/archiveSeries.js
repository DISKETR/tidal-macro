import {utcKey} from '../watchHistoryControl.js'
import {listedUS} from './publicIexModel.js'
import {tradingCalendar} from './usTradingDates.js'
import {listingStart} from './longPeriods.js'

const minute=60000,spans={'5Min':5,'15Min':15,'1Hour':60,'4Hour':240}
const first='2021-12-01',last='2026-12-18'
const dates=new Set(tradingCalendar.dates),short=new Set(tradingCalendar.short)
const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hourCycle:'h23',hour:'2-digit'})
const stamp=ms=>new Date(ms).toISOString().replace('.000Z','.000000Z')
const duration=day=>short.has(day)?210:390
const quarterOf=day=>day.slice(0,5)+['01','04','07','10'][Math.floor((Number(day.slice(5,7))-1)/3)]
const common=['version','symbol','feed','adjustment','asOf']
const manifests=new WeakSet(),parent=new WeakMap()
const check=ok=>{if(!ok)throw Error('Invalid IEX archive')}

// The offset at NY midnight is also the offset at the opening bell on a
// listed trading day. Never carry yesterday's offset through a DST weekend.
function midnight(day){
  const four=Date.parse(day+'T04:00:00Z')
  return clock.format(four)==='00'?four:four+60*minute
}

function header(raw,symbol,extra){
  const fields=common.concat(extra)
  check(raw&&typeof raw==='object'&&!Array.isArray(raw)&&Object.keys(raw).length===fields.length&&
    fields.every(k=>Object.hasOwn(raw,k))&&raw.version===1&&raw.symbol===symbol&&
    raw.feed==='iex'&&raw.adjustment==='raw')
}

function bar(row){
  check(Array.isArray(row)&&row.length===6)
  const [,o,h,l,c,v]=row
  check(Number.isFinite(o)&&Number.isFinite(h)&&Number.isFinite(l)&&Number.isFinite(c)&&
    l>0&&l<=Math.min(o,c)&&h>=Math.max(o,c)&&Number.isSafeInteger(v)&&v>=0)
}

function tradingDay(day,previous){
  check(dates.has(day)&&day>=first&&day<=last&&day>previous)
}

export function readArchive(symbol,raw){
  check(listedUS(symbol))
  header(raw,symbol,['first','last','daily','quarters'])
  const {asOf,daily,quarters}=raw
  const listed=listingStart(symbol,'1Day')||first
  check(raw.first===first&&raw.last===last&&utcKey(asOf)&&Date.parse(asOf)>=midnight(last)+1440*minute)
  check(Array.isArray(daily)&&daily.length<=dates.size&&Array.isArray(quarters)&&quarters.length<=21)
  let previous=''
  for(const row of daily){
    bar(row)
    tradingDay(row[0],previous)
    check(row[0]>=listed)
    previous=row[0]
  }
  previous=null
  for(const id of quarters){
    check(typeof id==='string'&&/^\d{4}-(01|04|07|10)$/.test(id)&&
      id>=quarterOf(listed)&&id<=quarterOf(last)&&(!previous||id<previous))
    previous=id
  }
  manifests.add(raw)
  return raw
}

export function readQuarter(manifest,raw){
  check(manifests.has(manifest))
  header(raw,manifest.symbol,['quarter','days'])
  check(raw.asOf===manifest.asOf&&manifest.quarters.includes(raw.quarter)&&
    Array.isArray(raw.days)&&raw.days.length>0&&raw.days.length<=92)
  let previous=''
  for(const entry of raw.days){
    check(Array.isArray(entry)&&entry.length===2)
    const [day,bars]=entry
    tradingDay(day,previous)
    check(day>=listingStart(manifest.symbol,'5Min')&&quarterOf(day)===raw.quarter)
    previous=day
    const length=duration(day)
    check(Array.isArray(bars)&&bars.length>0&&bars.length<=length/5)
    let prior=-1,volume=0
    for(const row of bars){
      bar(row)
      const offset=row[0]
      check(Number.isInteger(offset)&&offset>prior&&offset%5===0&&offset<length)
      // Smaller buckets are nested inside the two regular four-hour buckets.
      if(prior<240&&offset>=240)volume=0
      volume+=row[5]
      check(Number.isSafeInteger(volume))
      prior=offset
    }
  }
  parent.set(raw,manifest)
  return raw
}

function intraday(rows,day,bars,mode){
  const openTime=midnight(day)+570*minute,length=duration(day),span=spans[mode]
  const at=offset=>stamp(openTime+offset*minute)
  // Keep the exchange anchor even if the first slot is absent. Never create
  // a candle for an entirely missing bucket or carry a price across a gap.
  for(let i=0;i<bars.length;){
    const start=Math.floor(bars[i][0]/span)*span,end=Math.min(start+span,length)
    const first=i,expected=(end-start)/5
    let high=-Infinity,low=Infinity,volume=0
    while(i<bars.length&&bars[i][0]<end){
      const b=bars[i++]
      high=Math.max(high,b[2])
      low=Math.min(low,b[3])
      volume+=b[5]
    }
    const a=bars[first],b=bars[i-1],count=i-first
    const time=at(start),endTime=at(end)
    rows.push({time,endTime,nominalEndTime:end===start+span?endTime:at(start+span),
      tradingDate:day,open:a[1],high,low,close:b[4],volume,
      origin:'regular_aggregation',timeframe:mode,firstSourceTime:a[0]===start?time:at(a[0]),
      lastSourceTime:b[0]===start?time:at(b[0]),shortSessionTail:end<start+span,
      intervalEnded:true,inProgress:false,coverageLag:false,slotsMissing:count<expected,
      unusableCloseFraction:false,sourceRowsReconciled:false,baseSlotsExpected:expected,
      baseSlotsElapsed:expected,baseSlotsObserved:count,averageEligible:false})
  }
}

export function archiveRows(manifest,quarters,mode,before,blocked=new Set()){
  check(manifests.has(manifest)&&Array.isArray(quarters)&&quarters.length<=manifest.quarters.length&&
    typeof mode==='string'&&(mode==='1Day'||Object.hasOwn(spans,mode))&&typeof before==='string'&&
    utcKey(before+'T00:00:00Z')&&blocked instanceof Set)
  const seen=new Set()
  for(const part of quarters){
    check(parent.get(part)===manifest&&!seen.has(part.quarter))
    seen.add(part.quarter)
  }
  const rows=[]
  if(mode==='1Day'){
    for(const [day,open,high,low,close,volume] of manifest.daily){
      if(day>=before)break
      if(blocked.has(day))continue
      const time=stamp(midnight(day))
      rows.push({time,open,high,low,close,volume,origin:'provider_bar',timeframe:mode,
        sourceStamp:time,providerObservation:'observed_after_ny_day',averageEligible:false,
        tradingDate:day,intervalEnded:true})
    }
    return rows
  }
  for(const part of quarters.slice().sort((a,b)=>a.quarter<b.quarter?-1:1)){
    for(const [day,bars] of part.days){
      if(day>=before)return rows
      if(!blocked.has(day))intraday(rows,day,bars,mode)
    }
  }
  return rows
}

// Public history consists of four independent, optional IEX snapshots.
// Calendar labels below are New York dates. Never infer a local midnight by
// adding a fixed 24 hours to an exchange timestamp across a DST change.
import {regularBreaks} from '../watchPeriodPresentation.js'
import {buildWatchTimeframe} from '../watchTimeframeModel.js'
import {utcKey} from '../watchHistoryControl.js'
import {completeOHLC} from '../watchChartModel.js'
import {nextListedDay} from './usTradingDates.js'
import {listedUS} from './publicIexModel.js'

const frames={'1W':'5Min','1Y':'1Day','5Y':'1Week',ALL:'1Month'}
const daysBack={'1W':6,'1Y':366,'5Y':1827}
const minutes={'5Min':5,'15Min':15,'1Hour':60,'4Hour':240}
const daily={'1M':31,'3M':93,'6M':186,YTD:0,'1Y':366}
const years={'1Y':1,'3Y':3,'5Y':5}
const calendar=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',
  day:'2-digit',hour:'2-digit',hourCycle:'h23'})
const hourNY=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'})
const fields=['symbol','range','source','feed','adjustment','timeframe','sessionFilter','requestedStart',
  'requestedEnd','tradingDate','bars','coverageStatus','refreshError','fetchedThrough','asOf','isCached',
  'isPartial','historyIntegrityPending','historyIntegrityAt','historyAffectedTradingDates',
  'historyPendingTradingDates','sparse','postCloseReconciled']
const projections=new WeakMap()
const check=ok=>{if(!ok)throw Error('Invalid public IEX history')}
function shape(row,keys){
  check(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===keys.length&&
    keys.every(key=>Object.hasOwn(row,key)))
}
function ny(t,midnight=false){
  if(midnight){
    // New York midnight is 04:00 or 05:00 UTC on the same calendar date.
    // Validate the actual offset before using the ISO date label.
    const at=utcKey(t)
    check(at?.endsWith(':00:00.000000Z')&&hourNY.format(Date.parse(at))==='00')
    return at.slice(0,10)
  }
  const parts=Object.fromEntries(calendar.formatToParts(Date.parse(t)).map(p=>[p.type,p.value]))
  return [parts.year,parts.month,parts.day].join('-')
}
const moveDay=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10)
const weekday=d=>new Date(d).getUTCDay()
const moveMonth=(d,n)=>{
  const t=new Date(d.slice(0,7)+'-01')
  t.setUTCMonth(t.getUTCMonth()+n)
  return t.toISOString().slice(0,10)
}
const nextDate=(day,mode)=>mode==='1Month'?moveMonth(day,1):moveDay(day,mode==='1Week'?7:1)
const bucket=(day,mode)=>mode==='1Month'?day.slice(0,7)+'-01':
  mode==='1Week'?moveDay(day,-((weekday(day)+6)%7)):day

// The provider also returns unrelated securities that once used these
// tickers. A native IPO week/month is labelled by its opening date.
const firstTrade={SPCX:'2026-06-12',RAM:'2026-06-24'}
export function listingStart(symbol,mode){
  return Object.hasOwn(firstTrade,symbol)?bucket(firstTrade[symbol],mode):''
}

// The two validated IEX sources share the same five-minute exchange offsets.
// The rolling window may end during a larger bucket. Only its finished
// buckets can enter the public series, including the short closing bucket.
export function appendRegularDay(rows,day,bars,mode,openTime,length,through=Infinity){
  const span=minutes[mode],minute=60000
  const stamp=ms=>new Date(ms).toISOString().replace('.000Z','.000000Z')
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
    if(!Number.isSafeInteger(volume))return false
    if(openTime+end*minute>through)continue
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
  return true
}

function regularPeriods(base){
  const periods={'5Min':base}
  const through=Math.min(...[base.asOf,base.fetchedThrough,base.requestedEnd].map(t=>Date.parse(t)))
  const days=new Map(base.sessions.map(session=>{
    const open=Date.parse(session.opensAt),length=(Date.parse(session.closesAt)-open)/60000
    return [session.tradingDate,{open,length,bars:[]}]
  }))
  for(const row of base.rows){
    const day=days.get(row.tradingDate)
    day.bars.push([(Date.parse(row.time)-day.open)/60000,row.open,row.high,row.low,row.close,row.volume])
  }
  for(const mode of ['15Min','1Hour','4Hour']){
    const rows=[]
    for(const [day,{bars,open,length}] of days){
      if(!appendRegularDay(rows,day,bars,mode,open,length,through)){
        // Match the source model: an unsafe volume invalidates this entire interval.
        rows.length=0
        break
      }
    }
    periods[mode]={asOf:base.asOf,rows}
  }
  return periods
}

function project(symbol,range,h,generated){
  const regular=range==='1W',mode=frames[range]
  shape(h,fields.concat(regular?['regularCalendar','regularBarEvidence']:range==='1Y'?['dailyObservedAfterNyDay']:[]))
  const asOf=utcKey(h.asOf),through=utcKey(h.fetchedThrough)
  const start=utcKey(h.requestedStart),end=utcKey(h.requestedEnd)
  check(h.symbol===symbol&&h.range===range&&h.timeframe===mode&&start&&end&&end<=generated&&
    asOf&&asOf<=generated&&through&&through<=end&&Array.isArray(h.bars)&&h.bars.length>0&&h.bars.length<=720&&
    h.refreshError===null&&h.isCached===(h.coverageStatus==='cached')&&typeof h.sparse==='boolean'&&
    typeof h.postCloseReconciled==='boolean'&&Array.isArray(h.historyAffectedTradingDates)&&
    h.historyAffectedTradingDates.length<=720)
  const first=ny(start,true),last=ny(end)
  check(h.tradingDate===(regular?last:null)&&first===(range==='ALL'?'2016-01-01':moveDay(last,-daysBack[range])))
  check(h.historyAffectedTradingDates.every((d,i,a)=>d>=first&&d<=last&&(!i||a[i-1]<d)))
  if(h.historyIntegrityAt!==null){
    const integrity=utcKey(h.historyIntegrityAt)
    check(integrity&&integrity<=asOf)
  }
  for(const bar of h.bars)shape(bar,['time','open','high','low','close','volume'])
  if(regular){
    shape(h.regularCalendar,['timeZone','sessions'])
    check(Array.isArray(h.regularCalendar.sessions)&&h.regularCalendar.sessions.length<=7)
    for(const day of h.regularCalendar.sessions){
      shape(day,['tradingDate','opensAt','closesAt'])
      const {tradingDate,opensAt,closesAt}=day
      check(weekday(tradingDate)>0&&weekday(tradingDate)<6&&utcKey(opensAt)&&utcKey(closesAt)&&
        hourNY.format(Date.parse(opensAt))==='09'&&
        utcKey(opensAt).endsWith(':30:00.000000Z')&&[210,390].includes((Date.parse(closesAt)-Date.parse(opensAt))/60000))
    }
    const proof=h.regularBarEvidence
    shape(proof,['asOf','verifiedTimes','conflictingTimes'])
    check(Array.isArray(proof.conflictingTimes)&&!proof.conflictingTimes.length&&
      Array.isArray(proof.verifiedTimes)&&proof.verifiedTimes.length===h.bars.length)
  }else if(mode==='1Day')shape(h.dailyObservedAfterNyDay,h.bars.map(b=>b.time))

  // Reuse the private model for UTC ordering, identity, raw OHLCV checks,
  // regular session anchors and the exact per-source verification records.
  const base=buildWatchTimeframe({symbol,range,history:h,option:mode})
  check(base?.status==='available'&&base.rows.length===h.bars.length)
  if(regular)return regularPeriods(base)
  const limit=ny(asOf<through?asOf:through)
  const affected=new Set(h.historyAffectedTradingDates.map(day=>bucket(day,mode)))
  const rows=[]
  for(const row of base.rows){
    const date=ny(row.time,true)
    check(bucket(date,mode)===date)
    if(mode==='1Day')check(row.providerObservation==='observed_after_ny_day')
    // Native weekly/monthly timestamps identify their opening date. The
    // latest provider row can still belong to the week/month in progress.
    if(nextDate(date,mode)>limit||affected.has(date))continue
    rows.push({...row,tradingDate:date,intervalEnded:true})
  }
  return {[mode]:{...base,rows}}
}

export function readLongHistory(symbol,payload){
  const optional=['withdrawnAt','affectedAt'].filter(k=>Object.hasOwn(payload??{},k))
  shape(payload,['version','symbol','generatedAt','windows',...optional])
  const generated=utcKey(payload.generatedAt)
  check(listedUS(symbol)&&payload.symbol===symbol&&payload.version===1&&generated)
  shape(payload.windows,Object.keys(frames))
  if(optional.includes('withdrawnAt')){
    shape(payload.withdrawnAt,Object.keys(frames).filter(k=>payload.windows[k]===null))
    for(const t of Object.values(payload.withdrawnAt))check(utcKey(t)&&utcKey(t)<=generated)
  }
  const affected=[]
  if(optional.includes('affectedAt')){
    const notices=payload.affectedAt
    check(notices&&typeof notices==='object'&&!Array.isArray(notices))
    const keys=Object.keys(notices)
    check(keys.length>0&&keys.length<=720)
    for(const day of keys){
      const stamp=notices[day]
      check(/^(?!0000)\d{4}-\d\d-\d\d$/.test(day)&&utcKey(day+'T00:00:00Z')&&
        typeof stamp==='string'&&utcKey(stamp)===stamp&&stamp<=generated)
      affected.push(day)
    }
  }
  const result={}
  for(const range of Object.keys(frames)){
    const h=payload.windows[range]
    if(h===null)continue
    result[range]=project(symbol,range,h,generated)
    if(affected.length){
      const first=ny(h.requestedStart),last=ny(h.requestedEnd)
      const overlap=affected.filter(day=>day>=first&&day<=last)
      check(overlap.every(day=>h.historyAffectedTradingDates.includes(day)))
      const denied=new Set(overlap.map(day=>bucket(day,h.timeframe)))
      check(!denied.size||h.bars.every(bar=>!denied.has(ny(bar.time))))
    }
  }
  projections.set(payload,result)
  return payload
}

// A correction on any of the four feeds also affects the corresponding
// native day, week or month in a retained window. Trim its evidence in lockstep.
export function maskHistoryDates(h,dates){
  if(!h||!dates.length)return h
  const first=ny(h.requestedStart),last=ny(h.requestedEnd)
  const affected=[...new Set([...h.historyAffectedTradingDates,...dates.filter(d=>d>=first&&d<=last)])].sort()
  if(affected.length===h.historyAffectedTradingDates.length)return h
  const deny=new Set(affected.map(day=>bucket(day,h.timeframe)))
  const bars=h.bars.filter(b=>!deny.has(ny(b.time)))
  if(!bars.length)return null
  const result={...h,historyAffectedTradingDates:affected,bars,sparse:h.sparse||bars.length<h.bars.length}
  if(h.regularBarEvidence)result.regularBarEvidence={...h.regularBarEvidence,verifiedTimes:bars.map(b=>b.time)}
  if(h.dailyObservedAfterNyDay)result.dailyObservedAfterNyDay=Object.fromEntries(
    bars.map(b=>[b.time,h.dailyObservedAfterNyDay[b.time]]))
  return result
}

function source(mode,range){
  if(Object.hasOwn(minutes,mode)&&range==='1W')return '1W'
  if(mode==='1Day'&&Object.hasOwn(daily,range))return '1Y'
  if(mode==='1Week'&&Object.hasOwn(years,range))return '5Y'
  if(mode==='1Month'&&(range==='ALL'||Object.hasOwn(years,range)))return 'ALL'
  return null
}
function cutoff(mode,range,day){
  if(range==='ALL')return ''
  if(mode==='1Month')return moveMonth(day,-12*years[range])
  if(mode==='1Week')return moveDay(day,-Math.ceil(years[range]*365.25))
  return range==='YTD'?day.slice(0,4)+'-01-01':moveDay(day,-daily[range])
}
function contiguous(a,b){
  if(a.timeframe!==b.timeframe)return false
  if(Object.hasOwn(minutes,b.timeframe))return a.tradingDate===b.tradingDate&&a.endTime===b.time
  // Only bridge a holiday when the exchange calendar confirms the closure.
  if(b.timeframe==='1Day'&&nextListedDay(a.tradingDate,b.tradingDate))return true
  if(b.timeframe==='1Day'&&weekday(a.tradingDate)===5)return moveDay(a.tradingDate,3)===b.tradingDate
  return nextDate(a.tradingDate,b.timeframe)===b.tradingDate
}

export function longSeries(payload,mode,range){
  const key=source(mode,range)
  const empty={rows:[],asOf:null,affectedDates:[],breaks:null}
  if(!key||!payload?.windows?.[key])return empty
  if(!projections.has(payload))readLongHistory(payload.symbol,payload)
  const result=projections.get(payload)[key]?.[mode]
  if(!result)return empty
  const common={asOf:result.asOf,affectedDates:payload.windows[key].historyAffectedTradingDates}
  const listed=listingStart(payload.symbol,mode)
  if(key==='1W'){
    const rows=result.rows.filter(b=>b.tradingDate>=listed&&b.intervalEnded&&!b.inProgress&&!b.coverageLag)
    return {...common,rows,breaks:regularBreaks(rows,result.withheldBuckets)}
  }
  const first=cutoff(mode,range,ny(result.asOf))
  const rows=result.rows.filter(b=>b.tradingDate>=first&&b.tradingDate>=listed),breaks=new Set()
  for(let i=1;i<rows.length;i++)if(!contiguous(rows[i-1],rows[i]))breaks.add(Date.parse(rows[i].time))
  return {...common,rows,breaks}
}

function eligible(b){
  if(!b?.intervalEnded||!b.tradingDate||!utcKey(b.time)||b.provisional||b.formingTrade||b.inProgress||
     b.shortSessionTail||b.coverageLag||b.slotsMissing||!completeOHLC(b)||
     !Number.isSafeInteger(b.volume)||b.volume<0)return false
  if(Object.hasOwn(minutes,b.timeframe)){
    const slots=minutes[b.timeframe]/5
    return b.origin==='regular_aggregation'&&b.baseSlotsExpected===slots&&b.baseSlotsObserved===slots&&
      b.baseSlotsElapsed===slots&&Date.parse(b.endTime)-Date.parse(b.time)===slots*300000
  }
  return b.origin==='provider_bar'&&(b.timeframe==='1Day'?b.providerObservation==='observed_after_ny_day':
    b.timeframe==='1Week'||b.timeframe==='1Month')
}

export function longMeans(rows,n,measure='close'){
  const segments=[]
  if(!Array.isArray(rows)||!(measure==='close'?[5,10,20]:measure==='volume'?[5,10]:[]).includes(n))return {n,segments}
  let last=null,samples=[],line=[]
  function reset(){
    if(line.length)segments.push(line)
    last=null;samples=[];line=[]
  }
  for(const row of rows){
    if(!eligible(row)){reset();continue}
    if(last&&!contiguous(last,row))reset()
    last=row
    samples.push(row[measure])
    if(samples.length>n)samples.shift()
    if(samples.length===n){
      const sum=samples.reduce((a,b)=>a+b,0)
      if(!Number.isFinite(sum)||measure==='volume'&&!Number.isSafeInteger(sum)){reset();continue}
      line.push({time:Date.parse(row.time),value:sum/n})
    }
  }
  reset()
  return {n,segments}
}

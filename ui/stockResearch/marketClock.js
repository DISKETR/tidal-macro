import {tradingCalendar} from './usTradingDates.js'

const nyClock=new Intl.DateTimeFormat('en-US',{
  timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',
  hourCycle:'h23',hour:'2-digit',minute:'2-digit'
})
const validDate=day=>{
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return false
  const t=Date.parse(day+'T00:00:00Z')
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===day
}

function indexCalendar(calendar){
  if(!validDate(calendar?.from)||!validDate(calendar.to)||calendar.from>calendar.to||
     !Array.isArray(calendar.dates)||!Array.isArray(calendar.short))return null
  const {from,to}=calendar,dates=new Set(calendar.dates),short=new Set(calendar.short)
  for(const date of dates){
    if(!validDate(date)||date<from||date>to)return null
    const weekday=new Date(date+'T00:00:00Z').getUTCDay()
    if(weekday===0||weekday===6)return null
  }
  for(const date of short)if(!dates.has(date))return null
  return {from,to,dates,short}
}
const published=indexCalendar(tradingCalendar)

/** The live exchange clock is independent of the last delayed trade or chart. */
export function marketPhase(now=Date.now(),calendar=tradingCalendar){
  const schedule=calendar===tradingCalendar?published:indexCalendar(calendar)
  const ms=now instanceof Date?now.getTime():now
  if(!schedule||!Number.isFinite(ms)||!Number.isFinite(new Date(ms).getTime()))return 'unknown'
  const p=Object.fromEntries(nyClock.formatToParts(ms).map(({type,value})=>[type,value]))
  const minute=Number(p.hour)*60+Number(p.minute)
  let day=p.year+'-'+p.month+'-'+p.day
  if(!validDate(day))return 'unknown'
  // Advance the calendar label at 20:00 ET, never the instant by 24 hours.
  // Only the next civil day's listing can establish an overnight session.
  if(minute>=20*60)day=new Date(Date.parse(day+'T00:00:00Z')+86_400_000).toISOString().slice(0,10)
  if(day<schedule.from||day>schedule.to)return 'unknown'
  if(!schedule.dates.has(day))return 'closed'
  if(minute>=20*60||minute<4*60)return 'overnight'
  if(minute<9*60+30)return 'pre'
  const short=schedule.short.has(day)
  if(minute<(short?13:16)*60)return 'regular'
  if(minute<(short?17:20)*60)return 'post'
  return 'closed'
}

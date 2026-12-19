// Trading dates from Alpaca /v2/calendar (2025–2028), checked for 2026–2028
// against https://www.nyse.com/markets/hours-calendars. Store exceptions only.
// Dates are exchange-local calendar days, never browser-local timestamps.
const from='2025-01-01',to='2028-12-31'
const closed=new Set([
  '2025-01-01','2025-01-09','2025-01-20','2025-02-17','2025-04-18','2025-05-26',
  '2025-06-19','2025-07-04','2025-09-01','2025-11-27','2025-12-25',
  '2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19',
  '2026-07-03','2026-09-07','2026-11-26','2026-12-25',
  '2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18',
  '2027-07-05','2027-09-06','2027-11-25','2027-12-24',
  '2028-01-17','2028-02-21','2028-04-14','2028-05-29','2028-06-19',
  '2028-07-04','2028-09-04','2028-11-23','2028-12-25'
])
const short=['2025-07-03','2025-11-28','2025-12-24','2026-11-27','2026-12-24',
  '2027-11-26','2028-07-03','2028-11-24']
const dates=[]
for(let t=Date.parse(from),end=Date.parse(to);t<=end;t+=86400000){
  const date=new Date(t),day=date.toISOString().slice(0,10)
  if(date.getUTCDay()%6!==0&&!closed.has(day))dates.push(day)
}
export const tradingCalendar={from,to,dates,short}

// A scheduled closure should not break the moving average. Actual missing
// observations must still break it, including a missing early-close day.
const successor=new Map(dates.slice(1).map((d,i)=>[dates[i],d]))
export function nextListedDay(previous,next){
  return successor.get(previous)===next&&next!=null
}

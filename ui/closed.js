import {day,newYork,closeMinutes,marketCloseMinutes,weekday,previousWeekday,utcDate,validDay} from './freshness.js'
import {stocks} from './market.js'

const instruments = {btc:'BTC-USD', eth:'ETH-USD', vix:'^VIX', nasdaq:'^IXIC', spx:'^GSPC', ...stocks}
export function stockDay(time) {
  const {date,minutes}=newYork(time)
  return minutes>=marketCloseMinutes('nasdaq',date) && weekday(date) ? date : previousWeekday(date)
}

export const stamp = value => typeof value==='string' && validDay(value.slice(0,10)) &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN

// The last row can still be live. An old intraday quote does not become a
// close by waiting. Bound the input by its own timestamps, never by the
// existence, price or quality of a subsequent row.
export function dailyPrices(key, series, end, now=end) {
  const symbol=instruments[key]
  const crypto=key==='btc'||key==='eth'
  const stock=Object.hasOwn(stocks,key)
  const prices=new Map()
  const url='https://finance.yahoo.com/quote/'+encodeURIComponent(symbol)+'/'
  const info={key,symbol,url,prices}
  if (!series) return {...info,issue:'快照未收录'}
  if (series.derived || series.source!=='Yahoo Finance · '+symbol ||
    series.frequency!=='日线' || series.unit!==(crypto||stock?'USD':'点') ||
    series.url!==url || !Array.isArray(series.points)) return {...info,issue:'来源或口径缺失'}
  if (series.cached) return {...info,issue:'快照沿用缓存'}
  const source=stamp(series.asOf), collected=stamp(series.retrievedAt), batch=stamp(series.snapshotAt)
  const limit=Math.min(end,now,source,collected,batch)
  if (!Number.isFinite(limit)) return {...info,issue:'时点未核实'}
  let last=utcDate(limit-day)
  if (!crypto) {
    const {date,minutes}=newYork(limit)
    const marketKey=stock ? 'nasdaq' : key
    // An independently bounded cutoff is not proof of ordered timestamps.
    // Allow the shorter session only after verifying the envelope against
    // the actual viewing clock, not a past match date. Otherwise keep the
    // pre-existing regular close and earlier dated observations.
    const ordered=source<=collected && collected<=batch && batch<=now
    const threshold=ordered ? marketCloseMinutes(marketKey,date) : closeMinutes[marketKey]
    last=minutes>=threshold && (!stock || weekday(date)) ? date : previousWeekday(date)
  }
  const seen=new Set()
  for (const row of series.points) {
    if (!Array.isArray(row)) continue
    const [date,value]=row
    if (typeof date!=='string' || !validDay(date) || date>last || (!crypto && !weekday(date))) continue
    // SNDK also has earlier when-issued quotes. Use regular trading only.
    if (key==='sndk' && date<'2025-02-24') continue
    const t=Date.parse(date)
    if (seen.has(t) || !Number.isFinite(value) || value<=0) prices.delete(t)
    else prices.set(t,value)
    seen.add(t)
  }
  return {...info,last,asOf:series.asOf,retrieved:series.retrievedAt}
}

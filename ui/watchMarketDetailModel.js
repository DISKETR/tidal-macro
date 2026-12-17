import {num} from './watchlist.js'
import {completeOHLC} from './watchChartModel.js'

const date=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/New_York'})
const nyStamp=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone:'America/New_York'})
export const isDay=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(Date.parse(d)).toISOString().slice(0,10)===d
const positive=n=>num(n)&&n>0
export function marketDetail(id,q){
  if(q?.symbol!==id||q.isMock===true||q.source!=='alpaca'||q.feed!=='iex'||q.currency!=='USD')
    return {price:null,change:null,percent:null,status:q?.invalidateQuote?'原成交已撤销，等待核验':'未取得可核实的 IEX 成交'}
  if(q.invalidateQuote)return {price:null,change:null,percent:null,status:'原成交已撤销，等待核验'}
  const observed=Date.parse(q.eventTime),day=isDay(q.tradingDate)&&Number.isFinite(observed)&&date.format(observed)===q.tradingDate?q.tradingDate:null
  const price=day&&positive(q.price)?q.price:null,base=day&&isDay(q.baselineDate)&&q.baselineDate<day&&positive(q.previousClose)?q.previousClose:null
  const change=price!==null&&base!==null?price-base:null
  const hasPrice=price!==null
  const volume=day&&num(q.volume)&&q.volume>=0?q.volume:null
  return {price,change,percent:change!==null&&num(change/base*100)?change/base*100:null,day,baseline:base,baselineDay:base!==null?q.baselineDate:null,volume,
    open:day&&positive(q.open)?q.open:null,high:day&&positive(q.high)?q.high:null,low:day&&positive(q.low)?q.low:null,
    observed:hasPrice?q.eventTime:null,status:!hasPrice?'未取得可核实的 IEX 成交':q.unavailable?'刷新失败，显示最后已知成交':q.isCached?'缓存成交':q.isStale?'较早成交':null}
}
export const marketStamp=t=>Number.isFinite(Date.parse(t))?nyStamp.format(Date.parse(t))+' 美东':'时间暂缺'
export const chartAmount=n=>num(n)?n.toLocaleString('en-US',{maximumFractionDigits:20}):'—'
export const chartMoment=t=>Number.isFinite(Date.parse(t))?Date.parse(t):null
export function chartDatum(b){
  if(!b)return null
  const candle=completeOHLC(b)&&!b.provisional
  return {time:b.time,open:candle?b.open:null,high:candle?b.high:null,low:candle?b.low:null,close:positive(b.close)?b.close:null,
    volume:!b.provisional&&num(b.volume)&&b.volume>=0?b.volume:null,provisional:b.provisional===true,complete:candle}
}
// Evidence mints selection only by actual timestamp. A missing or withdrawn bar
// must not silently shift the cursor to a different minute.
export function findChartMoment(bars,t){
  if(t==null)return null
  return bars.find(b=>chartMoment(b.time)===t)||null
}
export function chartReadout(rows,saved,preview=null,withdrawn=false){
  const wanted=preview??saved,selected=withdrawn&&preview==null?null:findChartMoment(rows,wanted)
  return {wanted,selected,missing:wanted!=null&&!selected}
}
export function chartIndexAt(times,target){
  let lo=0,hi=times.length-1
  if(hi<0||!Number.isFinite(target))return -1
  while(lo<hi){const m=(lo+hi)>>1;if(times[m]<target)lo=m+1;else hi=m}
  return lo>0&&Math.abs(times[lo-1]-target)<=Math.abs(times[lo]-target)?lo-1:lo
}

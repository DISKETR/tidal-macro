import {newYork,validDay} from './freshness.js'
import {cachedAt} from './market.js'
import {compareReportClocks,reportSourceClock,workflowReportMicros} from './reportClock.js'
import {tradingCalendar} from './stockResearch/usTradingDates.js'

const stocks=[
  ['NVDA','英伟达'],['AMD','超威半导体 AMD'],['TSM','台积电 ADS TSM'],['MU','美光科技 MU']
]
const {dates,short}=tradingCalendar
const closeMinute=date=>short.includes(date)?780:960
export const peerWindows=[1,3,5,20]

// One publication and one vendor across all rows. The chart supplies only
// the requested date, never a price or a substitute trading calendar.
function readPrices(s,symbol,name,batch,now){
  if(!s||s.name!==name||s.frequency!=='日线'||s.unit!=='USD'||s.source!=='Yahoo Finance · '+symbol||
    s.url!=='https://finance.yahoo.com/quote/'+symbol+'/'||s.derived||s.cached||
    !Array.isArray(s.points)||!s.points.length||s.points.length>10000||
    (s.failedYears!==undefined&&(!Array.isArray(s.failedYears)||!s.failedYears.every(y=>typeof y==='string'&&/^\d{4}$/.test(y))))||
    ![s.asOf,s.retrievedAt,s.snapshotAt].every(x=>workflowReportMicros(x)!==undefined)||
    compareReportClocks(s.snapshotAt,batch)!==0||compareReportClocks(s.asOf,s.retrievedAt)>0||
    compareReportClocks(s.retrievedAt,batch)>0||compareReportClocks(batch,now)>0)return null
  const tail=s.points.at(-1)?.[0],quote=newYork(reportSourceClock(s.asOf).millis)
  if(quote.date!==tail||!dates.includes(tail))return null
  const prices=new Map()
  let previous=''
  for(const point of s.points){
    if(!Array.isArray(point)||point.length!==2||!validDay(point[0])||point[0]<=previous)return null
    const [date,value]=point
    previous=date
    if(date===tail&&quote.minutes<closeMinute(date))continue
    if(Number.isFinite(value)&&value>0&&value<=1e9&&!cachedAt(s,date))prices.set(date,value)
  }
  return prices
}

function performance(prices,end,days){
  if(end<days||!prices)return null
  const start=prices.get(dates[end-days])
  let prior=start
  for(let i=end-days+1;i<=end;i++){
    const next=prices.get(dates[i])
    if(!prior||!next||next/prior>=1.5||prior/next>=1.5)return null
    prior=next
  }
  return (prior-start)/start*100
}

export function nvdaPeers(m,date,days,now=Date.now()){
  if(!peerWindows.includes(days)||!Number.isSafeInteger(now)||now<0||now>=Date.UTC(10000,0,1))return null
  const local=newYork(now)
  const latest=dates.findLast(d=>d<local.date||d===local.date&&local.minutes>=closeMinute(d))
  if(!latest||local.date>tradingCalendar.to)return null
  const batch=m?.nvda?.snapshotAt,clock=new Date(now).toISOString()
  const series=stocks.map(([symbol,name])=>readPrices(m?.[symbol.toLowerCase()],symbol,name,batch,clock))
  // Only a wholly absent research series permits a separately labelled snapshot.
  const end=date===undefined?dates.findLastIndex(d=>d<=latest&&series[0]?.has(d)):dates.indexOf(date)
  if(end<0||dates[end]>latest)return null
  const base=performance(series[0],end,days)
  const rows=stocks.map(([symbol,name],i)=>{
    const prices=series[i],close=prices?.get(dates[end])??null
    const change=performance(prices,end,days)
    const spread=change===null||base===null?null:change-base
    const issue=!prices?'来源或批次待核实':close===null?'当日收盘缺失':change===null?'区间缺档或价格异常':''
    return {symbol,name:name.replace(' '+symbol,''),close,change,spread,issue}
  })
  return {date:dates[end],from:dates[end-days],historical:dates[end]<latest,rows}
}

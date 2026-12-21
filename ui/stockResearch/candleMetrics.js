import {chartDatum} from '../watchMarketDetailModel.js'

const ny=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',year:'numeric',month:'2-digit',
  day:'2-digit',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const money=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:20})
const shares=new Intl.NumberFormat('en-US')
const missing='—'
const price=n=>Number.isFinite(n)?money.format(n):missing
const sign=n=>n>0?'+':n<0?'-':''
const places=n=>{
  const [base,power='0']=String(n).split('e')
  return Math.max(0,(base.split('.')[1]?.length||0)-Number(power))
}
// Keep source precision when subtracting prices such as 137.50 and 136.34.
const difference=(a,b)=>Number((a-b).toFixed(Math.min(20,Math.max(places(a),places(b)))))
function percent(n,signed=false){
  if(!Number.isFinite(n))return missing
  const v=Math.abs(n)
  const text=v>0&&v<.005?v.toPrecision(2):v.toFixed(2)
  return (signed?sign(n):'')+text+'%'
}
function eastern(time,dateBucket){
  const ms=Date.parse(time)
  if(!Number.isFinite(ms))return missing
  const p=Object.fromEntries(ny.formatToParts(ms).map(({type,value})=>[type,value]))
  const day=p.year+'-'+p.month+'-'+p.day
  return dateBucket?day:day+' '+p.hour+':'+p.minute+(p.second==='00'?'':':'+p.second)
}

export function candleMetrics(row,dateBucket){
  const b=chartDatum(row)
  const gap=row.slotsMissing||row.coverageLag||row.unusableCloseFraction
  const forming=row.inProgress||row.intervalEnded===false||row.formingTrade
  const valid=b.complete&&!gap&&!forming
  const change=valid?difference(b.close,b.open):null
  const status=b.provisional?'临时成交':!b.complete?'开高低收不完整':
    [forming?'进行中':'',gap?(row.sourceSessions?'部分分钟无记录':'有缺口'):''].filter(Boolean).join(' · ')||(row.shortSessionTail?'短尾段':'')
  return {
    time:dateBucket&&row.session==='all'?row.tradingDate:eastern(row.time,dateBucket),status,
    open:price(b.open),high:price(b.high),low:price(b.low),close:price(b.close),
    change:valid?sign(change)+price(Math.abs(change)):missing,
    percent:valid?percent(change/b.open*100,true):missing,
    amplitude:valid?percent(difference(b.high,b.low)/b.open*100):missing,
    tone:change>0?'up':change<0?'down':'flat',
    volume:Number.isSafeInteger(b.volume)?shares.format(b.volume)+' 股':missing,
    // The public IEX, SIP and BOATS bar contracts contain no executed notional.
    amount:missing
  }
}

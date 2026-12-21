import {STOCK_CODES} from '../stockDirectory.js'
import {marketPhase} from './marketClock.js'
import {nextListedDay} from './usTradingDates.js'

const symbols=STOCK_CODES.filter(s=>s!=='000660.KS')
const layout=['generatedAt','tradeDate','previousDate','nightStart','preStart','through']
const fields=['symbol',...layout,'previousClose','overnight','previousPost']
const trade=['time','price','volume']
const summary=[...trade,'open','high','low']
const minute=60000
const check=ok=>{if(!ok)throw Error('Invalid overnight directory')}
const positive=n=>Number.isFinite(n)&&n>0
function shape(row,keys){
  check(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===keys.length&&
    keys.every(k=>Object.hasOwn(row,k)))
}
function stamp(time,whole=true){
  const ms=typeof time==='string'?Date.parse(time):NaN
  check(Number.isFinite(ms)&&new Date(ms).toISOString()===time&&(!whole||ms%minute===0))
  return ms
}
function checkTrade(row,keys){
  shape(row,keys)
  check(positive(row.price)&&Number.isSafeInteger(row.volume)&&row.volume>0)
  return stamp(row.time)
}

// 20:00 ET on the prior evening is 00:00 or 01:00 UTC on the trade date.
// Check both session boundaries against the exchange calendar, including DST.
export function nightDay(now){
  return marketPhase(now)==='overnight'?new Date(now).toISOString().slice(0,10):null
}
export function readNight(packet,now=Date.now()){
  shape(packet,['version','source','feed','timeframe','rows'])
  check(packet.version===1&&packet.source==='alpaca'&&packet.feed==='boats'&&packet.timeframe==='1Min')
  const {rows}=packet
  shape(rows,symbols)
  const first=rows[symbols[0]]
  shape(first,fields)
  const {generatedAt,tradeDate,previousDate}=first
  const generated=stamp(generatedAt,false),start=stamp(first.nightStart),end=stamp(first.preStart)
  const through=stamp(first.through)
  check(tradeDate===nightDay(now)&&nextListedDay(previousDate,tradeDate)&&generated<=now&&
    generated>=start&&now<end&&nightDay(start)===tradeDate&&end-start===480*minute&&
    marketPhase(end)==='pre'&&through===Math.max(start,Math.floor(generated/minute-16)*minute))
  for(const symbol of symbols){
    const row=rows[symbol]
    shape(row,fields)
    check(row.symbol===symbol&&layout.every(k=>row[k]===first[k])&&
      (row.previousClose===null||positive(row.previousClose)))
    const {overnight:n,previousPost:p}=row
    if(n!==null){
      const t=checkTrade(n,summary)
      check(t>=start&&t+minute<=through&&[n.open,n.high,n.low].every(positive)&&
        n.low<=Math.min(n.open,n.price)&&n.high>=Math.max(n.open,n.price))
    }
    if(p!==null){
      const t=checkTrade(p,trade)
      check(marketPhase(t)==='post'&&new Date(t-5*3600000).toISOString().slice(0,10)===previousDate)
    }
  }
  return {rows,tradeDate,generatedAt}
}

const key='tidal.stock.night.v1'
let accepted,latest
export async function acceptNight(packet,now=Date.now()){
  const result=readNight(packet,now)
  // Remember only the publication clock and content digest, including nulls.
  const canonical=JSON.stringify(result.rows,[...symbols,...fields,...summary])
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical))
  const digest=Array.from(new Uint8Array(bytes)).join('.')
  let saved
  try{saved=JSON.parse(sessionStorage.getItem(key))}catch{}
  for(const prior of [saved,accepted]){
    if(prior)check(result.generatedAt>prior.generatedAt||
      result.generatedAt===prior.generatedAt&&digest===prior.digest)
  }
  accepted={generatedAt:result.generatedAt,digest}
  try{sessionStorage.setItem(key,JSON.stringify(accepted))}catch{}
  latest=result
  return result
}

export function nightSnapshot(now){
  const day=nightDay(now)
  return {overnight:!!day,night:day&&latest?.tradeDate===day?latest:null}
}
export function clearNight(){latest=null}

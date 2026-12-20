import {STOCK_CODES} from '../stockDirectory.js'
import {utcKey} from '../watchHistoryControl.js'
import {marketPhase} from './marketClock.js'
import {nextListedDay,tradingCalendar} from './usTradingDates.js'

const minute=60000
export const postInterval=5*minute
const symbols=STOCK_CODES.filter(s=>s!=='000660.KS')
const names=['symbol','generatedAt','tradeDate','previousDate','close','end','through']
const positive=x=>Number.isFinite(x)&&x>0
const shares=x=>Number.isSafeInteger(x)&&x>0
const shape=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k))
const minuteKey=t=>utcKey(t)?.endsWith(':00.000000Z')
const stamp=t=>typeof t==='string'&&t.length===24&&utcKey(t)?Date.parse(t):NaN
const check=ok=>{if(!ok)throw Error('Invalid post directory')}

function closes(day,ms){
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===day&&
    marketPhase(ms-minute)==='regular'&&marketPhase(ms)==='post'
}
function finalTrade(bar){
  return shape(bar,['time','price','volume'])&&positive(bar.price)&&shares(bar.volume)&&minuteKey(bar.time)
}
export function validIexClose(h,bar){
  const last=h?.points?.at(-1)
  if(!last||!finalTrade(bar)||bar.time!==last[0]||bar.price!==last[1])return false
  const close=Date.parse(bar.time)+minute
  return closes(h.tradingDate,close)&&Date.parse(h.asOf)>=close
}

export function validPostRow(symbol,row,now){
  if(!symbols.includes(symbol)||!shape(row,[...names,'regularClose','post',...(Object.hasOwn(row??{},'previousClose')?['previousClose']:[])])||
     row.symbol!==symbol||!nextListedDay(row.previousDate,row.tradeDate))return false
  if(Object.hasOwn(row,'previousClose')&&row.previousClose!==null&&!positive(row.previousClose))return false
  const {post:p,regularClose:last}=row
  const generated=stamp(row.generatedAt),close=stamp(row.close),end=stamp(row.end),through=stamp(row.through)
  // Before 20:16 ET the watermark can be clamped to the previous civil
  // evening. The night starts at 20:00 ET (17/20 hours before close).
  if(!Number.isFinite(now)||!(generated<=now)||!minuteKey(row.close)||!closes(row.tradeDate,close)||
    end!==close+240*minute)return false
  const early=tradingCalendar.short.includes(row.tradeDate)
  const night=close-(early?17:20)*60*minute
  if(generated<night||through!==Math.max(night,Math.min(end,Math.floor(generated/minute-16)*minute)))return false
  if(last!==null&&(!finalTrade(last)||stamp(last.time)+minute!==close||through<close))return false
  if(p===null)return true
  return shape(p,['time','price','open','high','low','volume'])&&shares(p.volume)&&
    minuteKey(p.time)&&stamp(p.time)>=close&&stamp(p.time)+minute<=through&&
    [p.price,p.open,p.high,p.low].every(positive)&&p.low<=Math.min(p.open,p.price)&&
    p.high>=Math.max(p.open,p.price)
}

export function readPostDirectory(input,now=Date.now()){
  check(shape(input,['version','rows'])&&[1,2].includes(input.version)&&shape(input.rows,symbols))
  for(const symbol of symbols)check(validPostRow(symbol,input.rows[symbol],now)&&
    Object.hasOwn(input.rows[symbol],'previousClose')===(input.version===2))
  return input.rows
}

// The caller has already verified the full single-symbol session file.
// Only positive-volume post minutes contribute to a publishable summary.
export function compactPost(data){
  const row=Object.fromEntries(names.map(k=>[k,data[k]]))
  row.previousClose=data.previousClose
  const last=data.sessions.regular?.at(-1)
  row.regularClose=last?.volume>0&&Date.parse(last.time)+minute===Date.parse(data.close)?
    {time:last.time,price:last.close,volume:last.volume}:null
  const bars=data.sessions.post
  row.post=null
  if(bars?.length&&bars.every(b=>b.volume>0)){
    const end=bars.at(-1)
    row.post={time:end.time,price:end.close,open:bars[0].open,high:Math.max(...bars.map(b=>b.high)),
      low:Math.min(...bars.map(b=>b.low)),volume:bars.reduce((n,b)=>n+b.volume,0)}
  }
  return row
}

// One in-memory projection serves both views. Persist only clocks and
// withdrawal flags, never prices or candle data.
const tabs=new WeakMap()
const storageKey=s=>'tidal.stock.post.v1.'+s
function cache(){
  const tab=globalThis.window??globalThis
  if(!tabs.has(tab))tabs.set(tab,new Map())
  return tabs.get(tab)
}
function mark(symbol){
  const previous=cache().get(symbol)
  if(previous)return previous.clock
  try{
    const saved=JSON.parse(sessionStorage.getItem(storageKey(symbol)))
    if(saved&&Number.isFinite(stamp(saved.generatedAt))&&Number.isFinite(stamp(saved.through)))return saved
  }catch{}
  return null
}
export function behindPost(symbol,data){
  const old=mark(symbol)
  return !!old&&(!data||data.tradeDate<old.tradeDate||data.generatedAt<old.generatedAt||
    data.through<old.through||data.generatedAt===old.generatedAt&&
      (old.empty&&data.sessions?.post?.length>0&&data.sessions.post.every(b=>b.volume>0)||
       old.missingClose&&data.sessions?.regular?.at(-1)?.volume>0&&
       Date.parse(data.sessions.regular.at(-1).time)+minute===Date.parse(data.close)))
}
export function rememberPost(row,now=Date.now()){
  const symbol=row.symbol,old=mark(symbol)
  if(behindPost(symbol,row))return false
  if(old&&row.generatedAt===old.generatedAt){
    if(old.empty&&row.post||old.missingClose&&row.regularClose)return false
    const prior=cache().get(symbol)?.row
    if(prior&&Object.hasOwn(prior,'previousClose')&&prior.previousClose!==row.previousClose)return false
    if(prior&&((row.post&&prior.post&&!same(row.post,prior.post))||
      (row.regularClose&&prior.regularClose&&!same(row.regularClose,prior.regularClose))))return false
  }
  const {tradeDate,generatedAt,through}=row
  const clock={tradeDate,generatedAt,through,empty:!row.post,missingClose:!row.regularClose}
  cache().set(symbol,{row,clock,checked:now})
  try{sessionStorage.setItem(storageKey(symbol),JSON.stringify(clock))}catch{}
  return true
}
function same(a,b){return Object.keys(a).every(k=>a[k]===b[k])}
export function currentPost(symbol,now=Date.now()){
  const saved=cache().get(symbol)
  // A polling deadline starts revalidation. Keep the verified same-day
  // observation on screen until a replacement or a failed read is known.
  return saved&&now>=saved.checked?saved.row:null
}
export function acceptPostDirectory(input,now=Date.now()){
  const rows=readPostDirectory(input,now)
  let state='synced'
  for(const row of Object.values(rows))if(!rememberPost(row,now))state='older'
  return state
}

import {acceptNight,nightSnapshot,clearNight} from './nightDirectory.js'
import {STOCK_CODES} from '../stockDirectory.js'
import {marketPhase} from './marketClock.js'
import {nextListedDay,tradingCalendar} from './usTradingDates.js'
import {utcKey} from '../watchHistoryControl.js'

const symbols=STOCK_CODES.filter(s=>s!=='000660.KS')
const endpoint='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-sessions-v1/'
const metadata={version:1,source:'alpaca',feed:'sip',adjustment:'raw',currency:'USD',timeframe:'1Day'}
const fields=['symbol','tradeDate','previousDate','previousClose','open','high','low','close','volume']
const keys=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(f=>Object.hasOwn(o,f))
const positive=n=>Number.isFinite(n)&&n>0
const check=b=>{if(!b)throw Error('Invalid SIP daily directory')}
const minute=60000
const closes=new Map()

// US cash close is 20/21 UTC (17/18 on shortened days). Ask the market
// calendar for the actual transition, including the DST offset.
function closeTime(day){
  if(!closes.has(day)){
    const hour=tradingCalendar.short.includes(day)?17:20
    const start=Date.parse(day+'T'+hour+':00:00Z')
    closes.set(day,marketPhase(start)==='post'?start:start+60*minute)
  }
  return closes.get(day)
}
export function completedDay(now){
  if(!['closed','overnight','post'].includes(marketPhase(now)))return null
  const date=new Date(now).toISOString().slice(0,10)
  return tradingCalendar.dates.findLast(day=>day<=date&&closeTime(day)<=now)??null
}

export function readDaily(input,now=Date.now()){
  check(keys(input,[...Object.keys(metadata),'generatedAt','rows'])&&keys(input.rows,symbols)&&
    Object.entries(metadata).every(([k,v])=>input[k]===v))
  const stamp=input.generatedAt,ms=Date.parse(stamp)
  check(utcKey(stamp)&&stamp.length===24&&ms<=now)
  const day=completedDay(now)
  const rows={}
  for(const symbol of symbols){
    const r=input.rows[symbol]
    if(r===null)continue
    check(keys(r,fields)&&r.symbol===symbol&&nextListedDay(r.previousDate,r.tradeDate)&&
      ms>=closeTime(r.tradeDate)+16*minute&&(r.previousClose===null||positive(r.previousClose))&&
      Number.isSafeInteger(r.volume)&&r.volume>0&&[r.open,r.high,r.low,r.close].every(positive)&&
      r.low<=Math.min(r.open,r.close)&&r.high>=Math.max(r.open,r.close))
    if(day===r.tradeDate)rows[symbol]={...r,time:new Date(closeTime(day)).toISOString()}
  }
  return {closed:!!day,day,rows,generatedAt:stamp}
}

let latest=null,available=false
export function acceptDaily(input,now=Date.now()){
  const result=readDaily(input,now)
  const clock='tidal.stock.daily.v1'
  let saved
  try{saved=JSON.parse(sessionStorage.getItem(clock))}catch{}
  check(!(result.generatedAt<saved?.stamp||result.generatedAt<latest?.generatedAt))
  const missing=symbols.filter(s=>!result.rows[s])
  if(saved?.stamp===result.generatedAt&&saved.day===result.day)
    check(saved.missing.join()===missing.join())
  if(result.generatedAt===latest?.generatedAt&&latest.day===result.day){
    for(const symbol of symbols)for(const k of fields)
      check(latest.rows[symbol]?.[k]===result.rows[symbol]?.[k])
  }
  latest=result
  available=true
  try{sessionStorage.setItem(clock,JSON.stringify({stamp:result.generatedAt,day:result.day,missing}))}catch{}
  return result
}

function snapshot(){
  const now=Date.now(),day=completedDay(now)
  const daily=available&&day&&latest?.day===day?latest:{closed:!!day,day,rows:{}}
  return {...daily,...nightSnapshot(now),postPhase:marketPhase(now)==='post'}
}
export function useDailyFeed(React,active){
  const [feed,set]=React.useState(snapshot),manual=React.useRef(null)
  const retry=React.useCallback(()=>manual.current?.(),[])
  React.useEffect(()=>{
    if(!active)return
    let timer
    const pending=new Map(),checked=new Map()
    async function load(name,batch,accept,clear){
      if(pending.has(name)||checked.get(name)===batch)return
      checked.set(name,batch)
      const controller=new AbortController()
      pending.set(name,controller)
      const timeout=setTimeout(()=>controller.abort(),15000)
      try{
        const response=await fetch(endpoint+name+'.json?v='+batch,{credentials:'omit',redirect:'error',
          referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal})
        check(response.ok)
        const body=await response.text()
        check(body.length<64000)
        if(pending.get(name)!==controller)return
        await accept(JSON.parse(body))
      }catch{
        if(pending.get(name)===controller)clear()
      }finally{
        clearTimeout(timeout)
        if(pending.get(name)===controller){
          pending.delete(name)
          set(snapshot())
        }
      }
    }
    function refresh(){
      clearTimeout(timer)
      const now=Date.now()
      timer=setTimeout(refresh,minute-now%minute)
      if(document.hidden)return
      const next=snapshot()
      set(next)
      if(!next.closed||location.origin!=='https://disketr.github.io'||!location.pathname.startsWith('/tidal-macro/'))return
      const batch=Math.floor(now/(5*minute))
      load('daily',batch,acceptDaily,()=>{available=false})
      if(next.overnight)load('night',batch,acceptNight,clearNight)
    }
    manual.current=()=>{checked.clear();refresh()}
    refresh()
    document.addEventListener('visibilitychange',refresh)
    return ()=>{
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',refresh)
      manual.current=null
      for(const controller of pending.values())controller.abort()
      pending.clear()
    }
  },[active])
  return React.useMemo(()=>({...feed,retry}),[feed,retry])
}

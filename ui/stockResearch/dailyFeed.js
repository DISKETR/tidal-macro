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

class OlderDaily extends Error {}
let latest=null,available=false,failure=null
export function acceptDaily(input,now=Date.now(),digest){
  const result=readDaily(input,now)
  const clock='tidal.stock.daily.v1'
  let saved
  try{saved=JSON.parse(sessionStorage.getItem(clock))}catch{}
  if(result.generatedAt<saved?.stamp||result.generatedAt<latest?.generatedAt)throw new OlderDaily()
  // A directory for an earlier market day is not an explicit withdrawal.
  if(result.day)check(symbols.every(s=>input.rows[s]===null||result.rows[s]))
  const missing=symbols.filter(s=>!result.rows[s])
  if(saved?.stamp===result.generatedAt&&saved.day===result.day){
    check(saved.missing.join()===missing.join())
    if(saved.digest)check(digest===saved.digest)
  }
  if(result.generatedAt===latest?.generatedAt&&latest.day===result.day){
    for(const symbol of symbols)for(const k of fields)
      check(latest.rows[symbol]?.[k]===result.rows[symbol]?.[k])
  }
  latest=result
  available=true
  failure=null
  try{sessionStorage.setItem(clock,JSON.stringify({stamp:result.generatedAt,day:result.day,missing,digest}))}catch{}
  return result
}

// Persist just a fingerprint to detect conflicting revisions across reloads.
// The same directory can arrive with a different JSON field order.
async function dailyDigest(input){
  const canonical=JSON.stringify(input?.rows,[...symbols,...fields])
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical))
  return Array.from(new Uint8Array(hash)).join('.')
}
function snapshot(busy=false){
  const now=Date.now(),day=completedDay(now)
  const daily=available&&day&&latest?.day===day?latest:{closed:!!day,day,rows:{}}
  const dailyState=!day?'idle':busy?'loading':failure??(daily.generatedAt?'ready':'idle')
  return {...daily,dailyState,...nightSnapshot(now),postPhase:marketPhase(now)==='post'}
}

export function dailyNotice(feed,retained){
  const problem={offline:'SIP 日线同步失败',older:'已拦截较早的 SIP 日线',invalid:'SIP 日线未通过核验'}[feed.dailyState]
  if(!problem)return null
  return problem+(retained?'，保留 '+feed.day+' 已核验的 SIP 收盘价量':'')
}

export function useDailyFeed(React,active){
  const [feed,set]=React.useState(snapshot),manual=React.useRef(null)
  const retry=React.useCallback(()=>manual.current?.(),[])
  React.useEffect(()=>{
    if(!active)return
    let timer
    const pending=new Map(),checked=new Map()
    const publish=()=>set(snapshot(pending.has('daily')))
    function stop(){
      for(const [name,controller] of pending){
        checked.delete(name)
        controller.abort()
      }
      pending.clear()
    }
    async function load(name,batch,version){
      if(pending.has(name)||checked.get(name)===batch)return
      checked.set(name,batch)
      const controller=new AbortController()
      pending.set(name,controller)
      const timeout=setTimeout(()=>controller.abort(),15000)
      const current=()=>pending.get(name)===controller&&!document.hidden
      const activeDay=completedDay(Date.now())
      const url=endpoint+name+'.json'
      const options={credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal}
      let state='offline'
      try{
        // A failing CDN cache key need not affect the canonical file. Allow
        // one anonymous retry under the same deadline, never after a
        // validation error, a withdrawal or an explicit denial.
        let response
        try{response=await fetch(url+'?v='+version,options)}
        catch(error){if(name!=='daily'||controller.signal.aborted)throw error}
        if(!current())return
        if(name==='daily'&&(!response||response.status===408||response.status>=500))
          response=await fetch(url,options)
        if(!current())return
        if(!response.ok){
          if(name==='daily'&&[401,403,404,410,451].includes(response.status)){
            available=false
            state='missing'
          }
          throw Error('http')
        }
        const body=await response.text()
        if(!current())return
        state='invalid'
        check(body.length<64000)
        const input=JSON.parse(body)
        if(name==='daily'){
          const digest=await dailyDigest(input)
          const now=Date.now()
          if(current()&&activeDay===completedDay(now))acceptDaily(input,now,digest)
        }else await acceptNight(input)
      }catch(error){
        if(!current())return
        if(name==='daily'){
          failure=error instanceof OlderDaily?'older':state
          // Recheck a transient failure on the next visible minute.
          if(failure==='offline')checked.delete(name)
        }else clearNight()
      }finally{
        clearTimeout(timeout)
        if(pending.get(name)===controller){
          pending.delete(name)
          publish()
        }
      }
    }
    function refresh(force=false){
      clearTimeout(timer)
      if(document.hidden){stop();return}
      const now=Date.now()
      timer=setTimeout(refresh,minute-now%minute)
      if(force){stop();checked.clear()}
      const next=snapshot()
      if(next.closed&&location.origin==='https://disketr.github.io'&&location.pathname.startsWith('/tidal-macro/')){
        const batch=Math.floor(now/(5*minute))
        load('daily',batch,force?now:batch)
        if(next.overnight)load('night',batch,batch)
      }
      publish()
    }
    const visibility=()=>refresh()
    const reload=()=>refresh(true)
    manual.current=reload
    refresh()
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('online',reload)
    return ()=>{
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('online',reload)
      manual.current=null
      stop()
    }
  },[active])
  return React.useMemo(()=>({...feed,retry}),[feed,retry])
}

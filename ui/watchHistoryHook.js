import {historyDays,guardedHistory,utcKey} from './watchHistoryControl.js'
import {buildWatchTimeframe} from './watchTimeframeModel.js'
import {streamMinute} from './watchLivePeriod.js'

const MIN=60_000
const bucket=ms=>Math.floor(ms/MIN)*MIN
const warning='历史补查失败，保留上次已核实走势'
const paused=()=>globalThis.document?.hidden||globalThis.navigator?.onLine===false

// A stream can request a new calendar, never establish a trading day itself.
// Use the same source, calendar and coverage checks as the regular 1D chart.
function recoveryWindow(id,range,history,recovery){
 if(!Number.isSafeInteger(recovery)||range!=='1D'||!history?.regularCalendar)return null
 const r=buildWatchTimeframe({symbol:id,range,option:'intraday',history})
 if(!r.sessions?.length||r.droppedConflicting||r.droppedUnverified)return null
 return {day:history.tradingDate,close:Date.parse(r.sessions[0].closesAt),
   next:bucket(Math.min(...[r.requestedEnd,r.fetchedThrough,r.asOf].map(Date.parse)))}
}

function repairKind(window,id,live,quote,now){
 const {day,close,next}=window,seen=new Set()
 let last=next
 for(const m of live||[]){
  const t=streamMinute(m,id,now)
  if(t===null)continue
  if(m.tradingDate>day)return 'day'
  if(t>=next&&t<close){seen.add(t);last=Math.max(last,t)}
 }
 let missing=next
 while(seen.has(missing))missing+=MIN
 // Wait one extra minute for a normal lag between a new trade and the
 // previous minute's bar. A later whole bar is already evidence of a gap.
 const observation=quote?.observedMinutes?.at(-1)
 if(observation&&quote.symbol===id&&quote.source==='alpaca'&&quote.feed==='iex'&&
    quote.session==='regular'&&!quote.isCached&&!quote.isStale&&!quote.invalidateQuote&&
    !quote.error&&!quote.unavailable&&Date.parse(observation.event)<=now){
  if(quote.tradingDate>day)return 'day'
  if(quote.tradingDate===day&&observation.time<close&&observation.time>=missing+2*MIN)return 'gap'
 }
 return last>missing?'gap':null
}

export function createHistoryHook(React){
 return function useHistory({key,id,range,client,signals,recovery,live,quote}){
  const [known,setKnown]=React.useState(null),[reply,setReply]=React.useState(null),[retry,setRetry]=React.useState(0)
  const identity=id+'|'+range,prior=known?.identity===identity?known.data:null
  const stamp=historyDays(prior,signals).map(e=>e.join(':')).join('|')
  const scope=key?key+'|'+identity+'|'+stamp:'',ticket=scope+'|'+retry
  const current=reply?.ticket===ticket?reply:null
  // During the request, leave unrelated dates visible but immediately withdraw
  // the signalled part of the graph. Never carry a series across stocks/ranges.
  const data=guardedHistory(client.signal?.aborted||current?.forbidden?null:(current?.data||(stamp?prior:null)),signals)
  function load(signal,repair=null){
   const failed=()=>setReply({...current,recovery,lastRepair:Date.now(),lastKind:repair,recoveryWarning:warning})
   Promise.resolve().then(()=>client.detail(id,'bars',range,signal)).then(fresh=>{
    if(signal.aborted||client.signal?.aborted)return
    const window=recoveryWindow(id,range,fresh,recovery)
    if(repair){
     const withdrawal=fresh?.symbol===id&&fresh.range===range&&fresh.source==='alpaca'&&
      fresh.feed==='iex'&&fresh.sessionFilter==='regular'&&fresh.timeframe==='1Min'&&
      fresh.tradingDate===data.tradingDate&&fresh.historyIntegrityPending===true
     if(!withdrawal&&(!window||fresh.tradingDate<data.tradingDate||utcKey(fresh.asOf)<utcKey(data.asOf)||
       utcKey(fresh.fetchedThrough)<utcKey(data.fetchedThrough)))return failed()
    }
    setKnown({identity,data:fresh})
    setReply({ticket,recovery,lastRepair:repair?Date.now():null,lastKind:repair,data:fresh,window})
   },e=>{
    if(signal.aborted)return
    const forbidden=[401,403].includes(e?.status)
    if(forbidden){setKnown(null);client.revoke?.()}
    if(client.signal?.aborted)return
    if(repair&&!forbidden)failed()
    else setReply({ticket,forbidden,error:forbidden?'没有历史访问权限':'未能取得历史走势'})
   })
  }
  React.useEffect(()=>{
   if(!scope)return
   const c=new AbortController()
   load(c.signal)
   return ()=>c.abort()
  },[ticket])
  const now=Date.now()
  const kind=scope&&current?.window&&!data?.historyIntegrityPending&&Number.isSafeInteger(recovery)&&
    (recovery!==current.recovery?'stream':repairKind(current.window,id,live,quote,now))
  const repair=kind&&(kind==='stream'||current.lastKind!==kind||now-current.lastRepair>=MIN)?kind:null
  React.useEffect(()=>{
   if(!repair||paused())return
   const c=new AbortController()
   const tm=setTimeout(()=>{if(!paused())load(c.signal,repair)},180)
   return ()=>{clearTimeout(tm);c.abort()}
  },[ticket,recovery,repair])
  React.useEffect(()=>{
   if(!scope||!data?.historyIntegrityPending||data.refreshError==='history_original_minute_unverified'||retry>=4||globalThis.document?.hidden)return
   const tm=setTimeout(()=>setRetry(n=>n+1),[15000,30000,60000,120000][retry]);return ()=>clearTimeout(tm)
  },[scope,!!data?.historyIntegrityPending,data?.refreshError,retry])
  React.useEffect(()=>setRetry(0),[scope])
  return {data,error:current?.error&&!data?current.error:null,recoveryWarning:current?.recoveryWarning??null}
 }
}

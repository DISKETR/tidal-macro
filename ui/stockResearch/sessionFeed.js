import {onPublicSite} from './boardModel.js'
import {listedUS} from './publicIexModel.js'
import {readSessions} from './sessionModel.js'
import {needsPreviousSession} from './quoteReference.js'
import {behindPost,compactPost,currentPost,rememberPost,validPostRow} from './postDirectory.js'

const files=new Map(),clocks=new Map()
const root='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-sessions-v1/'
const interval=5*60_000,limit=1024*1024
const storageKey=symbol=>'tidal.stock.sessions.v1.'+symbol
const fresh=(time,now)=>now>=time&&now-time<interval
const check=ok=>{if(!ok)throw Error('Invalid session response')}

// The projection has a fixed schema. Sort its keys so reordering JSON fields
// does not turn an identical publication into a same-generation conflict.
async function digest(text){
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
async function inspect(symbol,day,archive){
  readSessions(symbol,day)
  check(Date.parse(day.generatedAt)<=Date.now()&&(!archive||day.reference===null))
  const keys=[...Object.keys(day).sort(),'overnight','pre','regular','post','time','bid','ask','high','low','volume']
  const q=day.reference
  const [file,quote]=await Promise.all([digest(JSON.stringify(day,keys)),q&&digest(JSON.stringify([q.bid,q.ask]))])
  const clock={generatedAt:day.generatedAt,through:day.through,previousDate:day.previousDate,digest:file}
  if(!archive)clock.reference=q?{time:q.time,digest:quote}:{withdrawnAt:day.generatedAt}
  return {day,clock}
}

async function request(symbol,archive,now,signal){
  const file=symbol+(archive?'.previous.json':'.json')
  const res=await fetch(root+file+'?v='+Math.floor(now/interval),{
    credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal})
  check(res.ok&&!(Number(res.headers?.get('content-length'))>limit))
  const body=await res.arrayBuffer()
  check(body.byteLength<=limit)
  const json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body))
  if(!archive)return inspect(symbol,json,false)
  check(Array.isArray(json)&&json.length===4)
  return Promise.all(json.map(day=>inspect(symbol,day,true)))
}

function records(symbol){
  if(clocks.has(symbol))return clocks.get(symbol)
  try{
    const saved=JSON.parse(sessionStorage.getItem(storageKey(symbol)))
    if(saved&&typeof saved==='object'&&!Array.isArray(saved))return saved
  }catch{}
  return {}
}
export function nightWithdrawn(symbol,tradeDate,generatedAt){
  return records(symbol)[tradeDate]?.stops?.nightTrade>=generatedAt
}
function remember(symbol,next){
  // Keep the five latest trading dates, with no quotes or candles in storage.
  const days=Object.keys(next).sort().slice(-5)
  const kept=Object.fromEntries(days.map(day=>[day,next[day]]))
  clocks.set(symbol,kept)
  try{sessionStorage.setItem(storageKey(symbol),JSON.stringify(kept))}catch{}
}
function allowed(previous,clock){
  return !previous||clock.generatedAt>=previous.generatedAt&&clock.through>=previous.through&&
    (!previous.previousDate||clock.previousDate>=previous.previousDate)&&
    (clock.generatedAt!==previous.generatedAt||clock.digest===previous.digest)
}
function connected(archive,current){
  return archive?.length===4&&archive.every((day,i)=>day.generatedAt<=current.generatedAt&&
    day.tradeDate===(archive[i+1]??current).previousDate)
}
const sipMissing=day=>day.previousClose===null&&['pre','regular','post'].every(k=>day.sessions[k]===null)

// Reused four-day files retain their own generation times. A recovered
// current day cannot release an archive produced before the source was
// withdrawn. Keep independent cutoffs on the symbol's newest clock.
function filterArchive(day,stops){
  const boats=day.generatedAt<=stops.boats&&day.sessions.overnight!==null
  const sip=day.generatedAt<=stops.sip&&!sipMissing(day)
  if(!boats&&!sip)return day
  const sessions={...day.sessions}
  if(boats)sessions.overnight=null
  if(sip)Object.assign(sessions,{pre:null,regular:null,post:null})
  return {...day,sessions,previousClose:sip?null:day.previousClose}
}
function acceptCurrent(symbol,{day,clock},joining){
  const marks=records(symbol),last=Object.keys(marks).sort().at(-1)
  if(last&&(day.tradeDate<last||day.tradeDate>last&&day.previousDate<last||!allowed(marks[last],clock)))return false
  const post=compactPost(day)
  if(validPostRow(symbol,post,Date.now())&&!rememberPost(post))return false
  const cached=files.get(symbol),archive=cached?.days?.slice(0,4)
  // The overnight reference has its own event clock. A delayed snapshot
  // cannot replace a newer reference or reinstate a cleared one. Keep the
  // last verified quote only in memory and still admit newer minute trades.
  const prior=marks[day.tradeDate]?.reference,q=clock.reference
  if(day.reference&&prior&&(prior.withdrawnAt?q.time<=prior.withdrawnAt:
     q.time<prior.time||q.time===prior.time&&q.digest!==prior.digest)){
    const saved=cached?.data.tradeDate===day.tradeDate?cached.data.reference:null
    day={...day,reference:saved&&saved.time===prior.time?saved:null}
    clock.reference=prior
  }
  // Do not reuse four cached dates after an intervening daily-only update.
  // A source-wide withdrawal may also have changed the archive.
  const changed=day.generatedAt!==cached?.data.generatedAt
  const stops=clock.stops={...marks[last]?.stops}
  if(day.sessions.overnight===null)stops.boats=day.generatedAt
  if(sipMissing(day))stops.sip=day.generatedAt
  // Retain a withdrawal watermark even after the full session is evicted.
  if(!day.sessions.overnight?.some(b=>b.volume>0))stops.nightTrade=day.generatedAt
  const keep=(!changed||joining)&&connected(archive,day)
  const days=keep?[...archive.map(d=>filterArchive(d,stops)),day]:null
  // The new day takes effect immediately, including null phases. Do not
  // wait for an optional archive request to finish before withdrawing bars.
  files.set(symbol,{data:day,checked:Date.now(),days,archiveChecked:days?cached.archiveChecked:null})
  remember(symbol,{...marks,[day.tradeDate]:clock})
  return true
}
function acceptArchive(symbol,batch){
  const cached=files.get(symbol)
  const archive=batch.map(x=>x.day)
  check(connected(archive,cached.data))
  const marks={...records(symbol)}
  const stops=marks[cached.data.tradeDate].stops
  let older=false
  for(const [i,{day,clock}] of batch.entries()){
    if(allowed(marks[day.tradeDate],clock))marks[day.tradeDate]=clock
    else{
      older=true
      // A delayed date must not prevent a newer cancellation on another.
      const prior=cached.days?.[i]
      if(!prior||prior.tradeDate!==day.tradeDate)return false
      archive[i]=prior
    }
    const safe=filterArchive(archive[i],stops)
    if(safe!==archive[i]){
      older=true
      archive[i]=safe
    }
  }
  check(connected(archive,cached.data))
  files.set(symbol,{...cached,days:[...archive,cached.data],archiveChecked:older?null:Date.now()})
  remember(symbol,marks)
  return !older
}

export function useSessionFeed(React,symbol,enabled,week,previousFor=null){
  const [feed,setFeed]=React.useState(null),retry=React.useRef(null)
  const online=onPublicSite()&&listedUS(symbol)
  React.useEffect(()=>{
    if(!enabled||!online)return
    let pending
    // The optional archive cannot invalidate a verified current quote.
    const display=(state,currentReady=false)=>setFeed({symbol,week,state,currentReady})
    function cancel(){
      if(!pending)return
      const task=pending
      pending=null
      clearTimeout(task.timer)
      task.controller.abort()
    }
    async function load(force=false){
      if(document.hidden||pending)return
      const cached=files.get(symbol),now=Date.now()
      const current=force||!fresh(cached?.checked,now)||behindPost(symbol,cached?.data)
      const previous=week&&(current||!cached?.days||!fresh(cached.archiveChecked,now))
      const needPrior=file=>!week&&previousFor&&file?.data&&needsPreviousSession(previousFor,file.data)&&
        (!file.days||!fresh(file.archiveChecked,now))
      if(!current&&!previous&&!needPrior(cached)){display('ready');return}
      const task={controller:new AbortController(),currentReady:!current}
      pending=task
      const live=()=>pending===task&&!document.hidden
      task.timer=setTimeout(()=>{if(live()){cancel();if(!task.optional)display('offline',task.currentReady)}},20_000)
      if(!cached||week&&!cached.days)display('loading',task.currentReady)
      try{
        const get=prior=>request(symbol,prior,now,task.controller.signal)
        // Both requests start in parallel. Previous dates can be linked only
        // after the current document is verified and accepted.
        const latest=current?get(false):null
        const past=previous?get(true).catch(()=>null):null
        if(latest){
          const packet=await latest
          if(!live())return
          if(!acceptCurrent(symbol,packet,week)){display('older');return}
          task.currentReady=true
          if(past)display('loading',true)
        }
        if(past){
          const batch=await past
          if(!live())return
          check(batch)
          if(!acceptArchive(symbol,batch)){display('older',true);return}
        }
        // A single-day overnight quote can use the previous post-market
        // close. Its optional file must never block or fail today's chart.
        if(needPrior(files.get(symbol))){
          task.optional=true
          display('ready')
          const batch=await get(true)
          if(!live())return
          acceptArchive(symbol,batch)
        }
        display('ready')
      }catch{if(live()&&!task.optional)display('offline',task.currentReady)}
      finally{if(pending===task)cancel()}
    }
    const refresh=()=>load(true)
    const visibility=()=>document.hidden?cancel():load()
    retry.current=refresh
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('online',refresh)
    const timer=setInterval(refresh,interval)
    load()
    return ()=>{
      cancel()
      clearInterval(timer)
      retry.current=null
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('online',refresh)
    }
  },[symbol,enabled,online,week,previousFor])
  const entry=enabled&&online?files.get(symbol):null
  const cached=entry&&!behindPost(symbol,entry.data)?entry:null
  const state=!enabled?'idle':!online?'local':
    feed?.symbol===symbol&&feed.week===week?feed.state:'loading'
  const includeDays=week||previousFor&&fresh(cached?.archiveChecked,Date.now())
  const currentState=cached&&feed?.symbol===symbol&&feed.week===week&&feed.currentReady?'ready':state
  return {state,currentState,data:cached?.data??null,postRow:online?currentPost(symbol):null,
    days:includeDays?cached?.days??null:null,retry:()=>retry.current?.()}
}

import {marketPhase} from './marketClock.js'
import {STOCK_CODES} from '../stockDirectory.js'
import {utcKey} from '../watchHistoryControl.js'
import {isDay,marketDetail} from '../watchMarketDetailModel.js'
import {iexVenue} from '../watchlist.js'
import {iexClose} from './quoteReference.js'
import {acceptPostDirectory,currentPost,postInterval,validIexClose} from './postDirectory.js'

const symbols=STOCK_CODES.filter(s=>s!=='000660.KS')
const minute=60000
const base='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const endpoint=base+'public-iex-v1/directory-v2.json?v='
const legacy=base+'public-iex-v1/directory.json?v='
const delayed=base+'public-sessions-v1/directory.json?v='
const published=()=>globalThis.location?.origin==='https://disketr.github.io'&&
  globalThis.location.pathname.startsWith('/tidal-macro/')
const price=n=>Number.isFinite(n)&&n>0
const ny=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',
  day:'2-digit',hourCycle:'h23',hour:'2-digit',minute:'2-digit'})
const fields=(obj,required,optional=[])=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  required.every(k=>Object.hasOwn(obj,k))&&Object.keys(obj).every(k=>required.includes(k)||optional.includes(k))
const quoteKeys=['symbol','source','feed','currency','isMock','price','previousClose','baselineDate',
  'change','changePercent','eventTime','receivedAt','tradingDate','session','isStale','isCached',
  'open','high','low','volume']
const quoteOptions=['venueCode','quoteRevision','quoteIntegrity','tradeUpdate']

export function validQuote(symbol,q,generated){
  if(!fields(q,quoteKeys,quoteOptions)||q.symbol!==symbol||q.source!=='alpaca'||q.feed!=='iex'||
    q.currency!=='USD'||q.isMock!==false||!iexVenue(q)||!marketDetail(symbol,q).price||
    !['regular','pre','post','closed','unknown'].includes(q.session)||
    typeof q.isStale!=='boolean'||typeof q.isCached!=='boolean')return false
  const event=utcKey(q.eventTime),seen=utcKey(q.receivedAt)
  if(!event||!seen||event>seen||seen>generated||
    !['open','high','low'].every(k=>q[k]===null||price(q[k]))||
    q.volume!==null&&(!Number.isSafeInteger(q.volume)||q.volume<0))return false
  if((Object.hasOwn(q,'quoteRevision')||Object.hasOwn(q,'quoteIntegrity'))&&
     !(Number.isSafeInteger(q.quoteRevision)&&q.quoteRevision>0&&q.quoteIntegrity==='verified'))return false
  if(Object.hasOwn(q,'tradeUpdate')&&q.tradeUpdate!=='corrected')return false
  if(q.previousClose===null)return q.baselineDate===null&&q.change===null&&q.changePercent===null
  return price(q.previousClose)&&isDay(q.baselineDate)&&q.baselineDate<q.tradingDate&&
    Number.isFinite(q.change)&&Number.isFinite(q.changePercent)
}

function validHistory(h,generated){
  if(!fields(h,['tradingDate','asOf','points'])||!isDay(h.tradingDate)||!utcKey(h.asOf)||
     utcKey(h.asOf)>generated||!Array.isArray(h.points)||!h.points.length||h.points.length>40)return false
  const seen=Date.parse(h.asOf)
  let last=-Infinity
  for(const pair of h.points){
    if(!Array.isArray(pair)||pair.length!==2||!price(pair[1])||!utcKey(pair[0])?.endsWith(':00.000000Z'))return false
    const t=Date.parse(pair[0])
    if(t<=last||t+minute>seen)return false
    const local=ny.format(t)
    if(local.slice(0,10)!==h.tradingDate||local.slice(-5)<'09:30'||local.slice(-5)>='16:00')return false
    last=t
  }
  return true
}

// Validate the entire, fixed universe before changing any tab's withdrawal records.
export function readDirectory(input,now=Date.now()){
  if(!fields(input,['version','rows'])||![1,2].includes(input.version)||!fields(input.rows,symbols))throw Error('directory')
  const columns=['generatedAt','quote','history']
  if(input.version===2)columns.push('regularClose')
  for(const symbol of symbols){
    const row=input.rows[symbol],generated=utcKey(row?.generatedAt)
    if(!fields(row,columns)||!generated||
      row.quote!==null&&!validQuote(symbol,row.quote,generated)||
      row.history!==null&&!validHistory(row.history,generated)||
      input.version===2&&(!(Date.parse(generated)<=now)||
        row.regularClose!==null&&!validIexClose(row.history,row.regularClose)))throw Error('directory row')
  }
  return input.rows
}

// Same-tab state shared with the detail view. Prices never go into browser storage.
const stops=new Map()
const key=symbol=>'tidal.public-iex-v1.withdrawn.'+symbol
const channels=['quote','history']
// Keep the original millisecond values for old tabs. Six-digit source
// clocks also store the sub-millisecond remainder. A legacy stop with no
// remainder still blocks the whole millisecond, as its exact cut-off is unknown.
function advance(stop,k,time,part){
  if(!Number.isSafeInteger(time)||time<=0)return
  const field=k+'Us'
  const us=Number.isInteger(part)&&part>=0&&part<1000?part:null
  if(time<(stop[k]||0)||time===stop[k]&&(us??999)<=(stop[field]??999))return
  stop[k]=time
  if(us===null)delete stop[field]
  else stop[field]=us
}
function compareStop(value,stop,k){
  const stamp=utcKey(value)
  if(!stamp)return NaN
  const delta=Date.parse(stamp)-stop[k],part=stop[k+'Us']
  if(delta!==0||part===undefined)return delta
  return Number(stamp.slice(-4,-1))-part
}
export function predatesWithdrawal(time,stop){
  return channels.some(k=>stop[k]&&compareStop(time,stop,k)<0)
}
export function withdrawal(symbol){
  const stop={...stops.get(symbol)}
  try{
    const saved=JSON.parse(sessionStorage.getItem(key(symbol)))
    if(saved)for(const k of channels)advance(stop,k,saved[k],saved[k+'Us'])
  }catch{}
  return stop
}
export function rememberWithdrawal(symbol,generatedAt,quote,history){
  const stamp=utcKey(generatedAt)
  if(!symbols.includes(symbol)||!stamp||quote!==null&&history!==null)return
  const time=Date.parse(stamp),part=/\.\d{4,6}Z$/.test(generatedAt)?Number(stamp.slice(-4,-1)):null
  const stop=withdrawal(symbol)
  if(quote===null)advance(stop,'quote',time,part)
  if(history===null)advance(stop,'history',time,part)
  stops.set(symbol,stop)
  try{sessionStorage.setItem(key(symbol),JSON.stringify(stop))}catch{}
}
function outOfDate(row,k,stop){
  return !!row[k]&&!!stop[k]&&!(compareStop(row.generatedAt,stop,k)>0&&
    compareStop(k==='quote'?row.quote.receivedAt:row.history.asOf,stop,k)>0)
}
function mask(row,stop){
  let current=row
  for(const k of channels)if(outOfDate(row,k,stop))current={...current,[k]:null}
  if(!current.history&&current.regularClose)current={...current,regularClose:null}
  return current
}
export function maskDetailWithdrawals(symbol,data){
  const {quote:q,history}=mask({generatedAt:data.generatedAt,quote:data.q,history:data.history},withdrawal(symbol))
  if(q===data.q&&history===data.history)return data
  return {...data,q,quote:marketDetail(symbol,q),history,periods:history?data.periods:null}
}

const seeds=new WeakMap()
const latest=new WeakMap()
function closeProof(symbol,h){
  const bar=h&&iexClose(symbol,h.tradingDate,h)
  return bar?{time:bar.time,price:bar.close,volume:bar.volume}:null
}
function sample(h,bars){
  if(!bars?.length)return null
  const chosen=bars.length<=40?bars:Array.from({length:40},(_,i)=>bars[Math.floor(i*(bars.length-1)/39)])
  return {tradingDate:h.tradingDate,asOf:h.asOf,points:chosen.map(b=>[b.time,b.close])}
}
export function directorySeed(initial){
  if(seeds.has(initial))return seeds.get(initial)
  const rows={}
  for(const symbol of symbols){
    const {generatedAt,quote,history:h}=initial[symbol]
    let history=null
    if(h){
      const proof=h.regularBarEvidence
      if(h.symbol!==symbol||h.feed!=='iex'||h.source!=='alpaca'||h.timeframe!=='1Min'||
        h.sessionFilter!=='regular'||h.adjustment!=='raw'||proof?.asOf!==h.asOf||
        h.isPartial!==false||h.historyIntegrityPending!==false||h.refreshError)throw Error('directory seed')
      const times=new Set(proof.verifiedTimes)
      for(const t of proof.conflictingTimes)times.delete(t)
      const end=Math.min(...[h.asOf,h.fetchedThrough,h.requestedEnd].map(Date.parse))
      const bars=h.bars.filter(b=>times.has(b.time)&&!b.provisional&&Date.parse(b.time)+minute<=end)
      history=sample(h,bars)
    }
    rows[symbol]={generatedAt,quote,history}
  }
  seeds.set(initial,readDirectory({version:1,rows}))
  return rows
}

export function olderQuote(q,old){
  const rev=q.quoteRevision??0,prior=old.quoteRevision??0
  return rev<prior||rev===prior&&utcKey(q.eventTime)<utcKey(old.eventTime)
}
export function olderHistory(h,old){
  return h.tradingDate<old.tradingDate||h.tradingDate===old.tradingDate&&utcKey(h.asOf)<utcKey(old.asOf)
}
function visibleRows({rows,state,postState},initial,online){
  const seed=directorySeed(initial)
  return Object.fromEntries(symbols.map(s=>{
    const row=online?mask(rows[s],withdrawal(s)):rows[s]
    const regularClose=row===seed[s]?closeProof(s,initial[s].history):row.regularClose??null
    const postRow=online&&state!=='offline'&&postState!=='offline'?currentPost(s):null
    return [s,{...row,regularClose,postRow}]
  }))
}
export function reconcileDirectory(previous,input){
  const incoming=readDirectory(input),rows={}
  let state='synced'
  for(const symbol of symbols){
    const stop=withdrawal(symbol),prior=mask(previous[symbol],stop),next=incoming[symbol]
    if(utcKey(next.generatedAt)<utcKey(prior.generatedAt)||
       predatesWithdrawal(next.generatedAt,stop)){
      rows[symbol]=prior
      state='older'
      continue
    }
    const row={...next}
    for(const k of channels){
      if(next[k]===null)continue
      if(outOfDate(next,k,stop)||prior[k]&&(k==='quote'?olderQuote:olderHistory)(next[k],prior[k])){
        row[k]=prior[k]
        if(k==='history')row.regularClose=prior.regularClose??null
        state='older'
      }
    }
    // Only explicit nulls advance a stop. Never turn an ignored old packet into a withdrawal.
    rememberWithdrawal(symbol,next.generatedAt,next.quote,next.history)
    rows[symbol]=row
  }
  return {rows,state}
}

// Both views address the same in-memory publication. A list summary never
// substitutes for complete bars. A verified detail can supply a list summary.
export function directoryRow(initial,symbol){
  const row=latest.get(initial)?.rows[symbol]
  return row?mask(row,withdrawal(symbol)):null
}
export function shareDetail(initial,symbol,data,source){
  const current=latest.get(initial)??{rows:directorySeed(initial),state:'initial'}
  const prior=current.rows[symbol]
  if(utcKey(data.generatedAt)<utcKey(prior.generatedAt))return
  const history=sample(data.history,data.periods?.intraday?.rows)
  const row={generatedAt:data.generatedAt,quote:data.q,history,regularClose:closeProof(symbol,data.history)}
  if(source.history&&!data.history||history&&prior.history&&olderHistory(history,prior.history)){
    row.history=prior.history
    row.regularClose=prior.regularClose??null
  }
  latest.set(initial,{...current,rows:{...current.rows,[symbol]:row}})
}
export function acceptDirectory(initial,input){
  const existing=latest.get(initial)
  const previous=existing?.rows??directorySeed(initial)
  const current={...existing,...reconcileDirectory(previous,input),checkedAt:new Date().toISOString()}
  latest.set(initial,current)
  return current
}

export function useDirectoryFeed(React,initial,active){
  const online=published()
  const [feed,setFeed]=React.useState(()=>online&&latest.get(initial)||{rows:directorySeed(initial),state:'initial'})
  const pendingRefresh=React.useRef(null)
  const refresh=React.useCallback(()=>pendingRefresh.current?.(),[])
  React.useEffect(()=>{
    if(!online||!active)return
    let pending=null,post=null
    function abort(task){
      if(task){clearTimeout(task.timer);task.controller.abort()}
    }
    function stop(){abort(pending);abort(post);pending=post=null}
    const offline=()=>{
      const previous=latest.get(initial)??{rows:directorySeed(initial)}
      const current={...previous,state:'offline'}
      latest.set(initial,current)
      setFeed(current)
    }
    async function read(url,task,fallback){
      const options={credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:task.controller.signal}
      let response=await fetch(url,options)
      if(response.status===404&&fallback&&!options.signal.aborted)response=await fetch(fallback,options)
      if(!response.ok)throw Error('http')
      const text=await response.text()
      if(text.length>256000)throw Error('size')
      return JSON.parse(text)
    }
    function report(postState,checked){
      const current={...latest.get(initial),postState,postChecked:checked}
      latest.set(initial,current)
      setFeed(current)
    }
    async function loadPost(current){
      const now=Date.now()
      if(post||document.hidden||marketPhase(now)!=='post'&&!Object.values(current.rows).some(r=>r.quote?.session==='regular')||
        now>=current.postChecked&&now-current.postChecked<postInterval)return
      const task={controller:new AbortController()}
      post=task
      report('loading')
      task.timer=setTimeout(()=>{
        if(post!==task)return
        abort(task);post=null
        if(!document.hidden)report('offline')
      },15000)
      try{
        const packet=await read(delayed+Math.floor(now/postInterval),task)
        if(post!==task||document.hidden)return
        const checked=Date.now()
        report(acceptPostDirectory(packet,checked),now)
      }catch{
        if(post===task&&!document.hidden)report('offline')
      }finally{
        clearTimeout(task.timer)
        if(post===task)post=null
      }
    }
    async function load(){
      if(document.hidden||pending||!published())return
      const controller=new AbortController(),task={controller}
      pending=task
      task.timer=setTimeout(()=>{
        if(pending!==task)return
        abort(task);pending=null
        if(!document.hidden)offline()
      },15000)
      try{
        const version=Math.floor(Date.now()/minute)
        const input=await read(endpoint+version,task,legacy+version)
        if(pending!==task||document.hidden)return
        const current=acceptDirectory(initial,input)
        setFeed(current)
        if(input.version===2)loadPost(current)
      }catch{
        if(pending===task&&!document.hidden)offline()
      }finally{
        clearTimeout(task.timer)
        if(pending===task)pending=null
      }
    }
    const visibility=()=>document.hidden?stop():load()
    pendingRefresh.current=load
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('online',load)
    const interval=setInterval(load,minute)
    load()
    return ()=>{
      pendingRefresh.current=null
      stop()
      clearInterval(interval)
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('online',load)
    }
  },[initial,online,active])
  const current=online&&latest.get(initial)||feed
  const rows=React.useMemo(()=>visibleRows(current,initial,online),[current,online,initial,active])
  const latestGeneratedAt=React.useMemo(()=>Object.values(rows).reduce((t,row)=>
    !t||utcKey(row.generatedAt)>utcKey(t)?row.generatedAt:t,null),[rows])
  return {rows,state:current.state,postState:current.postState??'initial',refresh,latestGeneratedAt,checkedAt:current.checkedAt??null}
}

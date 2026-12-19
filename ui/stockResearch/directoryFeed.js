import {STOCK_CODES} from '../stockDirectory.js'
import {utcKey} from '../watchHistoryControl.js'
import {isDay,marketDetail} from '../watchMarketDetailModel.js'
import {iexVenue} from '../watchlist.js'

const symbols=STOCK_CODES.filter(s=>s!=='000660.KS')
const minute=60000
const endpoint='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-iex-v1/directory.json?v='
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
export function readDirectory(input){
  if(!fields(input,['version','rows'])||input.version!==1||!fields(input.rows,symbols))throw Error('directory')
  for(const symbol of symbols){
    const row=input.rows[symbol],generated=utcKey(row?.generatedAt)
    if(!fields(row,['generatedAt','quote','history'])||!generated||
      row.quote!==null&&!validQuote(symbol,row.quote,generated)||
      row.history!==null&&!validHistory(row.history,generated))throw Error('directory row')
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
  return current
}
export function maskDetailWithdrawals(symbol,data){
  const {quote:q,history}=mask({generatedAt:data.generatedAt,quote:data.q,history:data.history},withdrawal(symbol))
  if(q===data.q&&history===data.history)return data
  return {...data,q,quote:marketDetail(symbol,q),history,periods:history?data.periods:null}
}

const seeds=new WeakMap()
const latest=new WeakMap()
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
function visibleRows(rows){
  return Object.fromEntries(symbols.map(s=>[s,mask(rows[s],withdrawal(s))]))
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
  const row={generatedAt:data.generatedAt,quote:data.q,history}
  if(source.history&&!data.history||history&&prior.history&&olderHistory(history,prior.history))
    row.history=prior.history
  latest.set(initial,{...current,rows:{...current.rows,[symbol]:row}})
}
export function acceptDirectory(initial,input){
  const previous=latest.get(initial)?.rows??directorySeed(initial)
  const current={...reconcileDirectory(previous,input),checkedAt:new Date().toISOString()}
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
    let pending=null
    const stop=()=>{
      const task=pending
      pending=null
      if(task){clearTimeout(task.timer);task.controller.abort()}
    }
    const offline=()=>{
      const previous=latest.get(initial)??{rows:directorySeed(initial)}
      const current={...previous,state:'offline'}
      latest.set(initial,current)
      setFeed(current)
    }
    async function load(){
      if(document.hidden||pending||!published())return
      const controller=new AbortController(),task={controller}
      pending=task
      task.timer=setTimeout(()=>{
        if(pending!==task)return
        stop()
        if(!document.hidden)offline()
      },15000)
      try{
        const response=await fetch(endpoint+Math.floor(Date.now()/minute),{credentials:'omit',redirect:'error',
          referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal})
        if(!response.ok)throw Error('http')
        const text=await response.text()
        if(text.length>256000)throw Error('size')
        if(pending!==task||document.hidden)return
        setFeed(acceptDirectory(initial,JSON.parse(text)))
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
  const rows=React.useMemo(()=>online?visibleRows(current.rows):current.rows,[current,online,active])
  const latestGeneratedAt=React.useMemo(()=>Object.values(rows).reduce((t,row)=>
    !t||utcKey(row.generatedAt)>utcKey(t)?row.generatedAt:t,null),[rows])
  return {rows,state:current.state,refresh,latestGeneratedAt,checkedAt:current.checkedAt??null}
}

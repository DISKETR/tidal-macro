import {readLongHistory,maskHistoryDates} from './longPeriods.js'
import {listedUS} from './publicIexModel.js'
import {onPublicSite} from './boardModel.js'
import {utcKey} from '../watchHistoryControl.js'
import {tradingCalendar} from './usTradingDates.js'

const files=new Map()
const cooldown=15*60000
const prefix='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-history-v1/'

export function historyUrl(symbol,now){
  if(!listedUS(symbol))throw Error('Unlisted symbol')
  return prefix+symbol+'.json?v='+Math.floor(now/cooldown)
}

const clocks=new Map()
const clockKey=symbol=>'tidal.stock.history.v1.'+symbol
function lastClock(symbol){
  if(clocks.has(symbol))return clocks.get(symbol)
  try{
    const stored=sessionStorage.getItem(clockKey(symbol))
    // A tab opened before per-window clocks stored only the file timestamp.
    if(utcKey(stored))return {generation:utcKey(stored)}
    const state=JSON.parse(stored)
    if(utcKey(state?.generation))return state
  }catch{}
  return {}
}

// A small content checksum distinguishes two different observations bearing
// the same clock after reload. The tab never stores prices or volumes.
const values=b=>[b.open,b.high,b.low,b.close,b.volume]
function observation(h){
  return checksum([h.bars.map(b=>[b.time,...values(b)]),
    h.regularCalendar?.sessions.map(s=>[s.tradingDate,s.opensAt,s.closesAt]),
    h.historyAffectedTradingDates,h.historyIntegrityAt])
}
function checksum(value){
  const text=JSON.stringify(value)
  let a=2166136261,b=5381
  for(let i=0;i<text.length;i++){
    const c=text.charCodeAt(i)
    a=Math.imul(a^c,16777619)
    b=Math.imul(b,33)^c
  }
  return (a>>>0).toString(16)+'-'+(b>>>0).toString(16)
}

// A new asOf is not a new observation of each day. Keep at most one
// [evidence timestamp, checksum] per date in the rolling 1Y window, including
// days temporarily absent from this response. No prices survive a reload.
function protectDaily(h,known,previous){
  const first=h.requestedStart.slice(0,10)
  for(const day of Object.keys(known))if(day<first)delete known[day]
  const available=new Map(previous?.bars.map(b=>[b.time.slice(0,10),b]))
  const bars=[],proof={}
  let changed=false
  for(const bar of h.bars){
    const day=bar.time.slice(0,10),prior=known[day]
    const seen=utcKey(h.dailyObservedAfterNyDay[bar.time]),hash=checksum(values(bar))
    if(prior&&(seen<prior[0]||seen===prior[0]&&hash!==prior[1])){
      changed=true
      // The previous row can be retained only together with its original
      // evidence. After reload, omit the conflicting day instead.
      const saved=available.get(day),stamp=saved&&previous.dailyObservedAfterNyDay[saved.time]
      if(saved&&utcKey(stamp)===prior[0]&&prior[0]<=utcKey(h.asOf)&&checksum(values(saved))===prior[1]){
        bars.push(saved)
        proof[saved.time]=stamp
      }
      continue
    }
    known[day]=[seen,hash]
    bars.push(bar)
    proof[bar.time]=h.dailyObservedAfterNyDay[bar.time]
  }
  if(!changed)return h
  return bars.length?{...h,bars,dailyObservedAfterNyDay:proof,sparse:h.sparse||bars.length<h.bars.length}:null
}

function regressed(old,next,lastGeneration){
  if(!old)return false
  if(old.empty&&(next.generation<=lastGeneration||next.asOf<=old.withdrawnAt||next.asOf<=old.asOf))return true
  if(next.asOf<old.asOf||next.through<old.through)return true
  if(next.generation===lastGeneration&&(next.asOf!==old.asOf||next.through!==old.through))return true
  return next.asOf===old.asOf&&next.observation!==old.observation
}

// A file is a set of independent windows. A late observation must not undo a
// withdrawal or prevent the withdrawal of a different window in that file.
export function acceptHistory(symbol,input,previous){
  const data=readLongHistory(symbol,input)
  const generation=utcKey(data.generatedAt)
  if(previous?.symbol!==symbol)previous=null
  let prior=lastClock(symbol)
  if(previous&&(!prior.windows||utcKey(previous.generatedAt)>prior.generation)){
    previous=acceptHistory(symbol,previous)
    prior=lastClock(symbol)
  }
  if(generation<prior.generation)return null
  const dates={...prior.dates},active=new Set(Object.keys(data.affectedAt??{}))
  for(const h of Object.values(data.windows)){
    for(const day of h?.historyAffectedTradingDates??[])active.add(day)
  }
  for(const day of active){
    const stop=data.affectedAt?.[day]??generation
    if(!dates[day]||dates[day]<stop)dates[day]=stop
  }
  // A provider can advance the window asOf without reading the affected
  // day's bar again. Validated day bars open at NY midnight (04/05 UTC).
  // Apply a stale row's restriction to all buckets containing that day.
  const daily=data.windows['1Y']
  for(const [time,seen] of Object.entries(daily?.dailyObservedAfterNyDay??{})){
    const day=time.slice(0,10)
    if(dates[day]&&utcKey(seen)<=dates[day])active.add(day)
  }
  const masked=h=>{
    const seen=utcKey(h.asOf)
    return maskHistoryDates(h,Object.keys(dates).filter(day=>active.has(day)||dates[day]>=seen))
  }
  const state={generation,dates,daily:{...prior.daily},windows:{},intraday:{...prior.intraday}},windows={},withdrawnAt={}
  let rejected=false,changed=false,merged=false
  for(const [id,h] of Object.entries(data.windows)){
    const old=prior.windows?.[id]
    let row=h,clock=old,maskedOut=false
    if(h){
      const next={generation,asOf:utcKey(h.asOf),through:utcKey(h.fetchedThrough),observation:observation(masked(h)||h)}
      if(regressed(old,next,prior.generation)){
        rejected=true
        const available=previous?.windows[id]
        row=!old.empty&&available&&utcKey(available.asOf)===old.asOf&&
          utcKey(available.fetchedThrough)===old.through?available:null
      }else{
        clock=old?.withdrawnAt?{...next,withdrawnAt:old.withdrawnAt}:next
        changed||=old?.empty||old?.asOf!==next.asOf||old?.through!==next.through||!previous
      }
    }
    if(row){
      const clean=masked(row)
      changed||=clean!==row
      maskedOut=!clean
      if(clean&&clean!==row)clock={...clock,observation:observation(clean)}
      row=clean
    }
    if(id==='1Y'&&row)row=protectDaily(row,state.daily,previous?.windows[id])
    // A synthetically empty fallback after reload is not a new withdrawal.
    if(!h||maskedOut){
      const stop=utcKey(data.withdrawnAt?.[id])||generation
      changed||=!old?.empty||stop>old.withdrawnAt
      clock={...clock,generation,empty:true,withdrawnAt:old?.withdrawnAt>stop?old.withdrawnAt:stop}
      merged||=clock.withdrawnAt!==stop
    }
    if(!row&&clock?.withdrawnAt)withdrawnAt[id]=clock.withdrawnAt
    state.windows[id]=clock
    windows[id]=row
    merged||=row!==h
  }
  // Neither a null window nor a later asOf proves a revoked daily row.
  // Retain its cutoff across reloads until the date leaves the daily range.
  const first=windows['1Y']?.requestedStart.slice(0,10)
  for(const [day,stop] of Object.entries(dates)){
    if(first&&day<first&&!active.has(day)&&
       Object.values(state.windows).every(w=>w.empty?w.withdrawnAt>=stop:w.asOf>stop))delete dates[day]
  }
  let result=data
  if(merged){
    const clean={version:1,symbol,generatedAt:data.generatedAt,windows}
    if(Object.values(windows).filter(h=>!h).length===Object.keys(withdrawnAt).length)clean.withdrawnAt=withdrawnAt
    if(active.size&&active.size<=720)clean.affectedAt=Object.fromEntries([...active].map(day=>[day,dates[day]]))
    result=readLongHistory(symbol,clean)
  }
  // A day can migrate from the primary week to w1 on the next trading day.
  const week=result.windows['1W']
  if(week){
    for(const [day,record] of dayRecords(week,generation)){
      const earlier=state.intraday[day]
      if(!earlier||record.asOf>earlier.asOf)state.intraday[day]=record
    }
  }
  // Thirteen trading weeks plus room for a rolling change of the base date.
  for(const day of Object.keys(state.intraday).sort().slice(0,-96))delete state.intraday[day]
  clocks.set(symbol,state)
  try{sessionStorage.setItem(clockKey(symbol),JSON.stringify(state))}catch{}
  // Keep accepted pages and their viewport across identical polling responses.
  if(rejected&&!changed)return null
  if(previous&&generation===utcKey(previous.generatedAt)&&JSON.stringify(previous)===JSON.stringify(result))return previous
  return result
}

function dayRecords(h,generation){
  const sessions=h.regularCalendar.sessions
  const groups=new Map(sessions.map(s=>[s.tradingDate,[]]))
  for(const bar of h.bars)groups.get(bar.time.slice(0,10)).push([bar.time,...values(bar)])
  return sessions.map(({tradingDate:day,opensAt})=>{
    const rows=groups.get(day),open=Date.parse(opensAt)
    // Compare a detached quarter against the last accepted correction even
    // after clearing the weekly view. Only digests survive a tab reload.
    const archiveHash=checksum(rows.map(([time,...ohlcv])=>[(Date.parse(time)-open)/60000,...ohlcv]))
    return [day,{asOf:utcKey(h.asOf),generation,hash:checksum(rows),archiveHash,
      affected:h.historyAffectedTradingDates.includes(day)}]
  })
}

// Both the page number and its ending date move. Compare observations per
// trading day, committing clocks only after every session on this page passes.
export function verifyOlderWeek(root,h,lastDay,{commit=true}={}){
  const state=lastClock(root.symbol),generation=utcKey(root.generatedAt)
  const main=state.windows?.['1W']
  if(state.generation!==generation||!main||main.empty||main.generation!==generation)
    throw Error('Stale history root')
  const intraday={...state.intraday}
  if(!h){
    const first=new Date(Date.parse(lastDay)-6*86400000).toISOString().slice(0,10)
    for(const day of tradingCalendar.dates){
      if(day>=first&&day<=lastDay)intraday[day]={asOf:generation,generation,withdrawnAt:generation}
    }
  }else{
    const asOf=utcKey(h.asOf)
    if(main.withdrawnAt>=asOf)throw Error('Withdrawn primary history')
    checkWeekDays(root,h,state,asOf)
    for(const [day,record] of dayRecords(h,generation)){
      const prev=intraday[day]
      if(prev&&(prev.withdrawnAt>=asOf||prev.asOf>asOf||
        (prev.asOf===asOf||prev.generation===generation)&&record.hash!==prev.hash))
        throw Error('Withdrawn or conflicting earlier day')
      intraday[day]=record
    }
  }
  if(!commit)return
  state.intraday=intraday
  try{sessionStorage.setItem(clockKey(root.symbol),JSON.stringify(state))}catch{}
}

// A snapshot of an older quarter must not revive a later withdrawal, even
// after it has fallen outside the current week's calendar.
export function archiveExclusions(root,asOf,daily,file,before){
  const state=lastClock(root.symbol)
  const withdrawn=new Set([...Object.keys(root.affectedAt??{}),...Object.keys(state.dates??{})])
  for(const w of Object.values(root.windows)){
    for(const day of w?.historyAffectedTradingDates??[])withdrawn.add(day)
  }
  if(!daily){
    const seen=utcKey(asOf)
    for(const [day,clock] of Object.entries(state.intraday??{})){
      if(clock.affected||clock.withdrawnAt>=seen)withdrawn.add(day)
    }
    for(const [day,bars] of file?.days??[]){
      if(before&&day>=before)break
      const clock=state.intraday?.[day]
      if(clock?.asOf>=seen&&clock.archiveHash!==checksum(bars))withdrawn.add(day)
    }
  }
  return withdrawn
}

function checkWeekDays(root,h,state,asOf){
  const excluded=new Set([...Object.keys(root.affectedAt??{}),...h.historyAffectedTradingDates])
  for(const w of Object.values(root.windows))for(const day of w?.historyAffectedTradingDates??[])excluded.add(day)
  for(const row of h.bars){
    // US regular market hours fall on the same UTC and New York date.
    const day=row.time.slice(0,10)
    if(excluded.has(day)||state.dates?.[day]>=asOf)throw Error('Withdrawn history day')
  }
}

export function useHistoryFeed(React,symbol,enabled){
  const [feed,setFeed]=React.useState(()=>({symbol,data:files.get(symbol)?.data,state:'loading'}))
  const retry=React.useRef(null)
  const online=onPublicSite()
  React.useEffect(()=>{
    if(!enabled||!online)return
    let pending
    const display=state=>setFeed({symbol,state,data:files.get(symbol)?.data})
    function cancel(){
      if(pending){clearTimeout(pending.timer);pending.controller.abort();pending=null}
    }
    async function load(force=false){
      if(document.hidden||pending)return
      const last=files.get(symbol)
      if(!force&&last&&Date.now()-last.checked>=0&&Date.now()-last.checked<cooldown){
        display('ready')
        return
      }
      const task={controller:new AbortController()}
      pending=task
      task.timer=setTimeout(()=>{if(pending===task){cancel();display('offline')}},20000)
      if(!last)display('loading')
      try{
        const url=historyUrl(symbol,Date.now())
        const res=await fetch(force?url.replace(/v=\d+$/,'v='+Date.now()):url,{credentials:'omit',redirect:'error',
          referrerPolicy:'no-referrer',cache:'no-store',signal:task.controller.signal})
        if(!res.ok)throw Error('http')
        const body=await res.text()
        if(pending!==task||document.hidden)return
        if(body.length>524288)throw Error('size')
        const data=acceptHistory(symbol,JSON.parse(body),files.get(symbol)?.data)
        if(!data){display('older');return}
        files.set(symbol,{data,checked:Date.now()})
        display('ready')
      }catch{if(pending===task)display('offline')}
      finally{
        clearTimeout(task.timer)
        if(pending===task)pending=null
      }
    }
    const refresh=()=>load(true)
    const visibility=()=>document.hidden?cancel():load()
    retry.current=refresh
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('online',refresh)
    const timer=setInterval(refresh,cooldown)
    load()
    return ()=>{
      cancel();clearInterval(timer);retry.current=null
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('online',refresh)
    }
  },[symbol,online,enabled])
  const current=feed.symbol===symbol?feed:{state:'loading'}
  return {data:current.data,state:online?current.state:'local',retry:()=>retry.current?.()}
}

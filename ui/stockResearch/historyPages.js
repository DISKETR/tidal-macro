import {utcKey} from '../watchHistoryControl.js'
import {regularBreaks} from '../watchPeriodPresentation.js'
import {longSeries,readLongHistory} from './longPeriods.js'
import {historyUrl,verifyOlderWeek} from './historyFeed.js'
import {tradingCalendar} from './usTradingDates.js'

export const maxPages=12
const empty=[]
const required=['version','symbol','generatedAt','baseDate','page','window']
const check=ok=>{if(!ok)throw Error('Invalid earlier IEX history')}
const parentOf=new WeakMap()
function checkChain(root,pages){
  check(pages.length<=maxPages&&pages.every((page,i)=>parentOf.get(page)===(i?pages[i-1]:root)))
}

export function pageUrl(symbol,index,now){
  check(Number.isInteger(index)&&index>0&&index<=maxPages)
  return historyUrl(symbol,now).replace('.json?', '.w'+index+'.json?')
}

// The seven-day period is defined by NY calendar dates, not elapsed UTC hours.
// A holiday can move the end of the preceding window back several days.
function validateCalendar(window,before){
  const start=window.requestedStart.slice(0,10)
  const dates=tradingCalendar.dates.filter(d=>d>=start&&d<before)
  const sessions=window.regularCalendar.sessions
  check(start>=tradingCalendar.from&&before<=tradingCalendar.to&&dates.length===sessions.length)
  for(const [i,s] of sessions.entries()){
    check(s.tradingDate===dates[i]&&Date.parse(s.closesAt)-Date.parse(s.opensAt)===
      (tradingCalendar.short.includes(s.tradingDate)?210:390)*60000)
  }
  const end=utcKey(sessions.at(-1).closesAt)
  check(utcKey(window.requestedEnd)===end&&utcKey(window.fetchedThrough)===end&&utcKey(window.asOf)>=end)
}

function inspectWeek(root,pages,raw){
  checkChain(root,pages)
  const main=root.windows['1W'],previous=pages.at(-1)?.windows['1W']||main
  check(main&&raw&&Object.keys(raw).length===required.length&&required.every(k=>Object.hasOwn(raw,k)))
  check(raw.version===1&&raw.symbol===root.symbol&&raw.baseDate===main.tradingDate&&
    raw.generatedAt===root.generatedAt&&raw.page===pages.length+1&&raw.page<=maxPages)
  const before=previous.requestedStart.slice(0,10)
  const lastDay=tradingCalendar.dates.filter(day=>day<before).at(-1)
  check(lastDay&&before<=tradingCalendar.to)
  if(raw.window===null)return {page:null,lastDay}
  // Project each page separately. Never relax the row cap or the proof rules
  // of the primary file, and never advance its clocks with an earlier week.
  const windows={'1W':raw.window,'1Y':null,'5Y':null,ALL:null}
  const page=readLongHistory(root.symbol,{version:1,symbol:root.symbol,generatedAt:root.generatedAt,windows})
  check(raw.window.tradingDate===lastDay)
  validateCalendar(raw.window,before)
  check(utcKey(raw.window.requestedEnd)<utcKey(previous.requestedStart))
  return {page,lastDay}
}

function acceptWeek(root,pages,{page,lastDay}){
  // Recheck at handoff. A different response may have withdrawn this page
  // after it arrived, or a new generation may have replaced the root.
  verifyOlderWeek(root,page?.windows['1W']??null,lastDay)
  if(page)parentOf.set(page,pages.at(-1)??root)
  return page
}

export function readEarlierWeek(root,pages,raw){
  return acceptWeek(root,pages,inspectWeek(root,pages,raw))
}

export function pageSeries(root,pages,mode){
  checkChain(root,pages)
  const latest=longSeries(root,mode,'1W')
  if(!pages.length||!latest.rows.length)return latest
  const parts=pages.slice().reverse().map(p=>longSeries(p,mode,'1W')).concat(latest)
  const rows=parts.flatMap(p=>p.rows)
  const breaks=regularBreaks(rows)
  for(const part of parts)for(const time of part.breaks||[])breaks.add(time)
  // Even if the first session was withdrawn or sparse, the rolling feed
  // owns the entire requested window when it overlaps a static quarter.
  return {...latest,rows,breaks,requestedStart:pages.at(-1).windows['1W'].requestedStart,
    affectedDates:parts.flatMap(p=>p.affectedDates)}
}

// Hourly views can fill their initial viewport and warm one more page.
// Repeated edge hits share that request. Other gestures cancel automatic
// panning without discarding a validated response.
export function useEarlierWeeks(React,root,mode,enabled,onLoaded,refreshRoot,resume=null){
  const {useState,useRef,useLayoutEffect}=React
  const [loaded,save]=useState(()=> {
    if(!resume || resume.root!==root)return null
    try{
      checkChain(root,resume.pages)
      for(const page of resume.pages)verifyOlderWeek(root,page.windows['1W'],null,{commit:false})
      return resume
    }catch{return null}
  }),pending=useRef(null)
  const [status,show]=useState('idle')
  const hasRoot=Boolean(root?.windows['1W'])
  const pages=hasRoot&&loaded?.root===root?loaded.pages:empty
  const done=pages.length===maxPages||hasRoot&&loaded?.root===root&&loaded.end
  function abort(){
    const task=pending.current
    if(task){
      pending.current=null
      clearTimeout(task.timer)
      task.cancel?.()
      task.controller.abort()
    }
  }
  useLayoutEffect(()=>{
    show('idle')
    const hide=()=>{if(document.hidden){abort();show('idle')}}
    document.addEventListener('visibilitychange',hide)
    return ()=>{abort();document.removeEventListener('visibilitychange',hide)}
  },[root,mode,enabled])
  function intent(held){
    const task=pending.current
    if(!task)return
    // A new contact pauses delivery. Keep the last completed edge swipe
    // until another release replaces it. A tap or pointercancel contributes
    // no motion. Explicit navigation, pinch and reversal invalidate it.
    if(!held||!task.pan?.requiredBars)task.pan=null
    if(held)task.held=held
  }
  function reset(){
    abort()
    save(null)
    show('idle')
  }
  function request(list,background){
    const url=pageUrl(root.symbol,list.length+1,Date.now())
    const task={controller:new AbortController(),background,list,url}
    pending.current=task
    task.timer=setTimeout(()=>{
      if(pending.current===task){abort();if(!task.background)show('error')}
    },20000)
    task.result=(async()=>{
      const endpoint=status==='error'?url.replace(/v=\d+$/,'v='+Date.now()):url
      const response=await fetch(endpoint,{signal:task.controller.signal,cache:'no-store',credentials:'omit',
        referrerPolicy:'no-referrer',redirect:'error'})
      check(response.ok)
      const body=await response.text()
      check(pending.current===task&&!document.hidden&&body.length<=524288)
      clearTimeout(task.timer) // The network deadline excludes an active contact.
      // Do not parse and project a week in the middle of an hourly drag.
      if(task.held)await task.held
      check(pending.current===task&&!document.hidden)
      const raw=JSON.parse(body)
      if(raw?.symbol===root.symbol&&utcKey(raw.generatedAt)>utcKey(root.generatedAt))return {changed:true}
      const ready=inspectWeek(root,list,raw)
      // A verified withdrawal must survive a reset even if the user switches
      // to a static quarter without actually displaying the prefetched week.
      if(task.background)verifyOlderWeek(root,ready.page?.windows['1W']??null,ready.lastDay)
      return ready
    })().catch(()=>{
      if(task.background&&pending.current===task)pending.current=null
      return null
    }).finally(()=>clearTimeout(task.timer))
    return task
  }
  function prefetch(list){
    if((mode!=='1Hour'&&mode!=='4Hour')||!enabled||!hasRoot||document.hidden||pending.current||list.length>=maxPages||
       globalThis.navigator?.connection?.saveData)return
    request(list,true)
  }
  function warm(){
    if(!done&&status==='idle')prefetch(pages)
  }
  async function refresh(){
    // A CDN handover can expose a new page before the primary file. Force
    // a fresh read of the primary instead of retrying the mismatched pair.
    show('loading')
    await refreshRoot()
    show(current=>current==='loading'&&!pending.current?'changed':current)
  }
  function load(pan){
    if(!enabled||!hasRoot||document.hidden||done)return Promise.resolve()
    if(pending.current){
      if(!pending.current.background){
        // Every edge release waits for the same commit, even though only
        // the last gesture may reposition the viewport when it arrives.
        pending.current.pan=pan
        return pending.current.completion
      }
      if(pending.current.list!==pages||pending.current.url!==pageUrl(root.symbol,pages.length+1,Date.now()))abort()
    }
    if(status==='changed')return refresh()
    const task=pending.current??request(pages,false)
    task.background=false
    task.pan=pan
    task.completion=commit(task)
    show('loading')
    return task.completion
  }
  async function commit(task,count=0,verified=[]){
    try{
      // A cancelled request may still have a queued or stalled response.
      // Release all waiters immediately without promoting that late page.
      const cancelled=new Promise(resolve=>{task.cancel=resolve})
      const result=await Promise.race([task.result,cancelled])
      // A response may already have been projected before the next press.
      if(task.held)await Promise.race([task.held,cancelled])
      if(task!==pending.current||document.hidden)return
      check(result)
      if(result.changed){
        show('changed')
        return
      }
      const page=acceptWeek(root,task.list,result)
      const next=task.list.slice()
      if(page){
        const added=longSeries(page,mode,'1W')
        check(added.rows.length>0)
        next.push(page)
        count+=added.rows.length
        // Only an explicit hourly edge drag requests multiple weeks. Keep the
        // original viewport mounted and expose a single completion promise.
        if((mode==='4Hour'||mode==='1Hour')&&task.pan?.requiredBars>count&&next.length<maxPages){
          let pan=task.pan
          // During repeated swipes, fill the exposed area with each verified
          // batch. Rebase the outstanding distance on that batch's first bar.
          if(pan.span){
            for(const {page,lastDay} of verified)verifyOlderWeek(root,page.windows['1W'],lastDay)
            const fraction=pan.fraction-count/pan.span
            save({root,pages:next,end:false})
            onLoaded({...pan,remaining:fraction,completion:task.completion})
            pan={...pan,time:Date.parse(added.rows[0].time),fraction,requiredBars:pan.requiredBars-count}
            count=0
          }
          const more=request(next,false)
          more.pan=pan
          more.completion=task.completion
          return commit(more,count,[...verified,result])
        }
      }
      // Earlier responses might have been withdrawn during the next fetch.
      for(const {page,lastDay} of verified)verifyOlderWeek(root,page.windows['1W'],lastDay)
      save({root,pages:next,end:!page})
      if(count&&task.pan){
        onLoaded(task.pan)
        pending.current=null
        if(page)prefetch(next)
      }
      show('idle')
    }catch{
      if(task===pending.current)show('error')
    }finally{
      clearTimeout(task.timer)
      if(task===pending.current)pending.current=null
    }
  }
  return {pages,load,warm,intent,reset,loaded:loaded?.root===root?loaded:null,state:done?'end':status}
}

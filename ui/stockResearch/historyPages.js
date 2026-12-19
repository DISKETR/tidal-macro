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

export function readEarlierWeek(root,pages,raw){
  checkChain(root,pages)
  const main=root.windows['1W'],previous=pages.at(-1)?.windows['1W']||main
  check(main&&raw&&Object.keys(raw).length===required.length&&required.every(k=>Object.hasOwn(raw,k)))
  check(raw.version===1&&raw.symbol===root.symbol&&raw.baseDate===main.tradingDate&&
    raw.generatedAt===root.generatedAt&&raw.page===pages.length+1&&raw.page<=maxPages)
  const before=previous.requestedStart.slice(0,10)
  const lastDay=tradingCalendar.dates.filter(day=>day<before).at(-1)
  check(lastDay&&before<=tradingCalendar.to)
  if(raw.window===null){
    verifyOlderWeek(root,null,lastDay)
    return null
  }
  // Project each page separately. Never relax the row cap or the proof rules
  // of the primary file, and never advance its clocks with an earlier week.
  const windows={'1W':raw.window,'1Y':null,'5Y':null,ALL:null}
  const page=readLongHistory(root.symbol,{version:1,symbol:root.symbol,generatedAt:root.generatedAt,windows})
  check(raw.window.tradingDate===lastDay)
  validateCalendar(raw.window,before)
  check(utcKey(raw.window.requestedEnd)<utcKey(previous.requestedStart))
  verifyOlderWeek(root,raw.window,lastDay)
  parentOf.set(page,pages.at(-1)??root)
  return page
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

// The 4h view can request an older page without a pan to fill its initial
// viewport. Repeated edge hits share that request. Other gestures cancel
// automatic panning without discarding a validated response.
export function useEarlierWeeks(React,root,mode,enabled,onLoaded,refreshRoot){
  const {useState,useRef,useLayoutEffect}=React
  const [loaded,save]=useState(null),pending=useRef(null)
  const [status,show]=useState('idle')
  const hasRoot=Boolean(root?.windows['1W'])
  const pages=hasRoot&&loaded?.root===root?loaded.pages:empty
  const done=pages.length===maxPages||hasRoot&&loaded?.root===root&&loaded.end
  function abort(){
    const task=pending.current
    if(task){
      pending.current=null
      clearTimeout(task.timer)
      task.controller.abort()
    }
  }
  useLayoutEffect(()=>{
    show('idle')
    const hide=()=>{if(document.hidden){abort();show('idle')}}
    document.addEventListener('visibilitychange',hide)
    return ()=>{abort();document.removeEventListener('visibilitychange',hide)}
  },[root,mode,enabled])
  function intent(){
    if(pending.current)pending.current.pan=null
  }
  function reset(){
    abort()
    save(null)
    show('idle')
  }
  async function load(pan){
    if(!enabled||!hasRoot||document.hidden||done)return
    if(pending.current){pending.current.pan=pan;return}
    if(status==='changed'){
      // A CDN handover can expose a new page before the primary file. Force
      // a fresh read of the primary instead of retrying the mismatched pair.
      show('loading')
      await refreshRoot()
      show(current=>current==='loading'&&!pending.current?'changed':current)
      return
    }
    const task={controller:new AbortController(),pan}
    pending.current=task
    show('loading')
    task.timer=setTimeout(()=>{if(pending.current===task){abort();show('error')}},20000)
    try{
      const url=pageUrl(root.symbol,pages.length+1,Date.now())
      const request=status==='error'?url.replace(/v=\d+$/,'v='+Date.now()):url
      const response=await fetch(request,{signal:task.controller.signal,cache:'no-store',credentials:'omit',
        referrerPolicy:'no-referrer',redirect:'error'})
      check(response.ok)
      const body=await response.text()
      if(task!==pending.current||document.hidden)return
      check(body.length<=524288)
      const raw=JSON.parse(body)
      if(raw?.symbol===root.symbol&&utcKey(raw.generatedAt)>utcKey(root.generatedAt)){
        show('changed')
        return
      }
      const page=readEarlierWeek(root,pages,raw)
      if(!page){
        save({root,pages,end:true})
      }else{
        const added=longSeries(page,mode,'1W')
        check(added.rows.length>0)
        save({root,pages:[...pages,page]})
        if(task.pan)onLoaded(task.pan)
      }
      show('idle')
    }catch{
      if(task===pending.current)show('error')
    }finally{
      clearTimeout(task.timer)
      if(task===pending.current)pending.current=null
    }
  }
  return {pages,load,intent,reset,state:done?'end':status}
}

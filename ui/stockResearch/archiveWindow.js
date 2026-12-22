import {readArchive,readQuarter,archiveRows} from './archiveSeries.js'
import {archiveExclusions} from './historyFeed.js'
import {listedUS} from './publicIexModel.js'
import {regularBreaks} from '../watchPeriodPresentation.js'
import {nextListedDay} from './usTradingDates.js'

const base='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-chart-archive-v1/'
const check=ok=>{if(!ok)throw Error('Invalid archive window')}
const empty=[]
// Only the pending-to-render handoff is reusable. Each fetch and each
// refreshed rolling root creates a different view object.
const prepared=new WeakMap()
export const quarterText=id=>id.slice(0,4)+' 年 '+(1+(Number(id.slice(5))-1)/3)+' 季度'

async function request(name,signal){
  const r=await fetch(base+name+'.json',{signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
  check(r.ok)
  const text=await r.text()
  check(text.length<=524288)
  return JSON.parse(text)
}

// A quarter is the unit of navigation. Never put a hundred thousand SVG
// candles in the DOM. Switch the whole window only after validating the file.
export async function fetchWindow(root,daily,choice,previous,signal){
  const {symbol}=root
  check(listedUS(symbol))
  const manifest=previous?.manifest??readArchive(symbol,await request(symbol,signal))
  check(manifest.symbol===symbol)
  if(daily)return {root,daily,manifest}
  const options=manifest.quarters
  check(options.length)
  const quarter=choice==='first'?options.at(-1):choice==='back'?
    options.find(q=>q+'-01'<previous.before):choice
  check(options.includes(quarter))
  const file=readQuarter(manifest,await request(symbol+'.'+quarter,signal))
  check(file.quarter===quarter)
  return {root,daily,manifest,quarter,file}
}

export function projectWindow(window,mode,live){
  const {manifest,root,quarter,file,daily}=window
  const source=root.windows[daily?'1Y':'1W']
  // All validated pages take precedence, including a missing first session.
  // A stale copy is blocked in the archive, not in the corrected live feed.
  const cutoff=(live.requestedStart??source.requestedStart).slice(0,10)
  const blocked=archiveExclusions(root,manifest.asOf,daily,file,cutoff)
  for(const row of live.rows)blocked.delete(row.tradingDate)
  for(const day of live.affectedDates)blocked.add(day)
  const earlier=prepared.get(window)
  if(earlier?.mode===mode&&earlier.live===live&&earlier.data.affectedDates.length===blocked.size&&
     earlier.data.affectedDates.every(day=>blocked.has(day)))return earlier.data
  const archived=archiveRows(manifest,file?[file]:empty,mode,cutoff,blocked)
  if(daily){
    const rows=archived.concat(live.rows)
    const breaks=new Set(live.breaks)
    for(let i=1;i<rows.length;i++){
      if(!nextListedDay(rows[i-1].tradingDate,rows[i].tradingDate))breaks.add(Date.parse(rows[i].time))
    }
    return {...live,rows,breaks,affectedDates:[...blocked]}
  }
  const inQuarter=row=>row.tradingDate.slice(0,4)===quarter.slice(0,4)&&
    Math.floor((Number(row.tradingDate.slice(5,7))-1)/3)===Math.floor(Number(quarter.slice(5))/3)
  const rows=archived.concat(live.rows.filter(inQuarter))
  return {rows,asOf:manifest.asOf,breaks:regularBreaks(rows),affectedDates:[...blocked]}
}

export function useArchiveWindow(React,root,mode,enabled,live,onChange,resume=null){
  const {useState,useRef,useLayoutEffect,useMemo}=React
  const daily=mode==='1Day'
  const [loaded,set]=useState(resume),[state,status]=useState('idle')
  const task=useRef(null)
  // A newer rolling snapshot can update the overlap without changing the
  // selected quarter. Never keep an old projection after a withdrawal.
  const candidate=useMemo(()=>{
    if(!enabled||!root?.windows[daily?'1Y':'1W']||!live?.rows.length||
      loaded?.root.symbol!==root.symbol||loaded.daily!==daily)return null
    return loaded.root===root?loaded:{...loaded,root}
  },[enabled,root,daily,loaded,live])
  const result=useMemo(()=>candidate?projectWindow(candidate,mode,live):null,[candidate,mode,live])
  const current=result?.rows.length?candidate:null
  const data=current?result:null
  const options=current?.manifest.quarters||empty
  const index=current?options.indexOf(current.quarter):-1
  function cancel(){
    const pending=task.current
    task.current=null
    if(pending){clearTimeout(pending.timer);pending.controller.abort()}
  }
  function intent(){if(task.current){cancel();status('idle')}}
  function reset(){cancel();set(null);status('idle')}
  useLayoutEffect(()=>{
    if(loaded!==current)set(current)
    status('idle')
    const hide=()=>{if(document.hidden)intent()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{cancel();document.removeEventListener('visibilitychange',hide)}
  },[root,daily,enabled,mode])
  async function load(choice='first'){
    if(!enabled||!root||!root.windows[daily?'1Y':'1W']||document.hidden)return
    cancel()
    const req={controller:new AbortController()}
    task.current=req
    req.timer=setTimeout(()=>{if(req===task.current){cancel();status('error')}},30000)
    status('loading')
    try{
      const prev=choice==='back'?{before:live.rows[0].tradingDate}:current
      const view=await fetchWindow(root,daily,choice,prev,req.controller.signal)
      if(req!==task.current)return
      const data=projectWindow(view,mode,live)
      if(!data.rows.length)throw Error('No verified rows')
      prepared.set(view,{mode,live,data})
      set(view);status('idle');onChange(choice)
    }catch{
      if(req===task.current)status('error')
    }finally{
      clearTimeout(req.timer)
      if(req===task.current)task.current=null
    }
  }
  return {current,data,state,load,reset,intent,options,index}
}

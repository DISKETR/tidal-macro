import {normalBars,num,money} from './watchlist.js'
import {compactBars,completeOHLC,lineBasis} from './watchChartModel.js'
import {chartWindowSlots,chartWindowFrame,panChartWindow,zoomChartWindow,shiftCandles,historyPanWindow,visibleWindow} from './watchChartWindow.js'
import {volumeDirection,volumeAxisTicks,volumeAxisLabel} from './watchVolumeDisplay.js'
import {chartAmount,chartDatum,chartIndexAt,chartMoment,chartReadout,findChartMoment,marketStamp} from './watchMarketDetailModel.js'
import {createCandleInfo} from './stockResearch/candleInfo.jsx'
import {nextListedDay,tradingCalendar} from './stockResearch/usTradingDates.js'

const W=640,P=279,V=73,G=15,T=P+G+V
// At 320 the plot is at least 346 CSS px high. Zero's label sits fully
// above the floor; another centered 13px label needs 1.5 line heights.
const volumeMinHalfRatio=(13*1.5)/(346*(V-18)/T)
const timeTick=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const dateTick=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',month:'2-digit',day:'2-digit'})
const datePart=t=>dateTick.format(t)
const longDate=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/New_York'})
function nyIsoDay(t){
  const p=Object.fromEntries(longDate.formatToParts(t).map(({type,value})=>[type,value]))
  return [p.year,p.month,p.day].join('-')
}
function atBucket(layers,t){
  return layers.filter(o=>o.segments.length||o.label).map(o=>({n:o.n,label:o.label,color:o.color,point:t==null?null:
    o.segments.find(g=>g[0]?.time<=t&&t<=g.at(-1)?.time)?.find(p=>p.time===t)||null}))
}
const tickFormats=[]
function staticPriceFormatter(step){
  const n=Math.min(8,Math.max(2,Math.ceil(-Math.log10(step))))
  return tickFormats[n]??=new Intl.NumberFormat('en-US',{minimumFractionDigits:n,maximumFractionDigits:n})
}
const cursorMemory=new Map(),paneMemory=new Map()
export function clearPrivateChartMemory(){
  cursorMemory.clear()
  paneMemory.clear()
}
function savePane(key,anchor,capacity){
  paneMemory.delete(key)
  if(!anchor&&!capacity)return
  paneMemory.set(key,{anchor,capacity})
  if(paneMemory.size>48)paneMemory.delete(paneMemory.keys().next().value)
}
function remember(key,t,withdrawn=false,review=null){
  cursorMemory.delete(key)
  if(t==null)return
  cursorMemory.set(key,{at:t,withdrawn,review})
  if(cursorMemory.size>64)cursorMemory.delete(cursorMemory.keys().next().value)
}
// Only a complete exchange interval can carry a selection. Its true end
// matters on shortened trading days and for the final 30-minute hourly bar.
function reviewable(row){
  return row?.tradingDate&&row.intervalEnded&&completeOHLC(row)&&!row.provisional&&!row.formingTrade&&
    !row.inProgress&&!row.coverageLag&&!row.slotsMissing&&!row.unusableCloseFraction&&Date.parse(row.endTime)>Date.parse(row.time)
}
function tailLength(row){
  const minutes=(chartMoment(row.endTime)-chartMoment(row.time))/60000
  if(!Number.isInteger(minutes)||minutes<1)return ''
  const hours=Math.floor(minutes/60),rest=minutes%60
  return (hours?hours+'小时':'')+(rest?rest+'分':'')
}
const candleTone=b=>!completeOHLC(b)?'flat':b.close>b.open?'up':b.close<b.open?'down':'flat'
const compactVolume=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1})
const volumeMeanFormat=new Intl.NumberFormat('en-US',{maximumFractionDigits:1})
const preciseVolumeMean=n=>volumeMeanFormat.format(n)
const legendVolume=(n,precise)=>n>=1e15?volumeAxisLabel(n):n>=100_000?compactVolume.format(n):precise(n)
const axisFormat=new Intl.NumberFormat('en-US',{maximumSignificantDigits:6})
const deltaFormat=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:4,signDisplay:'exceptZero'})
const axisAmount=n=>num(n)?axisFormat.format(n):'—'
const priceFormat=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:20})
const priceText=n=>num(n)?priceFormat.format(n):'—'
const sessionStyles={
  all:{label:'跨时段',color:'#9ca3af'},
  overnight:{label:'夜盘',color:'#9982f7'},
  pre:{label:'盘前',color:'#e6ae50'},
  regular:{label:'盘中',color:'#639cf7'},
  post:{label:'盘后',color:'#45b8b1'}
}
const sessionMinutes={'1分钟':1,'5分钟':5,'15分钟':15,'1小时':60,'4小时':240}
const sameSession=(a,b)=>a.tradingDate===b.tradingDate&&a.session===b.session
const empty=[]
function stopPress(g){
  if(!g)return
  clearTimeout(g.timer)
  g.resume?.()
  if(g.raf!=null)cancelAnimationFrame(g.raf)
  g.raf=null
}
// Move only observed marks past a loaded edge. Follow short pulls exactly,
// then ease into a bounded gap while awaiting a verified earlier week.
function dampPull(pull,width,carry=0){
  const linear=Math.max(width*.72,carry),extra=Math.max(.001,width*.86-linear)
  return pull<=linear?pull:linear+extra*(1-Math.exp((linear-pull)/extra))
}
function edgeOffset(g,dx){
  if(!g.edge)return 0
  const pull=Math.max(0,dx-g.edge.start)
  // A single hourly pull on a zoomed-out chart can span
  // several weeks, while keeping some real marks visible at the limit.
  if(g.edge.multiWeek){
    // A reverse drag consumes the visible gap immediately, including when
    // the previous pull ended deep in the damped region.
    return dampPull(pull,g.width,g.carry)*W/g.edge.width
  }
  const extra=Math.max(1,Math.min(140,g.edge.width*.34)-40)
  return (pull<=40?pull:40+extra*(1-Math.exp((40-pull)/extra)))*W/g.edge.width
}
function clipStudies(layers,ts,frame){
  if(!frame||!ts.length)return layers
  const first=ts[0],last=ts.at(-1),visible=new Set(ts)
  return layers.map(layer=>({...layer,segments:layer.segments.flatMap(points=>{
    if(!points.length||points[0].time>last||points.at(-1).time<first)return []
    let lo=0,hi=points.length
    while(lo<hi){
      const mid=(lo+hi)>>>1
      if(points[mid].time<first)lo=mid+1
      else hi=mid
    }
    const group=[]
    for(let i=lo;i<points.length&&points[i].time<=last;i++)if(visible.has(points[i].time))group.push(points[i])
    return group.length?[group]:[]
  })}))
}
// Only collapse a confirmed close-to-open transition. An omitted opening
// bucket or a missing session is still shown as a gap, including on half days.
function regularClosures(rows,times){
  const result=new Set()
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i],close=chartMoment(a.endTime)
    if(close!=null&&nextListedDay(a.tradingDate,b.tradingDate)&&
      timeTick.format(close)===(tradingCalendar.short.includes(a.tradingDate)?'13:00':'16:00')&&
      timeTick.format(times[i])==='09:30')result.add(times[i])
  }
  return result
}
// A full trading day can contain 1,440 real minutes. Never compact them
// into mixed-session candles, even when the caller has no explicit gaps.
function sessionBreaks(rows,times,bucketSpan,provided){
  const breaks=new Set(provided)
  for(let i=1;i<rows.length;i++){
    const prev=rows[i-1],row=rows[i]
    const end=chartMoment(prev.endTime)??times[i-1]+(sessionMinutes[bucketSpan]||1)*60000
    if(!sameSession(prev,row)||end!==times[i]||prev.slotsMissing||row.slotsMissing)breaks.add(times[i])
  }
  return breaks
}
const plotColor=(b,flat='currentColor')=>{
  const tone=candleTone(b)
  return tone==='up'?'var(--watch-up)':tone==='down'?'var(--watch-down)':flat
}

export function createMarketChart(React){
  const CandleInfo=createCandleInfo(React)
  return function MarketChart({symbol,range,interval=null,bars,previousClose,latestQuote=null,view,bucketSpan=null,rangeLabel,lastBars=null,allExplicit=false,onWindowZoom,onBarCountChange,affectedDates=empty,exactBreaks:providedBreaks=null,derived=false,suspend=false,overlays=empty,volumeOverlays=empty,clearToken,onPicked,terminal=false,memoryScope,viewportScope,sessions=false,allSessions=false,onBrowseHistory,onReachStart,onReachEnd,onReturnRecent,onViewportIntent,ignorePress,startPan=0,moreHistory=false,reviewRef,archived=false}){
    const {useMemo,useRef,useState}=React
    const dateBucket=['1日','1周','1月'].includes(bucketSpan)?bucketSpan:null,dayMode=dateBucket==='1日'
    const terminalDate=terminal&&!!dateBucket&&range!=='1D'
    const terminalWeek=terminal&&!dateBucket&&range==='1W'
    const sessionChart=terminal&&sessions&&!dateBucket&&(range==='1D'||range==='1W')
    const measureTicks=terminalDate||terminalWeek||sessionChart
    const grainMark=bucketSpan?(view==='line'?'每点'+bucketSpan:dateBucket==='1日'?'日K':dateBucket==='1周'?'周K':dateBucket==='1月'?'月K':bucketSpan+'K'):'粒度待核'
    const bucketLabel=rangeLabel+' · '+(bucketSpan?(view==='line'?'每点':'每根')+bucketSpan:'采样粒度待核')
    const allRows=useMemo(()=>normalBars(bars),[bars])
    const allTimes=useMemo(()=>allRows.map(b=>Date.parse(b.time)),[allRows])
    const exactBreaks=useMemo(()=>sessionChart?sessionBreaks(allRows,allTimes,bucketSpan,providedBreaks):providedBreaks,
      [sessionChart,allRows,allTimes,bucketSpan,providedBreaks])
    // The previous evening and the following morning share a trading date.
    // Keep this feed separate from private charts and the regular IEX feed.
    const tradeDate=sessionChart?allRows.at(-1)?.tradingDate:null
    const key=(sessionChart?'sessions|'+tradeDate+'|':'')+symbol+'|'+range+(interval?'|'+interval:'')+(terminal&&memoryScope!=null?'|'+memoryScope:'')
    const [hover,preview]=useState(null),[,refresh]=useState(0),press=useRef(null),skipClick=useRef(false),clearSeen=useRef(clearToken)
    // Changing the public viewport resets its zoom and pan only. The pinned
    // timestamp belongs to the symbol and period, even while outside the pane.
    const paneKey=key+'|'+bucketSpan+(terminal&&viewportScope!=null?'|'+viewportScope:'')
    const plot=useRef(null),gesture=useRef(null),timeBand=useRef(null),edgeHold=useRef(null)
    const pane=allExplicit?null:paneMemory.get(paneKey)
    const initialCapacity=terminal&&!allExplicit&&Number.isSafeInteger(startPan?.capacity)&&startPan.capacity>0?startPan.capacity:null
    const total=allTimes.length,capacity=Math.min(pane?.capacity||initialCapacity||lastBars||total,total)
    // Full and zoomed stock candles share one horizontal coordinate system.
    // A zoomed line view of the same candles keeps their slot boundaries.
    // Preserve line discontinuities for incomplete candles. Reserve visual
    // gaps only for session boundaries and wholly missing buckets.
    const slotBreaks=useMemo(()=>{
      if(!sessionChart)return exactBreaks
      const gaps=new Set()
      for(let i=1;i<allRows.length;i++){
        const prev=allRows[i-1]
        if(!sameSession(prev,allRows[i])||chartMoment(prev.endTime)!==allTimes[i])gaps.add(allTimes[i])
      }
      return gaps
    },[sessionChart,exactBreaks,allRows,allTimes])
    const tradeAxis=terminal&&(view==='candles'||total>capacity)
    const needSlots=total>capacity||tradeAxis
    const slots=useMemo(()=>needSlots?chartWindowSlots(allTimes,range,dayMode,affectedDates,slotBreaks,
      tradeAxis&&terminalWeek&&!sessions?regularClosures(allRows,allTimes):null):null,
      [allRows,allTimes,needSlots,range,dayMode,affectedDates,slotBreaks,tradeAxis,terminalWeek,sessions])
    // A new 1D session may initially fit on screen. Drop yesterday's time
    // bounds now, before the first full viewport can resurface the old pan.
    const sessionDay=sessionChart?tradeDate:range==='1D'&&total?nyIsoDay(allTimes[0]):null
    const expired=!!(!sessionChart&&sessionDay&&pane?.anchor&&nyIsoDay(pane.anchor[1])!==sessionDay)
    const anchor=total>capacity&&!expired?pane?.anchor:null
    React.useLayoutEffect(()=>{
      if(expired&&pane===paneMemory.get(paneKey))savePane(paneKey,null,pane.capacity)
    },[expired,pane,paneKey])
    const frame=total>capacity?chartWindowFrame(allTimes,slots.coordinates,capacity,anchor):null
    const continuous=tradeAxis&&capacity>=5
    const hourlyEdge=terminalWeek&&!sessions&&(interval==='1Hour'||interval==='4Hour')
    const scale=frame||(tradeAxis&&total>1?{left:0,right:slots.end}:null)
    // Reserve half a slot at both ends, including when the user zooms in.
    // While panning, move all price/volume marks together. Their relative
    // positions stay fixed until the visible data or scale changes.
    const drag=press.current
    const origin=continuous&&frame&&drag?.phase==='drag'&&drag.slots===slots?drag.frame:scale
    const inset=tradeAxis&&origin?W/(2*(origin.right-origin.left+1)):12
    const L=terminal?inset:8,R=W-(terminal?inset:7)
    const browseEnabled=terminal&&typeof onBrowseHistory==='function'
    // An hourly full view first opens a local pane. Only its next edge
    // gesture is a request for more data. Minute charts can page directly.
    const canExtend=terminal&&typeof onReachStart==='function'&&!(terminalWeek&&browseEnabled&&!frame)
    const canAdvance=terminalWeek&&archived&&typeof onReachEnd==='function'
    const canBrowse=(browseEnabled||canExtend||canAdvance)&&!frame
    const startTime=startPan?.time
    const fraction=startPan?.fraction??startPan
    const initialPan=terminal&&Number.isFinite(fraction)&&fraction>0?Math.min(1,fraction):0
    const shortWindow=(browseEnabled||canExtend||initialPan>0)&&capacity<=5
    const panApplied=useRef(null)
    React.useLayoutEffect(()=>{
      if(!initialPan||allExplicit||suspend||total<=capacity||panApplied.current===paneKey)return
      panApplied.current=paneKey
      // A remount can restore the user's viewport, including a deliberate
      // return to the latest candles (capacity retained, anchor cleared).
      if(paneMemory.has(paneKey))return
      savePane(paneKey,historyPanWindow(allTimes,slots.coordinates,capacity,startTime,initialPan,continuous),capacity)
      refresh(x=>x+1)
    },[initialPan,startTime,allExplicit,suspend,slots,paneKey,capacity,allTimes,total])
    const review=startPan?.review
    React.useLayoutEffect(()=>{
      if(!reviewRef||!review||suspend||panApplied.current===paneKey)return
      panApplied.current=paneKey
      // Never snap to an adjacent candle across a closure or missing bucket.
      const i=allRows.findIndex((b,n)=>allTimes[n]<=review.time&&b.tradingDate===review.day&&
        review.time<Date.parse(b.endTime)&&reviewable(b))
      if(i<0)return
      let next=null
      if(frame){
        const start=Math.max(0,Math.min(total-capacity,Math.round(i+.5-review.fraction*capacity)))
        const c=slots.coordinates,span=c[start+capacity-1]-c[start]
        const left=c[i]+.5-review.fraction*(span+1)
        next=continuous?panChartWindow(allTimes,c,{left:0,right:span},left):
          [allTimes[start],allTimes[start+capacity-1]]
        savePane(paneKey,next,capacity)
      }
      // Remember the requested position even if an edge forced this
      // interval to clamp it. A later manual pan chooses a fresh position.
      remember(key,allTimes[i],false,{...review,anchor:next})
      refresh(x=>x+1)
    },[reviewRef,review,suspend,paneKey,key,allRows,allTimes,slots,frame,continuous,capacity,total])
    const [firstIndex,afterLast]=frame?visibleWindow(slots.coordinates,frame,continuous):[0,total]
    const rows=useMemo(()=>allRows.slice(firstIndex,afterLast),[allRows,firstIndex,afterLast])
    const ts=useMemo(()=>allTimes.slice(firstIndex,afterLast),[allTimes,firstIndex,afterLast])
    const draw=useMemo(()=>exactBreaks?rows.map((b,i)=>({...b,stamp:ts[i],gapBefore:exactBreaks.has(ts[i])})):
      compactBars(rows,range,slots?Math.max(1,rows.length):720).map(b=>({...b,stamp:Date.parse(b.time)})),[rows,ts,range,slots,exactBreaks])
    const drawMeans=useMemo(()=>clipStudies(overlays,ts,!!frame),[overlays,ts,!!frame])
    const drawVolumeMeans=useMemo(()=>clipStudies(volumeOverlays,ts,!!frame),[volumeOverlays,ts,!!frame])
    React.useEffect(()=>{
      if(allExplicit)for(const id of paneMemory.keys())if(id.startsWith(key+'|'))paneMemory.delete(id)
    },[allExplicit,key])
    React.useLayoutEffect(()=>()=>{
      stopPress(press.current);press.current=null
      edgeHold.current=null
    },[paneKey,sessionDay,suspend,total===0])
    function holdEdge(g,completion){
      edgeHold.current=g
      const release=()=>{if(edgeHold.current===g){edgeHold.current=null;refresh(x=>x+1)}}
      completion.then(release,release)
    }
    React.useLayoutEffect(()=>{
      // A partial delivery has consumed some of the rubber-band gap. The
      // chart is now at its new oldest bar, with only the remainder exposed.
      if(!startPan?.remaining||!plot.current||!hourlyEdge||suspend)return
      const distance=startPan.remaining*(R-L)
      const offset=dampPull(distance,R-L)
      holdEdge({edge:{key:paneKey},times:allTimes,offset,distance},startPan.completion)
    },[paneKey,startPan])
    // Freeze the starting frame of a pinch. A live append during the gesture
    // must not change the reference distance or drop a historical time anchor.
    function zoomStart(pivot,atPointer=false,plotWidth=0){
      const coords=slots?.coordinates||chartWindowSlots(allTimes,range,dayMode,affectedDates,exactBreaks).coordinates
      const pointZoom=terminal&&atPointer
      const from=pointZoom&&tradeAxis?{...scale,padded:true,plotWidth}:
        scale||{left:0,right:coords.at(-1),elapsed:pointZoom}
      return {times:allTimes,coords,from,capacity,pivot,following:!anchor&&!pointZoom}
    }
    function zoom(ratio,start=zoomStart(.5)){
      if(shortWindow&&start.capacity<5&&ratio>=1)return false
      const next=zoomChartWindow(start.times,start.coords,start.from,start.capacity,ratio,start.pivot,start.following)
      if(next.capacity===capacity)return false
      const all=next.capacity>=total
      savePane(paneKey,next.anchor,all?null:next.capacity)
      onBarCountChange?.(all?null:next.capacity)
      if(all!==allExplicit)onWindowZoom?.(all)
      preview(null);refresh(x=>x+1)
      return true
    }
    // Invalidate a pending page's automatic pan only on a user action.
    function intent(){
      if(edgeHold.current){edgeHold.current=null;refresh(x=>x+1)}
      if(terminal)onViewportIntent?.()
    }
    // Quote updates and hover events should not replace active touch listeners.
    React.useLayoutEffect(()=>{gesture.current={zoom,zoomStart,cancel,capacity,intent,L,R,tradeAxis,begin,move,finish}})
    const canZoom=!suspend&&total>5
    const carryPinch=terminal
    React.useLayoutEffect(()=>{
      const el=plot.current
      if(!el||!canZoom)return
      let pinch=null,remaining=null
      const pointerStart=(x,wheel=false)=>{
        const box=el.getBoundingClientRect()
        const {L,R,tradeAxis,zoomStart}=gesture.current
        const unit=(x-box.left)/box.width
        // A candle's half-slot inset changes with its pitch. Use the full
        // plot for that axis, retaining the fixed inset on time-based lines.
        const pivot=tradeAxis?unit:(unit*W-L)/(R-L)
        return zoomStart(Math.max(0,Math.min(1,pivot)),true,wheel?box.width:0)
      }
      function wheel(e){
        // Let browser zoom and horizontal trackpad navigation pass through.
        if(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||press.current||!e.deltaY||Math.abs(e.deltaX)>Math.abs(e.deltaY))return
        const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?el.clientHeight:1)
        const current=gesture.current
        current.intent()
        if(current.zoom(Math.exp(Math.max(-.5,Math.min(.5,-delta/500))),pointerStart(e.clientX,true)))e.preventDefault()
      }
      const distance=(a,b)=>Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)
      function start(e){
        interrupted()
        if(e.touches.length!==2||!Array.from(e.touches).every(t=>el.contains(t.target)))return
        const [a,b]=e.touches,span=distance(a,b)
        if(span<8)return
        if(press.current)gesture.current.cancel({pointerId:press.current.id})
        gesture.current.intent()
        skipClick.current=true
        pinch={span,base:pointerStart((a.clientX+b.clientX)/2)}
      }
      function continuation(){
        // Rebase only after the final zoom has taken effect. Touch IDs
        // and pointer IDs are independent, especially for a nonprimary finger.
        const current=gesture.current
        if(!press.current)current.begin(remaining,true,true)
        return current
      }
      function change(e){
        if(remaining&&e.touches.length===1){
          const t=e.touches[0]
          if(t.identifier!==remaining.identifier)return
          continuation().move({pointerId:remaining.pointerId,clientX:t.clientX,clientY:t.clientY,currentTarget:el})
          if(e.cancelable&&['drag','browse'].includes(press.current?.phase))e.preventDefault()
          return
        }
        if(terminal&&press.current?.phase==='picked'&&e.touches.length===1&&e.cancelable)e.preventDefault()
        if(!pinch||e.touches.length!==2)return
        if(e.cancelable)e.preventDefault()
        const {span,base}=pinch
        const d=distance(e.touches[0],e.touches[1])
        if(Math.abs(d-span)>4||gesture.current.capacity!==base.capacity)gesture.current.zoom(d/span,base)
      }
      function end(e){
        if(carryPinch&&pinch&&e.touches.length===1){
          const t=e.touches[0]
          remaining={identifier:t.identifier,pointerId:Symbol(),clientX:t.clientX,clientY:t.clientY,currentTarget:el}
        }else if(remaining){
          const t=Array.from(e.changedTouches).find(t=>t.identifier===remaining.identifier)
          // A quick swipe can deliver its only displacement at touchend.
          if(t&&!e.touches.length)continuation().finish({pointerId:remaining.pointerId,clientX:t.clientX,clientY:t.clientY})
          else gesture.current.cancel(remaining)
          remaining=null
        }
        pinch=null
      }
      function interrupted(){
        if(remaining)gesture.current.cancel(remaining)
        pinch=null;remaining=null
      }
      // A new contact outside this SVG does not bubble through it.
      function outside(e){if((remaining||pinch)&&!el.contains(e.target))interrupted()}
      const doc=carryPinch&&el.ownerDocument
      if(doc)doc.addEventListener('touchstart',outside,true)
      const handlers={wheel,touchstart:start,touchmove:change,touchend:end,touchcancel:interrupted}
      for(const [type,handler] of Object.entries(handlers))el.addEventListener(type,handler,{passive:type!=='wheel'&&type!=='touchmove'})
      return ()=>{
        // A withdrawal can disable zoom before the remaining finger lifts.
        interrupted()
        if(doc)doc.removeEventListener('touchstart',outside,true)
        for(const [type,handler] of Object.entries(handlers))el.removeEventListener(type,handler)
      }
    },[paneKey,sessionDay,canZoom,terminal,carryPinch])
    const pinned=cursorMemory.get(key),saved=pinned?.at
    React.useEffect(()=>{
      if(!suspend&&pinned&&!pinned.withdrawn&&!findChartMoment(allRows,saved)&&cursorMemory.get(key)===pinned){
        remember(key,saved,true);refresh(x=>x+1)
      }
    },[allRows,key,pinned,saved,suspend])
    const hasSelection=saved!=null
    React.useEffect(()=>{onPicked(hasSelection);return()=>onPicked(false)},[hasSelection,key,onPicked])
    React.useEffect(()=>{
      if(clearSeen.current===clearToken)return
      clearSeen.current=clearToken;remember(key,null);preview(null);refresh(x=>x+1)
    },[clearToken,key])
    const hovering=hover?.key===key?hover.at:null
    const resolved=useMemo(()=>chartReadout(allRows,saved,hovering,pinned?.withdrawn),[allRows,saved,hovering,pinned?.withdrawn])
    const outside=Boolean(resolved.selected&&frame&&!ts.includes(chartMoment(resolved.selected.time)))
    const selected=outside?null:resolved.selected,missing=outside||resolved.missing
    // The selected stamp is clamped at both edges. Its real pixel bounds,
    // not a percentage of the plot, determine which time ticks still fit.
    React.useLayoutEffect(()=>{
      const band=timeBand.current
      if(!band)return
      const chip=band.querySelector('.watch-market-picked-time')
      const ticks=[...band.querySelectorAll('.watch-market-axis-date')]
      function arrange(){
        for(const tick of ticks)if(tick.hidden)tick.hidden=false
        if(!chip&&!measureTicks)return
        const box=chip?.getBoundingClientRect()
        const bounds=ticks.map(tick=>tick.getBoundingClientRect())
        // With a fractional pan the middle sample need not be centered.
        // Keep both year endpoints unless covered by the selected date.
        ticks.forEach((tick,i)=>{
          const rect=bounds[i]
          const crowded=measureTicks&&i===1&&bounds.length===3&&
            (rect.left<bounds[0].right+4||rect.right>bounds[2].left-4)
          if(crowded||(box&&rect.left<box.right+4&&rect.right>box.left-4))tick.hidden=true
        })
      }
      arrange()
      if((!chip&&!measureTicks)||!globalThis.ResizeObserver)return
      // Initial layout was measured above. Recreating this observer during
      // drag otherwise forces the same layout a second time before paint.
      let initial=true
      const resize=new ResizeObserver(()=>{
        if(!initial)arrange()
        initial=false
      })
      resize.observe(band)
      if(chip)resize.observe(chip)
      return ()=>resize.disconnect()
    },[selected,ts,selected&&frame?.left,selected&&frame?.right,suspend,measureTicks])
    const shownRow=missing?null:selected||rows.at(-1)
    const shown=chartDatum(shownRow),at=chartMoment(selected?.time)
    const bucketEnd=terminal?chartMoment(shownRow?.endTime):null
    const partial=shownRow&&(shownRow.inProgress||shownRow.coverageLag||shownRow.slotsMissing||shownRow.unusableCloseFraction)
    const barStatus=shownRow&&[
      shownRow.shortSessionTail?('短尾段 '+tailLength(shownRow)).trim():null,shownRow.inProgress?'尚未结束':null,shownRow.coverageLag?'来源覆盖未到桶尾':null,
      shownRow.slotsMissing?(sessions?'部分分钟无记录':'基础桶有缺口'):null,shownRow.unusableCloseFraction?'跨收盘的基础桶未计入':null
    ].filter(Boolean).join(' · ')
    // A full trading day starts at 20:00 ET on the prior calendar date.
    const sessionDates=useMemo(()=>dayMode&&sessions?new Map(allRows.map((r,i)=>[allTimes[i],r.tradingDate])):null,
      [dayMode,sessions,allRows,allTimes])
    const displayDay=t=>sessionDates?.get(t)??nyIsoDay(t)
    const missingTime=resolved.wanted==null?'':dateBucket?displayDay(resolved.wanted):marketStamp(new Date(resolved.wanted).toISOString())
    const withdrawn=missing&&<div className="watch-market-readout watch-market-withdrawn" aria-label="K线数据" data-picked={outside?'outside':'missing'}>
      <strong role="status">{outside?'所选时间在当前图窗外':'所选时间桶已暂不可用'} · {missingTime}</strong>
      <small>{outside?'拖回该时段或切到全图窗可查看原选点。':'旧数值已隐藏；请重新选择。'}</small>
    </div>
    const first=ts[0],last=ts.at(-1)
    const span=origin?origin.right-origin.left:0
    const markX=t=>span>0?L+(slots.positions.get(t)-origin.left)/span*(R-L):first===last?W/2:L+(t-first)/(last-first)*(R-L)
    const pull=drag||edgeHold.current
    const edge=pull?.edge?.key===paneKey&&pull.times[0]===allTimes[0]?pull.offset||0:0
    const offset=edge+(origin===scale?0:(origin.left-scale.left)/span*(R-L))
    const x=t=>markX(t)+offset
    React.useLayoutEffect(()=>{
      if(!reviewRef)return
      // Export a pinned candle, never a hover, an offscreen/withdrawn pin
      // or the automatic latest readout. Keep the original instant when a
      // coarser interval encompasses it, even if that chart fits in full.
      const i=saved==null||pinned.withdrawn?-1:ts.indexOf(saved)
      const row=rows[i]
      const prior=pinned?.review
      const retained=prior&&prior.anchor===anchor
      reviewRef.current=(anchor||archived||retained)&&reviewable(row)?{
        day:row.tradingDate,time:prior?.time??saved,
        fraction:retained?prior.fraction:Math.max(0,Math.min(.999999,x(saved)/W)),
        capacity:retained?prior.capacity:capacity
      }:null
      return ()=>{reviewRef.current=null}
    })
    const bands=[]
    if(sessionChart){
      // Use the same coordinates as the actual bars. In the full, elapsed-time
      // view leave unobserved intervals between sessions (e.g. weekends) bare.
      const halfStep=frame||first===last?Infinity:(R-L)*(sessionMinutes[bucketSpan]||1)*30000/(last-first)
      let start=0
      for(let i=0;i<rows.length;i++){
        if(i+1<rows.length&&sameSession(rows[i],rows[i+1]))continue
        const {session,tradingDate}=rows[start],style=sessionStyles[session]
        const a=x(ts[start]),b=x(ts[i])
        const left=start?a-Math.min(halfStep,(a-x(ts[start-1]))/2):0
        const right=i+1<ts.length?b+Math.min(halfStep,(x(ts[i+1])-b)/2):W
        if(style)bands.push(<rect key={ts[start]} data-session-band={session} data-trading-date={tradingDate}
          x={left} y="0" width={right-left} height={T} fill={style.color} fillOpacity=".075" pointerEvents="none"/>)
        if(start&&rows[start-1].tradingDate!==tradingDate)bands.push(
          <line key={'day-'+tradingDate} data-session-day={tradingDate} x1={left} x2={left} y1="0" y2={T} pointerEvents="none"/>)
        start=i+1
      }
    }
    // Clip precomputed overlays to the same raw buckets as K, volume and the
    // cursor. The indicator model (and its left-hand warm-up) never pans.
    const visibleCoordinates=slots?ts.map(t=>slots.positions.get(t)):null
    // Never pass a whole history as function arguments. A long chart can
    // have multiple price and volume observations for every candle.
    let min=Infinity,max=-Infinity
    function include(value){min=Math.min(min,value);max=Math.max(max,value)}
    for(const b of draw){
      if(view==='line'||!completeOHLC(b))include(b.close)
      else{include(b.low);include(b.high)}
    }
    // In the public terminal the prior close is a reference, not a scale bound.
    if(!terminal&&range==='1D'&&num(previousClose)&&previousClose>0)include(previousClose)
    for(const o of drawMeans)for(const group of o.segments)for(const point of group)include(point.value)
    if(!draw.length)min=max=0
    // A quote is a separate observation. Keep candle extremes, studies and
    // cursor prices intact, and never pull a historical viewport towards today.
    const latestPrice=terminal&&!archived&&!anchor&&num(latestQuote?.price)&&latestQuote.price>0?latestQuote.price:null
    const width=max-min||Math.max(Math.abs(max)*.004,.01)
    // Do not compress the plotted data to less than half its original height.
    // A larger move gets an edge marker, never a guide at a fictitious price.
    const beyond=latestPrice===null?null:latestPrice>max+width?'above':latestPrice<min-width?'below':null
    const fit=latestPrice!==null&&!beyond
    const upper=fit?Math.max(max,latestPrice):max,lower=fit?Math.min(min,latestPrice):min
    const pad=(upper-lower||width)*(terminal ? .10 : .06)
    // A Bollinger lower band can be negative even for positive stock prices.
    // Keep that part of the study inside the price pane, above volume.
    const hi=upper+pad,lo=lower<0?lower-pad:Math.max(0,lower-pad),y=p=>P-9-(p-lo)/(hi-lo)*(P-36)
    const showPrevious=range==='1D'&&num(previousClose)&&(!terminal||(previousClose>0&&previousClose>=lo&&previousClose<=hi))
    // Only label extremes with a clear margin outside both candles and averages.
    const extremes=terminal&&max!==min?['high','low'].map(side=>{
      const value=side==='high'?max:min
      const row=draw.find(b=>view==='line'?b.close===value:!b.provisional&&completeOHLC(b)&&b[side]===value)
      if(!row||P-y(value)<22||edge&&x(row.stamp)>W)return null
      return <span key={side} data-extreme={side} style={{'--bar-x':100*x(row.stamp)/W+'%',top:100*y(value)/T+'%'}}>
        {priceText(value)}
      </span>
    }):null
    const step=(hi-lo)/4,grid=[0,1,2,3,4].map(n=>hi-step*n),tickPrice=staticPriceFormatter(step)
    const volumeShown=shown&&!shown.provisional&&num(shown.volume)?shown.volume:null
    // Same linear, zero-based scale for observed volume and its means. An
    // explicitly zero bucket is not a missing/provisional bucket.
    const volumes=draw.filter(b=>!b.provisional&&num(b.volume)&&b.volume>=0)
    const volumeBars=volumes.filter(b=>b.volume>0).map(b=>({b,direction:volumeDirection(b)}))
    const unclassified=volumeBars.some(({direction})=>direction==='unclassified')
    let maxVolume=0
    for(const b of volumes)maxVolume=Math.max(maxVolume,b.volume)
    for(const o of drawVolumeMeans)for(const group of o.segments)for(const p of group)maxVolume=Math.max(maxVolume,p.value)
    const volY=v=>T-(V-18)*(maxVolume>0?v/maxVolume:0)
    const volumeTicks=volumeAxisTicks(maxVolume,volumes.length>0,volumeMinHalfRatio)
    const middle=sessionChart&&!frame?chartIndexAt(ts,(first+last)/2):Math.floor((ts.length-1)/2)
    const labels=[...new Set([0,middle,ts.length-1])]
    const temporalGap=tradeAxis?0:draw.reduce((acc,b,i)=>!i?acc:Math.min(acc,Math.abs(x(b.stamp)-x(draw[i-1].stamp))),Infinity)
    const bw=tradeAxis?Math.min(78,scale?2*inset*.86:46):Math.max(sessionChart?0:1,Math.min(18,temporalGap*.85))
    const marks=useMemo(()=>{
      if(!draw.length||suspend)return null
      return <g>
          {view!=='line'&&draw.map(b=>{
            const bx=markX(b.stamp),color=plotColor(b)
            return !b.provisional&&completeOHLC(b)?<g key={b.time} data-market-candle="" data-bucket-time={b.time} data-bucket-end={b.endTime} stroke={color}><line x1={bx} x2={bx} y1={y(b.high)} y2={y(b.low)} vectorEffect="non-scaling-stroke"/>
              <rect x={bx-bw/2} y={Math.min(y(b.open),y(b.close))} height={Math.max(1,Math.abs(y(b.open)-y(b.close)))} width={bw} fill={color} stroke="none"/></g>:b.provisional?<circle key={b.time} cx={bx} cy={y(b.close)} r="2.7" fill="#f0b90b"/>:null
          })}
          {volumeBars.map(({b,direction})=>{
            const pos=volY(b.volume)
            return <rect key={b.time} data-market-volume="" data-bucket-time={b.time} data-volume-direction={direction}
              fill={direction==='unclassified'?'none':'var(--watch-'+direction+')'} x={markX(b.stamp)-bw/2} y={pos} width={bw} height={T-pos}/>
          })}
          {drawMeans.flatMap(({n,segments,label,color})=>segments.map((group,i)=><g key={(label??n)+':'+i}
            data-study-line={label} style={color?{stroke:color,color}:undefined} data-market-sma={label?undefined:n} className={'watch-market-sma-'+n}>
            {group.length===1?<circle cx={markX(group[0].time)} cy={y(group[0].value)} r="2" fill="none"/>:
              <path d={group.map((p,j)=>(j?'L':'M')+markX(p.time)+' '+y(p.value)).join(' ')} fill="none" strokeWidth="1.3" vectorEffect="non-scaling-stroke"/>}
          </g>))}
          {drawVolumeMeans.flatMap(({n,segments})=>segments.map((group,i)=><g key={'vol:'+n+':'+i} data-watch-volume-mean={n} className={'watch-market-volume-mean-'+n}>
            {group.length===1?<circle cx={markX(group[0].time)} cy={volY(group[0].value)} r="2" fill="none"/>:
              <path d={group.map((p,j)=>(j?'L':'M')+markX(p.time)+' '+volY(p.value)).join(' ')} fill="none" strokeWidth="1.2" vectorEffect="non-scaling-stroke"/>}
          </g>))}
      </g>
    },[draw,drawMeans,drawVolumeMeans,view,hi,lo,maxVolume,bw,first,last,origin?.left,span,slots,L,R,suspend])
    if(suspend)return null
    if(!rows.length)return <div className="watch-market-chart-empty">{withdrawn}<p className="watch-muted">此区间暂无可用走势</p></div>
    // Daily sessions use verified exchange-day adjacency even on long
    // weekends. The generic date-axis gap heuristic is for regular charts.
    const dailySessions=sessions&&dayMode
    // An hourly close can be observed even if some minutes had no trades.
    // This applies only to the close line, never to indicators or changes.
    const hourlyLine=allSessions&&(interval==='1Hour'||interval==='4Hour')
    function lineStart(b,i){
      if(!i)return true
      if(!hourlyLine)return b.gapBefore||!dailySessions&&slots?.discontinuity.has(b.stamp)
      const prev=draw[i-1]
      return prev.tradingDate!==b.tradingDate||prev.endTime!==b.time||!prev.intervalEnded||
        prev.missingSessions.length>0||b.missingSessions.length>0
    }
    const line=view==='line'?draw.map((b,i)=>(lineStart(b,i)?'M':'L')+x(b.stamp)+' '+y(b.close)).join(' '):null
    const firstClose=allRows[0]?.close,baseline=lineBasis(range,previousClose,firstClose),end=rows.at(-1)?.close
    const lastRow=rows.at(-1),selectedY=selected?y(selected.close):null
    const lastY=beyond==='above'?36:beyond==='below'?P-20:y(latestPrice??end)
    const showLast=terminal?latestPrice!==null:completeOHLC(lastRow)&&!lastRow.provisional
    const labelLast=showLast&&(selected?Math.abs(lastY-selectedY)>=28:terminal)
    const latestText=latestPrice!==null?money(latestPrice):null
    const tint=end>baseline?'var(--watch-up)':end<baseline?'var(--watch-down)':'currentColor'
    const lastColor=latestQuote?.percent>0?'var(--watch-up)':latestQuote?.percent<0?'var(--watch-down)':'var(--watch-terminal-muted)'
    const observed=chartMoment(shown?.time)
    const samples=atBucket(overlays,observed),volumeSamples=atBucket(volumeOverlays,observed)
    const rangeYears=range==='5Y'||range==='ALL'||nyIsoDay(chartMoment(allRows[0].time)).slice(0,4)!==nyIsoDay(chartMoment(allRows.at(-1).time)).slice(0,4)
    const abbreviatedClock=!terminalDate&&dayMode&&!rangeYears&&!!selected
    const dateLabel=terminalDate?dateBucket.slice(1)+'K':dateBucket==='1日'?(view==='line'?'日桶':'日K'):dateBucket==='1周'?'周桶':'月桶'
    const segment=sessionChart&&shownRow?sessionStyles[shownRow.session]:null
    const fullObserved=observed==null?'':dateBucket?displayDay(observed)+' '+dateLabel+' · 美东日期':
      marketStamp(shown.time)+(segment?' · '+segment.label+' · 交易日 '+shownRow.tradingDate:'')
    // A weekly selection must not compare a past session with today's prior close.
    const prior=shownRow?.previousClose!==undefined?shownRow.previousClose:
      shownRow?.tradingDate===tradeDate?previousClose:null
    const moveBase=sessionChart?prior:shown?.open
    const inBarDelta=shown?.complete&&num(moveBase)&&moveBase>0&&!(derived&&partial)?shown.close-moveBase:null
    const inBarMove=num(inBarDelta)?inBarDelta/moveBase*100:null
    const perBarText=num(inBarMove)?(inBarMove>0?'+':'')+inBarMove.toFixed(2)+'%':'—'
    const deltaText=num(inBarDelta)?deltaFormat.format(inBarDelta):'—'
    const deltaClass='watch-change '+(inBarMove>0?'up':inBarMove<0?'down':'flat')
    const severalDays=(terminalWeek||sessionChart)&&nyIsoDay(first)!==nyIsoDay(last)
    const withYear=terminalWeek&&!sessionChart&&rangeYears
    const labelTime=t=>sessionDates?displayDay(t):terminalWeek||sessionChart?(severalDays?(withYear?nyIsoDay(t):datePart(t))+' ':'')+timeTick.format(t):
      range==='1D'?timeTick.format(t):terminalDate&&rangeYears?nyIsoDay(t):datePart(t)
    function point(e){
      const box=e.currentTarget.getBoundingClientRect(),v=(e.clientX-box.left)/box.width*W-edge
      const u=Math.max(0,Math.min(1,(v-L)/(R-L)))
      return ts[scale?chartIndexAt(visibleCoordinates,scale.left+u*(scale.right-scale.left)):chartIndexAt(ts,first+(last-first)*u)]
    }
    function pin(t){remember(key,t);preview(null);refresh(x=>x+1)}
    function pan(from,coords,times,delta,drag=false){
      const next=shortWindow&&!(drag&&continuous)?shiftCandles(times,coords,capacity,from.left,delta):panChartWindow(times,coords,from,delta)
      savePane(paneKey,next,pane?.capacity)
      refresh(x=>x+1)
    }
    function panTo(g,dx){
      const previous=g.offset
      g.offset=edgeOffset(g,dx)
      if(previous!==g.offset)refresh(x=>x+1)
      if(!g.frame)return
      const span=Math.max(1,g.frame.right-g.frame.left)
      const left=Math.max(0,Math.min(g.slots.end-span,g.frame.left-dx/g.width*span))
      if(left===g.left)return
      g.left=left
      pan(g.frame,g.slots.coordinates,g.times,-dx/g.width*span,true)
    }
    function moveTo(g,dx){
      if(!terminal||!globalThis.requestAnimationFrame){panTo(g,dx);return}
      g.dx=dx
      if(g.raf!=null)return
      g.raf=requestAnimationFrame(()=>{
        g.raf=null
        if(press.current===g)panTo(g,g.dx)
      })
    }
    function latest(){
      intent()
      if(pinned?.review)remember(key,saved,pinned.withdrawn)
      savePane(paneKey,null,pane?.capacity);preview(null);refresh(x=>x+1)
    }
    function oldest(){
      // Keep the current zoom and the selected timestamp. Jumping to the
      // loaded edge does not by itself request a new page.
      intent()
      savePane(paneKey,[allTimes[0],allTimes[capacity-1]],capacity)
      preview(null);refresh(x=>x+1)
    }
    function cancel(e){
      if(press.current?.id!==e.pointerId)return
      stopPress(press.current);press.current=null;skipClick.current=true
      preview(null);refresh(x=>x+1)
    }
    function lostCapture(e){
      // Transfer of a touch leaf's implicit capture deliberately bubbles its
      // loss here. Only losing the chart's own capture ends the active drag.
      if(e.target===e.currentTarget)cancel(e)
    }
    function down(e){
      if(ignorePress?.(e.nativeEvent)){
        skipClick.current=true
        preview(null)
        return
      }
      if(!e.isPrimary){
        if(press.current?.touch){
          cancel({pointerId:press.current.id})
          intent()
        }
        return
      }
      const touch=e.pointerType!=='mouse'
      if(e.button!==0||press.current)return
      skipClick.current=false
      begin(e,touch)
    }
    function begin(e,touch,continued=false){
      const width=e.currentTarget.getBoundingClientRect().width
      const pull=hourlyEdge&&continuous&&canExtend&&width>0
      const g={id:e.pointerId,touch,continued,x:e.clientX,y:e.clientY,frame,slots,times:allTimes,browse:canBrowse,
        width:canBrowse&&!pull?width:width*(R-L)/W,phase:'waiting',offset:0}
      if(pull)g.edge={key:paneKey,width,multiWeek:!archived,start:frame?g.width*frame.left/(frame.right-frame.left):0}
      // A second contact may precede the previous release's page commit.
      // Carry the unfilled distance into the next drag. Keep the coordinate
      // system stable until pointerup, even if that response is ready now.
      if(g.edge?.multiWeek){
        const held=edgeHold.current
        if(held?.edge?.key===paneKey&&held.times[0]===allTimes[0]){
          g.offset=held.offset
          g.carry=held.offset/W*width
          g.deferred=Math.max(0,held.distance-held.offset)*width/W
        }
        onViewportIntent?.(new Promise(resolve=>{g.resume=resolve}))
      }else if(!continued)intent()
      press.current=g
      if(touch&&!continued){
        const pick=point(e),el=e.currentTarget
        if(!terminal)preview({key,at:pick})
        g.timer=setTimeout(()=>{
          if(press.current===g&&g.phase==='waiting'){
            g.phase='picked'
            g.at=pick
            if(terminal)try{el.setPointerCapture(g.id)}catch{}
            skipClick.current=true
            pin(pick)
          }
        },500)
      }
    }
    function move(e){
      const g=press.current
      if(!g){
        if(e.pointerType==='mouse'&&!e.buttons){
          const at=point(e)
          preview(old=>old?.key===key&&old.at===at?old:{key,at})
        }
        return
      }
      if(g.id!==e.pointerId)return
      if(terminal&&g.touch&&g.phase==='picked'){
        const at=point(e)
        if(g.at!==at){g.at=at;pin(at)}
        return
      }
      if(!g.touch&&!(e.buttons&1)){cancel(e);return}
      const dx=e.clientX-g.x,dy=e.clientY-g.y,a=Math.abs(dx),b=Math.abs(dy)
      if(g.phase==='waiting'){
        if(Math.hypot(dx,dy)>6)clearTimeout(g.timer)
        const threshold=continuous&&g.frame?(g.touch?4:2):8
        if(a>=threshold&&a>=1.3*b){
          clearTimeout(g.timer)
          g.phase=g.frame?'drag':g.browse?'browse':'blocked'
          skipClick.current=true;preview(null)
          if(g.phase!=='blocked'){
            if(!g.continued)try{e.currentTarget.setPointerCapture(e.pointerId)}catch{}
            if(g.phase==='browse')refresh(x=>x+1)
          }
        }else if(b>=8&&b>a){g.phase='blocked';skipClick.current=true;preview(null)}
      }
      if((g.phase==='drag'||g.phase==='browse'&&g.edge)&&g.width>0){
        if(dx<0)g.deferred=0
        moveTo(g,dx+(g.carry||0))
      }
    }
    function finish(e){
      const g=press.current
      if(g?.id!==e.pointerId)return
      stopPress(g);press.current=null
      if(g.touch)skipClick.current=true // even when the compatibility click has no pointerType
      // Wait for release to measure the whole swipe and allow a second
      // finger or pointercancel to turn it into a pinch or a page scroll.
      const travel=e.clientX-g.x
      const dy=Math.abs(e.clientY-g.y)
      const resume=g.carry&&(g.phase==='drag'||g.phase==='browse'||g.phase==='waiting'&&Math.abs(travel)>=8&&Math.abs(travel)>=1.3*dy)
      const displacement=travel+(resume?g.carry:0),dx=Math.abs(displacement)
      if(resume)intent()
      // A pointerup can arrive ahead of the queued frame, or beyond the
      // last pointermove. Commit its exact position before requesting a page.
      if(terminal&&g.frame&&g.width>0&&(g.phase==='drag'||g.phase==='waiting'&&dx>=8&&dx>=1.3*dy)){
        g.phase='drag'
        skipClick.current=true
        preview(null)
        panTo(g,displacement)
      }
      if(terminal&&g.phase==='picked'){
        pin(point(e))
      }else if(canAdvance&&g.width>0&&g.phase!=='blocked'&&e.clientX<g.x&&dx>=8&&dx>=1.3*dy){
        // Only the motion past the original right edge belongs to the next
        // quarter. Reaching that edge, or reversing before release, is a pan.
        const remaining=g.frame?g.width*(g.slots.end-g.frame.right)/Math.max(1,g.frame.right-g.frame.left):0
        if(dx-remaining>=8)onReachEnd({capacity})
        skipClick.current=true;preview(null)
      }else if(canExtend&&g.width>0&&g.phase!=='blocked'&&displacement>0&&(resume||dx>=8&&dx>=1.3*dy)){
        // Only the distance beyond the oldest visible sample belongs to the
        // preceding day. Anchor to a timestamp because feeds can be sparse.
        const width=g.frame?Math.max(1,g.frame.right-g.frame.left):Math.max(1,capacity-1)
        const over=dx/g.width-(g.frame?.left||0)/width
        if(archived&&terminalWeek?over*g.width>=8:over>0){
          // Damping bounds the blank region, never the requested bar count.
          // A reversal starts at the visible edge and drops unshown motion.
          const fraction=g.edge?.multiWeek?over+(resume&&travel>0?g.deferred/g.width:0):Math.min(1,over)
          const pan={time:g.times[0],capacity,fraction}
          if(g.edge?.multiWeek){
            pan.requiredBars=Math.ceil(fraction*width)
            if(resume||fraction>.72)pan.span=width
            g.distance=fraction*g.width*W/g.edge.width
          }
          const result=onReachStart(pan)
          if(g.edge&&result?.then){
            // Avoid a return to zero between release and the page commit.
            // A new viewport intent or any cancellation supersedes this hold.
            g.offset=edgeOffset(g,dx)
            holdEdge(g,result)
          }
        }
        skipClick.current=true;preview(null)
      }else if(browseEnabled&&g.browse&&canBrowse&&e.clientX>g.x&&g.width>0&&(g.phase==='browse'||g.phase==='waiting')&&dx>=8&&dx>=1.3*dy){
        skipClick.current=true;preview(null)
        onBrowseHistory(Math.max(.12,Math.min(.8,dx/g.width)))
      }else if(g.phase==='waiting'&&Math.hypot(dx,dy)<9){
        if(g.touch&&!g.continued)pin(point(e))
      }else{
        skipClick.current=true;preview(null)
      }
      refresh(x=>x+1)
    }
    function keyboard(e){
      if(total>5&&['+','=','-'].includes(e.key)&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
        e.preventDefault();intent();zoom(e.key==='-' ? .8 : 1.25);return
      }
      if(!['ArrowLeft','ArrowRight','Home','End','Escape'].includes(e.key))return
      e.preventDefault()
      if(canAdvance&&e.shiftKey&&e.key==='ArrowRight'&&(!frame||slots.end-frame.right<1e-7)){
        if(!e.repeat){intent();preview(null);onReachEnd({capacity})}
        return
      }
      if(canBrowse&&(canExtend||browseEnabled)&&e.shiftKey&&e.key==='ArrowLeft'){
        if(!e.repeat){
          intent();preview(null)
          if(canExtend)onReachStart({time:allTimes[0],capacity,fraction:.25})
          else onBrowseHistory(.25)
        }
        return
      }
      // Holding Shift+Left at the loaded edge must not invalidate the
      // request just issued by the first keydown.
      if(e.repeat&&canExtend&&frame?.left===0&&e.shiftKey&&e.key==='ArrowLeft')return
      intent()
      if(e.shiftKey&&frame&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
        preview(null)
        const step=Math.max(1,frame.right-frame.left)/4
        pan(frame,slots.coordinates,allTimes,e.key==='ArrowLeft'?-step:step)
        if(canAdvance&&!e.repeat&&e.key==='ArrowRight'&&step>slots.end-frame.right+1e-7){
          onReachEnd({capacity})
        }
        if(canExtend&&!e.repeat&&e.key==='ArrowLeft'&&step>frame.left){
          onReachStart({time:allTimes[0],capacity,fraction:(step-frame.left)/(4*step)})
        }
        return
      }
      if(e.key==='Escape'){pin(null);return}
      const i=selected?chartIndexAt(ts,at):ts.length-1
      const target=e.key==='Home'?0:e.key==='End'?ts.length-1:Math.max(0,Math.min(ts.length-1,i+(e.key==='ArrowLeft'?-1:1)))
      pin(ts[target])
    }
    const picker=shown&&<div className="watch-market-readout" aria-label="K线数据" data-picked={selected?'true':'false'} data-point-time={shown.time}
      data-tone={terminal?candleTone(shownRow):undefined}
      data-point-session={sessions?shownRow.session:undefined} data-point-trading-date={sessions?shownRow.tradingDate:undefined}
      data-point-end={shownRow?.endTime} data-bucket-state={partial?'partial':shownRow?.shortSessionTail?'short-tail':undefined}>
      <div className="watch-market-readout-clock">
        <strong className="watch-market-sr-only">{selected?'选中':'最新图点'} · {fullObserved}</strong>
        <span aria-hidden="true">{dateBucket&&!abbreviatedClock?'日期':'时间'}</span>
        <time dateTime={dateBucket?displayDay(observed):shown.time} aria-hidden="true" title={fullObserved}>
          {dateBucket?(abbreviatedClock?datePart(observed):<>{displayDay(observed)} <span>{terminalDate&&'美东 '}{dateLabel}</span></>):
            <>{rangeYears||sessionChart?nyIsoDay(observed):datePart(observed)} {timeTick.format(observed)} <span>美东</span>
              {segment&&<> <b className="watch-market-session" style={{'--session-color':segment.color}}>{segment.label}</b></>}</>}
        </time>
      </div>
      <dl>{[['开',shown.open],['高',shown.high],['低',shown.low],['收',shown.close],['股数',shown.volume]].map(([key,value])=><div key={key}><dt title={key==='股数'?'成交量（股）':undefined}>{key}</dt><dd>{terminal&&key!=='股数'?priceText(value):chartAmount(value)}</dd></div>)}</dl>
      <div className="watch-market-readout-move" aria-label={sessionChart?'相对前一交易日收盘价':'本桶收盘价相对本桶开盘价'}
        title={sessionChart?'相对前一交易日 SIP 未复权收盘价':'本桶收盘对本桶开盘；非相对昨收'}>
        <div><span>{sessionChart?'较前收':'涨跌'}</span><span className={deltaClass} aria-label={sessionChart?'收盘减前收（USD）':'本桶收盘减开盘（USD）'}>{deltaText}</span></div>
        <div><span>涨跌幅</span><span className={deltaClass+' watch-per-bar-percent'} aria-label={sessionChart?'相对前收的百分比':'本桶收盘相对开盘的百分比'}>{perBarText}</span></div>
      </div>
      {barStatus&&<small className="watch-market-bucket-note">{barStatus}
        {shownRow.endTime&&<> · {sessions&&shownRow.inProgress?'预计结束':'至'} {bucketEnd!=null&&nyIsoDay(bucketEnd)===nyIsoDay(observed)
          ?timeTick.format(bucketEnd)+' 美东':marketStamp(shownRow.endTime)}</>}</small>}
      {shownRow.formingTrade&&<small>临时成交 · 等待分钟线确认</small>}
      {shown.provisional&&!shownRow.formingTrade&&<small>最近成交暂记；未形成正式分钟线，无开高低量。</small>}
      {!shown.provisional&&!shown.complete&&<small>缺少完整 OHLC，未绘制蜡烛。{shown.volume>0&&'股数仍可核对，这根量柱未判方向。'}</small>}
    </div>
    const readout=<div className="watch-market-float">
      {samples.length>0&&<div className="watch-market-legends" aria-label="所示桶的收盘均线">{samples.map(({n,point:p,label,color})=>
        <span key={label??n} data-study-readout={label} style={color?{'--study-swatch':color,color:'var(--study-label,var(--study-swatch))'}:undefined} data-average={n}>
          {label??('SMA('+n+(dayMode&&!terminalDate?'日K':'')+')')}: {axisAmount(p?.value)}
        </span>)}</div>}
      {withdrawn||picker}
    </div>
    const dragging=press.current?.phase==='drag'||press.current?.phase==='browse'
    const pendingLabel=lastRow.formingTrade&&<span className="watch-market-forming">末根为临时成交</span>
    const rangeNav=sessionChart||terminal&&!sessions&&(terminalDate||['5Min','15Min','1Hour','4Hour'].includes(interval))
    // A fractional pan can leave one fewer candle visible than the nominal
    // zoom capacity. Report what is actually on screen, including both ends.
    const from=firstIndex+1,to=afterLast
    const earliest=from===1
    const rangeHint=canAdvance&&!frame?(canExtend?'左右拖动切换季度':'左拖查看下一季'):
      canAdvance&&to===total?'左拖可看下一季':frame?
      !earliest?'可横拖查看行情':moreHistory&&canExtend?'右拖可加载更早行情':
        terminalDate?'已到所选范围起点':'已到最早记录':
      moreHistory&&canExtend?(canZoom?'右拖加载更早 · ＋放大':'向右横拖查看更早行情'):
      canBrowse?(canZoom?(range==='1W'?'右拖看局部 · ＋放大':'右拖查看更早 · ＋放大'):'向右横拖查看更早行情'):
      canZoom?'已全显，点＋放大后可横拖':'已显示全部，可点选看明细'
    const visibleDates=rangeNav&&(dateBucket||withYear?nyIsoDay(first)+' – '+nyIsoDay(last):
      datePart(first)+' '+timeTick.format(first)+' – '+(nyIsoDay(first)!==nyIsoDay(last)?datePart(last)+' ':'')+timeTick.format(last))
    const zoomTools=total>5&&<div className="watch-market-zoom" role="group" aria-label="图表缩放">
      <button type="button" aria-label="缩小图表" title="缩小图表（−）" disabled={capacity===total} onClick={()=>{intent();zoom(.8)}}>−</button>
      <button type="button" aria-label="放大图表" title="放大图表（+）" disabled={capacity===5||shortWindow} onClick={()=>{intent();zoom(1.25)}}>+</button>
    </div>
    return <div className="watch-chart watch-market-chart" aria-label="价格与成交量" data-terminal={terminal||undefined}
      data-watch-window={frame?(anchor?'history':'latest'):'all'} data-watch-first={rows[0].time} data-watch-last={rows.at(-1).time} data-watch-capacity={capacity}
      data-watch-interval={interval||undefined} data-watch-renderer={view} data-terminal-period={terminalDate?dateBucket:undefined}
      data-watch-dragging={dragging||undefined} data-terminal-sessions={sessions||undefined} data-browse-history={canBrowse||undefined}>
      <span id="watch-market-chart-help" className="watch-market-sr-only">按左右方向键选点，Home 和 End 跳首尾，Escape 清除。时刻、开高低收与股数显示在图内。{terminal?'最新价取自上方报价，超出图示范围以箭头标示，历史回看时隐藏。':'末图点与上方最新成交分开计算。'}与选点重叠时优先显示选点。{terminal&&'长按后左右滑动可逐根查价。'}{canBrowse&&(canExtend||browseEnabled)&&'向右横拖或按 Shift 和左方向键查看更早行情。'}{canAdvance&&'向左拖过季末或按 Shift 和右方向键查看下一季。'}{total>5&&'滚轮、双指捏合或加减键可缩放。'}{volumeTicks.length>0&&'成交量以股计，刻度从零起。对开高低收完整的桶，收盘高于或等于开盘用上涨色，低于开盘用下跌色；这不表示买卖成交方向。股数有效但价格不完整的量柱为空心，未判方向。'}{frame&&<>轻触或长按可选点，拖动或按 Shift 和左右方向键平移。{canExtend?'向右拖过最早一根可加载多日行情。':'只显示已加载的行情。'}局部图按实际观察排列，间距不表示连续时间。</>}</span>
      {terminal&&readout}
      <div className="watch-market-plot">
        {!terminal&&readout}
        <svg ref={plot} viewBox={'0 0 '+W+' '+T} preserveAspectRatio="none" role="img" aria-label="价格或成交量历史走势" aria-describedby="watch-market-chart-help" tabIndex={0}
          onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel}
          onLostPointerCapture={lostCapture}
          onPointerLeave={e=>{if(press.current?.phase==='waiting'&&!press.current.touch)cancel(e);if(!press.current)preview(null)}}
          onContextMenu={e=>{if(press.current?.touch)e.preventDefault()}}
          onClick={e=>{if(!skipClick.current&&e.detail!==0&&(!e.nativeEvent.pointerType||e.nativeEvent.pointerType==='mouse'))pin(point(e))}}
          onBlur={()=>preview(null)} onKeyDown={keyboard}>
          {/* Touch events stay on their original target for the entire pinch.
              Use the stable SVG, since zooming can remove a candle or volume bar. */}
          <g pointerEvents={carryPinch?'none':undefined}>
          {bands}
          {labels.map(i=><line key={i} className="watch-market-grid" x1={x(ts[i])} x2={x(ts[i])} y1="0" y2={T}/>)}
          {slots?.cues.filter(c=>scale&&c.at>=scale.left&&c.at<=scale.right).map(c=>{
            const xx=edge+L+(c.at-scale.left)/(scale.right-scale.left)*(R-L)
            const gapDate=t=>dayMode?t:marketStamp(new Date(t).toISOString())
            return <line key={c.right} className={'watch-market-gap'+(c.separated?' severe':'')} data-gap-day={c.right}
              x1={xx} x2={xx} y1="0" y2={T}><title>{gapDate(c.left)} 至 {gapDate(c.right)} · {c.revision?'已知存在受影响日期':'观察间隔'}</title></line>
          })}
          {grid.map((v,i)=><line key={i} className="watch-market-grid" x1="0" x2={W} y1={y(v)} y2={y(v)}/>)}
          <line className="watch-market-grid" x1="0" x2={W} y1={P} y2={P}/>
          <line className="watch-market-grid" x1="0" x2={W} y1={P+G} y2={P+G}/>
          {showPrevious&&<line className="watch-market-cross" x1={L} x2={R} y1={y(previousClose)} y2={y(previousClose)} opacity=".55"/>}
          {terminal&&labelLast&&!beyond&&<line data-latest-guide={latestPrice} className="watch-market-last-guide" style={{stroke:lastColor}} x1="0" x2={W} y1={lastY} y2={lastY}/>}
          {view==='line'&&<><path d={line} data-watch-price-line="" stroke={tint} strokeWidth="2" fill="none" vectorEffect="non-scaling-stroke"/>
            {(sessionChart||dailySessions)&&draw.map((b,i)=>(draw[i+1]&&lineStart(b,i)&&lineStart(draw[i+1],i+1))?
              <circle key={b.time} data-session-point={b.time} cx={x(ts[i])} cy={y(b.close)} r="2.4" fill={tint}/>:null)}
            <circle cx={x(last)} cy={y(end)} r="2.4" fill={tint}/></>}
          {maxVolume>0&&volumeTicks.map(v=><line key={v} className="watch-market-grid watch-market-volume-guide" x1="0" x2={W} y1={volY(v)} y2={volY(v)}/>)}
          <g transform={offset?'translate('+offset+' 0)':undefined}>{marks}</g>
          {!terminal&&labelLast&&<line className="watch-market-last-guide" x1={x(last)} x2={W} y1={lastY} y2={lastY}/>}
          {selected&&<g className="watch-market-cross" data-crosshair=""><line x1={x(at)} x2={x(at)} y1="0" y2={T}/><line x1={L} x2={R} y1={y(selected.close)} y2={y(selected.close)}/></g>}
          </g>
        </svg>
        {terminal&&selected&&(!edge||x(at)<=W)&&<CandleInfo row={shownRow} x={x(at)/W} dateBucket={dateBucket} halfWidth={bw/(2*W)}/>}
        {extremes&&<div className="watch-market-extremes" aria-hidden="true">{extremes}</div>}
        <span className="watch-market-grain-mark" title={bucketLabel} aria-label={bucketLabel}>{grainMark}</span>
        <div className="watch-market-axis" aria-hidden="true">
          {grid.map((v,i)=><span key={'guide:'+i} className="watch-market-axis-rule" style={{top:(100*y(v)/T)+'%'}}/>)}
          <small style={{top:(100*(P+G/2)/T)+'%'}}>USD</small>{grid.map((v,i)=>{
            // The smallest drawing is 346 CSS px: 28 plot units yield at least
            // 26 px between centers, enough for the chip and stationary label.
            if((selected&&Math.abs(y(v)-selectedY)<28)||(labelLast&&Math.abs(y(v)-lastY)<28))return null
            return <span key={i} data-price-tick="" style={{top:(100*y(v)/T)+'%'}}>{tickPrice.format(v)}</span>
          })}
          {volumeTicks.map(v=><span key={v} className={'watch-market-volaxis'+(v===0?' at-zero':'')}
            data-volume-tick={v} style={{top:(100*volY(v)/T)+'%'}} title={chartAmount(v)+' 股'}>{volumeAxisLabel(v,{terminal})}</span>)}
          {labelLast&&<span className="watch-market-last-chip" data-latest-price={latestPrice??undefined}
            data-latest-edge={beyond??undefined} data-long-price={latestText?.length>=8||undefined}
            style={{top:(100*lastY/T)+'%','--last-color':terminal?lastColor:undefined,'--price-chars':latestText?.length}}
            title={terminal?'最新价 '+latestText:'末图点的桶价不是上方最新成交'}>
            {terminal?latestText:<><small>末图点</small>{axisAmount(end)}</>}</span>}
          {selected&&<span className="watch-market-price-chip" style={{top:(100*selectedY/T)+'%'}}>{terminal?priceText(selected.close):axisAmount(selected.close)}</span>}
        </div>
        {selected&&(!edge||x(at)<=W)&&<span className="watch-market-cross-dot" aria-hidden="true" style={{'--watch-selected-x':x(at)/W,top:(100*y(selected.close)/T)+'%'}}/>}
        <div role="group" className="watch-market-volume-key" style={{top:(100*(P+G)/T)+'%'}} aria-label="成交量与已核实成交量均线（股）">
          <span title={volumeShown==null?'当前桶没有已核股数':chartAmount(volumeShown)+' 股'}><span className="watch-volume-label">{terminal?<>VOL<span>（股）</span></>:'VOL（股）'}</span>{' '}
            <span className="watch-volume-value">{volumeShown==null?(volumeTicks.length?'—':'暂无已核股数'):legendVolume(volumeShown,chartAmount)}</span></span>
          {volumeSamples.map(({n,point:p})=><span key={n} data-volume-average={n} title={p?preciseVolumeMean(p.value)+' 股':'该桶没有足够、连续的已核实股数'}>
            <span className="watch-volume-label">MA({n})</span>{' '}<span className="watch-volume-value">{p?legendVolume(p.value,preciseVolumeMean):'—'}</span></span>)}
        </div>
        <div ref={timeBand} className="watch-market-time-band" aria-hidden="true" style={{top:(100*P/T)+'%',height:(100*G/T)+'%',overflow:edge?'hidden':undefined}}>
          {labels.map((i,k)=><span key={i} className={'watch-market-axis-date pos-'+k} style={{left:(100*x(ts[i])/W)+'%'}}>{labelTime(ts[i])}</span>)}
          {selected&&<span className="watch-market-picked-time" style={{'--picked-x':(100*x(at)/W)+'%','--picked-span':dateBucket?'83px':severalDays?(withYear?'156px':'116px'):'72px'}}>{dateBucket?displayDay(at):labelTime(at)+' 美东'}</span>}
        </div>
      </div>
      {unclassified&&<small className="watch-volume-unclassified">空心量柱：股数有效，开高低收不完整，未判方向。</small>}
      {rangeNav?<div className={frame?'watch-market-pan-tools':'watch-market-chart-foot'} data-watch-nav="">
        <small data-watch-visible="" data-visible-first={from} data-visible-last={to}
          aria-live={dragging?'off':'polite'}>
          <b>{dateBucket?dateLabel:bucketSpan}</b>
          <span title={'当前显示第 '+from+' 至 '+to+' 根，已加载 '+total+' 根'}>第{from}–{to}/{total}根</span>
          <span className="watch-range-dates" title="美东时间">{visibleDates}</span>
        </small>
        <small data-watch-hint="">{rangeHint}{pendingLabel}</small>
        {frame&&<button type="button" data-watch-oldest="" title="跳到已加载的第一根"
          aria-disabled={earliest} onClick={()=>{if(!earliest)oldest()}}>最早</button>}
        {zoomTools}
        {(frame||onReturnRecent)&&<button type="button" aria-disabled={!anchor&&!onReturnRecent}
          onClick={()=>{if(onReturnRecent)onReturnRecent();else if(anchor)latest()}}>回到最新</button>}
      </div>:frame?<div className="watch-market-pan-tools">
        <small aria-live={dragging?'off':'polite'}>{anchor?'历史图窗':'最新图窗'} · {terminalDate||sessionChart?
          <>可横拖 <span><span>{labelTime(first)}</span> 至 <span>{labelTime(last)}</span></span></>:
          <>{labelTime(first)} 至 {labelTime(last)}{terminal&&' · 可横拖'}</>}{pendingLabel}</small>
        {zoomTools}
        <button type="button" aria-disabled={!anchor} onClick={()=>{if(anchor)latest()}}>回到最新</button>
      </div>:<div className="watch-market-chart-foot"><small>{canBrowse?'向右横拖查看更早行情':terminal?
        (canZoom?'已显示全部，点＋放大后可横拖':'已显示全部，可点选看明细'):
        (rows.length<2?'此区间暂无更多已加载观察点可拖动。':'已显示全部已加载走势。')}{draw.length<rows.length&&' 长区间按段绘制，选点仍用原始桶。'}{pendingLabel}</small>{zoomTools}</div>}
    </div>
  }
}

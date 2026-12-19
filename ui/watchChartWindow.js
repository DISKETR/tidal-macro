import {chartGap} from './watchChartModel.js'
import {chartIndexAt} from './watchMarketDetailModel.js'
const ny=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/New_York'})
function date(t){
 const p=Object.fromEntries(ny.formatToParts(t).map(({type,value})=>[type,value]))
 return [p.year,p.month,p.day].join('-')
}

/** Existing observations are normal slots. Gaps reserve space, never records. */
export function observedWindowSlots(times, affectedDates=[]){
 const affected=Array.isArray(affectedDates)?affectedDates.filter(d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)):[]
 const coordinates=[],positions=new Map(),cues=[],discontinuity=new Set()
 let previous=null,lastDay=null,at=0
 for(const t of times){
  const day=date(t),ordinal=Date.parse(day)/86_400_000
  if(previous!==null){
   const elapsed=ordinal-lastDay,revision=affected.some(d=>previous<d&&d<day)
   const separated=revision||elapsed>5,step=separated?2.25:1
   if(separated)discontinuity.add(t)
   if(separated||elapsed>=4)cues.push({at:at+step/2,left:previous,right:day,separated,revision})
   at+=step
  }
  previous=day;lastDay=ordinal;coordinates.push(at);positions.set(t,at)
 }
 return {coordinates,positions,cues,discontinuity,end:at}
}


export function chartWindowSlots(times,range,daily,affected,exactBreaks=null,closures=null){
 if(daily)return observedWindowSlots(times,affected)
 const coordinates=[],positions=new Map(),cues=[],discontinuity=new Set()
 let u=0
 for(let i=0;i<times.length;i++){
  if(i){
   const gap=exactBreaks?exactBreaks.has(times[i]):chartGap(times[i-1],times[i],range)
   // A scheduled close still breaks the series. Only missing observations
   // need extra width between the two real candles.
   const step=gap&&!closures?.has(times[i])?2.25:1
   if(gap){
    discontinuity.add(times[i]);cues.push({at:u+step/2,left:times[i-1],right:times[i],separated:step>1})
   }
   u+=step
  }
  coordinates.push(u);positions.set(times[i],u)
 }
 return {coordinates,positions,cues,discontinuity,end:u}
}

const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x))
function lowerBound(values,target){
 let lo=0,hi=values.length
 while(lo<hi){
  const mid=(lo+hi)>>>1
  if(values[mid]<target)lo=mid+1
  else hi=mid
 }
 return lo
}

// A candle plot has half a bar of padding on each side. Keep a bar until
// its centre crosses the plot edge, choosing only one side on an exact tie.
export function visibleWindow(coords,frame,padded=false){
 const epsilon=1e-7,margin=padded?.5:0
 return [lowerBound(coords,frame.left-margin-epsilon),
  lowerBound(coords,frame.right+margin+(padded?-epsilon:epsilon))]
}

function interpolate(x,y,v){
 let lo=0,hi=x.length-1
 if(v<=x[lo])return y[lo]
 if(v>=x[hi])return y[hi]
 while(hi-lo>1){const m=(lo+hi)>>>1;if(x[m]>v)hi=m;else lo=m}
 return y[lo]+(v-x[lo])/(x[hi]-x[lo])*(y[hi]-y[lo])
}

// Edges are timestamps, not indices: insertion, cancellation and live append
// cannot silently replace the history the reader was looking at. Interpolated
// edges are viewport coordinates only and are never rendered as observations.
export function chartWindowFrame(times,coordinates,capacity,anchor){
 const end=coordinates.at(-1),latest=coordinates[Math.max(0,times.length-capacity)]
 if(!anchor)return {left:latest,right:end}
 const a=interpolate(times,coordinates,anchor[0]),b=interpolate(times,coordinates,anchor[1])
 // When a corrected payload removes an entire old interval, clamp to the
 // surviving loaded edge instead of leaving a blank, unpannable screen.
 if(b-a<1||coordinates[lowerBound(coordinates,a)]>b){
  const span=end-latest,left=clamp(a,0,end-span)
  return {left,right:left+span}
 }
 return {left:a,right:b}
}

export function panChartWindow(times,coordinates,frame,delta){
 const end=coordinates.at(-1),size=frame.right-frame.left
 const left=clamp(frame.left+delta,0,Math.max(0,end-size)),right=left+size
 if(end-right<1e-7)return null
 return [interpolate(coordinates,times,left),interpolate(coordinates,times,right)]
}

// Snap both edges to observations. Across a closure a fractional slot can
// otherwise hide a candle, or leave a two-candle viewport empty.
export function shiftCandles(times,coords,capacity,left,delta){
 const from=chartIndexAt(coords,left),target=chartIndexAt(coords,left+delta)
 const start=Math.max(0,target===from?from+Math.sign(delta):target)
 return start>=times.length-capacity?null:[times[start],times[start+capacity-1]]
}

// Replay only the part of the gesture beyond the old first observation.
// Earlier pages can be sparse and new candles may have arrived at the right.
export function historyPanWindow(times,coords,capacity,time,fraction,continuous=false){
 if(!times.length||capacity>=times.length||capacity<1||!(fraction>0))return null
 const latest=times.length-capacity
 const from=Number.isFinite(time)?Math.min(chartIndexAt(times,time),latest):latest
 const left=coords[from],span=coords[from+capacity-1]-left
 const delta=-Math.min(1,fraction)*Math.max(1,span)
 // A drag that crossed the old first candle by only a few pixels must
 // replay exactly that distance, even when it is less than one candle.
 if(continuous&&capacity>=5)return panChartWindow(times,coords,{left,right:left+span},delta)
 return shiftCandles(times,coords,capacity,left,delta)
}

// Follow the live edge until the user pans. A historical zoom instead keeps
// the point under the wheel/pinch fixed, including between observed slots.
export function zoomChartWindow(times,coordinates,frame,capacity,ratio,pivot,following){
 const total=times.length,min=Math.min(5,total)
 const current=clamp(Number.isFinite(capacity)?Math.round(capacity):total,min,total)
 let next=current
 if(Number.isFinite(ratio)&&ratio>0&&Math.abs(ratio-1)>1e-3){
  const target=Math.round(current/ratio),step=ratio>1?-1:1
  next=clamp(target===current?current+step:target,min,total)
 }
 if(following||!frame||next===total)return {capacity:next,anchor:null}
 if(next===current)return {capacity:current,anchor:panChartWindow(times,coordinates,frame,0)}
 let fraction=Number.isFinite(pivot)?clamp(pivot,0,1):.5
 const margin=frame.padded?.5:0
 const extent=frame.right-frame.left+2*margin
 // The full view uses elapsed time, while a zoomed view compresses closures.
 // Resolve the same candle as hit testing before changing coordinate systems.
 let focus=frame.elapsed
  ?coordinates[chartIndexAt(times,times[0]+fraction*(times.at(-1)-times[0]))]
  :frame.left-margin+fraction*extent
 // Respect gaps when choosing the span. Use the nearest real observation
 // as a reference, then anchor the viewport to the exact fractional focus.
 const nearest=chartIndexAt(coordinates,focus)
 // Wheel coordinates may be truncated to an integer CSS pixel. A pointer
 // over a candle centre must not accumulate that rounding on every step.
 if(margin&&frame.plotWidth>0){
  const centre=(coordinates[nearest]-frame.left+margin)/extent
  if(centre>=0&&centre<=1&&Math.abs(centre-fraction)*frame.plotWidth<=1){
   fraction=centre
   focus=coordinates[nearest]
  }
 }
 const start=clamp(Math.round(nearest-fraction*(next-1)),0,total-next)
 const span=coordinates[start+next-1]-coordinates[start]
 const anchor=panChartWindow(times,coordinates,{left:0,right:span},focus+margin-fraction*(span+2*margin))
 return {capacity:next,anchor}
}

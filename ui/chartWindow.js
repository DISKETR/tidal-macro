// Inclusive indices into the plotted common dates, never calendar-day offsets.
// Keep at least two points and never recompute returns from a zoomed baseline.
export function chartWindow([start,end],length,action,index) {
  const last=length-1
  const count=end-start+1
  const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi))
  if (action==='reset') return [0,last]
  if (action==='start') return [clamp(index,0,end-1),end]
  if (action==='end') return [start,clamp(index,start+1,last)]
  if (action==='earlier' || action==='later') {
    const step=Math.floor(count/2)*(action==='earlier' ? -1 : 1)
    const from=clamp(start+step,0,length-count)
    return [from,from+count-1]
  }
  // Zoom towards the right endpoint. Shift it only when the left edge binds.
  const size=clamp(action==='in' ? Math.ceil(count/2) : count*2,2,length)
  const from=Math.max(0,end-size+1)
  return [from,from+size-1]
}

// The comparison produces percentage points to four decimals or z-scores
// to three. A finer interval would print identical adjacent labels in a two-point view.
export function detailAxes(xAxis,yAxis,mixed) {
  const dates=xAxis.data
  const crossesYear=dates[0].slice(0,4)!==dates.at(-1).slice(0,4)
  const tick=value=>Number(value.toFixed(mixed?3:4))+(mixed?'σ':'%')
  return {
    grid:{top:16,right:crossesYear?40:32,bottom:8,left:8,containLabel:true},
    xAxis:{...xAxis,axisLabel:{...xAxis.axisLabel,fontSize:12,margin:14,color:'#adbed1',hideOverlap:true,
      formatter:crossesYear ? day=>day : xAxis.axisLabel.formatter}},
    yAxis:{...yAxis,minInterval:mixed?0.001:0.0001,axisLabel:{...yAxis.axisLabel,
      formatter:tick,fontSize:12,color:'#adbed1',hideOverlap:true}},
  }
}

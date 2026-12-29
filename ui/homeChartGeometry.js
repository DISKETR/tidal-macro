// Geometry for the two existing Home plots only. These are presentation
// scales, not the return, standard-score, common-date or admission algorithms.
const margin=8
// Below the legacy absolute axis precision, a finite flow is still a
// measurement. The current publisher's 1e-8 base precision is unchanged.
const tinyFlowCeiling=1e-10
export const tinyFlowReadout=value=>Number.isFinite(value) && value!==0 && Math.abs(value)<tinyFlowCeiling
  ? value.toExponential() : null
const precision=value=>{
  if (value>1e-14) {
    for(let i=0,places=1;i<15;i++,places*=10) if(Math.round(value*places)/places===value) return i
  }
  const [coefficient,exponent]=String(value).toLowerCase().split('e')
  return Math.max(0,(coefficient.split('.')[1]?.length||0)-(Number(exponent)||0))
}
const round=(value,n=10)=>+value.toFixed(Math.min(20,Math.max(0,n)))

function tickSpacing(span,minimum) {
  const guess=span/4
  let exponent=Math.floor(Math.log(guess)/Math.LN10)
  if(guess/10**exponent>=10) exponent++
  const weight=guess/10**exponent
  const scale=weight<1.5?1:weight<2.5?2:weight<4?3:weight<7?5:10
  const raw=scale*10**exponent
  return Math.max(minimum,exponent>=-20 ? +raw.toFixed(Math.max(0,-exponent)) : raw)
}

// Match the existing nice value axis: four requested divisions, optional
// minimum interval, and no hard zero bound. A single level is expanded.
function valueScale(values,minimum,protectSmallFlows=false) {
  let min=Infinity,max=-Infinity
  for(const row of values) for(const v of row) if(Number.isFinite(v)) {
    min=Math.min(min,v)
    max=Math.max(max,v)
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null
  if (protectSmallFlows) {
    const magnitude=Math.max(Math.abs(min),Math.abs(max))
    if (magnitude>0 && magnitude<tinyFlowCeiling) {
      // Project using division by the actual amplitude, never its reciprocal:
      // even Number.MIN_VALUE gives a finite nonzero axis span. Include the
      // true zero so both cash-flow directions remain visible when present.
      const scaled=valueScale([[Math.min(0,min/magnitude),Math.max(0,max/magnitude)]],0)
      const original=x=>x===0?0:x*magnitude
      // Several fractional ticks can be the same float at subnormal scales.
      const ticks=[...new Set(scaled.ticks.map(original))]
      return {domain:scaled.domain.map(original),ticks,normalized:{domain:scaled.domain,magnitude}}
    }
  }
  if (min===max) {
    if (min===0) max=1
    else {
      const pad=Math.abs(min)/2
      min-=pad
      max+=pad
    }
  }
  if (!Number.isFinite(max-min)) return null
  const step=tickSpacing(max-min,minimum), digits=precision(step)+2
  const lower=round(Math.floor(min/step)*step), upper=round(Math.ceil(max/step)*step)
  if (!(step>0) || !Number.isFinite(upper-lower) || upper===lower) return null
  const clamp=x=>Math.max(min,Math.min(max,x))
  const hi=clamp(round(Math.floor(max/step)*step,digits))
  const lo=Math.min(hi,clamp(round(Math.ceil(min/step)*step,digits)))
  const ticks=[]
  if (lower<lo) ticks.push(lower)
  for(let tick=lo;tick<=hi;) {
    ticks.push(tick)
    const next=round(tick+step,digits)
    if (next<=tick) break
    tick=next
  }
  if (upper>ticks.at(-1)) ticks.push(upper)
  return {domain:[lower,upper],ticks}
}

function tickLabels(ticks,kind) {
  if (kind==='sigma') return ticks.map(value=>+value.toFixed(3)+'σ')
  if (kind==='percent') return ticks.map(value=>+value.toFixed(4)+'%')
  // Match the original ETF skin where distinctive. Keep coordinates and make
  // precision explicit rather than repeat the same reading for distinct ticks.
  const shorthand=(value,i)=>{
    const abs=Math.abs(value)
    if(abs>=1e6)return (value/1e6).toFixed(1+i)+'M'
    if(abs>=1e4)return (i ? +(value/1e3).toFixed(i) : Math.round(value/1e3))+'k'
    return String(+value.toFixed(4+i))
  }
  for(let i=0;i<=6;i++){
    const output=ticks.map(v=>shorthand(v,i))
    if (new Set(output).size===output.length) return output
  }
  return ticks.map(v=>v===0?'0':v.toExponential())
}

function tinyFlowTicks(ticks) {
  for(let places=0;places<=3;places++) {
    const labels=ticks.map(value=>{
      if(value===0)return '0'
      const [head,power]=value.toExponential(places).split('e')
      return (places?head.replace(/0+$/,'').replace(/\.$/,''):head)+'e'+power
    })
    if(new Set(labels).size===labels.length)return labels
  }
  return ticks.map(value=>value===0?'0':value.toExponential())
}

function insideLabels(ticks,size,padded,read) {
  // Preserve data and grid lines. When height is tight, avoid painting a
  // duplicate or overlapping number while keeping the extreme labels first.
  const chosen=new Set()
  const seen=new Set()
  const positions=[]
  const order=ticks.length<3 ? ticks : [ticks[0],ticks.at(-1),...ticks.slice(1,-1)]
  for(const t of order){
    const at=read(t)
    if(!seen.has(t.label) && !positions.some(other=>Math.abs(at-other)<size+padded)){
      chosen.add(t)
      seen.add(t.label)
      positions.push(at)
    }
  }
  return ticks.map(t=>({...t,visible:chosen.has(t)}))
}

/**
 * CSS-pixel plot for actual sample indices. measure(text,fontSize,axisBox)
 * uses the painted chart font except axisBox=true: the old containLabel
 * bounding-box pass uses the axis style's own font (default sans-serif).
 */
export function homeChartGeometry({width,height,dates,values,kind,measure,fontSize=kind==='flow'?10:11}) {
  if (dates.length<2 || !Number.isFinite(width) || !Number.isFinite(height) || !(width>0 && height>0) || !['percent','sigma','flow'].includes(kind)) return null
  const flow=kind==='flow'
  const scale=valueScale(values,flow ? 0 : kind==='sigma' ? .001 : .0001,flow)
  if(!scale)return null
  const {domain,ticks,normalized}=scale
  const yLabels=normalized ? tinyFlowTicks(ticks) : tickLabels(ticks,kind)
  const textHeight=measure('国',fontSize)
  const labelsWidth=()=>8+Math.max(...yLabels.map(label=>measure(label,fontSize,!flow)))+margin
  // Measure the endpoint dates before laying out the categories. Reserve their
  // outside halves so the first and last digits survive larger UI type.
  const across=!flow && dates[0].slice(0,4)!==dates.at(-1).slice(0,4)
  const xLabels=dates.map(date=>!across && /^\d{4}-\d\d-\d\d$/.test(date) ? date.slice(5).replace('-','/') : date)
  // Canvas may measure proportional digits even when the SVG inherits
  // tabular-nums. Reserve a full digit cell for dates containing narrow 1s.
  const dateWidth=label=>Math.max(measure(label,fontSize),fontSize>=12 ? label.length*fontSize*.6 : 0)
  const gutter=label=>fontSize>=12 ? Math.ceil(dateWidth(label)/2)+2 : 0
  const yWidth=flow ? (normalized || fontSize>=12 ? Math.max(55,labelsWidth()) : 55) : labelsWidth()
  const left=Math.max(yWidth,gutter(xLabels[0]))
  // A 12px SVG label can have a 17px bounding box with the embedded face.
  // Separate the bottom y tick from the first date even at that line height.
  const dateMargin=fontSize>=12 ? 14 : margin
  const bottom=flow ? Math.max(24,dateMargin+textHeight+4) : 8+measure('国',fontSize,true)+dateMargin
  const right=Math.max(flow ? 20 : 32,gutter(xLabels.at(-1)))
  const plot={x:left,y:16,width:width-left-right,height:height-16-bottom}
  if (!(plot.width>0 && plot.height>0)) return null
  const [min,max]=domain
  const edge=plot.y+plot.height
  let toY=v=>edge-(v-min)/(max-min)*plot.height
  if (normalized) {
    const [lo,hi]=normalized.domain
    toY=v=>edge-(v/normalized.magnitude-lo)/(hi-lo)*plot.height
  }
  const band=plot.width/(dates.length-1)
  const xs=dates.map((_,i)=>plot.x+i/(dates.length-1)*plot.width)
  const ys=values.map(row=>dates.map((_,i)=>Number.isFinite(row[i])?toY(row[i]):null))
  const baseY=toY(flow ? 0 : Math.min(max,Math.max(min,0)))
  const axisLineY=min<=0&&max>=0 ? toY(0) : edge
  const sample=Math.max(1,Math.floor(dates.length/40))
  let greatest=7
  for(let i=0;i<dates.length;i+=sample) greatest=Math.max(greatest,dateWidth(xLabels[i])*1.3)
  const stride=Math.floor(greatest/band)+1
  const x=[]
  for(let i=0;i<dates.length;i+=stride)x.push({index:i,label:xLabels[i],x:xs[i],visible:true})
  // The old automatic interval can step over the final observation. Label it
  // on the same data coordinate without overlaying a preceding interior tick.
  const last=dates.length-1
  if(x.at(-1).index!==last){
    const tail={index:last,label:xLabels[last],x:xs[last],visible:true}
    const half=dateWidth(tail.label)/2
    const clear=t=>tail.x-t.x>=half+dateWidth(t.label)/2+3
    if(clear(x[0])) {
      for(const t of x) if(!clear(t)) t.visible=false
      x.push(tail)
    }
  }
  const y=insideLabels(ticks.map((value,i)=>({value,label:yLabels[i],y:toY(value)})),
    textHeight,0,t=>t.y)
  const barWidth=Math.min(18,Math.max(Math.min(1,band),band*.69))
  // In the reference SVG the vertical extent is clipped to the grid.
  // The edge categories still get their full width in the horizontal gutters.
  const clipY=y=>Math.max(plot.y,Math.min(edge,y))
  const bars=flow ? ys[0].map((y,index)=>y===null ? null : ({
    index,x:xs[index]-barWidth/2,y:Math.min(clipY(baseY),clipY(y)),width:barWidth,
    height:Math.abs(clipY(y)-clipY(baseY)),value:values[0][index],
  })) : undefined
  return {plot,domain,xs,ys,axis:{x,y,fontSize,labelY:edge+dateMargin+textHeight/2},bars,baseY,axisLineY}
}

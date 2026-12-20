import {fmt} from '../lib/research.ts'
import {historyAxes,numericTick} from './historyAxes.js'

export function correlationText(value) {
  const text=fmt(value,3)
  if (text==='-0.000') return '0.000'
  return Math.abs(value)<1 && (text==='1.000' || text==='-1.000') ? numericTick(value) : text
}

export function rollingExtent(rolling) {
  let lo=Infinity,hi=-Infinity
  for (const value of rolling) if (Number.isFinite(value)) {
    lo=Math.min(lo,value)
    hi=Math.max(hi,value)
  }
  if (!Number.isFinite(lo) || lo < -1 || hi > 1) return null
  const flat=lo===hi
  // Verified in the bundled ECharts SVG renderer: hard bounds can retain
  // a one-ULP span (even Number.MIN_VALUE around zero). Only a flat series
  // needs an absolute display margin; otherwise pad its actual variation.
  const padding=flat ? .001 : (hi-lo)*.06
  let min=lo-padding,max=hi+padding
  if (min < -1) {max+=-1-min;min=-1}
  if (max > 1) {min-=max-1;max=1}
  // Preserve the measured endpoints, including when padding rounds away.
  return {min:Math.max(-1,Math.min(lo,min)),max:Math.min(1,Math.max(hi,max)),flat}
}

export function isolatedRollingPoints(rolling) {
  const isolated=[]
  for(let i=0;i<rolling.length;i++) {
    if(Number.isFinite(rolling[i]) && !Number.isFinite(rolling[i-1]) && !Number.isFinite(rolling[i+1])) isolated.push(i)
  }
  return isolated
}

// The engine shows its new content at the previous/initial chart position
// before confining it. A stable box of at most half the chart fits from its
// initial center without stretching the mobile document. Wrap text, not data.
const rollingTooltip={
  transitionDuration:0,
  extraCssText:'inline-size:min(50%,11rem);box-sizing:border-box;white-space:normal;overflow-wrap:anywhere;',
  formatter(params) {
    const point=Array.isArray(params) ? params[0] : params
    const date=point?.axisValue
    if(typeof date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return ''
    return '<div>'+date+'</div><div>滚动相关系数</div><div style="font-weight:600;font-variant-numeric:tabular-nums">'+
      numericTick(point.value)+'</div>'
  },
  position(point,params,el,rect,{viewSize,contentSize}) {
    const [x,y]=point,[width,height]=viewSize,[tipWidth,tipHeight]=contentSize
    const viewport=globalThis.visualViewport
    const host=el.parentElement?.getBoundingClientRect()
    // Layout viewport coordinates can differ from the physical viewport
    // when the browser is scrolled or magnified. Prefer their intersection.
    let left=0,right=width,top=0,bottom=height
    if(viewport && host) {
      const l=Math.max(0,viewport.offsetLeft-host.left)
      const r=Math.min(width,viewport.offsetLeft+viewport.width-host.left)
      const t=Math.max(0,viewport.offsetTop-host.top)
      const b=Math.min(height,viewport.offsetTop+viewport.height-host.top)
      if(r-l>=tipWidth) {left=l;right=r}
      if(b-t>=tipHeight) {top=t;bottom=b}
    }
    const gap=12
    const px=x+gap+tipWidth<=right ? x+gap : x-gap-tipWidth
    const py=y+gap+tipHeight<=bottom ? y+gap : y-gap-tipHeight
    return [Math.max(left,Math.min(right-tipWidth,px)),Math.max(top,Math.min(bottom-tipHeight,py))]
  },
}

export function rollingCorrelationAxes(xAxis,yAxis,{min,max}) {
  // The bundled engine rounds tick arithmetic to 20 decimal places. Below
  // that resolution it can generate a bogus zero tick inside a same-sign
  // domain. Preserve the exact extent and pixel mapping; let the renderer
  // use the two real bounds when no intermediate tick is representable.
  const axes=historyAxes(xAxis,{...yAxis,min,max,minInterval:1e-20})
  const labels=axes.yAxis.axisLabel
  // A normal r axis needs hundredths. Add decimals as the viewport narrows,
  // falling back to round-trip text at machine precision. The tooltip and
  // the observations stay exact, including gaps and subnormal values.
  const digits=Math.max(2,Math.ceil(1-Math.log10(max-min)))
  if (digits<=15) {
    const format=value=>{
      if (!Number.isFinite(value)) return '—'
      const text=value.toFixed(digits)
      return Number(text)===0 ? (0).toFixed(digits) : text
    }
    labels.formatter=format
    // Padding can create a partial step at either edge. Avoid showing a
    // rounded endpoint outside the actual, fixed domain.
    if (Number(format(min))<min) labels.showMinLabel=false
    if (Number(format(max))>max) labels.showMaxLabel=false
  }
  return {...axes,tooltip:rollingTooltip}
}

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

export function rollingCorrelationAxes(xAxis,yAxis,{min,max}) {
  // The bundled engine rounds tick arithmetic to 20 decimal places. Below
  // that resolution it can generate a bogus zero tick inside a same-sign
  // domain. Preserve the exact extent and pixel mapping; let the renderer
  // use the two real bounds when no intermediate tick is representable.
  return historyAxes(xAxis,{...yAxis,min,max,minInterval:1e-20})
}

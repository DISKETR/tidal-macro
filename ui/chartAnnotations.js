import {signed} from '../lib/research.ts'

// Use the same raw return for both legends. Preserve ordinary display precision,
// but never silently turn a small movement into a positive or negative zero.
export function returnLabel(value,digits) {
  if (!Number.isFinite(value)) return '—'
  if (!value) return signed(0,digits)
  const n=Math.abs(value)
  while (digits<4 && n<.5*10**-digits) digits++
  if (n<.00005) return value<0?'微跌（<0.0001%）':'微涨（<0.0001%）'
  return signed(value,digits)
}

// The category axis uses observation slots, not elapsed calendar time. Reserve
// 40px grid margins + 68px for the y-axis. Vertical 12px labels need 18px
// including font fallback and the outline that keeps them legible over lines.
export function eventAnnotations(events,dates,width) {
  const slots=new Map(dates.map((date,i)=>[date,i]))
  const rows=[]
  for (const event of events||[]) {
    const date=event.iso.slice(0,10)
    if (event.result && slots.has(date)) rows.push({date,title:event.title,topic:event.topic,slot:slots.get(date)})
  }
  rows.sort((a,b)=>a.slot-b.slot)
  const pitch=Math.max(0,width-108)/Math.max(1,dates.length-1)
  const groups=[]
  for (const row of rows) {
    const last=groups.at(-1)
    if (last && (row.slot-last[0].slot)*pitch<18) last.push(row)
    else groups.push([row])
  }
  const lines=groups.flatMap(group=>group.map(({title,date,topic},i)=>({
    name:title,xAxis:date,label:i ? {show:false} : {
      formatter:group.length>1 ? group.length+' 个事件' : date.slice(5)+' '+(topic==='cpi'?'CPI':'事件'),
      position:'insideEndBottom',color:'#bbc5d2',fontSize:12,
      textBorderColor:'#202329',textBorderWidth:2
    }
  })))
  return {rows,lines}
}

import {numericTick} from './historyAxes.js'

export function historyDate(label) {
  if (typeof label!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(label)) return false
  const time=Date.parse(label)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===label
}

export function readingAt(points,index,unit) {
  if (!Number.isInteger(index) || index<0 || index>=points.length) return null
  const [label,value]=points[index]
  const available=Number.isFinite(value)
  const number=Object.is(value,-0) ? '-0' : numericTick(value)
  const suffix=unit==='%' ? '%' : unit ? ' '+unit : ''
  return {index,label,available,text:available ? number+suffix : '缺测',isDate:historyDate(label)}
}

function uniqueIndex(points,label) {
  let found=-1
  for(let i=0;i<points.length;i+=1) if (points[i][0]===label) {
    if (found>=0) return -1
    found=i
  }
  return found
}

// With no selection follow the latest observation. A selection is an exact
// observation, not an offset from the latest date. Ambiguous categories have
// no stable cross-publication key; only the original observed row can match.
export function currentReadingIndex(points,anchor) {
  if (!anchor) return points.length-1
  if (anchor.row===points[anchor.index]) return anchor.index
  return anchor.unique ? uniqueIndex(points,anchor.label) : -1
}

export function readingAnchor(points,index) {
  const row=points[index]
  if (!row) return null
  return {row,index,label:row[0],unique:uniqueIndex(points,row[0])===index}
}

export function findHistoryReading(points,input) {
  const value=input.trim()
  if (/^\d+$/.test(value)) {
    const index=Number(value)-1
    return Number.isSafeInteger(index) && index>=0 && index<points.length ? index : -1
  }
  return historyDate(value) ? uniqueIndex(points,value) : -1
}

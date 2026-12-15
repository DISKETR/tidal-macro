import {names,tickers} from '../lib/research.ts'
import {stocks} from './market.js'
import {ranges} from './state.js'
import {day,freshness,validDay} from './freshness.js'
import {stamp} from './closed.js'

export const boardKey='tidal-macro:dashboard'
export const defaultCards=Object.keys(tickers)
export const cardIds=[...defaultCards,'us2y','real',...Object.keys(stocks)]
export const cardName=id=>stocks[id] || names[id]
export const defaults=()=>({cards:[...defaultCards],pinned:[],days:90})

// A missing series in today's feed must never change the user's layout.
// Only allow known identifiers, even on a shared github.io origin.
const known=ids=>[...new Set(ids.filter(id=>typeof id==='string' && cardIds.includes(id)))]
function decode(raw) {
  if (raw.length>4096) return null
  const data=JSON.parse(raw)
  const old=Array.isArray(data) || data?.version===0
  if (!old && data?.version!==1) return null
  const list=Array.isArray(data) ? data : data.cards
  if (!Array.isArray(list)) return null
  const ids=known(list)
  if (list.length && !ids.length) return null
  const pinned=Array.isArray(data.pinned) ? ids.filter(id=>data.pinned.includes(id)) : []
  const cards=[...pinned,...ids.filter(id=>!pinned.includes(id))]
  return {cards,pinned,days:ranges.has(data.days) ? data.days : 90}
}

// One instance per app. No writes on load, on a market refresh or on cancel.
// Retain a failed save across route changes, even if an older value is readable.
export function boardStore(storage=()=>window.localStorage) {
  let memory
  function read() {
    if (memory) return memory
    let raw
    try { raw=storage().getItem(boardKey) }
    catch { return {layout:defaults(),temporary:true} }
    if (raw===null) return {layout:defaults()}
    try {
      const layout=decode(raw)
      if (layout) return {layout}
    } catch { /* Unreadable preferences stay untouched until an explicit save. */ }
    return {layout:defaults(),invalid:true}
  }
  function save(layout) {
    const {cards,pinned,days}=layout
    try {
      storage().setItem(boardKey,JSON.stringify({version:1,cards,pinned,days}))
      memory=null
      return {layout}
    } catch {
      memory={layout,temporary:true}
      return memory
    }
  }
  return {read,save}
}

export function canMove({cards,pinned},id,step) {
  const i=cards.indexOf(id)
  const neighbor=cards[i+step]
  return i>=0 && !!neighbor && pinned.includes(neighbor)===pinned.includes(id)
}

export function editBoard(layout,id,action) {
  if (!cardIds.includes(id)) return layout
  const {cards,pinned}=layout
  const index=cards.indexOf(id)
  const next=cards.slice()
  let count=pinned.length
  if (action==='add' && index<0) next.push(id)
  else if (index<0) return layout
  else if (action==='hide') {
    next.splice(index,1)
    if (index<count) count--
  } else if (action==='pin') {
    next.splice(index,1)
    if (index<count) count--
    next.splice(count,0,id)
    if (index>=pinned.length) count++
  } else if (action==='up' || action==='down') {
    const step=action==='up' ? -1 : 1
    if (!canMove(layout,id,step)) return layout
    next.splice(index,1)
    next.splice(index+step,0,id)
  } else return layout
  return {...layout,cards:next,pinned:next.slice(0,count)}
}

export function available(s) {
  const row=Array.isArray(s?.points) && s.points.at(-1)
  return Array.isArray(row) && validDay(row[0]) && Number.isFinite(row[1])
}

export function boardStatus(id,s,now) {
  // The supported US stocks share Nasdaq's 16:00 cutoff.
  const stock=Object.hasOwn(stocks,id)
  const key=stock ? 'nasdaq' : id
  const status=freshness(key,s,now)
  const collected=stamp(s.retrievedAt), snapshot=stamp(s.snapshotAt)
  const pending=label=>({...status,label,usable:false,unverified:true})
  if (stock && (s.source!=='Yahoo Finance · '+stocks[id] || s.unit!=='USD' || s.frequency!=='日线'))
    return pending('来源或口径待核实')
  if (!(collected<=snapshot && snapshot<=now) || Date.parse(status.date)>collected ||
      (s.frequency==='日线' ? !(stamp(s.asOf)<=collected) : s.asOf!==status.date))
    return pending('时点待核实')
  if (now-collected>2*day) return {...status,label:'采集已过期',usable:false}
  return status
}

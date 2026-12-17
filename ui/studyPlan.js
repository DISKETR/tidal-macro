const puzzleIds=new Set(['fed','cpi','gold','nasdaq','etf','war','fedwatch','crowded'])
const courseTargets=['#replay/us22','#replay/cut24','#atlas/etf','#replay/tariff','#graph/msci']
const checklistTargets=[
  ['#calendar','#atlas/us2y','#atlas/oi','#atlas/crowded'],
  ['#atlas/liquidity','#atlas/claims','#atlas/etf','#atlas/expiry'],
  ['#atlas/corepce','#atlas/jobs','#atlas/fedwatch','#learn/notes']
]
export const studyPath=hash=>typeof hash==='string' && hash.length<=2048 ? hash.split('?')[0] : null
export const isStudyAnchor=key=>typeof key==='string' && key.startsWith('study-')

// Reconstruct only the public view capable of rendering this exact anchor.
// A note can be invoked while a different puzzle is open, or none is.
export function studyReturnView(key,target,puzzle=null) {
  if (!isStudyAnchor(key) || key.length>48 || (puzzle!==null && !puzzleIds.has(puzzle))) return null
  const path=studyPath(target)
  const problem=key.match(/^study-puzzle-(note|metric):([a-z]+)$/)
  if (problem) {
    const [,action,id]=problem
    if (!puzzleIds.has(id) || (action==='metric' && puzzle!==id)) return null
    return path===(action==='note'?'#learn/notes':'#atlas/'+id) ? {tab:1,puzzle} : null
  }
  if (puzzle!==null) return null
  const checklist=key.match(/^study-checklist:([0-2]):([0-3])$/)
  if (checklist) return path===checklistTargets[+checklist[1]][+checklist[2]] ? {tab:3} : null
  if (/^study-checklist-note:[0-2]$/.test(key)) return path==='#learn/notes' ? {tab:3} : null
  const lesson=key.match(/^study-lesson-(note|case|graph):([0-4])$/)
  if (!lesson) return null
  const [,action,course]=lesson
  if (action==='graph' && course!=='0') return null
  const expected=action==='note'?'#learn/notes':action==='graph'?'#graph/cpi%3Aus22':courseTargets[+course]
  return path===expected ? {tab:0,course:+course} : null
}

export function checklistDestination(period,index,indicator,indicators) {
  if (period===0 && index===0) return {page:'calendar',id:'',label:'查看经济日历'}
  if (period===2 && index===3) return {page:'learn',id:'notes',label:'查看历史研究笔记'}
  const target=indicators.find(item=>item.id===indicator)
  return target && {page:'atlas',id:target.id,label:'查看'+target.name}
}

// These controls belong to this document and one browser history entry.
// Only a separately verified route may reconstitute public pane/question identity.
// Course answers and note keys in this map never go to history or storage.
export function createStudyVisits() {
  const initial=Object.freeze({tab:0,puzzle:null,note:'',course:null,answer:null})
  const entries=new Map()
  const read=entry=>entries.get(entry)??initial
  function update(entry,patch) {
    if (!entry) return false
    entries.set(entry,{...read(entry),...patch})
    return true
  }
  function arrive(from,section,receipt,active,patch) {
    const path='#learn'+(section?'/'+section:'')
    if (!from || !receipt?.entry || receipt.entry===from || receipt.entry!==active.entry ||
        receipt.hash!==active.hash || receipt.hash.split('?')[0]!==path) return false
    return update(receipt.entry,patch)
  }
  return {read,update,arrive}
}

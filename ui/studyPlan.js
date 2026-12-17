export function checklistDestination(period,index,indicator,indicators) {
  if (period===0 && index===0) return {page:'calendar',id:'',label:'查看经济日历'}
  if (period===2 && index===3) return {page:'learn',id:'notes',label:'查看历史研究笔记'}
  const target=indicators.find(item=>item.id===indicator)
  return target && {page:'atlas',id:target.id,label:'查看'+target.name}
}

// These controls belong to this document and one browser history entry.
// No exercise answer, open flag or note key is written to history/storage.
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

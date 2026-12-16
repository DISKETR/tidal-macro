export function checklistDestination(period,index,indicator,indicators) {
  if (period===0 && index===0) return {page:'calendar',id:'',label:'查看经济日历'}
  if (period===2 && index===3) return {page:'learn',id:'notes',label:'查看历史研究笔记'}
  const target=indicators.find(item=>item.id===indicator)
  return target && {page:'atlas',id:target.id,label:'查看'+target.name}
}

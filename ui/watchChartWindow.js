const ny=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/New_York'})
function date(t){
 const p=Object.fromEntries(ny.formatToParts(t).map(({type,value})=>[type,value]))
 return [p.year,p.month,p.day].join('-')
}

/** Existing observations are normal slots. Gaps reserve space, never records. */
export function observedWindowSlots(times, affectedDates=[]){
 const affected=Array.isArray(affectedDates)?affectedDates.filter(d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)):[]
 const coordinates=[],positions=new Map(),cues=[],discontinuity=new Set()
 let previous=null,lastDay=null,at=0
 for(const t of times){
  const day=date(t),ordinal=Date.parse(day)/86_400_000
  if(previous!==null){
   const elapsed=ordinal-lastDay,revision=affected.some(d=>previous<d&&d<day)
   const separated=revision||elapsed>5,step=separated?2.25:1
   if(separated)discontinuity.add(t)
   if(separated||elapsed>=4)cues.push({at:at+step/2,left:previous,right:day,separated,revision})
   at+=step
  }
  previous=day;lastDay=ordinal;coordinates.push(at);positions.set(t,at)
 }
 return {coordinates,positions,cues,discontinuity,end:at}
}

// Keep authored filter text and sort in bounded page memory only, not
// history.state, URL, storage, or cross-frame messages. Reload resets both.
export function createDirectorySearchMemory(){
  const saved=new Map()
  function set(visit,entry){
    saved.delete(visit)
    if(entry.query||entry.sort==='code')saved.set(visit,entry)
    if(saved.size>16)saved.delete(saved.keys().next().value)
  }
  const visitOK=visit=>typeof visit==='string'&&!!visit
  return Object.freeze({
    get(visit){return saved.get(visit)?.query??''},
    getSort(visit){return saved.get(visit)?.sort??'original'},
    set(visit,value){
      if(visitOK(visit)&&typeof value==='string')set(visit,{query:value.slice(0,80),sort:saved.get(visit)?.sort??'original'})
    },
    setSort(visit,sort){
      if(visitOK(visit)&&(sort==='code'||sort==='original'))set(visit,{query:saved.get(visit)?.query??'',sort})
    },
  })
}

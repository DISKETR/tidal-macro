import assert from 'node:assert/strict'

// Explicit component instances for these test renders, isolated from the app.
// A snapshot never commits effects; a mounted test must commit and dispose.
let nextInstance=0
export function hookFixture(){
  let current
  function instance(){
    const id=++nextInstance, slots=[]
    let pending, disposed=false
    return {
      render(run){
        assert(!disposed,'rendering an unmounted fixture instance')
        const before=current, frame={id,slots,index:0,effects:new Map()}
        current=frame
        try{
          const value=run()
          pending=frame.effects
          return value
        }catch(error){
          pending=undefined
          throw error
        }finally{current=before}
      },
      commit(){
        assert(!disposed,'committing an unmounted fixture instance')
        const effects=pending
        pending=undefined
        for(const kind of ['layout','effect']) for(const [state,{create,deps}] of effects??[]){
          if(state.kind!==kind)continue
          if(state.ready&&deps&&state.deps&&deps.length===state.deps.length&&
             deps.every((value,i)=>Object.is(value,state.deps[i]))) continue
          const clean=state.clean
          state.clean=undefined
          clean?.()
          const cleanup=create()
          assert(cleanup===undefined||typeof cleanup==='function','an effect must return a cleanup or nothing')
          state.clean=cleanup
          state.deps=deps
          state.ready=true
        }
      },
      dispose(){
        if(disposed)return
        disposed=true
        pending=undefined
        for(const state of slots){
          const clean=state.clean
          state.clean=undefined
          clean?.()
        }
      },
    }
  }
  function slot(kind){
    assert(current,'fixture hook called outside its component render')
    const i=current.index++, state=current.slots[i]??={kind,id:':fixture-'+current.id+'-'+i+':'}
    assert.equal(state.kind,kind,'hook order changed between renders')
    return state
  }
  function useState(initial){
    const state=slot('state')
    if(!Object.hasOwn(state,'value')){
      state.value=typeof initial==='function'?initial():initial
      state.set=value=>{state.value=typeof value==='function'?value(state.value):value}
    }
    return [state.value,state.set]
  }
  function queueEffect(kind,create,deps){
    const state=slot(kind)
    current.effects.set(state,{create,deps})
  }
  const useEffect=(create,deps)=>queueEffect('effect',create,deps)
  const useLayoutEffect=(create,deps)=>queueEffect('layout',create,deps)
  const useId=()=>slot('id').id
  function snapshot(run){
    const server=instance()
    try{return server.render(run)}finally{server.dispose()}
  }
  return {instance,snapshot,useState,useEffect,useLayoutEffect,useId}
}

export function mediaFixture(initial={}){
  const targets=new Map()
  function matchMedia(query){
    if(!targets.has(query)){
      const listeners=new Set()
      const target={media:query,matches:!!initial[query],
        addEventListener(type,listener){
          assert.equal(type,'change')
          assert(!listeners.has(listener),'duplicate media listener')
          listeners.add(listener)
        },
        removeEventListener(type,listener){
          assert.equal(type,'change')
          assert(listeners.delete(listener),'cleaned up the wrong media listener')
        },
      }
      targets.set(query,{target,listeners})
    }
    return targets.get(query).target
  }
  function change(query,matches){
    const target=matchMedia(query)
    if(target.matches===matches)return
    target.matches=matches
    for(const listener of [...targets.get(query).listeners])listener({media:query,matches})
  }
  const count=query=>targets.get(query)?.listeners.size??0
  return {matchMedia,change,count}
}

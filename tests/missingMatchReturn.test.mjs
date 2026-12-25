import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import test from 'node:test'
import {useCollectionReturn} from '../ui/visit.js'

// Drive the real layout effects with a deterministic gap between the browser's
// scroll restoration and the next frame. navigation.browser.mjs exercises Back.
function visit(run,scope='matches') {
  const frames=[],effects=[],cleanups=[]
  // Node 22 does not normalize the browser's boolean capture shorthand on removal.
  class Root extends EventTarget {
    removeEventListener(type,fn,options) {
      super.removeEventListener(type,fn,typeof options==='boolean'?{capture:options}:options)
    }
  }
  const window=new EventTarget(),document=new Root()
  const location={href:'https://example.test/#replay?mode=btc'}
  const history={state:{tidalEntry:'source',tidalSpot:{key:'missing',collection:scope}}}
  window.navigation={currentEntry:{index:1,key:'original'}}
  let top=80,scrolls=0,focuses=0,modal=false
  const heading={
    isConnected:true,
    focus(){focuses++;document.activeElement=this},
    getBoundingClientRect:()=>({top,bottom:top+24,left:8,width:104,height:24}),
    contains:el=>el===heading,
    scrollIntoView(){scrolls++;top=80}
  }
  document.querySelector=selector=>selector==='header.top'?{getBoundingClientRect:()=>({bottom:56})}:modal
  document.elementFromPoint=()=>heading
  const React={useRef:current=>({current}),useLayoutEffect:fn=>effects.push(fn)}
  const env={window,document,location,history,innerHeight:844,requestAnimationFrame:fn=>frames.push(fn)}
  const original=Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis,env)
  try {
    const landing=useCollectionReturn(React,scope,[],[],false)
    landing.ref.current={querySelector:selector=>selector==='[data-return-heading]'?heading:null}
    for (const effect of effects) cleanups.push(effect())
    assert.equal(document.activeElement,heading)
    assert.equal(scrolls,0)
    top=-1796
    run({window,document,history,location,heading,openDialog:()=>{modal=true},
      hash:()=>window.dispatchEvent(new Event('hashchange')),
      frame:()=>frames.shift()(), count:()=>scrolls,move:y=>{top=y}})
    assert.equal(focuses,1,'never refocus during a delayed repair')
    assert.equal(getEventListeners(window,'hashchange').length,0)
    assert.equal(getEventListeners(document,'touchstart').length,0)
  } finally {
    for (const cleanup of cleanups.reverse()) cleanup?.()
    for (const key of Object.keys(env)) {
      if (original[key]) Object.defineProperty(globalThis,key,original[key])
      else delete globalThis[key]
    }
  }
}

test('N07 missing match is visible by hashchange and still has one frame as fallback',()=>{
  visit(({hash,frame,count,move})=>{
    hash()
    assert.equal(count(),1)
    move(-900)
    hash()
    assert.equal(count(),1,'second hashchange has no listener')
    frame()
    assert.equal(count(),2,'late native scroll is still corrected')
  })
  visit(({hash,frame,count,move})=>{
    frame()
    assert.equal(count(),1,'same hash traversal')
    move(-200)
    hash()
    assert.equal(count(),1,'frame ends the repair window')
  })
  visit(({hash,frame,count})=>{
    hash()
    assert.equal(count(),0,'other collections keep their original timing')
    frame()
    assert.equal(count(),1)
  },'news')
})

test('N07 delayed correction yields to the reader, another visit or unmounted content',()=>{
  for (const type of ['wheel','touchstart','pointerdown','keydown']) {
    visit(({document,hash,frame,count})=>{
      document.dispatchEvent(new Event(type))
      hash()
      frame()
      assert.equal(count(),0,type)
    })
  }
  for (const interrupt of [
    ({document})=>{document.activeElement={}},
    ({history})=>{history.state.tidalEntry='different'},
    ({location})=>{location.href+='#changed'},
    ({window})=>{window.navigation.currentEntry.key='different'},
    ({heading})=>{heading.isConnected=false},
    ({openDialog})=>openDialog()
  ]) visit(ctx=>{
    interrupt(ctx)
    ctx.hash()
    ctx.frame()
    assert.equal(ctx.count(),0,String(interrupt))
  })
  visit(({document,hash,frame,count,move})=>{
    hash()
    assert.equal(count(),1)
    document.dispatchEvent(new Event('wheel'))
    move(-200)
    frame()
    assert.equal(count(),1,'reader took over between hashchange and frame')
  })
})

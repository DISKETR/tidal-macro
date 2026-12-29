import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {runInNewContext} from 'node:vm'
import {buildSync} from 'esbuild'

const {outputFiles:[{text}]}=buildSync({
  entryPoints:[fileURLToPath(new URL('../ui/homeChart.jsx',import.meta.url))],
  write:false,bundle:true,format:'iife',globalName:'ChartSource',target:'es2022'
})
const {createHomeChart}=runInNewContext(text+'\nChartSource',{
  ResizeObserver:class { observe(){} disconnect(){} }
})

// Drive the real React component's handlers and layout/effect lifecycles with
// deterministic browser geometry and event delivery. The browser startup suite
// independently keeps the real 1440/390 interactions and timings.
function fixture({visual=true}={}){
  const listeners=new Map()
  const visualViewport=visual?{offsetLeft:0,offsetTop:0,pageLeft:0,pageTop:760,scale:1}:undefined
  const view=Object.assign(new EventTarget(),{
    scrollX:0,scrollY:760,visualViewport,getComputedStyle:()=>({fontFamily:'sans-serif'})
  })
  const document={
    defaultView:view,
    addEventListener(name,fn){listeners.set(name,fn)},
    removeEventListener(name,fn){assert.equal(listeners.get(name),fn);listeners.delete(name)},
    createElement(name){
      assert.equal(name,'canvas')
      return {getContext:()=>({measureText:value=>({width:String(value).length*6})})}
    },
  }
  const box={left:22,top:317.5,width:346,height:208}
  const header={bottom:60,getBoundingClientRect(){return {bottom:this.bottom}}}
  const main={querySelector:selector=>selector==='header.top'?header:null}
  const surface={ownerDocument:document,isConnected:true,getBoundingClientRect:()=>({...box}),
    closest:selector=>selector==='main'?main:null}
  const host={ownerDocument:document,clientWidth:346,clientHeight:208,contains:node=>node===surface}
  const connectedTip={style:{},getBoundingClientRect:()=>({width:145,height:100})}
  const slots=[]
  let next=0,effects=[],renderNeeded=false
  function slot(make){
    const index=next++
    if(!slots[index])slots[index]=make()
    return slots[index]
  }
  function equalDeps(before,after){
    return before?.length===after.length&&after.every((value,i)=>Object.is(value,before[i]))
  }
  function effect(run,deps){
    const state=slot(()=>({}))
    if(equalDeps(state.deps,deps))return
    state.deps=deps
    effects.push(()=>{state.cleanup?.();state.cleanup=run()})
  }
  const React={
    createElement:(tag,props,...children)=>({tag,props:props||{},children}),
    useId:()=>':test:',
    useRef:(current)=>slot(()=>({current})),
    useMemo(make,deps){
      const object=slot(()=>({}))
      if(!equalDeps(object.deps,deps)){object.deps=deps;object.value=make()}
      return object.value
    },
    useState(initial){
      const object=slot(()=>({value:initial}))
      return [object.value,update=>{
        const written=typeof update==='function'?update(object.value):update
        if(!Object.is(written,object.value)){object.value=written;renderNeeded=true}
      }]
    },
    useLayoutEffect:effect,
    useEffect:effect,
  }
  const Home=createHomeChart({React})
  const root=Home({
    dates:['2026-12-04','2026-12-11'],values:[[0,3.4661]],labels:['比特币'],colors:['#123456'],
    kind:'percent',unit:'%',h:208,
  })
  let chart,events=0
  function render(){
    do {
      assert(++events<1000,'unexpected recursive state change')
      next=0;effects=[];renderNeeded=false
      chart=root.tag(root.props)
      chart.props.ref.current=host
      const tip=chart.children[1]
      if(tip?.props?.ref)tip.props.ref.current=connectedTip
      for(const commit of effects)commit()
    } while(renderNeeded)
  }
  function emit(type,data={}){
    listeners.get(type)?.({type,target:document,...data});render()
  }
  function gesture(type,{dx=0,dy=0,pointerType='touch'}={}){
    const svg=chart.children[0]
    assert.equal(svg.tag,'svg')
    svg.props[type]({
      currentTarget:surface,pointerType,pointerId:9,
      clientX:box.left+85+dx,clientY:box.top+65+dy,
    })
    render()
  }
  function touch(){gesture('onPointerDown');gesture('onPointerUp');assert.equal(date(),'2026-12-04')}
  function date(){return chart.children[1]?.children?.[0]?.children?.[0]||null}
  render()
  function scrollWindow(){view.dispatchEvent(new Event('scroll'));render()}
  return {box,view,visualViewport,surface,touch,emit,gesture,date,listeners,header,connectedTip,scrollWindow}
}

test('X07 touch: a late scroll notification with the tap position unchanged preserves the actual date',()=>{
  const app=fixture()
  app.touch()
  app.emit('scroll')
  assert.equal(app.date(),'2026-12-04')
  assert(app.listeners.has('scroll'))
})

test('X07 touch: new window, visual viewport or nested plot motion dismisses the pinned date',()=>{
  for(const mutate of [
    a=>a.view.scrollY+=48,
    a=>a.view.scrollX+=12,
    a=>a.visualViewport.offsetTop+=34,
    a=>a.visualViewport.offsetLeft+=27,
    a=>a.visualViewport.scale=1.75,
    a=>a.box.top-=12,
    a=>a.box.left-=9,
  ]){
    const app=fixture()
    app.touch()
    mutate(app)
    app.emit('scroll')
    assert.equal(app.date(),null)
    assert(!app.listeners.has('scroll'))
  }
})

test('X07 touch: a tap on the same date refreshes the anchor before the delayed scroll notification',()=>{
  const app=fixture()
  app.touch()
  app.view.scrollY+=90
  app.visualViewport.pageTop+=90
  app.box.top-=90
  // The view has moved already, but its event has not yet arrived.
  app.touch()
  app.emit('scroll')
  assert.equal(app.date(),'2026-12-04')
  app.view.scrollY+=1
  app.emit('scroll')
  assert.equal(app.date(),null)
})

test('X07 touch: not all browsers expose a visual viewport',()=>{
  const app=fixture({visual:false})
  app.touch()
  app.emit('scroll')
  assert.equal(app.date(),'2026-12-04')
  app.view.scrollY+=40
  app.emit('scroll')
  assert.equal(app.date(),null)
})

test('X07 touch: outside pointer, Escape, drag and cancel still dismiss, and mouse hover still works',()=>{
  const app=fixture()
  app.touch()
  app.emit('pointerdown',{target:app.surface})
  app.emit('keydown',{key:'Enter'})
  assert.equal(app.date(),'2026-12-04')
  app.emit('pointerdown',{target:{}})
  assert.equal(app.date(),null)
  app.touch()
  app.emit('keydown',{key:'Escape'})
  assert.equal(app.date(),null)
  app.touch()
  app.gesture('onPointerDown')
  app.gesture('onPointerMove',{dy:14})
  assert.equal(app.date(),null)
  app.gesture('onPointerUp',{dy:14})
  assert.equal(app.date(),null)
  app.touch()
  app.gesture('onPointerCancel')
  assert.equal(app.date(),null)
  app.gesture('onPointerMove',{pointerType:'mouse'})
  assert.equal(app.date(),'2026-12-04')
  app.gesture('onPointerLeave',{pointerType:'mouse'})
  assert.equal(app.date(),null)
})

test('X07 hover: respect the measured header, retire stale readouts on scroll and re-arm',()=>{
  const app=fixture()
  app.box.top=-20
  for (const bottom of [60,56]) {
    app.header.bottom=bottom
    app.gesture('onPointerMove',{pointerType:'mouse',dy:60})
    assert.equal(app.date(),'2026-12-04')
    assert.equal(app.box.top+parseFloat(app.connectedTip.style.top),bottom+4)
    app.scrollWindow()
    assert.equal(app.date(),null)
  }
})

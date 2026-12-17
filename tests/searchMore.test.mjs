import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'

const {outputFiles:[compiled]}=await build({
  stdin:{contents:"export {createDialogs} from './ui/dialogs.jsx'",
    resolveDir:fileURLToPath(new URL('../',import.meta.url))},
  write:false,bundle:true,format:'esm',target:'es2022',
})
const {createDialogs}=await import('data:text/javascript;base64,'+Buffer.from(compiled.text).toString('base64'))

function fixture(total) {
  const definitions=total===342 ? [['nav',12],['asset',68],['atlas',87],['story',175]] : [['story',total]]
  return definitions.map(([kind,count])=>({kind,label:kind,matches:Array.from({length:count},(_,i)=>({
    page:kind==='nav' ? 'page'+i : kind,id:kind==='nav' ? '' : 'test-'+i,name:'result '+i,label:kind,
  }))}))
}

function setup(results,query='',geometry={}) {
  const rowHeight=geometry.rowHeight ?? 44, toolbarBottom=geometry.toolbarBottom ?? 121
  const hooks=[], callbacks=[], listeners=new Map(), dialogListeners=new Map(), selected=[], positions=[]
  const body={}, input={focus(options){
    assert.equal(options.preventScroll,true)
    doc.activeElement=this
  }}
  let index=0, props={results,query,setQuery(){},choose:(...which)=>selected.push(which),close(){}}
  const React={
    Fragment:Symbol('fragment'),
    createElement:(type,props,...children)=>({type,props:{...props,children}}),
    useRef(value){const i=index++;return hooks[i] ??= {current:value}},
    useState(value){const i=index++;const state=hooks[i] ??= {value};return [state.value,next=>{state.value=next}]},
    useLayoutEffect(effect,deps){
      const i=index++, previous=hooks[i]
      if(previous && deps.every((dep,j)=>Object.is(dep,previous.deps[j]))) return
      callbacks.push(()=>{
        previous?.clean?.()
        hooks[i]={deps,clean:effect()}
      })
    },
  }
  const doc={body,activeElement:input,defaultView:{innerHeight:844,visualViewport:{height:geometry.visualHeight ?? 844,offsetTop:0}},
    addEventListener(event,callback){listeners.set(event,callback)},
    removeEventListener(event,callback){assert.equal(listeners.get(event),callback);listeners.delete(event)}}
  const dialog={open:true,clientHeight:450,clientTop:0,scrollTop:0,getBoundingClientRect:()=>({top:60}),
    get scrollHeight(){return geometry.maxScroll===undefined ? 234+rows.length*rowHeight : this.clientHeight+geometry.maxScroll},
    scrollBy({top}){
      const next=this.scrollTop+top
      this.scrollTop=geometry.rounded
        ? Math.max(0,Math.min(this.scrollHeight-this.clientHeight,Math.round(next))) : next
      positions.push(top)
    },
    addEventListener(event,callback){dialogListeners.set(event,callback)},
    removeEventListener(event,callback){assert.equal(dialogListeners.get(event),callback);dialogListeners.delete(event)}}
  const trigger={ownerDocument:doc,closest:()=>dialog,
    get isConnected(){return Boolean(more)},
    focus(options){assert.equal(options.preventScroll,true);doc.activeElement=this},
    getBoundingClientRect(){
      const top=190+rows.length*rowHeight-dialog.scrollTop
      return {top,bottom:top+44}
    }}
  const toolbar={getBoundingClientRect:()=>({bottom:toolbarBottom})}
  const {Search}=createDialogs({React})
  const walk=n=>Array.isArray(n)?n.flatMap(walk):(!n || typeof n!=='object')?[]:[n,...walk(n.props.children)]
  const nodes=new Map()
  let rows=[], more, box, textbox
  function render(change={}) {
    props={...props,...change}
    index=0
    const view=walk(Search(props))
    const buttons=view.filter(n=>n.props['data-search-target'])
    const container=view.find(n=>n.props.className==='panel searchBox')
    more=view.find(n=>n.props.children[0]==='显示更多结果')
    textbox=view.find(n=>n.type==='input')
    if (!more && doc.activeElement===trigger) doc.activeElement=body
    rows=buttons.map((button,i)=>{
      const key=button.props['data-search-target']
      if (!nodes.has(key)) nodes.set(key,{dataset:{searchTarget:key},focusCalls:0,
        get isConnected(){return rows.includes(this)},
        focus(options){assert.equal(options.preventScroll,true);this.focusCalls++;doc.activeElement=this},
        getBoundingClientRect(){
          const top=190+this.number*rowHeight-dialog.scrollTop
          return {top,bottom:top+rowHeight}
        }})
      const dom=nodes.get(key)
      dom.number=i
      dom.button=button
      return dom
    })
    box??={ownerDocument:doc,closest:()=>dialog,querySelector:selector=>selector==='input' ? input : toolbar,
      querySelectorAll:()=>rows}
    if (container.props.ref) container.props.ref.current=box
    for(const callback of callbacks.splice(0))callback()
  }
  render()
  return {body,input,doc,dialog,listeners,dialogListeners,selected,positions,render,rows:()=>rows,more:()=>more,trigger,
    expand(){
      assert(more,'can only expand with the real button rendered')
      // Like native Tab, the button activation takes place at the current tail.
      dialog.scrollTop=Math.max(0,190+rows.length*rowHeight+44-510)
      doc.activeElement=trigger
      more.props.onClick({currentTarget:trigger})
    },
    event:(event,detail)=>listeners.get(event)?.(detail),
    dialogEvent:(event,detail)=>dialogListeners.get(event)?.({type:event,target:dialog,...detail}),
    inputRepeat(){
      let prevented=false
      textbox.props.onKeyDown({key:'Enter',repeat:true,nativeEvent:{},preventDefault(){prevented=true},stopPropagation(){}})
      return prevented
    },
    unmount(){for(const hook of hooks) hook.clean?.()},
    fullyVisible(row){
      const box=row.getBoundingClientRect()
      return box.top>=toolbar.getBoundingClientRect().bottom && box.bottom<=510
    },
  }
}

test('S01: actual Search focus goes to the first new result in each batch, including the disappearing More',()=>{
  for(const [total,query] of [[342,''],[59,'CoinDesk']]){
    const view=setup(fixture(total),query)
    let prior=0
    while(view.more()) {
      prior=view.rows().length
      const prefix=view.rows().map(row=>row.dataset.searchTarget)
      view.expand()
      view.render()
      assert.equal(view.rows().length,Math.min(total,prior+30))
      assert.deepEqual(view.rows().slice(0,prior).map(row=>row.dataset.searchTarget),prefix)
      assert.equal(view.doc.activeElement,view.rows()[prior],'More must not keep focus or strand it on BODY')
      assert(view.fullyVisible(view.doc.activeElement),'the complete first added button fits below the sticky bar')
      assert.equal(view.listeners.size,0)
      let prevented=0
      const key={key:'Enter',preventDefault(){prevented++}}
      view.doc.activeElement.button.props.onKeyDown({...key,repeat:false})
      view.doc.activeElement.button.props.onKeyDown({...key,repeat:true})
      assert.equal(prevented,1,'press again activates normally; a held Enter does not implicitly choose')
    }
    assert.equal(view.rows().length,total)
    assert.equal(new Set(view.rows().map(row=>row.dataset.searchTarget)).size,total)
    const target=view.rows()[prior].button
    target.props.onClick()
    target.props.onClick()
    assert.equal(view.selected.length,1,'ordinary data result activation still visits once')
    view.unmount()
  }
})

test('S01: unrelated focus, input and asynchronous market data do not steal focus',()=>{
  const untouched=setup(fixture(59))
  untouched.doc.activeElement=untouched.input
  untouched.render({results:fixture(342)})
  assert.equal(untouched.doc.activeElement,untouched.input)
  assert.equal(untouched.rows().length,30)
  assert.equal(untouched.positions.length,0)

  for(const signal of ['keydown','pointerdown','touchstart','wheel','input']){
    const view=setup(fixture(59),'CoinDesk')
    view.expand()
    view.event(signal)
    view.doc.activeElement=view.input
    view.render()
    assert.equal(view.rows().length,59)
    assert.equal(view.doc.activeElement,view.input,signal)
    assert.equal(view.positions.length,0)
    assert.equal(view.listeners.size,0)
  }

  const moved=setup(fixture(59),'CoinDesk')
  moved.expand()
  moved.doc.activeElement=moved.rows()[12]
  moved.render()
  assert.equal(moved.doc.activeElement,moved.rows()[12],'other real focus owns the dialog')

  const reordered=setup(fixture(59),'CoinDesk')
  reordered.expand()
  const newer=fixture(59)
  newer[0].matches.reverse()
  reordered.render({results:newer})
  assert.equal(reordered.doc.activeElement,reordered.input,'new ranking uses the query instead of BODY or a wrong result')
  assert.equal(reordered.positions.length,0)

  const changed=setup(fixture(59),'CoinDesk')
  changed.expand()
  changed.doc.activeElement=changed.input
  changed.render({query:'BEA'})
  assert.equal(changed.doc.activeElement,changed.input)
  assert.equal(changed.rows().length,30)
  assert.equal(changed.listeners.size,0)

  const closed=setup(fixture(59),'CoinDesk')
  closed.expand()
  closed.dialog.open=false
  closed.unmount()
  assert.equal(closed.listeners.size,0)
  assert.equal(closed.positions.length,0)
})


test('S01: returning to a previously expanded query starts its first page again',()=>{
  const view=setup(fixture(59),'CoinDesk')
  view.expand()
  view.render()
  assert.equal(view.rows().length,59)
  assert.equal(view.more(),undefined)
  view.doc.activeElement=view.input
  view.render({query:'BEA',results:fixture(43)})
  assert.equal(view.rows().length,30)
  view.render({query:'CoinDesk',results:fixture(59)})
  assert.equal(view.rows().length,30,'CoinDesk must not reuse the previous 59-row state')
  assert(view.more())
  assert.equal(view.doc.activeElement,view.input)
  assert.equal(view.selected.length,0)
  assert(view.inputRepeat(),'held Enter never navigates through the query fallback')
  assert.equal(view.selected.length,0)
})

test('S01: a live insertion at 29 recovers the safe control, not a changed result',()=>{
  const insert=total=>{
    const newer=fixture(total)
    newer[0].matches.splice(29,0,{page:'story',id:'late-verified',label:'story',name:'new live release'})
    return newer
  }
  for(const total of [59,90]){
    const view=setup(fixture(total),'CoinDesk')
    view.expand()
    view.event('keydown',{type:'keydown',key:'Enter',repeat:true})
    view.render({results:insert(total)})
    assert.equal(view.rows().length,60,'requested pagination is preserved')
    assert.equal(view.rows()[30].dataset.searchTarget,'story/test-29','the promised result is no longer at offset 30')
    assert.equal(view.doc.activeElement,total===59 ? view.input : view.trigger,
      total===59 ? 'end of results uses the query' : 'nonterminal expansion retains the existing More')
    if(total===59) assert(view.inputRepeat())
    else {
      assert(view.fullyVisible(view.trigger))
      let stopped=0
      view.more().props.onKeyDown({key:'Enter',repeat:true,preventDefault(){stopped++}})
      assert.equal(stopped,1)
    }
    assert.equal(view.selected.length,0)
    assert.equal(view.listeners.size,0)
  }

  const reader=setup(fixture(90),'CoinDesk')
  reader.expand()
  const other=reader.rows()[12]
  reader.event('focusin',{target:other})
  reader.doc.activeElement=other
  reader.render({results:insert(90)})
  assert.equal(reader.doc.activeElement,other,'another intentional focus wins over fallback')
  assert.equal(reader.positions.length,0)
  assert.equal(reader.listeners.size,0)
})


function laterResults(total,index=29) {
  const next=fixture(total)
  next[0].matches.splice(index,0,{page:'story',id:'late-verified',label:'story',name:'actual later news'})
  return next
}

test('S01: later news keeps the same unclaimed More landing fully visible without a second focus',()=>{
  for (const total of [58,174]) {
    const view=setup(fixture(total),total===58?'CoinDesk':'https')
    view.expand()
    view.render()
    const row=view.rows()[30], before=view.dialog.scrollTop
    assert.equal(view.doc.activeElement,row)
    assert(view.fullyVisible(row))
    assert.equal(row.focusCalls,1)
    view.dialogEvent('scroll') // the app's first, queued scroll event is not reader input
    view.dialogEvent('keydown',{key:'Enter',repeat:true,target:row})
    view.render({results:laterResults(total)})
    assert.equal(view.rows()[31],row)
    assert.equal(view.doc.activeElement,row)
    assert(view.fullyVisible(row),'the retained button must fit after an insertion above it')
    assert.equal(view.dialog.scrollTop-before,44,'only compensate the displaced dialog row')
    assert.equal(row.focusCalls,1,'a feed must never call focus again')
    const after=view.dialog.scrollTop, moves=view.positions.length
    view.dialogEvent('scroll')
    view.render({results:laterResults(total)})
    assert.equal(view.dialog.scrollTop,after)
    assert.equal(view.positions.length,moves,'identical content refreshes do not scroll again')
    assert.equal(view.selected.length,0)
    view.unmount()
    assert.equal(view.dialogListeners.size,0)
  }
})

test('S01: after More, real input, chosen focus and manually changed dialog scroll win over later news',()=>{
  for (const intent of ['pointerdown','touchstart','wheel','keydown','input','focusin','scroll','unreported scroll']) {
    const view=setup(fixture(58),'CoinDesk')
    view.expand()
    view.render()
    const row=view.rows()[30]
    if (intent==='focusin') view.doc.activeElement=view.input
    if (intent==='scroll' || intent==='unreported scroll' || intent==='wheel' || intent==='touchstart') view.dialog.scrollTop+=130
    if (intent!=='unreported scroll') view.dialogEvent(intent,{target:intent==='focusin'||intent==='input'?view.input:view.dialog,key:'Tab'})
    const before=view.dialog.scrollTop, focus=view.doc.activeElement, moves=view.positions.length
    view.render({results:laterResults(58)})
    assert.equal(view.dialog.scrollTop,before,intent)
    assert.equal(view.positions.length,moves,intent)
    assert.equal(view.doc.activeElement,focus,intent)
    assert.equal(row.focusCalls,1,intent)
    assert.equal(view.dialogListeners.size,0,intent)
    view.unmount()
  }
})

test('S01: removed exact result or closed dialog must not obtain a replacement focus or scroll',()=>{
  for (const change of ['replacement','close','query']) {
    const view=setup(fixture(58),'CoinDesk')
    view.expand()
    view.render()
    const row=view.rows()[30], before=view.dialog.scrollTop
    const newer=laterResults(58)
    if (change==='replacement') {
      newer[0].matches[31]={...newer[0].matches[31],id:'different-story-same-title'}
      view.doc.activeElement=view.body
    }
    if (change==='close') view.dialog.open=false
    view.render({results:newer,...(change==='query'?{query:'BEA'}:{})})
    assert.equal(view.dialog.scrollTop,before,change)
    assert.equal(view.rows().slice(0,31).reduce((n,item)=>n+item.focusCalls,0),0,change)
    assert.equal(row.focusCalls,1,change)
    assert.equal(view.dialogListeners.size,0,change)
    view.unmount()
  }
})


const zoomGeometry={rowHeight:55.375,toolbarBottom:111.625,visualHeight:168.8,rounded:true}

test('S01: an oversized focused result keeps one leading anchor across refreshes',()=>{
  const view=setup(fixture(58),'CoinDesk',zoomGeometry)
  view.expand()
  view.render()
  const row=view.rows()[30], anchored=view.dialog.scrollTop, movements=view.positions.length
  const top=115.625, bottom=164.8
  assert.equal(view.doc.activeElement,row)
  assert(row.getBoundingClientRect().bottom-row.getBoundingClientRect().top>bottom-top,'the row cannot fit')
  for(let refresh=0;refresh<4;refresh++) {
    view.dialogEvent('scroll')
    view.render({results:fixture(58)})
    assert.equal(view.dialog.scrollTop,anchored,'unchanged batches cannot toggle which edge is visible')
    assert.equal(view.positions.length,movements,'no new scroll is requested at the anchor')
  }
  assert(Math.abs(row.getBoundingClientRect().top-top)<1,'the reading start is visible after More')
  view.render({results:laterResults(58)})
  assert.equal(view.rows()[31],row)
  assert.equal(view.doc.activeElement,row)
  assert.equal(row.focusCalls,1)
  assert(Math.abs(row.getBoundingClientRect().top-top)<1,'a real displacement uses that same leading anchor')
  assert.equal(view.positions.length,movements+1)
  view.render({results:laterResults(58)})
  assert.equal(view.positions.length,movements+1)
  view.unmount()
})

test('S01: oversized leading anchor is quiet at the scroll limit and respects the reader',()=>{
  const limited=setup(fixture(58),'CoinDesk',{...zoomGeometry,maxScroll:1700})
  limited.expand()
  limited.render()
  assert.equal(limited.dialog.scrollTop,1700)
  const moves=limited.positions.length
  for(let refresh=0;refresh<4;refresh++) limited.render({results:fixture(58)})
  assert.equal(limited.positions.length,moves,'do not keep requesting an unattainable scroll')
  limited.unmount()
  for (const intent of ['wheel','scroll','input','focusin']) {
    const view=setup(fixture(58),'CoinDesk',zoomGeometry)
    view.expand()
    view.render()
    const row=view.rows()[30], moves=view.positions.length
    if(intent==='wheel'||intent==='scroll') view.dialog.scrollTop-=130
    if(intent==='input'||intent==='focusin') view.doc.activeElement=view.input
    view.dialogEvent(intent,{target:view.doc.activeElement===row?view.dialog:view.input})
    const before=view.dialog.scrollTop, focus=view.doc.activeElement
    view.render({results:laterResults(58)})
    assert.equal(view.dialog.scrollTop,before,intent)
    assert.equal(view.doc.activeElement,focus,intent)
    assert.equal(view.positions.length,moves,intent)
    assert.equal(row.focusCalls,1)
    view.unmount()
  }
})

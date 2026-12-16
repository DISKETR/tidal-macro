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

function setup(results,query='') {
  const hooks=[], callbacks=[], listeners=new Map(), selected=[], positions=[]
  const body={}, input={}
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
  const doc={body,activeElement:input,defaultView:{innerHeight:844,visualViewport:{height:844,offsetTop:0}},
    addEventListener(event,callback){listeners.set(event,callback)},
    removeEventListener(event,callback){assert.equal(listeners.get(event),callback);listeners.delete(event)}}
  const dialog={open:true,clientHeight:450,clientTop:0,scrollTop:0,getBoundingClientRect:()=>({top:60}),
    scrollBy({top}){this.scrollTop+=top;positions.push(top)}}
  const trigger={ownerDocument:doc,closest:()=>dialog}
  const toolbar={getBoundingClientRect:()=>({bottom:121})}
  const {Search}=createDialogs({React})
  const walk=n=>Array.isArray(n)?n.flatMap(walk):(!n || typeof n!=='object')?[]:[n,...walk(n.props.children)]
  const nodes=new Map()
  let rows=[], more, box
  function render(change={}) {
    props={...props,...change}
    index=0
    const view=walk(Search(props))
    const buttons=view.filter(n=>n.props['data-search-target'])
    const container=view.find(n=>n.props.className==='panel searchBox')
    more=view.find(n=>n.props.children[0]==='显示更多结果')
    if (!more && doc.activeElement===trigger) doc.activeElement=body
    rows=buttons.map((button,i)=>{
      const key=button.props['data-search-target']
      if (!nodes.has(key)) nodes.set(key,{dataset:{searchTarget:key},
        focus(options){assert.equal(options.preventScroll,true);doc.activeElement=this},
        getBoundingClientRect(){
          const top=190+this.number*44-dialog.scrollTop
          return {top,bottom:top+44}
        }})
      const dom=nodes.get(key)
      dom.number=i
      dom.button=button
      return dom
    })
    box={ownerDocument:doc,closest:()=>dialog,querySelector:()=>toolbar,querySelectorAll:()=>rows}
    if (container.props.ref) container.props.ref.current=box
    for(const callback of callbacks.splice(0))callback()
  }
  render()
  return {body,input,doc,dialog,listeners,selected,positions,render,rows:()=>rows,more:()=>more,trigger,
    expand(){
      assert(more,'can only expand with the real button rendered')
      // Like native Tab, the button activation takes place at the current tail.
      dialog.scrollTop=Math.max(0,190+rows.length*44+44-510)
      doc.activeElement=trigger
      more.props.onClick({currentTarget:trigger})
    },
    event:event=>listeners.get(event)?.(),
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

test('S01: unrelated focus, input, stale rows and asynchronous market data never move focus',()=>{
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
  assert.equal(reordered.doc.activeElement,reordered.body,'new ranking cannot select a different result')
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

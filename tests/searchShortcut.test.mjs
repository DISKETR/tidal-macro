import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'

const b=await build({stdin:{resolveDir:process.cwd(),contents:"export {createDialogs} from './ui/dialogs.jsx'"},
  bundle:true,write:false,format:'esm',target:'es2022'})
const {createDialogs}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'))
const packed=readFileSync('public/index.html','utf8').split('/* TIDAL_UI_START */')[0].split('function vy(){')
assert.equal(packed.length,2,'locate the actual inline application')
const app=packed[1], start=app.indexOf('o&&(0,k.jsx)(views.Search,'), end=app.indexOf(',x&&(0,k.jsx)',start)
const initial=app.slice(0,app.indexOf(',[u,f]='))
const listener=app.match(/,j=(H=>\{H\.key==="Escape"[^\r\n]*?\});return window\.addEventListener\("keydown",j\)/)?.[1]
assert(start>0&&end>start&&initial&&listener,'bind the real state, JSX and native listener together')
const appRender=Function('C0','views','k','D','pickSearch',
  initial+';return {search:'+app.slice(start,end)+',listener:'+listener+'}')

function model(run) {
  let cursor=0, frame, dialog=null, competing=null, opened=0, removed=0
  const hooks=[], pending=[]
  const React={
    useState(initial){
      const i=cursor++
      const cell=hooks[i]??={val:typeof initial==='function'?initial():initial}
      return [cell.val,update=>pending.push(()=>{
        const next=typeof update==='function'?update(cell.val):update
        if(Object.is(next,cell.val))return false
        cell.val=next;return true
      })]
    },useRef(value){return hooks[cursor++]??={current:value}},
  }
  const api=createDialogs({React})
  const document={querySelector(name){assert.equal(name,'dialog[open]'); return competing || (dialog?.open?dialog:null)}}
  const restore=Object.getOwnPropertyDescriptor(globalThis,'document')
  Object.defineProperty(globalThis,'document',{configurable:true,writable:true,value:document})
  function paint() {
    const changes=pending.splice(0).map(change=>change())
    if(frame && !changes.some(Boolean))return
    cursor=0
    frame=appRender(React,api,{jsx:(type,props,key)=>({type,props,key})},[],()=>{})
    const elem=frame.search
    if(dialog && (!elem||elem.key!==dialog.key)){
      dialog.connected=false;dialog.open=false;dialog=null;removed++
    }
    if(!elem)return
    assert.equal(elem.type,api.Search)
    if(dialog)dialog.props=elem.props
    else {dialog={...elem,open:true,connected:true};opened++}
  }
  function press(mod,props={},apply=true){
    let prevented=0
    frame.listener({key:'k',ctrlKey:mod==='Control',metaKey:mod==='Meta',repeat:false,
      preventDefault(){prevented++},...props})
    if(apply)paint()
    return prevented
  }
  try {
    paint()
    return run({paint,press,get current(){return dialog},get count(){return [opened,removed]},
      competing(on){competing=on?{open:true}:null},
      close(){
        assert(dialog?.open)
        const previous=dialog, native=previous.props.close
        previous.open=false
        return {previous,native}
      },
    })
  } finally {
    if(restore)Object.defineProperty(globalThis,'document',restore)
    else delete globalThis.document
  }
}

for(const first of ['Control','Meta'])for(const second of ['Control','Meta'])test(
  'X07b reopens after '+first+' → Escape → '+second+' while the old node is still connected',()=>model(f=>{
    assert.equal(f.press(first),1)
    f.current.props.setQuery('old search')
    f.paint()
    const oldEdit=f.current.props.setQuery
    const {previous,native}=f.close()
    assert(previous.connected&&!previous.open)
    f.press(second,{},false) // Native close is deliberately not yet delivered.
    oldEdit('obsolete query')
    native()
    f.paint()
    assert.equal(f.current?.open,true,'the physical reopen command requires a new native dialog')
    assert.notEqual(f.current,previous)
    assert.notEqual(f.current.key,previous.key)
    assert.deepEqual(f.count,[2,1])
    assert.equal(f.current.props.query,'')
    f.current.props.setQuery('SNDK');f.paint()
    oldEdit('late obsolete query');native();f.paint()
    assert.equal(f.current.props.query,'SNDK')
    assert.deepEqual(f.count,[2,1])
    f.close().native();f.paint()
    assert.equal(f.current,null)
    assert.equal(f.press(first),1)
    assert(f.current.open,'normal settled reopening still works')
  }))

test('X07b the active dialog, an overlapping native modal and a held key cannot stack or reset search',()=>model(f=>{
  f.competing(true)
  assert.equal(f.press('Meta'),1,'existing site chord ownership')
  assert.equal(f.current,null)
  f.competing(false)
  assert.equal(f.press('Control'),1)
  const original=f.current
  f.current.props.setQuery('MU');f.paint()
  assert.equal(f.press('Meta'),1)
  assert.equal(f.press('Control',{repeat:true}),1)
  assert.equal(f.current,original)
  assert.equal(f.current.props.query,'MU')
  const closing=f.close()
  assert.equal(f.press('Meta',{repeat:true}),1)
  closing.native();f.paint()
  assert.equal(f.current,null)
  assert.deepEqual(f.count,[1,1])
}))

test('X07b only an unmodified single Ctrl or Meta key chord is claimed',()=>model(f=>{
  for(const event of [{altKey:true},{shiftKey:true},{ctrlKey:true},{isComposing:true},
    {keyCode:229},{getModifierState:k=>k==='AltGraph'},{defaultPrevented:true},{key:'Process'}]){
    assert.equal(f.press('Meta',event),0)
    assert.equal(f.current,null)
  }
  assert.equal(f.press('',{}),0)
  assert.equal(f.press('Meta',{key:'K'}),1)
  assert(f.current.open)
}))

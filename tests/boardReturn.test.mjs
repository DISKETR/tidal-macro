import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import embeddedMarket from '../public/store/market.json' with {type:'json'}
import {readMarketSeries} from '../ui/market.js'
import {boardKey} from '../ui/dashboard.js'

const archived=process.env.TIDAL_NAV_STORE
const market=archived?JSON.parse(readFileSync(join(archived,'market.json'))):embeddedMarket
const marketView=readMarketSeries(market)
const symbol=market.series.mu ? 'mu' : 'qqq' // Actual series, never invented.
const suffix='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const origin='https://example.invalid/tidal-macro/#home'+suffix
const tileKey='board-tile:'+symbol
const buildResult=await build({stdin:{resolveDir:process.cwd(),contents:
  "export {createDashboard} from './ui/dashboardView.jsx';export {createRouter} from './ui/state.js';export * from './ui/visit.js'"},
  bundle:true,format:'esm',target:'es2022',write:false})
const code='data:text/javascript;base64,'+Buffer.from(buildResult.outputFiles[0].text).toString('base64')
let runId=0

function flatten(x) {
  if (Array.isArray(x))return x.flatMap(flatten)
  return x?.props ? [x,...flatten(x.children)] : []
}

async function fixture(run) {
  const api=await import(code+'#'+(++runId))
  const rows=[{url:origin,state:{tidalEntry:'home-A',independent:'keep'}}]
  const events=new Map(), docEvents=new Map(), frames=[], closed=[], hits=[]
  const body={}
  let i=0, active=body, mode='normal', tileShown=true, loading=false
  const tile={dataset:{},isConnected:true,
    focus(){active=this;hits.push('tile')},blur(){active=body},
    scrollIntoView(){hits.push('scroll')},contains(node){return node===this},
    getBoundingClientRect:()=>({top:340,bottom:396,left:120,right:240,width:120,height:56})}
  const heading={focus(){active=this;hits.push('heading')},blur(){active=body}}
  const row=()=>rows[i]
  const emit=type=>{for(const f of events.get(type)||[]) f({type})}
  const input=(type,extra={})=>{for(const f of docEvents.get(type)||[]) f({type,target:active,...extra})}
  function traverse(index) {
    i=index
    assert(row())
    active=body
    emit('popstate');emit('hashchange')
  }
  const location={get href(){return row().url},get hash(){return new URL(row().url).hash},
    set hash(value){
      if (mode==='cancel')return
      const addr=new URL(value,this.href).href
      if (addr===this.href)return
      rows.splice(++i,Infinity,{url:addr,state:null})
      emit('popstate');emit('hashchange')
    }}
  const history={get state(){return row().state},get length(){return rows.length},
    replaceState(next,_title,addr){
      if (mode==='readonly')throw Error('model denying this write')
      rows[i]={url:new URL(addr,location.href).href,state:structuredClone(next)}
    },pushState(next,_title,addr){
      if (mode==='readonly')throw Error('model denying this write')
      rows.splice(++i,Infinity,{url:new URL(addr,location.href).href,state:structuredClone(next)})
    },back(){traverse(i-1)}}
  const document={readyState:'complete',body,get activeElement(){return active},
    querySelector(sel){return sel==='header.top h1'?heading:null},
    querySelectorAll(sel){return sel==='.viewport [data-return]' && tileShown &&
      location.hash.startsWith('#home') && tile.dataset.return ? [tile] : []},
    elementFromPoint:()=>active,addEventListener(type,f){
      if(!docEvents.has(type))docEvents.set(type,new Set())
      docEvents.get(type).add(f)
    },removeEventListener(type,f){docEvents.get(type)?.delete(f)}}
  const window={scrollTo(){},scrollBy(){},
    addEventListener(type,f){if(!events.has(type))events.set(type,new Set());events.get(type).add(f)},
    removeEventListener(type,f){events.get(type)?.delete(f)}}
  const localStorage={getItem:k=>k===boardKey?JSON.stringify({version:1,cards:[symbol,'gold'],pinned:[symbol],days:90}):null}
  window.localStorage=localStorage
  const globals={location,history,document,window,localStorage,innerHeight:900,requestAnimationFrame:fn=>frames.push(fn)}
  const saved=Object.entries(globals).map(([k,v])=>{
    const previous=Object.getOwnPropertyDescriptor(globalThis,k)
    Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true})
    return [k,previous]
  })
  const hooks=[], pending=[]
  let n=0, view
  const ui={Fragment:Symbol('fragment'),createElement:(type,props,...children)=>({type,props:props||{},children})}
  const board=api.createDashboard({React:{...ui,
    useRef:value=>({current:value}),useState:value=>[typeof value==='function'?value():value,()=>{}],
    useMemo:fn=>fn()}})
  const router=api.createRouter({
    useRef:value=>hooks[n++]??={current:value},
    useState(value){const cell=hooks[n++]??={value:typeof value==='function'?value():value}
      return [cell.value,next=>{cell.value=typeof next==='function'?next(cell.value):next}]},
    useLayoutEffect(effect,deps){const index=n++,old=hooks[index]
      if(old && deps.length===old.deps.length && deps.every((v,j)=>Object.is(v,old.deps[j])))return
      pending.push(()=>{old?.stop?.();hooks[index]={deps,stop:effect()}})
    },
  },{home:true,asset:true,cross:true,graph:true})
  const render=()=>{
    n=0;view=router(marketView,loading)
    for(const effect of pending.splice(0))effect()
    for(const frame of frames.splice(0))frame()
    return view
  }
  const calls=[]
  function boardTree(m=marketView) {
    return flatten(board({m,now:Date.parse(market.asOf),go(...args){calls.push(args);return view.navigate(...args)}}))
  }
  function tileMarkup({missing=false,invalid=false}={}) {
    const m=missing?{...marketView,[symbol]:undefined}:invalid?{...marketView,[symbol]:{...marketView[symbol],source:'unverified'}}:marketView
    const cell=boardTree(m).find(n=>typeof n.type==='function' && n.props.id===symbol)
    assert(cell,'actual dashboard renders the configured card')
    return flatten(cell.type(cell.props)).find(n=>n.props['data-asset']===symbol)
  }
  try {
    render()
    const unsubscribe=api.observeVisitChanges(entry=>closed.push(entry))
    try{
      await run({api,rows,hits,closed,tile,body,history,location,calls,render,tileMarkup,
        get active(){return active},get index(){return i},
        focusOther(){heading.focus();input('focusin')},
        interact(type,extra){input(type,extra)},
        loading(value){loading=value;return render()},
        mode(next){mode=next},
        hideTile(){tileShown=false},
        showTile(){tileShown=true},
        openTile(){
          const button=tileMarkup()
          assert.equal(button.type,'button')
          tile.dataset.return=button.props['data-return']
          button.props.onClick()
          return render()
        },
        leaveFromPair(){
          const first=boardTree().find(n=>n.type==='button' && n.props.className==='textlink')
          assert(first,'actual on-page first-N shortcut')
          first.props.onClick()
          return render()
        },
        ordinaryQuote(){view.navigate('asset',symbol);return render()},
        native(delta){traverse(i+delta);return render()},
        inPage(){assert(api.backTo('home'));return render()},
        seedPreviousReturn(){
          // Isolate old-marker handling even on versions that did not write
          // this board anchor themselves. Same schema as an earlier real trip.
          tile.dataset.return=tileKey
          assert(api.rememberVisit('home',tileKey))
        },
      })
    }finally{unsubscribe()}
  } finally {
    for(const hook of hooks)hook?.stop?.()
    for(const [key,value] of saved)
      if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key]
  }
}

for(const method of ['native','inPage'])test('X01a '+method+' restores exactly the originating clickable board card',()=>fixture(f=>{
  assert.equal(f.tileMarkup().type,'button')
  assert.equal(f.openTile().page,'asset')
  assert.deepEqual(f.calls[0],['asset',symbol,undefined,tileKey])
  assert.equal(f.rows[0].state.tidalSpot?.key,tileKey)
  assert.equal(f.history.state.tidalFrom?.entry,'home-A')
  assert.equal(f.location.hash,'#asset/'+symbol+suffix)
  const view=method==='native'?f.native(-1):f.inPage()
  assert.equal(view.page,'home')
  assert.equal(f.location.href,origin)
  assert.equal(f.history.state.tidalEntry,'home-A')
  assert.equal(f.history.state.independent,'keep')
  assert.equal(f.active,f.tile)
  assert.deepEqual(f.hits,['tile'])
  f.render()
  assert.equal(f.hits.length,1,'re-render does not replay the anchor')
}))

test('X01a only interactive cards expose a return source; a missing or unverified one cannot invent it',()=>fixture(f=>{
  for(const options of [{missing:true},{invalid:true}]){
    const card=f.tileMarkup(options)
    assert.equal(card.type,'div')
    assert.equal(card.props['data-return'],undefined)
    assert.equal(card.props.onClick,undefined)
  }
}))

for(const leave of ['ordinaryQuote','leaveFromPair'])test(
  'X01a stale board anchor does not claim a later '+leave+' departure',()=>fixture(f=>{
  f.seedPreviousReturn()
  assert(f.rows[0].state.tidalSpot)
  f[leave]()
  assert.equal(f.history.state.tidalFrom,undefined)
  f.native(-1)
  assert.notEqual(f.active,f.tile,'do not reclaim focus without the matching departure')
  assert(!f.hits.includes('tile'))
}))

test('X01a a refused write cannot carry a board marker or modify the public URL',()=>fixture(f=>{
  f.mode('readonly')
  assert.equal(f.openTile().page,'asset')
  assert.equal(f.location.hash,'#asset/'+symbol+suffix)
  assert.equal(f.history.state,null)
  f.native(-1)
  assert.equal(f.location.href,origin)
  assert.equal(f.history.state.tidalSpot,undefined)
  assert(!f.hits.includes('tile'))
}))

test('X01a cancellation and a removed card never focus an unavailable source',()=>fixture(f=>{
  f.mode('cancel')
  assert.equal(f.openTile().page,'home')
  assert.equal(f.history.length,1)
  assert(!f.hits.includes('tile'))
  f.mode('normal')
  f.openTile()
  f.hideTile()
  f.native(-1)
  assert(!f.hits.includes('tile'))
}))


test('X01a ignores an invalid persisted board identifier without affecting Back',()=>fixture(f=>{
  f.openTile()
  f.rows[0].state.tidalSpot.key='board-tile:'+String.fromCharCode(0xd800)
  assert.equal(f.native(-1).page,'home')
  assert.equal(f.location.href,origin)
  assert(!f.hits.includes('tile'))
}))


test('X01a actual Back focuses the clicked board card, not merely the Home URL',()=>fixture(f=>{
  assert.equal(f.openTile().page,'asset')
  assert.equal(f.native(-1).page,'home')
  assert.deepEqual(f.hits,['tile'],'no actual focus returned to the clicked tile')
  assert.equal(f.active,f.tile)
}))

test('X01a a held boot waits for the real dynamic card, once, when the user has not acted',()=>fixture(f=>{
  f.openTile()
  f.loading(true)
  f.hideTile()
  assert.equal(f.native(-1).page,'home')
  assert.equal(f.active,f.body)
  assert.deepEqual(f.hits,[],'a missing card, while data is pending, is not a focus target')
  f.showTile()
  f.loading(false)
  assert.equal(f.active,f.tile)
  assert.deepEqual(f.hits,['tile'])
  f.render()
  assert.deepEqual(f.hits,['tile'],'a later observation render does not replay focus')
}))

for(const event of ['keydown','pointerdown','wheel','focusin'])test(
  'X01a a pending board return never reclaims focus after '+event,()=>fixture(f=>{
    f.openTile()
    f.loading(true)
    f.hideTile()
    assert.equal(f.native(-1).page,'home')
    if(event==='focusin')f.focusOther()
    else f.interact(event,event==='keydown'?{key:'Tab',isTrusted:true}:{isTrusted:true})
    const user=f.active
    f.showTile()
    f.loading(false)
    assert.equal(f.active,user)
    assert(!f.hits.includes('tile'),'async data cannot take over once real input was received')
  }))

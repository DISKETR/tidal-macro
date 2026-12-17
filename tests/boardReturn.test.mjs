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

async function fixture(run,{navigation=false,initial=origin}={}) {
  const api=await import(code+'#'+(++runId))
  const rows=[{url:initial,key:'native-0',state:{tidalEntry:'home-A',independent:'keep'}}]
  const events=new Map(), docEvents=new Map(), nativeEvents=new Set(), frames=[], closed=[], hits=[], offsets=[]
  const body={}
  let i=0, keys=0, active=body, mode='normal', tileShown=true, loading=false, scrollY=0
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
  function nativePush(addr){
    const event={navigationType:'push',destination:{sameDocument:true,url:addr},defaultPrevented:false,
      preventDefault(){this.defaultPrevented=true}}
    for(const f of nativeEvents)f(event)
    return !event.defaultPrevented
  }
  const location={get href(){return row().url},get hash(){return new URL(row().url).hash},
    set hash(value){
      if (mode==='cancel')return
      const addr=new URL(value,this.href).href
      if (addr===this.href || !nativePush(addr))return
      rows.splice(++i,Infinity,{url:addr,state:null,key:'native-'+(++keys)})
      emit('popstate');emit('hashchange')
    }}
  const history={get state(){return row().state},get length(){return rows.length},
    replaceState(next,_title,addr){
      if (mode==='readonly')throw Error('model denying this write')
      if (mode==='deny-receipt' && next?.tidalFrom?.board)throw Error('model denying only the Board certificate')
      rows[i]={...rows[i],url:new URL(addr,location.href).href,state:structuredClone(next)}
    },pushState(next,_title,addr){
      if (mode==='readonly')throw Error('model denying this write')
      const url=new URL(addr,location.href).href
      if (!nativePush(url))return
      rows.splice(++i,Infinity,{url,state:structuredClone(next),key:'native-'+(++keys)})
    },back(){traverse(i-1)}}
  const document={readyState:'complete',body,get activeElement(){return active},
    querySelector(sel){return sel==='header.top h1'?heading:null},
    querySelectorAll(sel){return sel==='.viewport [data-return]' && tileShown &&
      (location.hash==='' || location.hash.startsWith('#home')) && tile.dataset.return ? [tile] : []},
    elementFromPoint:()=>active,addEventListener(type,f){
      if(!docEvents.has(type))docEvents.set(type,new Set())
      docEvents.get(type).add(f)
    },removeEventListener(type,f){docEvents.get(type)?.delete(f)}}
  const nativeHistory={
    get currentEntry(){return {key:row().key,index:i,url:row().url}},
    addEventListener(type,f,_capture){assert.equal(type,'navigate');nativeEvents.add(f)},
    removeEventListener(type,f,_capture){assert.equal(type,'navigate');nativeEvents.delete(f)},
  }
  const window={scrollX:0,get scrollY(){return scrollY},
    scrollTo(){},scrollBy({top}){offsets.push(top)},...(navigation ? {navigation:nativeHistory} : {}),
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
      await run({api,rows,hits,closed,offsets,tile,body,history,location,calls,render,tileMarkup,
        get active(){return active},get index(){return i},
        cancelNextPush(during){
          const cancel=event=>{nativeEvents.delete(cancel);event.preventDefault();during?.()}
          nativeEvents.add(cancel)
        },
        emit,
        moveReadingPosition(top){scrollY=top},
        reserveEarlierSlot(){
          assert.equal(i,0)
          rows.unshift({url:row().url,key:'foreign-native-0',state:{tidalEntry:'spare'}})
          i++
          return ()=>{rows[0]={...structuredClone(rows[1]),key:'foreign-native-0'}}
        },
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
  assert.deepEqual(f.calls[0],['asset',symbol,undefined,tileKey,true])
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

test('X01a a retained generic receipt cannot revive an earlier tile on a different detail visit',()=>fixture(f=>{
  f.openTile()
  f.native(-1)
  const source=f.history.state, beforeCorruptReturn=f.hits.length
  f.ordinaryQuote()
  assert.equal(f.history.state.tidalFrom,undefined)
  f.history.replaceState({...f.history.state,tidalFrom:{page:'home',entry:source.tidalEntry}},'',f.location.href)
  f.api.syncVisit('init') // Read the deliberately incoherent stored metadata as on reload.
  f.loading(true)
  f.hideTile()
  assert.equal(f.native(-1).page,'home')
  f.showTile()
  f.loading(false)
  assert.equal(f.active,f.body)
  assert.deepEqual(f.hits.slice(beforeCorruptReturn),[],'the seeded legitimate focus is unrelated to this corrupt return')
},{navigation:true}))

test('X01a a cloned source in an older native slot cannot redeem a real destination receipt',()=>fixture(f=>{
  const duplicate=f.reserveEarlierSlot()
  f.openTile()
  const from=f.history.state.tidalFrom
  assert.equal(from.board.source.native.index,1)
  assert.equal(from.board.native.index,2)
  duplicate()
  assert.equal(f.rows[0].state.tidalEntry,f.rows[1].state.tidalEntry)
  assert.equal(f.rows[0].state.tidalSpot.board.token,f.rows[1].state.tidalSpot.board.token)
  assert.notEqual(f.rows[0].key,f.rows[1].key)
  assert.equal(f.native(-2).page,'home')
  assert.equal(f.index,0)
  assert.equal(f.active,f.body)
  assert(!f.hits.includes('tile'))
  f.native(2)
  f.native(-1)
  assert.equal(f.index,1)
  assert.equal(f.active,f.tile,'the actual neighbor and same ticket remain usable')
},{navigation:true}))

test('X01a a native same-asset replacement of dates preserves the owned detail slot',()=>fixture(f=>{
  f.openTile()
  const owned=f.history.state
  f.history.replaceState(owned,'',f.location.hash+'&window=60')
  f.api.syncVisit('replace')
  f.native(-1)
  assert.equal(f.active,f.tile)
},{navigation:true}))

test('X01a an implicit homepage is a valid origin; a native Back keeps the exact original address',()=>fixture(f=>{
  f.openTile()
  assert.equal(f.history.state.tidalFrom.board.source.hash,'')
  f.native(-1)
  assert.equal(f.location.hash,'')
  assert.equal(f.active,f.tile)
},{navigation:true,initial:'https://example.invalid/tidal-macro/'}))

test('X01a refusing only the destination certificate keeps navigation and the ordinary Back link',()=>fixture(f=>{
  f.mode('deny-receipt')
  assert.equal(f.openTile().page,'asset')
  assert.equal(f.history.state.tidalFrom?.entry,'home-A')
  assert.equal(f.history.state.tidalFrom?.board,undefined)
  f.mode('normal')
  f.inPage()
  assert.equal(f.location.href,origin)
  assert.equal(f.active,f.body)
},{navigation:true}))

test('X01a a legacy tile marker and legacy destination remain linkable but do not authorize focus',()=>fixture(f=>{
  f.openTile()
  delete f.rows[0].state.tidalSpot.board
  delete f.history.state.tidalFrom.board
  f.api.syncVisit('init')
  f.inPage()
  assert.equal(f.location.href,origin)
  assert.equal(f.active,f.body)
},{navigation:false}))

test('X01a a new card departure retires the earlier token without destroying any generic return',()=>fixture(f=>{
  f.openTile()
  const expired=f.history.state.tidalFrom.board
  f.native(-1)
  f.openTile()
  const live=f.history.state
  assert.notEqual(live.tidalFrom.board.source.token,expired.source.token)
  f.history.replaceState({...live,tidalFrom:{...live.tidalFrom,
    board:{...live.tidalFrom.board,source:expired.source}}},'',f.location.href)
  f.api.syncVisit('init')
  f.native(-1)
  assert.equal(f.active,f.body)
},{navigation:true}))

test('X01a without Navigation API a real pair returns and an unrelated same asset cannot inherit it',()=>fixture(f=>{
  f.openTile()
  const from=f.history.state.tidalFrom
  assert.deepEqual(from.board.native,{key:null,index:null})
  assert.deepEqual(from.board.source.native,{key:null,index:null})
  f.native(-1)
  assert.equal(f.active,f.tile)
  f.ordinaryQuote()
  f.history.replaceState({...f.history.state,tidalFrom:{page:'home',entry:from.entry}},'',f.location.href)
  f.api.syncVisit('init')
  f.native(-1)
  assert.equal(f.active,f.body)
},{navigation:false}))


for(const notified of [false,true])test(
  'X01a cold Back cannot reuse a same-name replacement without the proven board ticket (notice: '+notified+')',()=>fixture(f=>{
    f.openTile()
    f.loading(true)
    f.hideTile()
    f.native(-1)
    assert.equal(f.history.state.tidalEntry,'home-A')
    assert.equal(f.active,f.body)
    const {board,...uncertified}=f.history.state.tidalSpot
    assert(board?.token)
    f.history.replaceState({...f.history.state,tidalSpot:{...uncertified,top:620}},'',f.location.href)
    if(notified)f.emit('hashchange')
    f.showTile()
    f.loading(false)
    assert.equal(f.active,f.body)
    assert.deepEqual(f.hits,[],'neither the previous tile nor a substitute heading gets focus')
    assert.deepEqual(f.offsets,[],'an uncertified replacement cannot take over reading position')
  },{navigation:true}))

test('X01a a same-ticket metadata update cannot replace the previously proven reading position',()=>fixture(f=>{
  f.openTile()
  f.loading(true)
  f.hideTile()
  f.native(-1)
  const proven=f.history.state.tidalSpot
  f.history.replaceState({...f.history.state,tidalSpot:{...proven,top:620}},'',f.location.href)
  f.emit('hashchange')
  f.showTile()
  f.loading(false)
  assert.equal(f.active,f.tile)
  assert.deepEqual(f.hits,['tile'])
  assert(f.offsets.length>0 && f.offsets.every(value=>value===0),
    'actual positioning uses the captured 340px slot, not the new 620px value')
},{navigation:true}))

test('X01a canceling a new board click preserves the earlier real Forward/Back pair',()=>fixture(f=>{
  f.openTile()
  const target=structuredClone(f.history.state)
  f.native(-1)
  const source=structuredClone(f.history.state)
  const previousHits=f.hits.length, previousOffsets=f.offsets.length
  f.cancelNextPush()
  assert.equal(f.openTile().page,'home')
  assert.equal(f.history.length,2)
  assert.equal(f.index,0)
  assert.equal(f.location.href,origin)
  assert.deepEqual(f.history.state,source,'only the canceled provisional marker is rolled back')
  assert.equal(f.active,f.tile)
  assert.equal(f.hits.length,previousHits)
  assert.equal(f.offsets.length,previousOffsets)
  f.native(1)
  assert.deepEqual(f.history.state,target,'the old Forward slot was never rewritten')
  f.native(-1)
  assert.equal(f.active,f.tile)
  assert.deepEqual(f.hits,['tile','tile'])
},{navigation:true}))

for(const activity of ['keyboard','scroll','other-source','same-ticket-metadata'])test(
  'X01a native cancellation cannot roll an earlier marker over '+activity,()=>fixture(f=>{
    f.openTile()
    f.native(-1)
    const old=f.history.state.tidalSpot.board.token
    let present
    f.cancelNextPush(()=>{
      if(activity==='keyboard')f.interact('keydown',{key:'Tab',isTrusted:true})
      if(activity==='scroll')f.moveReadingPosition(555)
      if(activity==='other-source')f.api.saveVisit({tidalSpot:{key:'timing-xm',top:123}})
      if(activity==='same-ticket-metadata')f.api.saveVisit({tidalSpot:{...f.history.state.tidalSpot,top:515}})
      present=structuredClone(f.history.state.tidalSpot)
    })
    const offsets=f.offsets.length
    f.openTile()
    assert.equal(f.index,0)
    assert.equal(f.location.href,origin)
    assert.equal(f.history.length,2)
    assert.deepEqual(f.history.state.tidalSpot,present)
    assert.notEqual(f.history.state.tidalSpot.board?.token,old)
    assert.deepEqual(f.hits,['tile'])
    assert.equal(f.offsets.length,offsets)
  },{navigation:true}))

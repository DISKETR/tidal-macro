import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import embedded from '../public/store/market.json' with {type:'json'}
import {readMarketSeries} from '../ui/market.js'

const archived=process.env.TIDAL_NAV_STORE
const market=archived?JSON.parse(readFileSync(join(archived,'market.json'))):embedded
const series=readMarketSeries(market)
const factors={us10y:'10Y 美债',vix:'VIX',etf:'ETF 净流量',fear:'恐惧与贪婪'}
const q='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const home='https://example.invalid/tidal-macro/#home'+q
const anchor=id=>'home:factor:'+id
const indexSource=readFileSync(new URL('../ui/index.jsx',import.meta.url),'utf8')
const componentStart=indexSource.indexOf('  const labels={graph:')
const componentEnd=indexSource.indexOf('  function Headline(',componentStart)
assert(componentStart>=0 && componentEnd>componentStart,'locate actual production ReturnLink JSX')
const result=await build({stdin:{loader:'jsx',resolveDir:process.cwd(),contents:[
  "import {isTrackingRoute} from './ui/navigation.jsx';",
  "import {isNvdaRoute} from './ui/nvdaRoute.js';",
  "export {createHome} from './ui/home.jsx';",
  "export {createRouter} from './ui/state.js';",
  "export {createDashboard} from './ui/dashboardView.jsx';",
  "export * from './ui/visit.js';",
  'export function context(React,hasStudyDeparture,backTo,factorReturnReceipt){'+
    indexSource.slice(componentStart,componentEnd)+'return ReturnLink}',
].join('\n')},bundle:true,format:'esm',target:'es2022',write:false})
const code='data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64')
let seq=0
const jsx={Fragment:Symbol('fragment'),createElement:(type,props,...children)=>({type,props:props||{},children}),
  useMemo:fn=>fn(), useRef:value=>({current:value}),useState:value=>[typeof value==='function'?value():value,()=>{}]}
const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x?.props?[x,...flatten(x.children)]:[]
const words=x=>Array.isArray(x)?x.flatMap(words):x?.props?words(x.children):typeof x==='string'?[x]:[]

async function scenario(run,{native=true,nativeListing=true,initial=home}={}) {
  const rows=[{url:initial,key:'native-0',state:{tidalEntry:'app-A',retained:true}}]
  let i=0, serial=0, loading=false, mode='', y=0, x=0, cancel, before
  const source=Object.create(null), offsets=[], touches=[], winEvents=new Map(),docEvents=new Map(),ne=new Set(),frames=[]
  const body={tagName:'BODY'}
  let active=body
  const row=()=>rows[i]
  const on=(m,t,f)=>{if(!m.has(t))m.set(t,new Set());m.get(t).add(f)}
  function emit(name){for(const f of winEvents.get(name)||[])f({type:name})}
  function input(type,extra={}){for(const f of docEvents.get(type)||[])f({type,target:active,...extra})}
  function control(key){
    return source[key]??={dataset:{return:key},isConnected:true,
      getBoundingClientRect:()=>({top:320,bottom:375,left:20,right:250,width:230,height:55}),
      focus(){active=this;touches.push(key);input('focusin')},
      blur(){active=body},
      contains(n){return n===this},
      scrollIntoView(){offsets.push('center')}}
  }
  function goNative(url,state){
    const event={navigationType:'push',destination:{sameDocument:true,url},defaultPrevented:false,
      preventDefault(){this.defaultPrevented=true}}
    if(cancel){const once=cancel;cancel=null;event.preventDefault();once()}
    for(const f of ne)f(event)
    if(event.defaultPrevented)return
    rows.splice(++i,Infinity,{url,state:structuredClone(state),key:'native-'+(++serial)})
    emit('popstate');emit('hashchange')
  }
  function traverse(delta){
    i+=delta;assert(row())
    active=body
    emit('popstate');emit('hashchange')
  }
  const location={get href(){return row().url},get hash(){return new URL(row().url).hash},set hash(value){
    const addr=new URL(value,this.href).href
    if(!Object.is(addr,this.href))goNative(addr,null)
  }}
  const history={get state(){return row().state},get length(){return rows.length},
    replaceState(state,_title,url){
      if(mode==='readonly' || (mode==='deny-factor-proof' && state?.tidalFrom?.factor))throw Error('simulated history refusal')
      rows[i]={...row(),url:new URL(url,location.href).href,state:structuredClone(state)}
    },pushState(state,_title,url){
      if(mode==='readonly')throw Error('simulated history refusal')
      goNative(new URL(url,location.href).href,state)
    },back(){traverse(-1)}}
  const NAV={get currentEntry(){return {key:row().key,index:i,url:row().url}},
    ...(nativeListing?{entries:()=>rows.map(({key,url},index)=>({key,url,index}))}:{}),
    addEventListener(type,f){assert.equal(type,'navigate');ne.add(f)},
    removeEventListener(type,f){assert.equal(type,'navigate');ne.delete(f)}}
  const window={get scrollX(){return x},get scrollY(){return y},scrollTo(top,left){y=top;x=left},
    scrollBy(args){offsets.push(args.top)},localStorage:{getItem:()=>null},
    ...(native?{navigation:NAV}:{}),addEventListener(t,f){on(winEvents,t,f)},removeEventListener(t,f){winEvents.get(t)?.delete(f)}}
  const document={readyState:'complete',body,get activeElement(){return active},
    querySelector(q){return q==='header.top h1'?control('heading'):null},
    querySelectorAll(q){
      if(q!=='.viewport [data-return]' || !/^#home(?:\?|$)/.test(location.hash) || loading)return []
      return Object.values(source).filter(e=>e.dataset.return!=='global-search'&&e.dataset.return!=='heading')
    },
    getElementById:(id)=>id==='global-search'?control('global-search'):null,
    elementFromPoint:()=>active,
    addEventListener(t,f){on(docEvents,t,f)},removeEventListener(t,f){docEvents.get(t)?.delete(f)}}
  const prior=new Map()
  for(const [k,value] of Object.entries({window,history,location,document,localStorage:window.localStorage,
    innerHeight:900,requestAnimationFrame:f=>frames.push(f)})){
    prior.set(k,Object.getOwnPropertyDescriptor(globalThis,k))
    Object.defineProperty(globalThis,k,{value,configurable:true,writable:true})
  }
  let api,router,app,view
  const cells=[],effects=[]
  let hook=0
  const clean=()=>{for(const old of cells)old?.dispose?.();cells.length=0}
  const render=()=>{
    hook=0;view=router(series,loading)
    for(const effect of effects.splice(0))effect()
    for(const frame of frames.splice(0))frame()
    return view
  }
  async function boot(){
    clean()
    active=body
    api=await import(code+'#'+(++seq))
    app=api.createHome({React:jsx})
    router=api.createRouter({
      useRef:value=>cells[hook++]??={current:value},
      useState(value){
        const cell=cells[hook++]??={value:typeof value==='function'?value():value}
        return [cell.value,next=>{cell.value=typeof next==='function'?next(cell.value):next}]
      },
      useLayoutEffect(fn,deps) {
        const h=hook++, previous=cells[h]
        if(previous?.deps.length===deps.length && deps.every((v,j)=>Object.is(v,previous.deps[j])))return
        effects.push(()=>{previous?.dispose?.();cells[h]={deps,dispose:fn()}})
      },
    },{home:true,asset:true,cross:true})
    return render()
  }
  function markup(name,id,m=series){
    const tree=flatten(app({m,now:Date.parse(market.asOf),go:(...args)=>{
      before=args
      return view.navigate(...args)
    },loading:false}))
    const node=tree.find(x=>x.type?.name===name)
    assert(node,'actual Home JSX mounts '+name)
    return flatten(node.type(node.props)).find(el=>el.type==='button' &&
      (name==='Factors' ? el.props.className==='factor'&&words(el.children).includes(factors[id]) : words(el.children).includes('明细 ↗')))
  }
  try {
    await boot()
    await run({
      get active(){return active},get api(){return api},get index(){return i}, get call(){return before},
      history,location,rows,touches,offsets,body,control,input,emit,
      data(flag){loading=flag;return render()},
      async reload(wait){loading=wait;return boot()},
      traverse(delta){traverse(delta);return render()},
      site(){assert(api.backTo('home'));return render()},
      mode(next){mode=next},cancelNext(f){cancel=f||(()=>{})},scrollByReader(){y+=321},
      context(){return api.context(jsx,api.hasStudyDeparture,api.backTo,api.factorReturnReceipt)({page:view.page,focus:view.focus})},
      clickContext(button){const answer=button.props.onClick();render();return answer},
      changeHomeRange(){view.update({days:30});return render()},
      cross(){view.navigate('cross','nasdaq');return render()},
      oldContext(id){
        control('ordinary-home')
        view.navigate('asset',id,undefined,'ordinary-home');return render()
      },
      oldFactor(id){const m={...series,[id]:undefined};return markup('Factors',id,m)},
      factor(id){
        const b=markup('Factors',id)
        if(b.props['data-return'])control(b.props['data-return'])
        b.props.onClick()
        return render()
      },
      flow(){
        const b=markup('Flow','etf')
        if(b.props['data-return'])control(b.props['data-return'])
        b.props.onClick()
        return render()
      },
      board(id){
        const dash=api.createDashboard({React:jsx})
        const tree=flatten(dash({m:series,now:Date.parse(market.asOf),go:(...args)=>view.navigate(...args)}))
        const item=tree.find(x=>typeof x.type==='function'&&x.props.id===id)
        assert(item,'actual Board includes '+id)
        const b=flatten(item.type(item.props)).find(x=>x.type==='button'&&x.props['data-asset']===id)
        control(b.props['data-return'])
        b.props.onClick();return render()
      },
      ordinary(id){view.navigate('asset',id);return render()},
      search(id){view.navigate('asset',id,undefined,'global-search',true);return render()},
      toHome(){view.navigate('home');return render()},
    })
  }finally {
    clean()
    for(const [k,v] of prior)if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k]
  }
}

for(const id of Object.keys(factors))test('X01b actual '+id+' factor restores its exact slot after document reload and warm/cold data',()=>scenario(async f=>{
  assert(series[id].points.length>1,'original real snapshot has observations for this factor')
  assert.equal(f.factor(id).page,'asset')
  assert.deepEqual(f.call,['asset',id,undefined,anchor(id),true])
  assert.equal(f.location.hash,'#asset/'+id+q)
  const exact=structuredClone(f.history.state)
  const marker=f.rows[0].state.tidalSpot
  assert.equal(marker.key,anchor(id))
  assert.equal(exact.tidalFrom.page,'home','reuses the existing contextual Back behavior')
  assert.equal(exact.tidalFrom.factor.source.token,marker.factor.token)
  assert.equal(exact.tidalFrom.factor.source.id,id)
  assert.equal(exact.tidalFrom.board,undefined)
  assert.equal(exact.tidalFrom.assetIntent,undefined)
  await f.reload(true)
  assert.deepEqual(f.history.state,exact)
  assert.equal(f.traverse(-1).page,'home')
  assert.equal(f.active,f.body,'pending observation cannot invent a factor focus')
  f.data(false)
  assert.equal(f.location.href,home)
  assert.equal(f.history.state.retained,true)
  assert.equal(f.active,f.control(anchor(id)))
  assert.deepEqual(f.touches,[anchor(id)])
  assert(f.offsets.every(x=>x===0),'use original factor position, not a cold/top fallback')
}))

test('X01b actual site Back, then Forward and native Back, all use the same original factor',()=>scenario(f=>{
  f.factor('vix')
  const previous=f.history.state.tidalEntry
  f.site()
  assert.equal(f.active,f.control(anchor('vix')))
  f.traverse(1)
  assert.equal(f.history.state.tidalEntry,previous)
  f.traverse(-1)
  assert.equal(f.active,f.control(anchor('vix')))
  assert.deepEqual(f.touches,[anchor('vix'),anchor('vix')])
}))

test('X01b remaining reading position/focus is the user’s turn after true activity signals during held data',()=>scenario(async f=>{
  f.factor('us10y')
  await f.reload(true)
  f.traverse(-1)
  f.input('keydown',{key:'Tab',isTrusted:true})
  f.control('manual').focus()
  f.scrollByReader()
  f.data(false)
  assert.equal(f.active,f.control('manual'))
  assert.deepEqual(f.touches,['manual'])
  assert.deepEqual(f.offsets,[])
}))

test('X01b same asset from real Board/factor, ordinary navigation and Search never mixes proofs',()=>scenario(f=>{
  f.board('vix')
  const board=f.history.state.tidalFrom.board
  assert(board.source.token.startsWith('board:'))
  f.traverse(-1)
  assert.equal(f.active,f.control('board-tile:vix'))
  f.factor('vix')
  assert(f.history.state.tidalFrom.factor.source.token.startsWith('factor:'))
  assert.equal(f.history.state.tidalFrom.board,undefined)
  f.traverse(-1)
  assert.equal(f.active,f.control(anchor('vix')))
  f.ordinary('vix')
  assert.equal(f.history.state.tidalFrom,undefined)
  f.traverse(-1)
  assert.equal(f.active,f.body)
  f.search('vix')
  assert.equal(f.history.state.tidalFrom.trigger,'global-search')
  assert.equal(f.history.state.tidalFrom.factor,undefined)
  f.traverse(-1)
  assert.equal(f.active,f.control('global-search'))
  assert.deepEqual(f.touches,['board-tile:vix',anchor('vix'),'global-search'])
}))

test('X01b the distinct real ETF flow detail does not borrow the same asset’s factor ticket',()=>scenario(f=>{
  f.factor('etf')
  f.traverse(-1)
  assert.equal(f.active,f.control(anchor('etf')))
  f.flow()
  assert.equal(f.location.hash,'#asset/etf'+q)
  const flow='home:etf-detail'
  assert.deepEqual(f.call,['asset','etf',undefined,flow])
  const from=f.history.state.tidalFrom
  assert.equal(from.page,'home')
  assert.equal(from.trigger,undefined)
  assert.equal(from.factor,undefined)
  assert.equal(from.board,undefined)
  f.traverse(-1)
  assert.equal(f.active,f.control(flow))
  assert.equal(f.history.state.tidalSpot.key,flow)
  f.factor('etf')
  assert(f.history.state.tidalFrom.factor.source.token.startsWith('factor:'))
  f.traverse(-1)
  assert.equal(f.active,f.control(anchor('etf')))
  assert.deepEqual(f.touches,[anchor('etf'),flow,anchor('etf')])
}))

test('X01b absence/denial does not invent a factor or contextual return',()=>scenario(f=>{
  const missing=f.oldFactor('fear')
  assert.equal(missing.props.disabled,true)
  assert.equal(missing.props['data-return'],undefined)
  f.mode('deny-factor-proof')
  assert.equal(f.factor('fear').page,'asset')
  assert.equal(f.history.state.tidalFrom,undefined)
  assert.equal(f.api.backTo('home'),false)
  f.traverse(-1)
  assert.equal(f.active,f.body)
  assert.deepEqual(f.touches,[])
}))

test('X01b a copied detail address has no source receipt or contextual return',()=>scenario(f=>{
  assert.equal(f.history.state.tidalFrom,undefined)
  assert.equal(f.api.backTo('home'),false)
  assert.equal(f.toHome().page,'home');assert.equal(f.active,f.body)
  assert.deepEqual(f.touches,[])
},{initial:'https://example.invalid/tidal-macro/#asset/vix'+q}))

test('X01b no native Navigation API still accepts the real pair, not an unrelated same URL',()=>scenario(f=>{
  f.factor('us10y')
  const source=f.history.state.tidalFrom.factor.source
  assert.deepEqual(source.native,{key:null,index:null})
  f.traverse(-1)
  assert.equal(f.active,f.control(anchor('us10y')))
  f.ordinary('us10y')
  f.traverse(-1)
  assert.equal(f.active,f.body)
  assert.deepEqual(f.touches,[anchor('us10y')])
},{native:false}))

for(const bad of ['removed','foreign-board-type','wrong-source-slot','wrong-token'])test(
  'X01b cold return rejects a same-name live replacement: '+bad,()=>scenario(async f=>{
  f.factor('vix')
  await f.reload(true)
  f.traverse(-1)
  const good=structuredClone(f.history.state.tidalSpot)
  const wrong={...good,top:700}
  if(bad==='removed')delete wrong.factor
  if(bad==='foreign-board-type'){delete wrong.factor;wrong.board={...good.factor,token:'board:unrelated'}}
  if(bad==='wrong-source-slot')wrong.factor={...good.factor,native:{key:'foreign',index:42}}
  if(bad==='wrong-token')wrong.factor={...good.factor,token:'factor:other-visit'}
  f.history.replaceState({...f.history.state,tidalSpot:wrong},'',f.location.href)
  f.emit('hashchange')
  f.data(false)
  assert.equal(f.active,f.body)
  assert.deepEqual(f.touches,[])
  assert.deepEqual(f.offsets,[])
}))

for(const interrupted of [false,true])test(
  'X01b a cancelled next different-type visit '+(interrupted?'yields to new input':'keeps the older real pair'),()=>scenario(f=>{
  f.factor('vix')
  const original=f.history.state.tidalFrom.factor.source.token
  f.traverse(-1)
  f.cancelNext(interrupted ? ()=>f.input('keydown',{key:'Tab',isTrusted:true}) : undefined)
  f.board('vix')
  assert.equal(f.location.href,home)
  assert.equal(f.history.length,2)
  if(interrupted)assert.equal(f.history.state.tidalSpot.factor,undefined)
  else assert.equal(f.history.state.tidalSpot.factor.token,original)
  f.traverse(1)
  assert.equal(f.history.state.tidalFrom.factor.source.token,original)
  f.traverse(-1)
  assert.equal(f.active,interrupted?f.body:f.control(anchor('vix')))
}))

test('X01b a previously valid factor receipt cannot be transplanted onto the same asset in a different target slot',()=>scenario(async f=>{
  f.factor('vix')
  const receipt=structuredClone(f.history.state)
  f.traverse(-1)
  assert.equal(f.active,f.control(anchor('vix')))
  f.ordinary('vix')
  assert.notEqual(f.history.state.tidalEntry,receipt.tidalEntry)
  f.history.replaceState({...f.history.state,tidalFrom:receipt.tidalFrom},'',f.location.href)
  await f.reload(false)
  f.traverse(-1)
  assert.equal(f.active,f.body)
  assert.deepEqual(f.touches,[anchor('vix')])
}))

test('X01b read-only History allows the visible asset navigation but cannot manufacture a return receipt',()=>scenario(f=>{
  f.mode('readonly')
  assert.equal(f.factor('etf').page,'asset')
  assert.equal(f.location.hash,'#asset/etf'+q)
  assert(!f.history.state?.tidalFrom)
  f.traverse(-1)
  assert.equal(f.location.href,home)
  assert.equal(f.active,f.body)
  assert.deepEqual(f.touches,[])
}))

test('X01b the captured permission is not aliased to a later in-place edit of a live History object',()=>scenario(async f=>{
  f.factor('vix')
  await f.reload(true)
  f.traverse(-1)
  // The History mock retains the same object between reads. The verified
  // return must not follow mutations to this deliberately reused reference.
  f.history.state.tidalSpot.factor.token='factor:different-visit'
  f.data(false)
  assert.equal(f.active,f.body)
  assert.deepEqual(f.touches,[])
  assert.deepEqual(f.offsets,[])
}))

test('X01b a valid context button returns to the actual latest range in the original Home slot, without moving old focus',()=>scenario(f=>{
  f.factor('vix')
  assert.equal(words(f.context().children).join(''),'← 返回市场总览')
  f.traverse(-1)
  assert.equal(f.active,f.control(anchor('vix')))
  f.changeHomeRange()
  const updated=f.location.href
  assert(updated.includes('days=30'))
  const nativeKey=f.rows[0].key
  f.traverse(1)
  const button=f.context()
  assert.equal(words(button.children).join(''),'← 返回市场总览')
  f.clickContext(button)
  assert.equal(f.rows[f.index].key,nativeKey)
  assert.equal(f.location.href,updated)
  assert.equal(f.active,f.body)
  assert.deepEqual(f.touches,[anchor('vix')])
}))

test('X01b an old genuine factor ticket on a later same asset after Cross does not render or navigate',()=>scenario(async f=>{
  f.factor('vix')
  const old=structuredClone(f.history.state.tidalFrom)
  f.traverse(-1)
  f.cross()
  assert(f.location.hash.startsWith('#cross/nasdaq'))
  f.ordinary('vix')
  const target=f.location.href, id=f.history.state.tidalEntry
  assert.notEqual(id,old.factor.entry)
  f.history.replaceState({...f.history.state,tidalFrom:old},'',target)
  await f.reload(false)
  assert.equal(f.context(),null)
  assert.equal(f.api.backTo('home'),false)
  assert.equal(f.location.href,target)
  assert.equal(f.history.state.tidalEntry,id)
}))

for(const changed of ['different-app-entry','different-genuine-token','replaced-by-generic'])test(
  'X01b the already-rendered factor action rechecks its ticket after '+changed,()=>scenario(f=>{
    f.factor('vix')
    const stale=f.history.state.tidalFrom.factor.source.token
    f.traverse(-1)
    f.factor('vix')
    const previous=structuredClone(f.history.state), target=f.location.href
    assert.notEqual(stale,previous.tidalFrom.factor.source.token)
    const button=f.context()
    assert.equal(words(button.children).join(''),'← 返回市场总览')
    const touched=f.touches.length, scrolled=f.offsets.length
    const replacement=structuredClone(previous)
    if(changed==='different-app-entry')replacement.tidalFrom.factor.entry='different-native-linked-app'
    else if(changed==='different-genuine-token')replacement.tidalFrom.factor.source.token=stale
    else replacement.tidalFrom={page:'home',entry:previous.tidalFrom.entry}
    f.history.replaceState(replacement,'',target)
    assert.equal(f.clickContext(button),false)
    assert.equal(f.location.href,target)
    assert.equal(f.index,1)
    assert.deepEqual(f.history.state,replacement)
    assert.equal(f.touches.length,touched)
    assert.equal(f.offsets.length,scrolled)
  }))

test('X01b an unpaired well-formed token with the same intact native slots is not a valid link after reload',()=>scenario(async f=>{
  f.factor('vix')
  const stale=f.history.state.tidalFrom.factor.source.token
  f.traverse(-1)
  f.factor('vix')
  const state=structuredClone(f.history.state)
  const current=state.tidalFrom.factor.returnToken
  assert.equal(current,state.tidalFrom.factor.source.token)
  assert.notEqual(current,stale)
  state.tidalFrom.factor.source.token=stale
  f.history.replaceState(state,'',f.location.href)
  await f.reload(false)
  assert.equal(f.context(),null)
  assert.equal(f.api.backTo('home'),false)
  assert.equal(f.index,1)
}))

for(const [problem,change] of [
  ['different key',s=>s.key='foreign-native-key'],
  ['same key cross-origin',s=>s.url='https://outside.example.invalid/#home'],
  ['same key wrong deployment',s=>s.url='https://example.invalid/not-tidal/#home'],
  ['same key non-Home',s=>s.url='https://example.invalid/tidal-macro/#replay'],
])test('X01b never advertises or executes Home when the actual previous slot is '+problem,()=>scenario(f=>{
  f.factor('vix')
  const current=f.location.href, button=f.context()
  assert.equal(words(button.children).join(''),'← 返回市场总览')
  change(f.rows[0])
  assert.equal(f.context(),null)
  assert.equal(f.clickContext(button),false)
  assert.equal(f.location.href,current)
  assert.equal(f.index,1)
}))

test('X01b a partial Navigation API cannot confirm a predecessor and does not downgrade to a blind command',()=>scenario(f=>{
  f.factor('vix')
  assert(f.history.state.tidalFrom.factor)
  assert.equal(f.context(),null)
  assert.equal(f.api.backTo('home'),false)
  assert.equal(f.index,1)
},{nativeListing:false}))

test('X01b absent Navigation API permits the verified app pair, while old generic, Board and Search keep their own behavior',async()=>{
  await scenario(f=>{
    f.factor('vix')
    const b=f.context()
    assert.equal(words(b.children).join(''),'← 返回市场总览')
    assert.equal(f.clickContext(b),true)
    assert.equal(f.location.href,home)
  },{native:false})
  await scenario(f=>{
    f.oldContext('vix')
    const generic=f.context()
    assert.equal(words(generic.children).join(''),'← 返回市场总览')
    assert.equal(f.clickContext(generic),true)
    assert.equal(f.location.href,home)
    f.board('vix')
    assert.equal(f.clickContext(f.context()),true)
    assert.equal(f.active,f.control('board-tile:vix'))
    f.search('vix')
    assert.equal(f.context(),null)
  })
})

test('X01b an older draft factor visit without the binding keeps native Back but cannot advertise contextual authority',()=>scenario(f=>{
  f.factor('fear')
  const state=structuredClone(f.history.state)
  delete state.tidalFrom.factor.returnToken
  f.history.replaceState(state,'',f.location.href)
  assert.equal(f.context(),null)
  assert.equal(f.api.backTo('home'),false)
  f.traverse(-1)
  assert.equal(f.location.href,home)
  assert.equal(f.active,f.control(anchor('fear')))
}))

test('X01b the tracking workspace owns Back without a duplicate generic Home return',()=>scenario(f=>{
  assert.equal(f.oldContext('tracking').page,'asset')
  assert.equal(f.location.hash,'#asset/tracking'+q)
  assert.equal(f.history.state.tidalFrom.page,'home')
  assert.equal(f.context(),null)
  f.site()
  assert.equal(f.location.href,home)
  f.oldContext('vix')
  assert.equal(words(f.context().children).join(''),'← 返回市场总览')
}))

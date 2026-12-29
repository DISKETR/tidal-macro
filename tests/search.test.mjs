import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import {filterMarketRows,localIndicatorMatch,searchGroups,searchIdentity,searchLimit} from '../ui/search.js'
import {comparisonState,readRoute,routeHash} from '../ui/state.js'

const quote=(name,code)=>({name,url:'https://finance.yahoo.com/quote/'+encodeURIComponent(code)+'/',
  points:[['2026-11-12',100]]})
const series={
  etf:quote('美国现货 BTC ETF 净流量','FBTC'),
  qqq:quote('纳指 100 ETF','QQQ'),
  nasdaq:quote('纳斯达克综合','^IXIC'),
  sndk:quote('闪迪 SNDK','SNDK'),
  btc:quote('比特币','BTC-USD'),
  eth:quote('以太坊','ETH-USD'),
  gold:quote('黄金期货','GC=F'),
  cpi:{name:'CPI 同比',source:'BLS'},
  corecpi:{name:'核心 CPI 同比',source:'BLS'},
}
const indicators=[
  {id:'nasdaq',name:'纳斯达克综合指数'},
  {id:'cpi',name:'消费者物价 CPI'},
  {id:'corecpi',name:'核心 CPI'},
  {id:'pce',name:'个人消费支出价格 PCE'},
  {id:'corepce',name:'核心 PCE'},
  {id:'gold',name:'黄金'},
  {id:'boj',name:'日本央行 BOJ'},
]
const stories=[{title:'Example derivative analysis',
  raw:'A revised FRED headline in English',url:'https://fixture.invalid/news',source:'Federal Reserve'}]
const links=[['home','市场总览'],['btc','比特币分析']]
const records={links,series,indicators,stories,headlineTerms:()=>'示例定义'}
const all=term=>searchGroups(records,term).flatMap(g=>g.matches.map(({page,id})=>[page,id]))

test('S02+S03 native asset IDs outrank navigation and derivative results',()=>{
  for(const term of ['BTC','btc','ＢＴＣ','BTC-USD']) assert.deepEqual(all(term)[0],['asset','btc'])
  assert.deepEqual(all('ETH')[0],['asset','eth'])
  assert.deepEqual(all('SNDK')[0],['asset','sndk'])
  assert.deepEqual(all('闪迪')[0],['asset','sndk'])
  assert(all('BTC').some(([page])=>page==='btc'),'analysis route remains searchable')
  assert(all('BTC').some(([page,id])=>page==='asset' && id==='etf'),'derived entries remain searchable')
  assert.deepEqual(all('').slice(0,links.length),links.map(([page])=>[page,'']))
})

test('S02+S05 shared alias resolution distinguishes Nasdaq Composite and QQQ',()=>{
  assert.deepEqual(all('纳指').slice(0,3),[['asset','nasdaq'],['asset','qqq'],['atlas','nasdaq']])
  for (const term of ['IXIC','^IXIC',' ^ＩＸＩＣ ']) {
    assert.deepEqual(all(term),[['asset','nasdaq'],['atlas','nasdaq']])
    assert.deepEqual(filterMarketRows(series,term).map(([id])=>id),['nasdaq'])
  }
  assert.equal(searchIdentity('asset','nasdaq',series.nasdaq),'^IXIC · 综合指数')
  assert.equal(searchIdentity('asset','qqq',series.qqq),'QQQ · ETF')
  assert.equal(all('QQQ')[0][1],'qqq')
  assert.deepEqual(filterMarketRows(series,'纳指').map(([id])=>id).sort(),['nasdaq','qqq'])
  assert.deepEqual(indicators.filter(item=>localIndicatorMatch(item,'纳指')).map(v=>v.id),['nasdaq'])
})

test('S02+S06 inflation aliases retain CPI and PCE scopes; raw titles and sources remain discoverable',()=>{
  const inflation=indicators.filter(item=>localIndicatorMatch(item,'通胀'))
  assert.deepEqual(inflation.map(v=>v.id),['cpi','corecpi','pce','corepce'])
  assert.deepEqual(inflation.filter(item=>localIndicatorMatch(item,'核心通胀')).map(v=>v.id),['corecpi','corepce'])
  assert.deepEqual(filterMarketRows(series,'CPI').map(([id])=>id),['cpi','corecpi'])
  for(const term of ['FRED headline in English','示例定义','Federal Reserve'])
    assert.deepEqual(all(term),[['story',stories[0].url]])
  assert.deepEqual(all('不存在的搜索词'),[])
  assert.deepEqual(filterMarketRows(series,'不存在的搜索词'),[])
  const full=searchGroups(records,'')
  assert.equal(searchLimit(full,3).reduce((sum,g)=>sum+g.matches.length,0),3)
  assert.equal(full.reduce((sum,g)=>sum+g.matches.length,0),links.length+Object.keys(series).length+indicators.length+stories.length)
})

test('S04 metric shares identify only the public selection and keep the comparison query',()=>{
  const initial='#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Ceth'
  const state=comparisonState(...readRoute(initial),series)
  const share=routeHash('atlas','gold',{...state,atlasQuery:'private',atlasGroup:'local'})
  assert.equal(share,'#atlas/gold?days=7&assets=btc%2Cnasdaq%2Cgold%2Ceth')
  assert.deepEqual(readRoute(share),['atlas','gold','days=7&assets=btc%2Cnasdaq%2Cgold%2Ceth'])
})


function marketFixture(store) {
  return JSON.parse(readFileSync(join(store,'market.json')))
}

const watched={mu:['MU','美光','Micron'],sndk:['SNDK','闪迪','SanDisk'],soxx:['SOXX','半导体 ETF']}
const catalogSearch=(series,term)=>searchGroups({...records,series},term).flatMap(v=>v.matches)
const coldMarket=marketFixture('public/store')

test('S02+S03 cold stock identity routes to the real asset without listing fabricated quotes',()=>{
  // Preserve the missing-series case when the repository snapshots are refreshed.
  const cold=Object.fromEntries(Object.entries(coldMarket.series).filter(([id])=>!Object.hasOwn(watched,id)))
  for (const [id,terms] of Object.entries(watched)) for (const term of terms) {
    const matches=catalogSearch(cold,term)
    const stocks=matches.filter(r=>r.page==='asset' && r.id===id)
    assert.equal(stocks.length,1,term)
    const [selected]=stocks
    assert.equal(selected.identity,terms[0]);assert.equal(selected.missing,true)
    assert.equal(Object.hasOwn(selected,'points'),false)
    if (term===terms[0]) assert.equal(matches[0],selected,'exact ticker outranks other groups')
    const selection=comparisonState(...readRoute('#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'),cold)
    assert.deepEqual(readRoute(routeHash(selected.page,selected.id,selection)).slice(0,2),['asset',id])
    assert(!filterMarketRows(cold,term).some(([key])=>key===id),'published source list remains accurate')
  }
  assert.deepEqual(catalogSearch(cold,'ZXUNKNOWN924'),[])
  assert.deepEqual(catalogSearch(cold,'').filter(r=>r.page==='asset').map(r=>r.id),Object.keys(cold))
  const noPoints={...cold,sndk:{name:'闪迪',points:[]}}
  assert.deepEqual(catalogSearch(noPoints,'SNDK').filter(r=>r.page==='asset').map(r=>[r.id,r.missing]),[['sndk',true]])
})

test('S02+S03 actual market fixtures keep the same result targets when observations arrive',
  {skip:!process.env.TIDAL_NAV_STORE && 'pass TIDAL_NAV_STORE with the archived 68-series market snapshot'},()=>{
  const warm=marketFixture(process.env.TIDAL_NAV_STORE)
  assert(Date.parse(warm.asOf)>=Date.parse(coldMarket.asOf))
  for (const [id,terms] of Object.entries(watched)) {
    assert(warm.series[id]?.points?.length>0,id+' requires actual observations in the archived fixture')
    for (const term of terms) {
      const [fresh,...duplicates]=catalogSearch(warm.series,term).filter(r=>r.page==='asset' && r.id===id)
      assert.equal(duplicates.length,0)
      assert.equal(fresh.identity,terms[0]);assert.equal(fresh.missing,false)
      const [embedded]=catalogSearch(coldMarket.series,term).filter(r=>r.page==='asset' && r.id===id)
      assert.equal(embedded.id,fresh.id)
      assert.equal(embedded.missing,!coldMarket.series[id]?.points?.length)
    }
  }
  console.log('real snapshots: embedded '+Object.keys(coldMarket.series).length+'; archived '+Object.keys(warm.series).length+' series')
})

test('S05 origin trigger is persisted only for an actual global search launcher',async()=>{
  const {pushVisit,rememberVisit}=await import('../ui/visit.js')
  const names=['document','location','history']
  const originals=names.map(name=>Object.getOwnPropertyDescriptor(globalThis,name))
  const base='https://fixture.invalid/tidal-macro/'
  const from=base+'#news?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
  const cid='retained-origin'
  const ordinaryLink='https://example.invalid/news/fed'
  const target=(key,top)=>({dataset:{return:key},getBoundingClientRect:()=>({top})})
  const storyRow=target(ordinaryLink,520), searchButton=target('global-search',22)
  let href, stored, launcher=searchButton
  const reset=()=>{href=from;stored={tidalEntry:cid,existing:'keep'}}
  const location={get href(){return href},get hash(){return new URL(href).hash}}
  const history={get state(){return stored},
    replaceState(state,_title,path=href){href=new URL(path,href).href;stored=structuredClone(state)},
    pushState(state,_title,path){href=new URL(path,href).href;stored=structuredClone(state)}}
  const document={readyState:'interactive',
    getElementById:id=>id==='global-search'?launcher:null,
    querySelectorAll:selector=>selector==='.viewport [data-return]'?[storyRow]:[]}
  const mocks={location,history,document}
  for(const name of names)Object.defineProperty(globalThis,name,{configurable:true,writable:true,value:mocks[name]})
  try{
    reset()
    const ordinary=rememberVisit('news',ordinaryLink)
    assert.equal(ordinary.page,'news')
    assert.equal(ordinary.entry,cid)
    assert.equal(stored.existing,'keep')
    assert.equal(stored.tidalSpot.collection,'news')
    assert(!Object.hasOwn(ordinary,'trigger'),'ordinary callers keep the existing history schema')
    assert(pushVisit({tidalFrom:ordinary},'#story/'+encodeURIComponent(ordinaryLink)))
    assert(!Object.hasOwn(stored.tidalFrom,'trigger'),'structuredClone must not persist an undefined search marker')
    assert.deepEqual(stored.tidalFrom,{page:'news',entry:cid,caseId:undefined})

    reset()
    const search=rememberVisit('news','global-search')
    assert(Object.hasOwn(search,'trigger'))
    assert.equal(search.trigger,'global-search')
    assert.equal(stored.tidalSpot.key,'global-search')
    assert.equal(stored.tidalSpot.collection,undefined,'search is never restored as a missing news result')
    assert(pushVisit({tidalFrom:search},'#atlas/boj'))
    assert(Object.hasOwn(stored.tidalFrom,'trigger'))
    assert.equal(stored.tidalFrom.trigger,'global-search')

    reset()
    launcher=null
    assert.equal(rememberVisit('news','global-search'),undefined)
    assert.deepEqual(stored,{tidalEntry:cid,existing:'keep'},'an absent launcher does not leave a false origin')
  }finally {
    for(const [i,name] of names.entries()){
      if(originals[i])Object.defineProperty(globalThis,name,originals[i])
      else delete globalThis[name]
    }
  }
})

const landingQuery='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const landingAsset='#asset/mu'+landingQuery
const landingStory='#story/'+encodeURIComponent('https://www.bls.gov/news.release/archives/cpi_11102026.htm')+landingQuery
// Bind only the checked-in search caller and its exact forwarding to the
// router. Older shells have five parameters; R10 adds the paired learning
// receipt. Search itself must still supply global-search and no learning.
const inlineSearchCallers=shell=>[...shell.matchAll(/^ {4}(I=\(page,focus,patch,key,reportArrival(,learning)?\)=>\{i\(false\);n\(false\);return navigate\(page,focus,patch,key,reportArrival\2\)\},pickSearch=\(page,focus,patch\)=>landSearch\(\(\)=>I\(page,focus,patch,e===page&&t===focus&&\(!patch\|\|selection\.relative\)\?undefined:"global-search",true\)\);)$/gm)]
const uniqueInlineSearch=shell=>{
  const candidates=inlineSearchCallers(shell)
  return candidates.length===1?candidates[0][1]:undefined
}

test('Q07 search harness binds the exact published caller and rejects drift or duplicates',()=>{
  const shell=readFileSync('public/index.html','utf8').split('/* TIDAL_UI_START */')[0]
  const actual=uniqueInlineSearch(shell)
  assert(actual,'exact search handoff and router forwarding')
  const reject=(from,to)=>{
    assert(actual.includes(from),from)
    const wrong=actual.replace(from,to)
    assert.notEqual(wrong,actual)
    assert.equal(inlineSearchCallers(shell.replace(actual,wrong)).length,0)
  }
  reject('"global-search",true','"global-search",false')
  reject('=>I(page,focus,patch,','=>I(page,focus,undefined,')
  reject('i(false);n(false);','i(false);n(true);')
  reject('i(false);n(false);return','i(false);n(false);s("");return')
  const novel=actual.includes(',reportArrival,learning)')?',reportArrival,learning)':',reportArrival)'
  reject('return navigate(page,focus,patch,key'+novel,'return navigate(page,focus,patch,key)')
  const duplicate='    '+actual+'\n    '+actual+'\n'
  assert.equal(inlineSearchCallers(duplicate).length,2)
  assert.equal(uniqueInlineSearch(duplicate),undefined)
})

let landingCode, landingRun=0
async function withSearchLanding({start='#news'+landingQuery,loading=false}={},run) {
  landingCode??=(async()=>{
    const [{build},{fileURLToPath}]=await Promise.all([import('esbuild'),import('node:url')])
    const data=await build({stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),
      contents:"export {createRouter} from './ui/state.js'; export {createDialogs} from './ui/dialogs.jsx'; export {createHome} from './ui/home.jsx'; export {backTo} from './ui/visit.js'"},
      bundle:true,write:false,format:'esm',target:'es2022'})
    return 'data:text/javascript;base64,'+Buffer.from(data.outputFiles[0].text).toString('base64')
  })()
  const api=await import(await landingCode+'#'+(++landingRun))
  const shell=readFileSync('public/index.html','utf8').split('/* TIDAL_UI_START */')[0]
  const line=uniqueInlineSearch(shell)
  const rawArgs=shell.match(/landSearch=views\.useSearchLanding\(([^)]+)\)/)?.[1].split(',')
  const shortcut=shell.match(/,j=(H=>\{H\.key==="Escape"[^\n]*?\});return window\.addEventListener\("keydown",j\)/)?.[1]
  assert(line&&rawArgs&&shortcut,'bind the actual inline search and keyboard callers')
  const wire=Function('landSearch','navigate','e','t','i','n','s','const '+line+' return {I,pickSearch}')
  const clone=structuredClone
  const events=new Map(), docEvents=new Map(), frames=new Map(), seen=[], queryWrites=[]
  let frameId=0, at=0, mode='accept', active, missing=loading, slot=0, controls
  let searchOpen=false, mountedModal=null, owner=null, overrideReturn=null, routeLoading=false
  let beforeReturn=null, afterDismiss=null, initialValue='', hiddenLauncher=false, otherModal=false
  let deferredBack=false, pendingBack
  const rows=[{href:'https://fixture.invalid/tidal-macro/'+start,state:{tidalEntry:'source',known:'preserve'}}]
  const emit=(map,type,event)=>{for(const listener of [...(map.get(type)||[])])listener({type,...event})}
  const on=(map,type,fn)=>{if(!map.has(type))map.set(type,new Set());map.get(type).add(fn)}
  const add=(href,state)=>{rows.splice(++at,Infinity,{href,state:clone(state)})}
  const location={get href(){return rows[at].href},get hash(){return new URL(this.href).hash},
    set hash(value){
      if(mode==='cancel')return
      if(mode==='redirect')value='#home'+landingQuery
      if(mode==='nested'){
        mode='accept'
        controls.I('asset','mu')
        return
      }
      add(new URL(value,this.href).href,null)
      emit(events,'popstate',{})
    }}
  const history={get state(){return rows[at].state},get length(){return rows.length},
    replaceState(state,_title,path=location.href){
      if(mode==='readonly'&&location.hash.startsWith('#asset/'))throw new Error('simulated local write denial')
      rows[at]={href:new URL(path,location.href).href,state:clone(state)}
    },
    pushState(state,_title,path){add(new URL(path,location.href).href,state)},
    back(){
      if(!at)return
      const arrive=()=>{
        at--
        active=body // the detail document's focused control was removed
        emit(events,'popstate',{})
        emit(events,'hashchange',{})
      }
      if(deferredBack)pendingBack=arrive
      else arrive()
    }}
  const body={name:'BODY'}
  const node=(name,y)=>({
    name,isConnected:true,dataset:{return:name},
    getBoundingClientRect:()=>({top:y,bottom:y+45,height:45,width:180,left:100,right:280}),
    focus(options){this.focusOptions=options;active=this;seen.push(['focus',name]);emit(docEvents,'focusin',{target:this})},
    blur(){if(active===this)active=body},
    scrollIntoView(){seen.push(['target-scroll',name])},
    closest:()=>null,contains(target){return target===this},
  })
  const button=node('launcher',20), reader=node('reader',140), top=node('top H1',20)
  const title=node('title',970), placeholder=node('missing asset H2',700)
  const reasoning=node('five-dimension analysis',645)
  const input=Object.assign(node('search input',75),{value:''})
  const result=node('search result',127), otherInput=Object.assign(node('other input',150),{value:'MU'})
  const commit=(target=input,isTrusted=true,type='change')=>{
    seen.push([type,target.name,target.value])
    emit(docEvents,type,{target,isTrusted})
  }
  const dialog={open:false,isConnected:true,contains(el){return [this,input,result].includes(el)},
    querySelector(selector){return selector==='input'?input:null},
    showModal(){
      owner=active
      initialValue=input.value
      this.open=true
      input.focus()
    },
    close(){
      if(!this.open)return
      this.open=false
      if(beforeReturn)beforeReturn({commit,input,otherInput})
      else if(active===input&&input.value!==initialValue)commit()
      const returned=overrideReturn||owner
      if(returned?.isConnected)returned.focus()
    }}
  active=button
  const document={readyState:'complete',body,get activeElement(){return active},get defaultView(){return window},
    getElementById:id=>id==='global-search'?button:null,
    querySelector(selector){
      if(selector==='dialog[open]')return dialog.open?dialog:otherModal||null
      if(selector==='dialog.searchDialog[open]')return dialog.open?dialog:null
      if(selector==='header.top h1')return top
      if(selector==='.viewport [data-page-title]' && !missing && [landingAsset,landingStory].includes(location.hash))return title
      if(selector==='.viewport h2' && missing && location.hash===landingAsset)return placeholder
      return null
    },
    querySelectorAll:selector=>selector==='dialog[open]'?[dialog.open&&dialog,otherModal].filter(Boolean):
      selector==='.viewport [data-return]'&&location.hash.startsWith('#home')&&reasoning.dataset.return?[reasoning]:[],
    elementFromPoint:(x,y)=>x===190&&y===42.5&&!hiddenLauncher?button:active,
    addEventListener:(type,fn)=>on(docEvents,type,fn),removeEventListener:(type,fn)=>docEvents.get(type)?.delete(fn)}
  const window={innerWidth:1440,innerHeight:900,scrollTo(){seen.push(['route-scroll',location.hash])},scrollBy(){},
    addEventListener:(type,fn)=>on(events,type,fn),removeEventListener:(type,fn)=>events.get(type)?.delete(fn)}
  const bindings={location,history,document,window,innerHeight:900,
    requestAnimationFrame(fn){frames.set(++frameId,fn);return frameId},cancelAnimationFrame(id){frames.delete(id)}}
  const originals=Object.fromEntries(Object.keys(bindings).map(name=>[name,Object.getOwnPropertyDescriptor(globalThis,name)]))
  for(const [name,value] of Object.entries(bindings))Object.defineProperty(globalThis,name,{value,configurable:true,writable:true})
  const hooks=[], effects=[]
  const React={Fragment:Symbol('fragment'),createElement:(type,props,...children)=>({type,props,children}),useState(initial){
    const state=hooks[slot++]??={value:typeof initial==='function'?initial():initial}
    return [state.value,x=>{state.value=typeof x==='function'?x(state.value):x}]
  },useRef(initial){return hooks[slot++]??={current:initial}},
  useLayoutEffect(effect,deps){
    const index=slot++,old=hooks[index]
    if(deps && old?.deps?.length===deps.length&&deps.every((d,i)=>Object.is(d,old.deps[i])))return
    effects.push(()=>{old?.cleanup?.();hooks[index]={deps,cleanup:effect()}})
  }}
  const router=api.createRouter(React,{home:true,news:true,story:true,asset:true,atlas:true,graph:true,btc:true})
  const Home=api.createHome({React})
  function reasoningButton(){
    const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x?.type?[x,...flatten(x.children)]:[]
    const tree=Home({m:series,go:controls.I,loading:false,now:Date.parse('2026-12-16T02:56:02Z')})
    const factors=flatten(tree).find(x=>x.type?.name==='Factors')
    assert(factors,'bind the actual Home Factors instance')
    const button=flatten(factors.type(factors.props)).find(x=>x.type==='button'&&x.props['aria-label']?.startsWith('查看五维归因与反证'))
    assert(button,'bind the real named five-dimension CTA')
    return button
  }
  const {useSearchLanding,Modal,Search,isSearchShortcut}=api.createDialogs({React})
  const setOpen=value=>{searchOpen=value}
  const onKey=Function('i','n','views','return '+shortcut)(()=>{},setOpen,{isSearchShortcut})
  const flushEffects=()=>{for(const effect of effects.splice(0))effect()}
  function mount(){
    slot=100
    mountedModal=Modal({name:'站内搜索',kind:'searchDialog',close:()=>setOpen(false)})
    mountedModal.props.ref.current=dialog
    flushEffects()
  }
  let searchRef
  const searchPanel={closest:selector=>selector==='dialog.searchDialog'?dialog:null}
  function searchControls(){
    const saved=slot
    slot=200
    const tree=Search({query:input.value,setQuery:value=>queryWrites.push(value),results:[{label:'行情',kind:'asset',
      matches:[{page:'asset',id:'mu',name:'美光',label:'行情'}]}],
      choose:(page,focus)=>controls.pickSearch(page,focus),close:()=>setOpen(false)})
    slot=saved
    flushEffects()
    function flatten(x){
      return Array.isArray(x)?x.flatMap(flatten):x?.props?[x,...flatten(x.children)]:[]
    }
    const nodes=flatten(tree)
    searchRef=nodes.find(x=>x.props.className==='panel searchBox').props.ref
    searchRef.current=searchPanel
    const editor=nodes.find(x=>x.type==='input')
    const choice=nodes.find(x=>x.props['data-search-target']==='asset/mu')
    assert(editor&&choice)
    return {editor,choice}
  }
  function enter(editor,{isComposing=false,keyCode=13,repeat=false}={}){
    let handled=false
    editor.props.onKeyDown({key:'Enter',keyCode,repeat,currentTarget:input,nativeEvent:{isComposing,isTrusted:true},
      preventDefault(){handled=true},stopPropagation(){}})
    return handled
  }
  function unmount(){
    if(!mountedModal)return
    for(let index=100;index<hooks.length;index++){
      hooks[index]?.cleanup?.()
      delete hooks[index]
    }
    // Native settling can commit the old connected input after close()
    // returns, before React removes this particular dialog.
    afterDismiss?.()
    if(dialog.contains(active))active=body
    if(searchRef)searchRef.current=null
    mountedModal=null
  }
  const paint=()=>{
    if(!searchOpen)unmount()
    slot=0
    const view=router(series,routeLoading)
    const {page:e,focus:t,hash:routeAddress,entry:routeEntry}=view
    const values={e,t,routeAddress,routeEntry}
    const landSearch=useSearchLanding(...rawArgs.map(name=>values[name]))
    controls=wire(landSearch,view.navigate,e,t,()=>{},setOpen,()=>{})
    flushEffects()
    for(const [id,fn] of [...frames])if(frames.delete(id))fn()
  }
  try {
    paint()
    await run({paint,top,reader,title,placeholder,button,input,history,location,seen,reasoning,body,otherInput,queryWrites,
      get open(){return dialog.open},
      nativeBody(){active=body},
      hideLauncher(){hiddenLauncher=true;button.getBoundingClientRect=()=>({top:-45,bottom:0,left:100,right:280,width:180,height:45})},
      anotherDialog(){otherModal={open:true}},
      waitForBack(){deferredBack=true;assert(api.backTo('home'));assert(pendingBack)},
      finishBack(){pendingBack();paint()},
      reading(){const control=reasoningButton();reasoning.dataset.return=control.props['data-return'];reasoning.focus();control.props.onClick();paint()},
      setRouteLoading(value){routeLoading=value;paint()},
      get active(){return active},
      shortcut(key,{owner=reader}={}){
        if(owner===body)active=body
        else owner.focus()
        let blocked=false
        onKey({key:'k',ctrlKey:key==='Control',metaKey:key==='Meta',preventDefault(){blocked=true}})
        assert(blocked&&searchOpen)
        mount()
      },
      launch(){
        button.focus()
        setOpen(true)
        mount()
      },
      type(value,{isTrusted=true,isComposing=false}={}){
        input.value=value
        commit(input,isTrusted,'input')
        searchControls().editor.props.onChange({target:input,currentTarget:input,
          nativeEvent:{type:'input',isTrusted,isComposing}})
      },
      chooseInput(options){return enter(searchControls().editor,options)},
      captureSearch(){
        const {editor,choice}=searchControls()
        return {
          enter:options=>enter(editor,options),
          activate:()=>choice.props.onClick(),
          edit(value){
            input.value=value
            editor.props.onChange({target:input,currentTarget:input,
              nativeEvent:{type:'input',isTrusted:true,isComposing:false}})
          },
        }
      },
      tabToResult(){
        if(active===input&&input.value!==initialValue)commit()
        result.focus()
      },
      chooseResult(){searchControls().choice.props.onClick()},
      onCloseEvents(fn){beforeReturn=fn},
      onAfterDismiss(fn){afterDismiss=fn},
      lateChange(node=input,isTrusted=true){commit(node,isTrusted)},
      pointer(){emit(docEvents,'pointerdown',{target:reader,isTrusted:true})},
      touch(){emit(docEvents,'touchstart',{target:reader,isTrusted:true})},
      escape({trusted=false,composing=false,defer=false}={}){
        let propagationStopped=false, prevented=false
        const modal=mountedModal
        modal.props.onKeyDown({key:'Escape',keyCode:27,currentTarget:dialog,
          nativeEvent:{isTrusted:trusted,isComposing:composing},
          preventDefault(){prevented=true},stopPropagation(){propagationStopped=true}})
        assert(propagationStopped)
        if(!prevented)dialog.close() // actual native end precedes the queued onClose
        const finish=()=>{modal.props.onClose({currentTarget:dialog});paint()}
        if(!defer)finish()
        return {prevented,finish}
      },
      returnInstead(node){overrideReturn=node},
      clearNativeFocus(){active=body;emit(docEvents,'focusin',{target:body})},
      choose:(page='asset',focus='mu')=>controls.pickSearch(page,focus),
      go:(...args)=>controls.I(...args),
      mode:value=>{mode=value},
      loaded(){missing=false;placeholder.isConnected=false;if(active===placeholder)active=body},
      key:()=>emit(docEvents,'keydown',{target:active,key:'Tab',isTrusted:true}),
      sameAddressDifferentVisit(){
        // Deterministic unit model of traversing to another real same-URL visit.
        add(location.href,{tidalEntry:'other-visit'})
        emit(events,'popstate',{})
      },
      // Input captures distinguish the search guard from N8's separate source guard.
      captureCount:()=>docEvents.get('input')?.size||0,
      focusCount:name=>seen.filter(([kind,target])=>kind==='focus'&&target===name).length,
    })
  } finally {
    unmount()
    for(const hook of hooks)hook?.cleanup?.()
    for(const [name,original] of Object.entries(originals)){
      if(original)Object.defineProperty(globalThis,name,original)
      else delete globalThis[name]
    }
  }
}

test('S6 canceled and redirected searches cannot focus or scroll a later ordinary visit',async()=>{
  for(const mode of ['cancel','redirect'])await withSearchLanding({},f=>{
    f.mode(mode);f.choose()
    f.paint()
    assert.notEqual(f.location.hash,landingAsset)
    assert.equal(f.captureCount(),0,'aborted search has no surviving capture')
    f.mode('accept')
    assert.equal(f.go('graph','cpi'),undefined,'non-search callers do not get receipt objects')
    f.paint()
    f.reader.focus()
    assert.equal(f.go('asset','mu'),undefined)
    f.paint()
    assert.equal(f.location.hash,landingAsset)
    assert.equal(f.history.state.tidalFrom,undefined)
    assert.equal(f.active,f.reader)
    assert.equal(f.focusCount('title'),0,mode)
    assert(!f.seen.some(([kind])=>kind==='target-scroll'),mode)
  })
})

test('S6 accepted, current same-address, and denied-state successful fragment searches land only once',async()=>{
  for(const mode of ['accept','same','readonly'])await withSearchLanding(
    {start:mode==='same'?landingAsset:undefined},f=>{
      f.mode(mode)
      f.choose()
      f.paint();f.paint()
      assert.equal(f.location.hash,landingAsset)
      assert.equal(f.active,f.title)
      assert.equal(f.focusCount('title'),1)
      assert.equal(f.captureCount(),0)
      assert.equal(f.history.length,mode==='same'?1:2)
      if(mode==='accept')assert.equal(f.history.state.tidalFrom.trigger,'global-search')
      else if(mode==='same')assert.equal(f.history.state.tidalFrom,undefined)
      else assert.equal(f.history.state,null)
    })
})

test('S6 pending headlines, focused placeholders and user input are scoped to one proven visit',async()=>{
  await withSearchLanding({loading:true},f=>{
    f.choose();f.paint()
    assert.equal(f.active,f.placeholder)
    f.loaded();f.paint();f.paint()
    assert.equal(f.focusCount('title'),1)
    assert.equal(f.active,f.title)
  })
  await withSearchLanding({loading:true},f=>{
    f.choose('story',decodeURIComponent(landingStory.split('?')[0].slice('#story/'.length)))
    f.paint()
    assert.equal(f.active,f.top)
    f.loaded();f.paint()
    assert.equal(f.focusCount('title'),1)
    assert.equal(f.active,f.title,'an untouched newspaper fallback hands off in its own visit')
  })
  await withSearchLanding({loading:true},f=>{
    f.choose();f.paint()
    assert.equal(f.active,f.placeholder)
    assert(f.captureCount()>0)
    f.key()
    assert.equal(f.captureCount(),0,'a trusted Tab removes temporary captures before data returns')
    f.top.focus()
    f.loaded();f.paint()
    assert.equal(f.active,f.top)
    assert.equal(f.focusCount('title'),0)
  })
  await withSearchLanding({},f=>{
    f.choose()
    f.top.focus()
    f.paint()
    assert.equal(f.active,f.top,'a manually focused H1 wins before the first commit')
    assert.equal(f.focusCount('title'),0)
  })
  await withSearchLanding({loading:true},f=>{
    f.choose();f.paint()
    assert.equal(f.active,f.placeholder)
    f.sameAddressDifferentVisit()
    f.reader.focus()
    f.loaded();f.paint()
    assert.equal(f.active,f.reader)
    assert.equal(f.focusCount('title'),0)
    assert.equal(f.history.state.tidalEntry,'other-visit')
  })
})

test('S6 a reentrant ordinary action to the same destination cannot inherit search ownership',async()=>{
  await withSearchLanding({},f=>{
    f.mode('nested')
    f.choose()
    f.reader.focus()
    f.paint()
    assert.equal(f.location.hash,landingAsset)
    assert.deepEqual({focused:f.active.name,titleCalls:f.focusCount('title'),from:f.history.state.tidalFrom},
      {focused:f.reader.name,titleCalls:0,from:undefined})
    assert.equal(f.history.length,2)
    assert.equal(f.seen.filter(([kind])=>kind==='route-scroll').length,1,'only the actual inner navigation resets its page')
  })
})

test('S7 Ctrl/Meta+K accepts native Search Modal return from a non-launcher for same or different visits',async()=>{
  for(const modifier of ['Control','Meta'])for(const same of [false,true]){
    await withSearchLanding({start:same?landingAsset:undefined},f=>{
      f.shortcut(modifier)
      assert.equal(f.active,f.input)
      f.escape()
      assert.equal(f.active,f.reader,'Escape restores the real shortcut opener')
      assert.equal(f.history.length,1)
      f.shortcut(modifier)
      f.choose()
      f.paint()
      assert.equal(f.location.hash,landingAsset)
      assert.equal(f.history.length,same?1:2)
      assert.equal(f.history.state.tidalFrom?.trigger,same?undefined:'global-search')
      assert.equal(f.active,f.title,modifier+' same='+same)
      assert.equal(f.focusCount('title'),1)
      assert.equal(f.captureCount(),0)
    })
  }
})

test('S7 only its own synchronous close may legitimize the actual opener, never other or later focus',async()=>{
  await withSearchLanding({},f=>{
    f.shortcut('Control')
    f.returnInstead(f.top)
    f.choose();f.paint()
    assert.equal(f.active,f.top,'a different focus event inside close is not the original owner')
    assert.equal(f.focusCount('title'),0)
    assert.equal(f.captureCount(),0)
  })
  await withSearchLanding({},f=>{
    f.shortcut('Meta')
    f.choose()
    assert.equal(f.active,f.reader,'its own close restored the actual existing owner')
    f.clearNativeFocus()
    f.reader.focus() // outside the closing span, this fresh focus is the reader's choice
    f.paint()
    assert.equal(f.active,f.reader)
    assert.equal(f.focusCount('title'),0)
    assert.equal(f.captureCount(),0)
  })
  await withSearchLanding({loading:true},f=>{
    f.shortcut('Control')
    f.choose();f.paint()
    assert.equal(f.active,f.placeholder)
    f.loaded();f.paint()
    assert.equal(f.active,f.title,'an untouched cold hop still hands off to its own live heading')
    assert.equal(f.captureCount(),0)
  })
})

test('S8 a trusted close-time commit of the selected original search text is not a new action',async()=>{
  for(const origin of ['launcher','Control','Meta-same']){
    for(const mode of ['direct','tab','blank','erase','ime']){
      await withSearchLanding({start:origin==='Meta-same'?landingAsset:undefined},f=>{
        if(origin==='launcher')f.launch()
        else f.shortcut(origin==='Control'?'Control':'Meta')
        if(mode==='ime'){
          f.type('美光',{isComposing:true})
          assert.equal(f.chooseInput({isComposing:true}),false,'IME confirmation is not result activation')
          assert.equal(f.chooseInput({keyCode:229}),false,'legacy composing Enter is untouched')
          assert.equal(f.active,f.input)
          f.type('MU')
        } else if(mode!=='blank')f.type('MU')
        if(mode==='erase')f.type('')
        if(mode==='tab'){f.tabToResult();f.chooseResult()}
        else assert.equal(f.chooseInput(),true)
        f.paint()
        assert.equal(f.location.hash,landingAsset)
        assert.equal(f.active,f.title,origin+' '+mode)
        assert.equal(f.focusCount('title'),1)
        assert.equal(f.history.length,origin==='Meta-same'?1:2)
        assert.equal(f.captureCount(),0)
        const changes=f.seen.filter(([type])=>type==='change')
        assert.equal(changes.length,['direct','tab','ime'].includes(mode)?1:0)
      })
    }
  }
})

test('S8 does not ignore a different, modified, synthetic, extra or delayed change during a search handoff',async()=>{
  const modes=['wrong node','changed value','untrusted event','input event','second commit','late commit','no genuine typing']
  for(const mode of modes)await withSearchLanding({},f=>{
    f.shortcut('Control')
    f.type('MU',{isTrusted:mode!=='no genuine typing'})
    if(!['late commit','no genuine typing'].includes(mode))f.onCloseEvents(({commit,input,otherInput})=>{
      if(mode==='wrong node')commit(otherInput)
      if(mode==='changed value'){input.value='MUTATED';commit(input)}
      if(mode==='untrusted event')commit(input,false)
      if(mode==='input event')commit(input,true,'input')
      if(mode==='second commit'){commit(input);commit(input)}
    })
    if(mode==='late commit')f.onCloseEvents(()=>{})
    assert.equal(f.chooseInput(),true)
    if(mode==='late commit')f.lateChange()
    f.paint()
    assert.equal(f.location.hash,landingAsset)
    assert.equal(f.active,f.reader,mode)
    assert.equal(f.focusCount('title'),0,mode)
    assert.equal(f.captureCount(),0,mode)
  })
  await withSearchLanding({},f=>{
    f.launch();f.type('MU');f.mode('cancel')
    assert.equal(f.chooseInput(),true)
    f.paint()
    assert.notEqual(f.location.hash,landingAsset)
    f.mode('accept');f.reader.focus();f.go('asset','mu');f.paint()
    assert.equal(f.active,f.reader,'cancel keeps the future ordinary visit independent')
    assert.equal(f.focusCount('title'),0)
  })
})


test('S9 the actual five-dimension CTA records and restores its own Home visit without false sources',async()=>{
  const entry='#home'+landingQuery, destination='#btc'+landingQuery
  await withSearchLanding({start:entry},f=>{
    const origin=f.history.state.tidalEntry
    f.reading()
    assert.equal(f.location.hash,destination)
    assert.equal(f.history.length,2)
    assert.deepEqual(f.history.state.tidalFrom,{page:'home',entry:origin,caseId:undefined})
    assert(!Object.hasOwn(f.history.state.tidalFrom,'trigger'),'this is not a global-search arrival')
    f.history.back();f.paint()
    assert.equal(f.location.hash,entry)
    assert.equal(f.history.state.tidalEntry,origin)
    assert.equal(f.history.state.tidalSpot?.key,'home:factor-analysis')
    assert.equal(f.history.state.tidalSpot?.top,645)
    assert.equal(f.active,f.reasoning)
    assert.equal(f.focusCount('five-dimension analysis'),2,'source interaction once and actual restoration once')
  })
  await withSearchLanding({start:entry},f=>{
    f.go('btc');f.paint()
    assert.equal(f.location.hash,destination)
    assert.equal(f.history.state.tidalFrom,undefined,'ordinary BTC navigation does not acquire this origin')
  })
  await withSearchLanding({start:destination},f=>{
    assert.equal(f.history.length,1)
    assert.equal(f.history.state.tidalFrom,undefined,'a direct share has no invented Home source')
  })
})

test('S9 late readiness may restore an untouched CTA but never a reading position its user moved away from',async()=>{
  for(const interacted of [false,true])await withSearchLanding({start:'#home'+landingQuery},f=>{
    f.reading()
    f.setRouteLoading(true)
    f.history.back();f.paint()
    assert.equal(f.history.state.tidalSpot?.key,'home:factor-analysis')
    assert.equal(f.active.name,'BODY','wait for the Home route before claiming focus')
    if(interacted){f.key();f.reader.focus()}
    f.setRouteLoading(false)
    assert.equal(f.active,interacted?f.reader:f.reasoning)
    assert.equal(f.focusCount('five-dimension analysis'),interacted?1:2)
  })
})


test('X07a ownerless Escape puts the next physical key on the visible launcher before native onClose',async()=>{
  for(const modifier of ['Control','Meta'])await withSearchLanding({start:'#home'+landingQuery},f=>{
    const start=f.location.href, entry=f.history.state.tidalEntry
    f.shortcut(modifier,{owner:f.body}); f.type('unmatched')
    assert.equal(f.active,f.input)
    const closing=f.escape({trusted:true,defer:true})
    assert(!f.open)
    assert.equal(f.active,f.button,'the next key must reach the logical visible launcher immediately')
    assert(closing.prevented)
    assert.deepEqual(f.button.focusOptions,{preventScroll:true})
    assert.equal(f.history.state.tidalEntry,entry)
    assert.equal(f.location.href,start)
    assert.equal(f.history.length,1)
    assert(!f.seen.some(([event])=>event.includes('scroll')))
    closing.finish()
    assert.equal(f.focusCount('launcher'),1,'late native close cannot repeat the transfer')
  })
})

test('X07a excludes real invoker, queued Back, local IME, hidden launcher and another dialog',async()=>{
  for(const kind of ['opener','composing','hidden','other dialog','back'])await withSearchLanding(
    {start:'#home'+landingQuery},f=>{
      if(kind==='back'){
        f.launch(); f.type('MU'); f.chooseInput(); f.paint()
        f.waitForBack()
      }
      f.shortcut('Control',{owner:kind==='opener'?f.reader:f.body})
      if(kind==='hidden')f.hideLauncher()
      if(kind==='other dialog')f.anotherDialog()
      const prev=f.focusCount('launcher')
      const close=f.escape({trusted:true,composing:kind==='composing',defer:true})
      assert(!close.prevented)
      assert.equal(f.focusCount('launcher'),prev)
      if(kind==='opener')assert.equal(f.active,f.reader)
      close.finish()
      if(kind==='back')f.finishBack()
    })
})

test('X07a only the confirmed ownerless original text may settle after the native close stack',async()=>{
  for(const kind of ['exact','wrong field','different value','untrusted','pointer','touch','owner','left visit'])await withSearchLanding(
    {start:'#home'+landingQuery},f=>{
      f.shortcut('Control',{owner:kind==='owner'?f.reader:f.body})
      f.type('MU')
      f.onCloseEvents(()=>{}) // model the deferred browser commit, not a synchronous duplicate.
      f.onAfterDismiss(()=>{
        f.nativeBody()
        if(kind==='different value')f.input.value='other'
        if(kind==='pointer')f.pointer()
        if(kind==='touch')f.touch()
        if(kind==='left visit')f.sameAddressDifferentVisit()
        f.lateChange(kind==='wrong field'?f.otherInput:f.input,kind!=='untrusted')
      })
      assert(f.chooseInput())
      f.paint()
      assert.equal(f.location.hash,landingAsset)
      assert.equal(f.focusCount('title'),kind==='exact'?1:0,kind)
      if(kind==='exact')assert.equal(f.active,f.title)
      assert.equal(f.captureCount(),0)
    })
})

// Native Escape may leave a closed, connected node holding focus until the
// queued close callback runs. That old node can receive actual key events.
for(const kind of ['Enter','repeat Enter','result activation','text edit'])test(
  'X07 R2 an already closed native Search ignores its old '+kind,async()=>{
    await withSearchLanding({start:'#home'+landingQuery},f=>{
      f.hideLauncher()
      f.shortcut('Control',{owner:f.body})
      f.type('MU')
      const old=f.captureSearch()
      const here=f.location.href, rows=f.history.length, state=structuredClone(f.history.state)
      const oldWrites=f.queryWrites.slice()
      const escape=f.escape({trusted:true,defer:true})
      assert.equal(escape.prevented,false,'the clipped launcher retains native cancellation')
      assert(!f.open)
      assert.equal(f.active,f.input,'the browser may still deliver to the closed input')
      const consumed=kind==='Enter'?old.enter():
        kind==='repeat Enter'?old.enter({repeat:true}):
        kind==='result activation'?old.activate():old.edit('QQQ')
      assert.equal(f.location.href,here,'canceled Search must never change the actual URL')
      assert.equal(f.history.length,rows)
      assert.deepEqual(f.history.state,state,'no replaced source/history entry')
      assert(!consumed,'no stale Enter claiming a default action')
      assert.deepEqual(f.queryWrites,oldWrites,'the canceled editor cannot commit a new query')
      assert.equal(f.captureCount(),0,'no canceled result may start a landing request')
      assert.equal(f.focusCount('launcher'),0,'do not reclaim the clipped launcher')
      assert.equal(f.active,f.input,'until native settling, app must not move focus')
      escape.finish()
      assert.equal(f.active,f.body)
      assert.equal(f.location.href,here)
      assert(!f.seen.some(([kind])=>kind.includes('scroll')))
    })
  })

test('X07 R2 an old panel cannot borrow a newly opened Search and its first real Enter remains available',async()=>{
  await withSearchLanding({start:'#home'+landingQuery},f=>{
    f.hideLauncher()
    f.shortcut('Control',{owner:f.body})
    f.type('MU')
    const old=f.captureSearch()
    const first=f.escape({trusted:true,defer:true})
    assert.equal(first.prevented,false)
    first.finish()
    f.shortcut('Meta',{owner:f.body})
    f.type('MU')
    const live=f.captureSearch()
    const here=f.location.href, rows=f.history.length, state=structuredClone(f.history.state)
    const edits=f.queryWrites.slice()
    assert.equal(old.enter(),false)
    old.activate()
    old.edit('SNDK')
    assert(f.open)
    assert.equal(f.location.href,here)
    assert.equal(f.history.length,rows)
    assert.deepEqual(f.history.state,state)
    assert.deepEqual(f.queryWrites,edits)
    assert.equal(live.enter({isComposing:true}),false)
    assert.equal(live.enter({keyCode:229}),false)
    assert.equal(live.enter({repeat:true}),true)
    assert.equal(f.location.href,here,'repeats and IME must not choose')
    // Restore the value that the new React input actually owns; the stale
    // callback above intentionally modeled a different node's late value.
    f.type('MU')
    assert.equal(live.enter(),true,'the first regular Enter in the live panel must choose')
    f.paint()
    assert.equal(f.location.hash,landingAsset)
    assert.equal(f.history.length,rows+1)
    assert.notEqual(f.history.state.tidalEntry,state.tidalEntry)
    assert.equal(f.active,f.title,'genuine fresh selection still claims its target title')
  })
})

test('HOME-143-R02 treasury tenor searches distinguish nominal yields, real yield and spread',()=>{
  const bonds=Object.fromEntries(['curve','real','us10y','us2y'].map(id=>[id,coldMarket.series[id]]))
  const cases={
    us2y:['2 年美债','2年美债','2 年期美债','2Y','两年期美债','二年美债','２　年 期 美债','美债2年期','美国2年期名义收益率'],
    us10y:['10 年美债','10年美债','10 年期美债','10Y','十年期美债','美债十年','１０ｙ','10年期名义美债','10Y 美债'],
    real:['10 年实际收益率','十年期实际利率','10Y TIPS','10 年期美债实际收益率'],
    curve:['期限利差','美债期限利差','10Y−2Y','10Y - 2Y 利差','10 年减 2 年美债利差','十年减两年','2Y10Y'],
  }
  for(const [id,terms] of Object.entries(cases)) for(const term of terms){
    const matches=catalogSearch(bonds,term)
    assert.deepEqual(matches.filter(r=>r.kind==='asset').map(r=>r.id),[id],term)
    assert.equal(matches[0].id,id,term)
    assert.deepEqual(filterMarketRows(bonds,term).map(([key])=>key),[id],term)
    assert(localIndicatorMatch({...bonds[id],id},term),term)
  }
  for(const term of ['12年美债','2 年实际收益率','十年期日债','2Y-10Y','20年美债'])
    assert.deepEqual(filterMarketRows(bonds,term),[],term)
  assert.equal(catalogSearch({},'两年期美债').length,0)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {runInNewContext} from 'node:vm'
import {buildSync} from 'esbuild'
import {comparisonState,paired,readRoute,removeAsset,routeHash,throughDate,visibleAssets} from '../ui/state.js'
import {common} from '../lib/research.ts'
import {validDay} from '../ui/freshness.js'
import {stamp} from '../ui/closed.js'
import {isKnownMarketSeries,marketSeriesName,readMarketSeries,rememberMarketSeries,stocks} from '../ui/market.js'
import * as fedViewHelpers from '../ui/market.js'
import {comparisonInputs,comparisonNote} from '../ui/observation.js'
import {backTo,collectionOutcome,dialogOrigin,mayRestore,newsSourceChoices,observeVisitChanges,
  pushVisit,reportReturnOrigin,resolveMeeting,saveVisit,syncVisit,useEntryField,useEntryState,watchRestore} from '../ui/visit.js'
import {evidenceHref,issueRecord} from '../ui/evidence.js'
import snapshot from '../public/store/market.json' with {type:'json'}
import archive from '../public/store/report.json' with {type:'json'}

const market=Object.fromEntries(['btc','nasdaq','gold','usd'].map(k=>[k,{points:[['2026-11-10',42]]}]))
const state=(hash)=>comparisonState(...readRoute(hash),market)
const selected=state('#home?days=7&assets=btc,nasdaq,gold,usd')

test('N01 distinguish repeated anchors by index, keep direction local to the generic graph',()=>{
  const first=routeHash('graph','msci',{...selected,node:2})
  const next=routeHash('graph','msci',{...selected,node:3})
  assert.notEqual(first,next)
  assert.equal(state(first).node,2)
  assert.equal(state(next).node,3)
  const reverse={...selected,node:3,reverse:true}
  assert.deepEqual(state(routeHash('graph','fed',reverse)),reverse)
  for (const [page,id] of [['home',''],['atlas','mstr'],['graph','cpi:nov26'],['replay','nov26']]) {
    const link=routeHash(page,id,reverse)
    assert(!link.includes('node=') && !link.includes('direction='))
    assert.deepEqual(state(link),selected)
  }
  assert.equal(state('#graph/fed?node=1.5&direction=other').node,undefined)
  assert.equal(state('#graph/fed?node=-4').node,undefined)
})

test('N05 a sector snapshot interval survives the CPI toggle without replacing the main range',()=>{
  const sector={...selected,sectorDays:1825,group:'memory',basis:'cpi26',sessions:5}
  const actual=state(routeHash('cross','sectors',sector))
  assert.deepEqual(actual,sector)
  assert.deepEqual(state(routeHash('cross','nasdaq',actual)),selected)
  assert.equal(state('#cross/sectors?days=7&sectorDays=-1').sectorDays,undefined)
  assert.equal(state('#cross/nasdaq?days=7&sectorDays=30').sectorDays,undefined)
})

test('N02/N03/N06/N07 transient visit data and source identity cannot enter shared links',()=>{
  const unshared={notes:'private',shownCase:'us22',newsQuery:'custom',evidenceLink:'ref-3',
    tidalSpot:'match:day',graphAuditSample:'nov26'}
  for (const [page,id] of [['replay','similar'],['replay','us22'],['report','2026-12-16'],['news',''],['graph','cpi'],['atlas','cpi']])
    assert.equal(routeHash(page,id,{...selected,...unshared}),routeHash(page,id,selected))
})

test('N03 restore a moved record by public identity, distinguish removal and filtering',()=>{
  const original={collection:'news',key:'https://release.invalid/a'}
  const other='https://release.invalid/b'
  assert.deepEqual(collectionOutcome(original,'news',[original.key,other],[original.key,other]),{status:'visible',index:0})
  assert.deepEqual(collectionOutcome(original,'news',[other,original.key],[other,original.key]),{status:'visible',index:1})
  assert.deepEqual(collectionOutcome(original,'news',[other],[other,original.key]),{status:'filtered'})
  assert.deepEqual(collectionOutcome(original,'news',[other],[other]),{status:'missing'})
  assert.deepEqual(collectionOutcome(original,'news',[other],[other],true),{status:'pending'})
  assert.equal(collectionOutcome(original,null,[original.key],[original.key]),null)
  assert.equal(collectionOutcome(original,'matches',[original.key],[original.key]),null)
  assert.deepEqual(newsSourceChoices([{source:'BEA'},{source:'BEA'}],'BLS'),['全部来源','BEA','BLS'])
  assert.deepEqual(newsSourceChoices([{source:'BLS'}],'BLS'),['全部来源','BLS'])
})

test('N07 a revision cannot reattach a saved analog by picking the adjacent date',()=>{
  const selected={collection:'matches',key:'match:2026-11-10:2022-12-13'}
  assert.deepEqual(collectionOutcome(selected,'matches',['match:2026-11-10:2022-12-12'],null),{status:'missing'})
  assert.deepEqual(collectionOutcome(selected,'matches',['match:2026-11-10:2022-12-12',selected.key],null),{status:'visible',index:1})
})

test('N01/N03/N04/N05/N06 never take focus or scroll after a pending visit is superseded by the user',()=>{
  const listeners=new Map()
  const body={}, target={}, chooser={}, heading={}
  const root={body,activeElement:body,dialog:false,querySelector(){return this.dialog},
    addEventListener(name,fn){listeners.set(name,fn)},removeEventListener(name,fn){
      assert.equal(listeners.get(name),fn)
      listeners.delete(name)
    }}
  const fire=(type,target)=>listeners.get(type)?.({type,target})
  for (const interaction of ['keydown','pointerdown','wheel','focusin']) {
    const guard=watchRestore(root)
    assert(mayRestore(guard,target,root),'untouched visit restores immediately')
    guard.target=heading
    root.activeElement=heading
    fire('focusin',heading)
    assert(mayRestore(guard,target,root),'can replace its own temporary fallback')
    fire('focusin',body)
    fire(interaction,chooser)
    root.activeElement=body
    assert(!mayRestore(guard,target,root),'no rebound after the user moves or returns focus')
    guard.stop()
    assert.equal(listeners.size,0)
  }
  const guard=watchRestore(root)
  root.dialog=true
  assert(!mayRestore(guard,target,root),'an open modal is never disturbed')
  root.dialog=false
  root.activeElement=chooser
  assert(!mayRestore(guard,target,root),'an already focused control also wins without an event')
  guard.stop()
  assert.equal(listeners.size,0)
})

test('N06 a replay return retains the exact report edition and is never inferred from global search',()=>{
  const original=archive.reports.find(issue=>issue.day==='2026-12-13')
  const pin=issueRecord(original)
  assert.match(pin.hash,/^[0-9a-f]{64}$/)
  const origin=evidenceHref('report',original.day,selected,pin)
  const citation={page:'report',origin}
  assert.equal(reportReturnOrigin(citation),origin)
  for (const from of [undefined,{page:'report'},{page:'news',origin},
    {...citation,trigger:'global-search'},{...citation,origin:'#replay/nov26'},
    {...citation,origin:'https://example.invalid/#report/2026-12-13'}]) assert.equal(reportReturnOrigin(from),null)
})

test('N04 a withdrawn FedWatch meeting preserves its identity and never borrows the next meeting',()=>{
  const original=snapshot.fedwatch
  const selected=original.meetings.at(-1)
  assert(original.meetings.length>1 && selected.meeting!==original.meetings[0].meeting)
  const without={...original,meetings:original.meetings.slice(0,-1)}
  assert.equal(resolveMeeting(original,selected.meeting).record,selected)
  const missing=resolveMeeting(without,selected.meeting)
  assert.equal(missing.id,selected.meeting)
  assert.equal(missing.record,null)
  assert.equal(missing.missing,true)
  assert(!missing.meetings.includes(selected))
  const reordered={...original,meetings:[...original.meetings].reverse()}
  assert.equal(resolveMeeting(reordered,selected.meeting).record,selected)
  assert.equal(resolveMeeting(without,without.meetings[0].meeting).record,without.meetings[0])
  assert.equal(resolveMeeting(without,'').record,without.meetings[0])
  assert.equal(resolveMeeting(null,selected.meeting).missing,true)
})

test('N7 same-address entries keep their own states and close an old modal once',()=>{
  const names=['location','history','document']
  const globals=Object.fromEntries(names.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  const start='https://fixture.invalid/#story/cpi?days=7'
  const stack=[{href:start,state:null}]
  let at=0,step=0,deny=false,blurred=0
  const active={closest:()=>true,blur(){blurred++}}
  Object.assign(globalThis,{
    location:{get hash(){return new URL(stack[at].href).hash},get href(){return stack[at].href}},
    history:{
      get length(){return stack.length},get state(){return stack[at].state},
      replaceState(state,_title,url=stack[at].href){
        if (deny) throw Error('local-file fixture')
        stack[at]={href:new URL(url,stack[at].href).href,state:structuredClone(state)}
      },
      pushState(state,_title,url){
        stack.splice(at+1,Infinity,{href:new URL(url,stack[at].href).href,state:structuredClone(state)})
        at++
      },
      back(){step=-1},
    },
    document:{activeElement:active,querySelector:()=>null},
  })
  const values=[]
  let slot=0
  const React={useState(value){
    const n=slot++
    if (!Object.hasOwn(values,n)) values[n]=value
    return [values[n],next=>{values[n]=next}]
  }}
  const render=()=>{
    slot=0
    return [useEntryField(React,'storyCase',null),useEntryState(React,'atlasQuery','')]
  }
  const traverse=delta=>{at+=delta;return syncVisit('popstate')}
  const notifications=[]
  const forget=observeVisitChanges(id=>notifications.push(id))
  try {
    const a=syncVisit('init')
    const [storyA,filterA]=render()
    storyA[1]({id:'nov26',asset:'gold'})
    filterA[1]('CPI')
    assert.notEqual(a.entry,null)
    assert.equal(syncVisit('replace').entry,a.entry)
    assert.equal(notifications.length,1,'metadata writes do not announce a visit')
    assert.equal(pushVisit({tidalFrom:{page:'story',entry:a.entry}},'#replay/cpi26?days=7'),true)
    syncVisit('push')
    pushVisit(null,start)
    const b=syncVisit('push')
    assert.notEqual(a.entry,b.entry)
    const [storyB,filterB]=render()
    assert.equal(storyB[0],null)
    assert.equal(filterB[0],'')
    storyB[1]({id:'us22',asset:'eth'})
    filterB[1]('黄金')
    const topbarModal=dialogOrigin()
    const left=traverse(-2)
    assert.deepEqual([left.entry,left.hash,left.sameAddress],[a.entry,a.hash,true])
    assert.notEqual(topbarModal.entry,left.entry)
    assert.deepEqual(render().map(([value])=>value),[{id:'nov26',asset:'gold'},'CPI'])
    filterB[1]('obsolete widget should not write here')
    assert.equal(render()[1][0],'CPI')
    assert.equal(blurred,1)
    const count=notifications.length
    syncVisit('hashchange')
    assert.equal(notifications.length,count,'popstate and hashchange announce one visit')
    assert.equal(traverse(2).entry,b.entry)
    assert.deepEqual(render().map(([value])=>value),[{id:'us22',asset:'eth'},'黄金'])

    deny=true
    render()[1][1]('read-only tab')
    assert.equal(render()[1][0],'read-only tab')
    deny=false
    assert.equal(traverse(-2).entry,a.entry)
    assert.equal(render()[1][0],'CPI')
    assert.equal(traverse(2).entry,b.entry)
    assert.equal(render()[1][0],'read-only tab','failed write fallback never leaks to another entry')

    pushVisit({tidalFrom:{page:'story',entry:b.entry}},'#replay/cpi26?days=7')
    const child=syncVisit('push')
    assert(backTo('story'))
    assert.equal(step,-1)
    const raced=dialogOrigin()
    assert.equal(raced.entry,child.entry)
    assert.equal(traverse(step).entry,b.entry)
    assert.equal(raced.entry,b.entry,'shortcut between an explicit Back click and popstate belongs to the destination')
    assert.notEqual(traverse(1).entry,raced.entry,'the same modal dismisses on a later history move')
    assert.equal(saveVisit({other:'kept'}),true)
    assert.equal(history.state.other,'kept')
  } finally {
    forget()
    for (const key of names) {
      if (globals[key]) Object.defineProperty(globalThis,key,globals[key])
      else delete globalThis[key]
    }
  }
})


const archivedPath=process.env.TIDAL_NAV_STORE
const published=archivedPath ? JSON.parse(readFileSync(join(archivedPath,'market.json'))) : null

function checkCatalog(market) {
  for (const id of Object.keys(market.series)) {
    assert(isKnownMarketSeries(id),id+' must be registered independent of snapshot data')
    assert(marketSeriesName(id),id+' must have an identity label but not an inferred reading')
  }
  for(const id of Object.keys(stocks)) assert(isKnownMarketSeries(id))
}

test('C01/C03/Q07 current market inventory provides stable identities without catalog-only metrics',()=>{
  checkCatalog(snapshot)
  for (const id of ['constructor','prototype','__proto__','toString','pmi','ZZZNOASSET']) assert(!isKnownMarketSeries(id))
  assert.equal(marketSeriesName('pmi'),'')
  for (const [id,name] of Object.entries({
    pce:'个人消费支出价格指数（季调）',corepce:'核心个人消费支出价格指数（季调）',
    gdp:'实际 GDP（季调年率）',etfTftc:'美国现货 BTC ETF 净流量（TFTC 对照）'
  })) {
    assert(isKnownMarketSeries(id),id)
    assert.equal(marketSeriesName(id),name)
    assert(!Object.hasOwn(readMarketSeries({series:{}}),id))
  }
  assert.equal(marketSeriesName('cpi'),'CPI 同比')
  assert.match(marketSeriesName('gold'),/黄金/)
  assert.equal(marketSeriesName('sndk'),'SNDK')
})

test('C01/C03/Q07 separately archived published market is entirely registered',
  {skip:!archivedPath && 'pass TIDAL_NAV_STORE with a public archived market'},()=>{
  assert(published.series.sndk?.points.length && published.series.mu?.points.length && published.series.soxx?.points.length)
  checkCatalog(published)
  console.log('stable identity catalog verified: embedded '+Object.keys(snapshot.series).length+
    ', archived '+Object.keys(published.series).length+' published series')
})

test('C01/C03/Q07 no-lock selections survive valid batches omitting or emptying a leg',()=>{
  const home='#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
  for (const batch of [snapshot,...(published ? [published] : [])]) {
    const normal=readMarketSeries(batch)
    const clock=Date.parse(batch.asOf)+1000
    const examples=['gold','cpi','ibitFlow']
    const parse=(url,m)=>comparisonState(...readRoute(url),m)
    const chart=(m,state,keys=visibleAssets(state))=>{
      const filtered=comparisonInputs(m,state.assets,clock,state.through)
      const result=common(keys.map(k=>filtered.series[k]),state.days)
      return {...filtered,...result}
    }
    const available=chart(normal,parse(home,normal))
    assert(available.dates.length>=2,'fixture can establish the original four-leg graph')
    for (const shape of ['absent','empty']) {
      const partial={...normal}
      for (const key of examples) {
        if (shape==='empty') partial[key]={...normal[key],points:[]}
        else delete partial[key]
      }
      const shown=parse(home,partial)
      const expected=parse(home,normal)
      assert.deepEqual(shown,expected)
      const waiting=chart(partial,shown)
      assert.deepEqual(waiting.dates,[])
      assert.deepEqual(waiting.values,[])
      assert.equal(waiting.records.gold.missing,true)
      assert.equal(waiting.records.gold.usable,false)
      assert.match(comparisonNote(waiting.records,shown.assets,waiting.dates),/(黄金|GC) (快照暂缺|缺测)/)
      assert(!Object.hasOwn(partial,'gold') || !partial.gold.points.length)
      assert.equal(paired(waiting.series,['btc','gold'],shown).count,0)
      assert.deepEqual(chart(normal,shown).dates,available.dates)

      const hidden=home+'&hidden=gold'
      assert.deepEqual(parse(hidden,partial),parse(hidden,normal))
      const viaIndustry=routeHash('cross','sectors',parse(hidden,partial))
      const viaNews=routeHash('news','',parse(viaIndustry,partial))
      const back=routeHash('home','',parse(viaNews,partial))
      assert.equal(back,hidden)
      assert.deepEqual(chart(partial,parse(hidden,partial)).dates,chart(normal,parse(hidden,normal)).dates)
      const mixed=home+'%2Ccpi%2CibitFlow'
      const mixedChoice=parse(mixed,partial)
      assert.deepEqual(mixedChoice.assets,['btc','nasdaq','gold','usd','cpi','ibitFlow'])
      const noFill=chart(partial,mixedChoice)
      assert(noFill.records.cpi.missing && noFill.records.ibitFlow.missing)
      assert.match(comparisonNote(noFill.records,mixedChoice.assets,[]),/CPI 同比 .*IBIT 净流量/)
      assert.equal(noFill.dates.length,0)

      const goldOnly=parse('#cross/gold?days=7&assets=gold',partial)
      assert.deepEqual(goldOnly.assets,['gold'])
      assert.deepEqual(goldOnly.hidden,[])
      assert.deepEqual(chart(partial,goldOnly).values,[])
      assert.equal(paired(throughDate(partial,['gold'],'2026-12-10'),['gold'],goldOnly).count,0)
      assert(chart(normal,goldOnly).dates.length>=2,'restored sole leg stays the original asset')
      assert.deepEqual(parse('#cross/gold?assets=ZZZNOASSET,gold,constructor&hidden=gold',partial).assets,['gold'])
      assert.deepEqual(parse(home+'&hidden=btc,nasdaq,gold,usd',partial).hidden,[])
      const almostHidden=parse(home+'&hidden=btc,nasdaq,usd',partial)
      assert.deepEqual(visibleAssets(almostHidden),['gold'])
      assert.equal(chart(partial,almostHidden).dates.length,0,'missing sole visible leg is not replaced')
      assert.deepEqual(removeAsset(almostHidden,'gold'),{assets:['btc','nasdaq','usd'],hidden:['nasdaq','usd']})
    }
  }
})

test('C01/C03/Q07 legitimate new published observations may establish an ID, raw keys cannot',()=>{
  const candidate={...snapshot.series.cpi,name:'新实刊统计',points:[['2026-12-09',100]]}
  const m=Object.assign(Object.create({unexpected:candidate}),{
    freshSeries:candidate, unsupported:{name:'only a name',points:[['2026-12-09',100]]},
    prototype:candidate,constructor:candidate,toString:candidate})
  Object.defineProperty(m,'__proto__',{value:candidate,enumerable:true})
  const known=new Set()
  rememberMarketSeries(known,m)
  assert.deepEqual([...known],['freshSeries'])
  const query='assets=gold,freshSeries,unsupported,constructor,prototype,__proto__,toString,unexpected&hidden=freshSeries'
  for (const series of [m,{}]) {
    const selection=comparisonState('cross','',query,series,known)
    assert.deepEqual(selection.assets,['gold','freshSeries'])
    assert.deepEqual(selection.hidden,['freshSeries'])
  }
  assert(!isKnownMarketSeries('constructor',m,new Set(['constructor'])))
})

test('N/Q07 evidence focus retries the same untouched return on actual data recovery only once',()=>{
  // Run the actual non-JSX hook without a Chromium dependency. Keep the
  // browser test for real history traversal, DOM/scroll and input behavior.
  const module=readFileSync(new URL('../ui/evidenceView.jsx',import.meta.url),'utf8')
  const home=readFileSync(new URL('../ui/home.jsx',import.meta.url),'utf8')
  assert.match(home,/useReturnFocus\(React,!loading,m,calendar\)/)
  const source=module.slice(module.indexOf('let pendingReturn'),module.indexOf('export function createEvidence'))
    .replace('export function','function')
  const hook=new Function('location','history','document','visitIdentity','useRestoreGuard','focusTrigger',
    source+';return {useReturnFocus,stage:(link)=>{pendingReturn=link}}')
  function setup() {
    const location={hash:'#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'}
    const history={state:{evidenceLink:'brief-nasdaq',evidenceTop:150}}
    const body={}
    const test={body,active:body,current:null,entry:'home:a',focus:[],deps:null,guard:null,key:null}
    const document={body,get activeElement(){return test.active},
      getElementById:id=>id===test.current?.id ? test.current : null}
    const React={useLayoutEffect(effect,deps) {
      if(!test.deps || deps.some((v,i)=>!Object.is(v,test.deps[i]))) {test.deps=deps;effect()}
    }}
    const guard=(_,key)=>{
      if(key!==test.key) {test.key=key;test.guard={interacted:false}}
      return {current:test.guard}
    }
    const api=hook(location,history,document,()=>test.entry,guard,(target,top,state)=>{
      if (state.interacted || test.modal) return false
      test.active=target
      test.focus.push({id:target.id,top,visit:test.entry})
      return true
    })
    const paint=(ready=true)=>api.useReturnFocus(React,ready,{},[])
    return {location,history,test,stage:api.stage,paint}
  }
  const target=(evidenceId,link=true)=>({link,isConnected:true,evidenceId,
    get id(){return this.link ? evidenceId : 'unavailable-'+evidenceId},
    getAttribute(a){
      return this.link && a==='data-evidence' ? '' :
        !this.link && a==='data-evidence-fallback' ? this.evidenceId : null
    },
    hasAttribute(a){return this.getAttribute(a)!==null}})
  const returning=setup()
  returning.paint()
  assert.deepEqual(returning.test.focus,[])
  returning.test.current=target('brief-nasdaq')
  returning.paint()
  returning.paint()
  assert.deepEqual(returning.test.focus,[{id:'brief-nasdaq',top:150,visit:'home:a'}])
  returning.test.entry='home:b'
  returning.paint()
  assert.equal(returning.test.focus.length,2,'another real entry gets its own one recovery')

  const used=setup()
  used.paint()
  used.test.guard.interacted=true
  used.test.current=target('brief-nasdaq')
  used.paint()
  assert.deepEqual(used.test.focus,[],'interacted guard takes precedence for later batches')

  const direct=setup()
  direct.history.state={}
  direct.stage({hash:direct.location.hash,id:'brief-nasdaq',source:'asset:a'})
  direct.paint(false)
  direct.test.entry='home:b'
  direct.test.current=target('brief-nasdaq')
  direct.paint()
  assert.deepEqual(direct.test.focus,[],'an explicit link staged for home:a cannot hijack an equal URL visit')
  direct.test.entry='home:a'
  direct.paint()
  direct.paint()
  assert.deepEqual(direct.test.focus,[{id:'brief-nasdaq',top:undefined,visit:'home:a'}])

  const fast=setup()
  const old=fast.test.current=target('brief-nasdaq')
  fast.paint() // Back has focused the earlier good quote before B commits.
  old.isConnected=false
  fast.test.current=null
  fast.test.active=fast.test.body
  fast.paint()
  const recovered=fast.test.current=target(old.id)
  fast.paint()
  fast.paint()
  assert.equal(fast.test.active,recovered,'fast Back then detached anchor can regain only its own focus')
  assert.equal(fast.test.focus.length,2,'a replaced anchor is recovered once, not once per revision')

  const same=setup()
  const card=same.test.current=target('brief-nasdaq')
  same.paint()
  card.link=false
  same.paint()
  card.link=true
  same.paint()
  same.paint()
  assert.equal(same.test.active,card)
  assert.equal(same.test.focus.length,1,'usual same-card updates do not refocus or reposition')

  const fallback=setup()
  const missing=fallback.test.current=target('brief-nasdaq',false)
  fallback.paint()
  assert.equal(fallback.test.active,missing,'Back while missing reads the non-link card in the same location')
  assert.equal(missing.id,'unavailable-brief-nasdaq','no valid evidence ID exists while missing')
  assert.equal(missing.getAttribute('data-evidence-fallback'),'brief-nasdaq')
  missing.link=true
  fallback.test.active=fallback.test.body // Browser may have dropped focus on a state change.
  fallback.test.modal=true
  fallback.paint()
  assert.equal(fallback.test.active,fallback.test.body,'an open modal blocks late restoration')
  fallback.test.modal=false
  fallback.paint()
  fallback.paint()
  assert.equal(fallback.test.active,missing)
  assert.equal(fallback.test.focus.length,2)
  const mismatched=setup()
  mismatched.test.current=target('brief-nasdaq',false)
  mismatched.test.current.evidenceId='brief-real'
  mismatched.paint()
  assert.deepEqual(mismatched.test.focus,[],'a fallback for another reference cannot take focus')
  assert.match(home,/id=\{record \? evidenceId : 'unavailable-'\+evidenceId\}/)
  assert.match(home,/tabIndex=\{record \? 0 : -1\}/)
  assert.match(home,/href=\{record \? evidenceHref/)
})


test('N13: a withdrawn home pin allows returning to its location, not to another metric or invalid evidence',()=>{
  const module=readFileSync(new URL('../ui/evidenceView.jsx',import.meta.url),'utf8')
  const source=module.slice(module.indexOf('function homeEvidenceReturnId'),module.indexOf('// Explicit return links'))
  const anchor=new Function('validDay','stamp',source+';return homeEvidenceReturnId')(validDay,stamp)
  const pin='days=7&observed=2026-12-15&snapshot=2026-12-16T02%3A56%3A02Z&hash='+'a'.repeat(64)
  for(const key of ['nasdaq','vix','real','etf'])
    assert.equal(anchor(key,new URLSearchParams(pin)),'brief-'+key)
  for(const key of ['cpi','unknown','__proto__','constructor'])
    assert.equal(anchor(key,new URLSearchParams(pin)),undefined)
  for(const value of ['',pin+'&hash='+'a'.repeat(64),pin+'&HASH='+'a'.repeat(64),
    pin+'&metric=nasdaq',pin+'&issued=2026-12-15T03:44:00Z',
    pin.replace('2026-12-15','2026-12-18'),pin.replace('snapshot=2026','snapshot=xyz')])
    assert.equal(anchor('nasdaq',new URLSearchParams(value)),undefined)
  const refused=module.slice(module.indexOf('if (!matchesRecord(query,record))'),module.indexOf('const status=freshness(key,item,now)'))
  assert.match(refused,/returnId=\{homeEvidenceReturnId\(key,params\)\}/)
  assert.doesNotMatch(refused,/Provider|reading\(/)
})

// Exercise the shipped handwritten Fed wrapper and its actual file-backed
// HistoryChart, conserving the Chart probe and every useful old assertion.
let fedHistoryFactory
function createFedHistory(React,Chart) {
  if (!fedHistoryFactory) {
    const {outputFiles:[compiled]}=buildSync({
      entryPoints:[fileURLToPath(new URL('../ui/historyChart.jsx',import.meta.url))],
      write:false,bundle:true,format:'iife',globalName:'FedHistoryProbe',target:'es2022',
    })
    fedHistoryFactory=runInNewContext(compiled.text+';FedHistoryProbe.createHistoryChart')
  }
  return fedHistoryFactory(React,Chart).HistoryChart
}
function fedPage(initial=null) {
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const source=html.match(/\bfunction _R\([\s\S]*?(?=function iy\()/)?.[0]
  assert(source?.includes('美元流动性指标'),'actual Fed adapter')
  const Chart=Symbol('Chart'), LegacyZ9=Symbol('Legacy Z9 must not render Fed history'), Source=Symbol('Source')
  const Fragment=Symbol('Fragment')
  const jsx=(type,props)=>{
    assert.notEqual(type,LegacyZ9,'Fed charts must use the real HistoryChart adapter')
    return {type,props}
  }
  const React={Fragment,createElement:(type,props,...children)=>jsx(type,{...props,children})}
  const HistoryChart=createFedHistory(React,Chart)
  const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node?.props?[node,...nodes(node.props.children)]:[node]
  const text=node=>nodes(node).filter(x=>typeof x==='string'||typeof x==='number').join('')
  let saved=initial, writes=0
  const views={useValue:(key,fallback)=>[saved ?? fallback,id=>{assert.equal(key,'liquidity');saved=id;writes++}],
    fedLiquidityState:fedViewHelpers.fedLiquidityState,fedRatePoints:fedViewHelpers.fedRatePoints,HistoryChart}
  const Fed=new Function('O','views','E6','K2','U2','Z9','h3','ry','bR',
    source+'\nreturn _R;')({Fragment,jsx,jsxs:jsx},views,Symbol('Rate icon'),
      v=>Number.isFinite(v)?v.toFixed(2):'—',s=>s?.points.at(-1)?.[1]??NaN,LegacyZ9,Source,Symbol('FedWatch'),[])
  return {
    writes:()=>writes,
    draw(batch) {
      const m=readMarketSeries(batch), ui=nodes(Fed({m,watch:batch.fedwatch,go(){}}))
      const kind=(type,check)=>ui.find(x=>x?.type===type && check(x.props))
      const picker=kind('select',p=>p['aria-label']==='美元流动性指标')
      const note=kind('p',p=>p.className==='liquidityNote')
      const range=kind('strong',p=>p.className==='big')
      const effr=ui.find(x=>x?.type==='p'&&text(x).startsWith('有效利率 EFFR'))
      const history=(h)=>{
        const hosted=kind(HistoryChart,p=>p.h===h)
        if (!hosted) return {}
        const shape=hosted.props, representation=HistoryChart(shape)
        const plot=nodes(representation).find(x=>x?.type===Chart)?.props
        assert.equal(!!plot,shape.points.length>1,'never draw a fictitious continuous plot for zero or one observation')
        if (plot) {
          assert.equal(plot.h,h)
          assert.equal(plot.unit,shape.unit)
          assert.deepEqual(Array.from(plot.dates),shape.points.map(([date])=>date))
          assert.deepEqual(Array.from(plot.values[0]),shape.points.map(([,value])=>value))
        }
        return {view:shape,plot,caption:text(representation)}
      }
      const liquidity=history(200),rates=history(160)
      return {
        id:picker.props.value,
        options:nodes(picker).filter(x=>x?.type==='option').map(x=>[x.props.value,text(x)]),
        change:id=>picker.props.onChange({target:{value:id}}),
        chart:liquidity.plot, upper:rates.plot,
        liquidityHistory:liquidity.view, rateHistory:rates.view,
        rateCaption:rates.caption,
        source:kind(Source,p=>p.id!=='fed')?.props.id,
        rateSource:kind(Source,p=>p.id==='fed')?.props.id,
        notice:text(note), noticeRole:note?.props.role, bounds:text(range), effr:text(effr),
      }
    },
  }
}

function fedBatches() {
  const warm=process.env.TIDAL_NAV_STORE
  return [snapshot,...(warm?[JSON.parse(readFileSync(join(warm,'market.json'),'utf8'))]:[])]
}

function editFed(batch,changes) {
  const series={...batch.series}
  for(const [key,change] of Object.entries(changes)) {
    if (change===null) delete series[key]
    else series[key]={...series[key],...change}
  }
  return {...batch,series}
}

test('C07 Fed accepted batches preserve the selected identity, units, formula and actual recovery',()=>{
  const ids=['liquidity','walcl','rrp','tga','m2','globalm2']
  for(const batch of fedBatches()){
    const page=fedPage()
    assert.equal(page.draw(batch).id,'liquidity')
    for(const id of ids){
      page.draw(batch).change(id)
      const ready=page.draw(batch), meta=batch.series[id]
      assert.equal(ready.id,id)
      assert.equal(ready.chart.labels[0],meta.name)
      assert.equal(ready.liquidityHistory.period,90)
      assert.equal(ready.liquidityHistory.unit,meta.unit)
      assert.equal(ready.source,id)
      for(const token of [meta.name,meta.unit,meta.frequency]) assert(ready.notice.includes(token))
      assert.equal(ready.notice.includes('净流动性代理 ='),id==='liquidity')
    }
    const expected=ids.at(-1), before=page.writes()
    const missed=editFed(batch,{globalm2:null})
    const empty=editFed(batch,{globalm2:{points:[]}})
    const both=editFed(batch,{globalm2:null,liquidity:null})
    const all=editFed(batch,Object.fromEntries(ids.map(id=>[id,null])))
    for(const unavailable of [missed,empty,both,all]){
      const row=page.draw(unavailable)
      assert.equal(row.id,expected,'do not silently substitute the selected series')
      assert.deepEqual(row.options.map(([id])=>id),ids)
      assert.match(row.options.at(-1)[1],/全球 M2 估算.*缺测/)
      assert.equal(row.noticeRole,'status')
      assert.match(row.notice,/全球 M2 估算.*本批缺测.*保留/)
      assert(!row.notice.includes('净流动性代理 ='))
      assert.equal(row.chart,undefined)
      assert.equal(row.source,undefined)
      assert.equal(row.liquidityHistory.seriesId,expected,'reader slot stays on the selected identity while unavailable')
      assert.equal(row.liquidityHistory.showEmpty,false)
      assert.deepEqual(Array.from(row.liquidityHistory.points),[])
      assert.equal(row.liquidityHistory.unit,undefined)
    }
    assert(!page.draw(missed).notice.includes(batch.series.globalm2.unit),'missing row has no declared unit')
    assert.match(page.draw(empty).notice,/快照标注单位：十亿美元/)
    for(const change of [{unit:''},{unit:' 十亿美元'},{source:'\u00a0'},{frequency:''}]) {
      const bad=page.draw(editFed(batch,{globalm2:change}))
      assert.equal(bad.id,expected)
      assert.equal(bad.chart,undefined)
      assert.equal(bad.source,undefined)
      assert.equal(bad.liquidityHistory.seriesId,expected)
      assert.deepEqual(Array.from(bad.liquidityHistory.points),[],'metadata failures may not leak into the stable readout')
      assert.match(bad.notice,/口径待核实/)
      assert(!bad.notice.includes('净流动性代理 ='))
    }
    assert.equal(page.draw(batch).source,expected)
    assert.equal(page.writes(),before,'incoming publications never overwrite the stored selection')
    page.draw(missed).change('m2')
    assert.equal(page.draw(batch).source,'m2','a reader change wins over recovery')
    const unborn=fedPage().draw(both)
    assert.equal(unborn.id,'liquidity')
    assert.match(unborn.notice,/默认指标本批缺测/)
    assert.equal(unborn.chart,undefined)
    assert.equal(fedPage('__proto__').draw(batch).id,'liquidity')
  }
})

test('C07 Fed accepted absent rates do not invent percentages or combine observation dates',()=>{
  for(const batch of fedBatches()){
    const page=fedPage(), original=page.draw(batch)
    const high=batch.series.fed.points.at(-1), low=batch.series.fedlow.points.at(-1)
    assert.equal(high[0],low[0])
    assert.equal(original.bounds,low[1].toFixed(2)+'% – '+high[1].toFixed(2)+'%')
    assert.equal(original.upper.dates.at(-1),high[0])
    assert.equal(original.rateHistory.period,680)
    assert.equal(original.rateHistory.unit,'%')
    assert(original.effr.includes('观测日 '+batch.series.effr.points.at(-1)[0]))
    const olderEffr='2026-11-30', actualEffr=batch.series.effr.points.at(-1)[1]
    const asynchronous=page.draw(editFed(batch,{effr:{points:[[olderEffr,actualEffr]]}}))
    assert.equal(asynchronous.bounds,original.bounds)
    assert.equal(asynchronous.upper.dates.at(-1),high[0])
    assert(asynchronous.effr.includes(actualEffr.toFixed(2)+'% · 观测日 '+olderEffr))
    assert(!asynchronous.effr.includes(high[0]),'EFFR cannot borrow the target upper observation date')
    for(const patch of [{fed:null,fedlow:null,effr:null},{fed:{points:[]},effr:{points:[]}},
      {fed:{unit:'bps'},effr:{unit:'bp'}}]){
      const incomplete=page.draw(editFed(batch,patch))
      assert.match(incomplete.bounds,/目标区间缺测/)
      assert.match(incomplete.effr,/缺测/)
      assert.doesNotMatch(incomplete.bounds+incomplete.effr,/%/)
      assert.equal(incomplete.upper,undefined)
      assert.equal(incomplete.rateSource,undefined)
      assert.equal(incomplete.rateHistory.seriesId,'fed')
      assert.equal(incomplete.rateHistory.showEmpty,false)
      assert.deepEqual(Array.from(incomplete.rateHistory.points),[])
    }
    for(const points of [[['2001-01-01',low[1]]],[[high[0],high[1]+1]]]) {
      const split=page.draw(editFed(batch,{fedlow:{points}}))
      assert.match(split.bounds,/不可比/)
      assert.doesNotMatch(split.bounds,/%/)
      assert.equal(split.upper.dates.at(-1),high[0],'verified upper chart remains available separately')
    }
    const oneUpper=page.draw(editFed(batch,{fed:{points:[high]}}))
    assert.equal(oneUpper.upper,undefined)
    assert.equal(oneUpper.rateSource,'fed','a single valid upper reading still identifies its source')
    assert.match(oneUpper.rateCaption,/仅有一次观测/)
    assert(oneUpper.rateCaption.includes(high[0]))
    const missingDay=page.draw(editFed(batch,{effr:{points:[[undefined,actualEffr]]}}))
    assert.match(missingDay.effr,/缺测$/)
    assert.doesNotMatch(missingDay.effr,/%|观测日/)
    const realZero=page.draw(editFed(batch,{effr:{points:[[high[0],0]]}}))
    assert.match(realZero.effr,/0\.00%/,'an actual observed zero is still a reading')
  }
})

async function calendarVisitHarness() {
  const [{build},{fileURLToPath}]=await Promise.all([import('esbuild'),import('node:url')])
  const dir=fileURLToPath(new URL('../',import.meta.url))
  const payload=await build({stdin:{resolveDir:dir,contents:
    "export {createCalendar} from './ui/calendar.jsx'; export * from './ui/visit.js'"},
    format:'esm',bundle:true,write:false,target:'es2022'})
  return import('data:text/javascript;base64,'+Buffer.from(payload.outputFiles[0].text).toString('base64'))
}

function testCalendarVisit(api,event,run) {
  const original=Object.fromEntries(['document','location','history'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  const state={spotted:[],scrolled:[],listeners:new Map(),modal:false}
  const body={}, defaultHash='#calendar/'+event.id+'?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
  const location={hash:defaultHash,href:'https://example.invalid/'+defaultHash}
  const history={state:{tidalEntry:'B'},replaceState(next){this.state=next}}
  const doc={
    body,activeElement:body,
    querySelector(selector){return selector==='header.top h1'?heading:selector==='dialog[open]'&&state.modal?{}:null},
    addEventListener(type,handler){const handlers=state.listeners.get(type)||new Set();handlers.add(handler);state.listeners.set(type,handlers)},
    removeEventListener(type,handler){state.listeners.get(type)?.delete(handler)},
  }
  function dispatch(type,target=doc.activeElement,extra={}) {
    for(const handler of [...(state.listeners.get(type)||[])]) handler({type,target,...extra})
  }
  function element(name) {
    const el={name,focus(){doc.activeElement=el;state.spotted.push(name);dispatch('focusin',el)},
      scrollIntoView(){state.scrolled.push(name)}}
    return el
  }
  const heading=element('automatic heading'), chooser=element('重要程度'), selected=element('scheduled event')
  const hooks=[], effects=[]
  let offset=0, activeRef=null, tree
  const React={
    Fragment:Symbol('fragment'),createElement:(type,props,...children)=>({type,props:{...props,children}}),
    useRef(initial){const i=offset++;return hooks[i]??={current:initial}},
    useState(initial){
      const i=offset++,slot=hooks[i]??={value:typeof initial==='function'?initial():initial}
      return [slot.value,next=>{slot.value=typeof next==='function'?next(slot.value):next}]
    },
    useLayoutEffect(effect,deps){
      const index=offset++, old=hooks[index]
      if(old && old.deps.length===deps.length && deps.every((d,i)=>Object.is(d,old.deps[i])))return
      effects.push(()=>{old?.clean?.();hooks[index]={deps,clean:effect()}})
    },
  }
  const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x?.props?[x,...flatten(x.props.children)]:[x]
  const Wrap=api.createCalendar({React,events:[],replay:{},Countdown:()=>null,CalendarIcon:()=>null})
  function paint(events,focus=event.id,compact=false){
    offset=0
    if(activeRef)activeRef.current=null
    const props={now:Date.parse('2026-12-16T02:56:02Z'),go(){},calendar:events,focus,compact}
    const node=Wrap(props).props.children.at(-1)
    tree=flatten(node.type(node.props))
    activeRef=tree.find(x=>x?.type==='button'&&x.props.ref&&x.props.className==='wide')?.props.ref
    if(activeRef)activeRef.current=selected
    for(const effect of effects.splice(0))effect()
  }
  for(const [key,value] of Object.entries({document:doc,location,history}))
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  try {
    run({doc,state,chooser,selected,heading,paint,dispatch,
      routeHeading(){
        const stub={target:null,interacted:false}
        if(api.focusRouteHeading)api.focusRouteHeading(heading,stub)
        else {stub.target=heading;heading.focus({preventScroll:true})}
      },
      visit(id,view,hash=defaultHash){
        doc.activeElement=body
        location.hash=hash
        history.state={tidalEntry:id,calendarView:view}
      },
      changeHash(hash){location.hash=hash},
      filteredReset(){
        const btn=tree.find(x=>x?.type==='button'&&flatten(x).includes('恢复并定位'))
        assert(btn,'the actual filter relaxation button exists')
        btn.props.onClick({currentTarget:chooser})
      },
    })
  } finally {
    hooks.forEach(x=>x?.clean?.())
    for(const [key,desc] of Object.entries(original)){
      if(desc)Object.defineProperty(globalThis,key,desc)
      else delete globalThis[key]
    }
  }
}

// Exact dynamic record retained from the audited 68-series calendar snapshot
// (calendar SHA256 64455533f99fc79546e7707cc9608c7b114ea2edaa84d60d9646fa04d2c0b7e8).
// Future collector updates must not silently change these historical tests.
const calendarTarget=Object.freeze({"id":"auto-pce-2026-12-23","iso":"2026-12-23T13:30Z","topic":"pce","title":"美国 2026 年 11 月个人收入与 PCE","score":5,"before":"分开看核心 PCE 月率与实际支出，判断需求和物价是否同步降温。","source":"BEA","url":"https://www.bea.gov/news/schedule"})

test('N calendar late BEA event never takes over an already used same-address visit',async()=>{
  assert.equal(calendarTarget.score,5)
  const api=await calendarVisitHarness()
  for(const action of ['Tab','Enter','pointerdown','touchstart','wheel','input','change','choose','manual H1','manual H1 after fallback']){
    testCalendarVisit(api,calendarTarget,v=>{
      v.paint([calendarTarget]) // B: same address, different actual visit
      v.visit('A')
      v.paint([]) // A: the exact auto event is temporarily missing
      if(action==='manual H1')v.heading.focus()
      else {
        v.routeHeading()
        if(action==='Tab'||action==='Enter')v.dispatch('keydown',v.heading,{key:action})
        else if(action==='choose')v.chooser.focus()
        else if(action==='manual H1 after fallback')v.heading.focus()
        else v.dispatch(action)
        if(action==='Tab')v.chooser.focus()
      }
      const focus=v.doc.activeElement, movements=v.state.scrolled.length
      v.paint([calendarTarget])
      assert.equal(v.doc.activeElement,focus,action)
      assert.equal(v.state.scrolled.length,movements,'no late scroll after '+action)
    })
  }
})

test('N calendar late BEA event restores one untouched visit and a new explicit filter intent only',async()=>{
  const api=await calendarVisitHarness()
  testCalendarVisit(api,calendarTarget,v=>{
    v.paint([calendarTarget])
    v.visit('A')
    v.paint([])
    v.routeHeading()
    const moves=v.state.scrolled.length
    v.paint([calendarTarget])
    assert.equal(v.doc.activeElement,v.selected,'only the router-generated heading is neutral')
    assert.equal(v.state.scrolled.length,moves+1)
    v.paint([calendarTarget])
    assert.equal(v.state.scrolled.length,moves+1,'not on ordinary subsequent renders')

    v.visit('C',{focus:calendarTarget.id,future:false})
    v.paint([calendarTarget])
    v.chooser.focus()
    v.dispatch('keydown',v.chooser,{key:'Enter'})
    v.filteredReset()
    v.paint([calendarTarget])
    assert.equal(v.doc.activeElement,v.selected,'real restore-and-locate action grants fresh intent')

    v.visit('D')
    v.paint([])
    v.changeHash('#calendar/'+calendarTarget.id+'?days=30')
    v.paint([calendarTarget])
    assert.equal(v.doc.activeElement,v.doc.body,'a changed canonical address cannot consume a prior pending claim')
    v.visit('E')
    v.paint([])
    v.visit('F')
    v.paint([calendarTarget],'')
    assert.equal(v.doc.activeElement,v.doc.body,'leaving the addressed event cancels its pending claim')
    v.visit('G')
    v.paint([])
    v.routeHeading()
    v.state.modal=true
    v.paint([calendarTarget])
    assert.equal(v.doc.activeElement,v.heading,'a late record must not steal focus behind a dialog')
  })
})

// Exercise the actual route hook and visit helper together. The browser model
// delivers the public events synchronously and again after the setter returns.
const routeModelSuffix='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const routeModelOrigin='#story/cpi'+routeModelSuffix
const routeModelCalendar='#calendar/auto-pce-2026-12-23'+routeModelSuffix
const routeModelGraph='#graph/cpi%3Anov26'+routeModelSuffix
const routeModelPrimary={tidalEntry:'original-story',storyCase:{id:'nov26',asset:'gold'},opaque:'preserve'}
let routeModelCode, routeModelRun=0
async function withNativeRoute(options,run) {
  routeModelCode??=(async()=>{
    const [{build},{fileURLToPath}]=await Promise.all([import('esbuild'),import('node:url')])
    const data=await build({stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),
      contents:"export {createRouter} from './ui/state.js'; export * from './ui/visit.js'"},
      format:'esm',bundle:true,write:false,target:'es2022'})
    return 'data:text/javascript;base64,'+Buffer.from(data.outputFiles[0].text).toString('base64')
  })()
  const api=await import(await routeModelCode+'#'+(++routeModelRun))
  const names=['document','history','location','window']
  const originals=names.map(name=>Object.getOwnPropertyDescriptor(globalThis,name))
  const base=options.file?'file:///offline/tidal/index.html':'https://example.invalid/tidal-macro/'
  const rows=[{url:base+routeModelOrigin,state:structuredClone(routeModelPrimary)}]
  const events=new Map(), operations=[], notices=[], hooks=[], effects=[]
  const body={}, control={dataset:{return:'actual-story-control'},getBoundingClientRect:()=>({top:300})}
  let at=0, setter=false, showControl=false, slot=0
  const row=()=>rows[at]
  const emit=type=>{for(const handler of events.get(type)||[])handler({type})}
  function add(url,state) {
    rows.splice(at+1,Infinity,{url,state:structuredClone(state)})
    at++
  }
  const location={
    get href(){return row().url},
    get hash(){return new URL(row().url).hash},
    set hash(value){
      if(options.cancel)return
      const url=new URL(row().url)
      url.hash=value
      if(url.href===row().url)return
      operations.push(['fragment',value])
      add(url.href,null)
      setter=true
      try {if(options.synchronous!==false){emit('popstate');emit('hashchange')}}
      finally {setter=false}
    },
  }
  const history={
    get state(){return row().state},
    get length(){return rows.length},
    pushState(next,_title,path){
      operations.push(['push',path,setter])
      if(options.readOnly)throw new Error('simulated read-only document')
      add(new URL(path,location.href).href,next)
    },
    replaceState(next,_title,path=location.href){
      operations.push(['replace',path,setter])
      if(options.readOnly)throw new Error('simulated read-only document')
      rows[at]={url:new URL(path,location.href).href,state:structuredClone(next)}
    },
  }
  const document={body,activeElement:body,readyState:options.ready||'complete',querySelector:()=>null,
    querySelectorAll:selector=>selector==='.viewport [data-return]'&&showControl?[control]:[],
    addEventListener(){},removeEventListener(){}}
  const window={scrollTo(){},addEventListener(type,handler){
    if(!events.has(type))events.set(type,new Set())
    events.get(type).add(handler)
  },removeEventListener(type,handler){events.get(type)?.delete(handler)}}
  const React={
    useRef(value){return hooks[slot++]??={current:value}},
    useState(initial){
      const cell=hooks[slot++]??={value:typeof initial==='function'?initial():initial}
      return [cell.value,next=>{cell.value=typeof next==='function'?next(cell.value):next}]
    },
    useLayoutEffect(effect,deps){
      const index=slot++,old=hooks[index]
      if(old&&old.deps.length===deps.length&&deps.every((d,i)=>Object.is(d,old.deps[i])))return
      effects.push(()=>{old?.cleanup?.();hooks[index]={deps,cleanup:effect()}})
    },
  }
  const useRoute=api.createRouter(React,{home:true,story:true,calendar:true,graph:true})
  const paint=()=>{
    slot=0
    const view=useRoute(market,false)
    for(const effect of effects.splice(0))effect()
    return view
  }
  const traverse=delta=>{at+=delta;assert(row());emit('popstate');emit('hashchange');return paint()}
  const bindings={document,location,history,window}
  for(const name of names)Object.defineProperty(globalThis,name,{value:bindings[name],configurable:true,writable:true})
  const stop=api.observeVisitChanges(entry=>notices.push(entry))
  try {
    assert.equal(paint().page,'story')
    assert.deepEqual(notices,[routeModelPrimary.tidalEntry])
    await run({api,rows,location,history,operations,notices,emit,paint,traverse,
      follow(view,page,focus,withControl=false){
        showControl=withControl
        try {view.navigate(page,focus,undefined,withControl?control.dataset.return:undefined)}
        finally {showControl=false}
      }})
  } finally {
    stop()
    for(const hook of hooks)hook?.cleanup?.()
    for(const [i,name] of names.entries()){
      const original=originals[i]
      if(original)Object.defineProperty(globalThis,name,original)
      else delete globalThis[name]
    }
  }
}

test('N navigation defers only setter-stack notifications and saves Calendar on its new entry before later events',async()=>{
  for(const synchronous of [true,false])await withNativeRoute({synchronous},f=>{
    f.follow(f.paint(),'calendar','auto-pce-2026-12-23',true)
    const calendar=f.api.visitIdentity(), origin=f.rows[0].state
    assert.notEqual(calendar,routeModelPrimary.tidalEntry)
    assert.deepEqual(origin.storyCase,routeModelPrimary.storyCase)
    assert.equal(origin.opaque,routeModelPrimary.opaque)
    assert.equal(origin.tidalSpot.key,'actual-story-control')
    assert.deepEqual(f.operations.slice(1),[['fragment',routeModelCalendar],['replace',routeModelCalendar,false]])
    assert.equal(f.history.length,2)
    assert.deepEqual(f.history.state,{tidalEntry:calendar,tidalFrom:{page:'story',entry:origin.tidalEntry,caseId:undefined}})
    const selected={future:true,minScore:4}
    assert(f.api.saveVisit({calendarView:selected}))
    const view=f.paint()
    assert.equal(view.focus,'auto-pce-2026-12-23')
    f.follow(view,'graph','cpi:nov26')
    const graph=f.api.visitIdentity()
    assert.notEqual(graph,calendar)
    assert.equal(f.location.hash,routeModelGraph)
    assert.equal(f.history.state.calendarView,undefined)
    assert.deepEqual(f.rows[1].state.calendarView,selected)
    f.emit('hashchange');f.emit('popstate')
    assert.deepEqual(f.notices,[origin.tidalEntry,calendar,graph])
    assert.equal(f.traverse(-1).page,'calendar')
    assert.deepEqual(f.history.state.calendarView,selected)
    assert.equal(f.traverse(-1).page,'story')
    assert.deepEqual(f.history.state,origin)
    assert.equal(f.traverse(2).focus,'cpi:nov26')
    assert.equal(f.api.visitIdentity(),graph)
  })
})

test('N navigation preserves two real same-address entries and explicit pushes outside the canonical completed case',async()=>{
  await withNativeRoute({},f=>{
    f.follow(f.paint(),'story','cpi',true)
    const recent=f.api.visitIdentity()
    assert.notEqual(recent,routeModelPrimary.tidalEntry)
    assert.deepEqual(f.operations.slice(1),[['push',routeModelOrigin,false]])
    assert(f.api.saveVisit({storyCase:{id:'cpi26',asset:'btc'}}))
    assert.equal(f.traverse(-1).page,'story')
    assert.equal(f.api.visitIdentity(),routeModelPrimary.tidalEntry)
    assert.deepEqual(f.history.state.storyCase,routeModelPrimary.storyCase)
    assert.equal(f.traverse(1).page,'story')
    assert.equal(f.api.visitIdentity(),recent)
    assert.deepEqual(f.history.state.storyCase,{id:'cpi26',asset:'btc'})
  })
  await withNativeRoute({ready:'interactive'},f=>{
    f.follow(f.paint(),'graph','cpi:nov26')
    assert.deepEqual(f.operations,[['push',routeModelGraph,false]])
    assert.equal(f.paint().page,'graph')
  })
  for(const explicit of ['/tidal-macro/?edition=pinned'+routeModelGraph,'#graph/unescaped date'+routeModelSuffix])
    await withNativeRoute({},f=>{
      assert(f.api.pushVisit({},explicit))
      assert.deepEqual(f.operations,[['push',explicit,false]])
    })
})

test('N navigation cannot write destination controls to the origin when fragment navigation is canceled or file metadata is denied',async()=>{
  const from={tidalFrom:{page:'story',entry:routeModelPrimary.tidalEntry}}
  await withNativeRoute({cancel:true},f=>{
    assert.equal(f.api.pushVisit(from,routeModelGraph),false)
    assert.deepEqual(f.operations,[])
    assert.deepEqual(f.history.state,routeModelPrimary)
    assert.equal(f.history.length,1)
    assert.equal(f.api.writingNativeFragment(),false)
  })
  await withNativeRoute({file:true,readOnly:true},f=>{
    f.follow(f.paint(),'calendar','auto-pce-2026-12-23')
    assert.equal(f.paint().page,'calendar')
    const soft=f.api.visitIdentity()
    assert.notEqual(soft,routeModelPrimary.tidalEntry)
    assert.equal(f.history.state,null)
    assert(f.operations.every(([action,path,active])=>action==='fragment'||(!active&&path.includes(routeModelCalendar))))
    assert.equal(f.api.saveVisit({calendarView:{minScore:5}}),false)
    f.emit('hashchange')
    assert.equal(f.api.visitIdentity(),soft)
    // An ambiguous late null-state traversal need not retain a temporary ID.
    f.emit('popstate')
    assert.equal(f.paint().page,'calendar')
    assert.equal(f.traverse(-1).page,'story')
    assert.deepEqual(f.history.state,routeModelPrimary)
    assert.equal(f.traverse(1).page,'calendar')
    assert.equal(f.history.state,null)
    assert.deepEqual(f.rows[0].state,routeModelPrimary)
  })
})

// Call the actual Calendar row, source link, and route APIs. Cancellation
// must not let a caller save controls into an entry the reader never opened.
let nativeCallerRun=0
async function withNavigationCaller({kind,mode},run) {
  const [{build},{fileURLToPath}]=await Promise.all([import('esbuild'),import('node:url')])
  const code=await build({stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:
    "export {createCalendar} from './ui/calendar.jsx'; export {rememberLink} from './ui/evidenceView.jsx'; export {createRouter} from './ui/state.js'"},
    format:'esm',bundle:true,write:false,target:'es2022'})
  const api=await import('data:text/javascript;base64,'+Buffer.from(code.outputFiles[0].text).toString('base64')+'#caller-'+(++nativeCallerRun))
  const origin=kind==='calendar'?'#calendar/'+calendarTarget.id+routeModelSuffix:
    kind==='report'?'#report/2026-12-13'+routeModelSuffix:'#home'+routeModelSuffix
  const second={...calendarTarget,id:'auto-gdp-2026-12-23',topic:'gdp',title:'GDP',score:4}
  const graph='#graph/cpi%3Anov26'+routeModelSuffix
  const detail='#calendar/'+second.id+routeModelSuffix
  const state={tidalEntry:'caller-source',sentinel:'untouched',...(kind==='calendar'?{
    calendarView:{focus:calendarTarget.id,minScore:4,future:true},
  }:{})}
  const rows=[{hash:origin,state:structuredClone(state)}], scrolled=[], changes=[], writes=[]
  const active=()=>rows.at(-1)
  const location={
    get hash(){return active().hash},
    get href(){return 'https://example.invalid/tidal-macro/'+active().hash},
    set hash(value){
      changes.push(value)
      if(mode==='cancel')return
      if(mode==='throw')throw new Error('simulated canceled fragment')
      if(mode==='reenter'){rows.push({hash:'#graph/fed'+routeModelSuffix,state:{tidalEntry:'unrelated',note:'keep'}});return}
      if(mode==='reuse'){active().hash=value;return}
      if(value!==active().hash)rows.push({hash:value,state:null})
    },
  }
  const history={
    get state(){return active().state},
    get length(){return rows.length},
    replaceState(next,_title,url=location.href){
      writes.push({where:location.hash,next:structuredClone(next)})
      if(mode==='blocked')throw new Error('simulated read-only source')
      active().hash=new URL(url,location.href).hash
      active().state=structuredClone(next)
    },
  }
  const body={}
  const document={readyState:'complete',body,activeElement:body,querySelector:()=>null,querySelectorAll:()=>[]}
  const window={scrollTo(x,y){scrolled.push([location.hash,x,y])}}
  const names=Object.keys({location,history,document,window})
  const globals=names.map(key=>Object.getOwnPropertyDescriptor(globalThis,key))
  const bindings={location,history,document,window}
  const React={Fragment:Symbol('fragment'),
    useRef:value=>({current:value}),useState:value=>[typeof value==='function'?value():value,()=>{}],
    useLayoutEffect(){},createElement:(type,props,...children)=>({type,props:{...props,children}})}
  const flatten=node=>Array.isArray(node)?node.flatMap(flatten):node?.props?[node,...flatten(node.props.children)]:[node]
  for(const name of names)Object.defineProperty(globalThis,name,{configurable:true,writable:true,value:bindings[name]})
  try {
    const useRoute=api.createRouter(React,{calendar:true,home:true,report:true,graph:true})
    const navigate=useRoute(market,false).navigate
    // The caller must also reject a different URL that retains the old
    // entry, even though normal successful go creates a new one.
    const go=kind==='calendar'&&mode==='reuse' ? ()=>{location.hash=detail} : navigate
    await run({rows,scrolled,writes,changes,origin,detail,graph,state,
      calendar(){
        const Wrap=api.createCalendar({React,events:[calendarTarget,second],replay:{},Countdown:()=>null,CalendarIcon:()=>null})
        const node=Wrap({now:Date.parse('2026-12-16T02:56:02Z'),go,calendar:[],focus:calendarTarget.id,compact:false}).props.children.at(-1)
        const article=flatten(node.type(node.props)).find(x=>x?.props?.['data-event']===second.id)
        const button=flatten(article).find(x=>x?.type==='button'&&x.props.className==='wide')
        assert(button,'click the real second Calendar row')
        button.props.onClick({})
      },
      link(hash=graph,cover={}) {
        let prevented=false
        const event={button:0,currentTarget:{id:'exact-instance',hash,getBoundingClientRect:()=>({top:522})},
          preventDefault(){prevented=true}}
        api.rememberLink(event,kind==='report'?origin:undefined,cover)
        return prevented
      },
      go,
    })
  } finally {
    for(const [i,name] of names.entries()){
      if(globals[i])Object.defineProperty(globalThis,name,globals[i])
      else delete globalThis[name]
    }
  }
}

test('N Calendar carries its minimum score only to the newly reached matching event entry',async()=>{
  for(const mode of ['cancel','reenter','reuse','accepted'])await withNavigationCaller({kind:'calendar',mode},f=>{
    f.calendar()
    assert.deepEqual(f.rows[0].state,f.state,'another event cannot overwrite the source filters')
    if(mode==='accepted'){
      assert.equal(f.rows.at(-1).hash,f.detail)
      assert.notEqual(f.rows.at(-1).state.tidalEntry,f.state.tidalEntry)
      assert.deepEqual(f.rows.at(-1).state.calendarView,{focus:'auto-gdp-2026-12-23',minScore:4})
      assert.deepEqual(f.scrolled,[[f.detail,0,0]],'reset only after the new destination is current')
    } else {
      assert.equal(f.rows.at(-1).state.calendarView?.focus,mode==='reenter'?undefined:calendarTarget.id)
      assert.deepEqual(f.scrolled,[],'never reset the unvisited origin or an unrelated page')
      if(mode==='reenter')assert.equal(f.rows.at(-1).state.note,'keep')
    }
  })
})

test('N report records only a distinct, verified destination and never scrolls the source before navigation',async()=>{
  for(const mode of ['cancel','throw','reenter','reuse','blocked','same','accepted'])await withNavigationCaller({kind:'report',mode},f=>{
    assert.equal(f.link(mode==='same'?f.origin:f.graph),mode!=='blocked')
    assert.equal(f.rows[0].state.tidalEntry,f.state.tidalEntry)
    assert.equal(f.rows[0].state.sentinel,'untouched')
    assert.equal(f.rows[0].state.evidenceLink,mode==='blocked'?undefined:'exact-instance')
    assert.equal(f.rows[0].state.tidalFrom,undefined)
    assert.equal(f.rows.length,mode==='reenter'||mode==='accepted'?2:1,'no explicit duplicate entry')
    if(mode==='accepted'){
      assert.deepEqual(f.rows.at(-1).state.tidalFrom,{page:'report',origin:f.origin,entry:f.state.tidalEntry})
      assert.deepEqual(f.scrolled,[[f.graph,0,0]],'scroll applies only on the committed new citation entry')
      assert.equal(f.writes.length,2)
    } else {
      assert.equal(f.rows.at(-1).state.tidalFrom,undefined,mode)
      assert.deepEqual(f.scrolled,[],mode)
      // The router can stamp an unrelated destination in other browsers, but
      // this caller may make only its one legitimate source attempt.
      assert.equal(f.writes.length,1)
    }
  })
})

test('N managed event buttons retain the origin scroll and a no-op same-page nav still goes to top',async()=>{
  await withNavigationCaller({kind:'home',mode:'accepted'},f=>{
    assert.equal(f.link(f.detail,{preserveScroll:true}),false)
    assert.equal(f.rows[0].state.evidenceLink,'exact-instance')
    assert.equal(f.rows[0].state.evidenceTop,522)
    assert.deepEqual(f.scrolled,[])
    f.go('calendar','auto-gdp-2026-12-23')
    assert.deepEqual(f.scrolled,[[f.detail,0,0]])
  })
  await withNavigationCaller({kind:'home',mode:'accepted'},f=>{
    f.go('home')
    assert.deepEqual(f.changes,[])
    assert.deepEqual(f.scrolled,[[f.origin,0,0]])
  })
})

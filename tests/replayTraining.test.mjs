import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {atlas} from '../content/atlas.ts'
import {bj} from '../lib/events.ts'
import {candleSeries} from '../ui/candles.js'
import {pathFor,verdict} from '../ui/cpi.js'
import {checklistDestination,createStudyVisits,studyReturnView} from '../ui/studyPlan.js'
import {readRoute,routeHash,comparisonState,carryHypothesis,createRouter} from '../ui/state.js'
import {createTrainingChains,fixedWindow,selectedCloses,cpiSignals,hypotheses,hypothesis,openTraining,restoreTraining,selectedSignals,trainingReadiness} from '../ui/replayTraining.js'

test('T01/T02: defaults are unset, neutral is explicit, and only eligible evidence counts',()=>{
  assert.equal(hypothesis(undefined),null)
  assert.equal(hypothesis(false),null)
  assert.equal(hypothesis('toString'),null)
  assert.deepEqual(Object.keys(hypotheses),['higher','same','lower'])
  assert.deepEqual(selectedSignals(['unknown',cpiSignals[0],cpiSignals[0],cpiSignals[2],cpiSignals[3]]),
    [cpiSignals[0],cpiSignals[2]])
  for(const count of [0,1,2]) {
    const picks=cpiSignals.slice(0,count)
    for(const choice of [null,...Object.keys(hypotheses)]) {
      for(const reason of ['', '   ', '检验短债和美元方向。']) {
        const expected=!!choice && !!reason.trim() && count===2
        const result=trainingReadiness(choice,reason,picks)
        assert.equal(result.ready,expected)
        assert.equal(result.signalCount,count)
        assert.equal(result.unmet.length,Number(!choice)+Number(!reason.trim())+Number(count!==2))
        assert.deepEqual(openTraining('browse',choice,reason,picks,true),{mode:'browse'})
        assert.deepEqual(openTraining('trained',choice,reason,picks,true),
          expected?{mode:'trained',direction:choice,signals:picks}:null)
        assert.equal(openTraining('trained',choice,reason,picks,false),null)
        assert.equal(openTraining('browse',choice,reason,picks,false),null)
      }
    }
  }
})

test('T03: replay and graph handoff admits exact case, attempt and document only',()=>{
  const payload={eventId:'us22',attempt:7,documentId:'this-doc',
    reveal:{mode:'trained',direction:'same',signals:cpiSignals.slice(0,2)}}
  assert.deepEqual(restoreTraining(payload,'us22',7,'this-doc'),payload.reveal)
  assert.equal(restoreTraining(payload,'nov26',7,'this-doc'),null)
  assert.equal(restoreTraining(payload,'us22',8,'this-doc'),null)
  assert.equal(restoreTraining(payload,'us22',7,'reloaded-doc'),null)
  assert.equal(restoreTraining(null,'us22',7,'this-doc'),null)
  assert.equal(restoreTraining({...payload,reveal:{mode:'trained',direction:'higher',signals:[cpiSignals[0],cpiSignals[0]]}},'us22',7,'this-doc'),null)
  assert.deepEqual(restoreTraining({...payload,reveal:{mode:'browse',direction:'higher'}},'us22',7,'this-doc'),{mode:'browse'})
})

test('T01/T02: unstated or neutral comparison never assigns asset direction',()=>{
  assert.deepEqual(pathFor(null).map(row=>row.direction),[null,null,null,null,null,null])
  assert.deepEqual(pathFor('same').map(row=>row.direction),[0,null,null,null,null,null])
  assert.deepEqual(pathFor('lower').map(row=>row.direction),[-1,-1,-1,-1,1,1])
  assert.deepEqual(pathFor('higher').map(row=>row.direction),[1,1,1,1,-1,-1])
  assert.equal(verdict(null,-3.52),'仅观察')
  assert.equal(verdict(0,0),'符合')
  assert.equal(verdict(0,-.1),'背离')
  assert.equal(verdict(1,0),'待确认')
  assert.equal(verdict(0,NaN),'数据不足')
  const page='graph',id='cpi:us22',old=base=>comparisonState(page,id,base,{})
  const q='days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd&span=60'
  assert.equal(old(q).hypothesis,undefined)
  assert.equal(old(q+'&hypothesis=invalid').hypothesis,undefined)
  assert.equal(old(q+'&hypothesis=lower').hypothesis,'lower')
  const hash=routeHash(page,id,{...old(q),hypothesis:'same'})
  assert.equal(comparisonState(...readRoute(hash),{}).hypothesis,'same')
})

test('T01/T03: old-link reference travels only through the explicit same-case control',()=>{
  const assets={btc:{points:[['2026-11-10',12]]}}
  const pages={home:0,replay:1,graph:2,calendar:3,atlas:4}
  const react={useState:f=>[f(),()=>{}],useRef:current=>({current}),useEffect(){},useLayoutEffect(){}}
  assert.equal(carryHypothesis('graph','cpi:us22','replay','us22','case-next:us22'),true)
  assert.equal(carryHypothesis('replay','us22','graph','cpi:us22','case-next:us22'),true)
  assert.equal(carryHypothesis('replay','','graph','cpi:cpi26','case-next:cpi26'),true)
  assert.equal(carryHypothesis('graph','cpi:us22','replay','us22'),false)
  assert.equal(carryHypothesis('graph','cpi:cpi26','replay',''),false)
  assert.equal(carryHypothesis('graph','cpi:cpi26','replay','','case-next:cpi26'),false)
  assert.equal(carryHypothesis('graph','cpi:cpi26','replay','cpi26','global-search'),false)
  assert.equal(carryHypothesis('graph','cpi:cpi26','replay','cpi26','case-next:us22'),false)
  assert.equal(carryHypothesis('graph','cpi:us22','replay','cpi26'),false)
  assert.equal(carryHypothesis('graph','cpi:us22','calendar','us22'),false)
  const backup={...Object.fromEntries(['location','history','window','document'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))}
  const source='#graph/cpi%3Aus22?days=7&assets=btc&hypothesis=lower'
  const locals={location:{hash:source},history:{state:null},window:{scrollTo(){}},document:{querySelectorAll:()=>[]}}
  try {
    for (const key of Object.keys(locals)) Object.defineProperty(globalThis,key,{value:locals[key],configurable:true})
    const route=()=>createRouter(react,pages)(assets)
    assert.equal(route().selection.hypothesis,'lower')
    route().navigate('replay','us22')
    assert.doesNotMatch(location.hash,/hypothesis/)
    location.hash=source
    route().navigate('replay','us22',undefined,'case-next:us22')
    assert.match(location.hash,/hypothesis=lower/)
    location.hash='#graph/cpi%3Acpi26?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd&hypothesis=lower'
    route().navigate('replay')
    assert.match(location.hash,/^#replay\?/)
    assert.doesNotMatch(location.hash,/hypothesis/)
    location.hash=source
    route().navigate('calendar','us22')
    assert.doesNotMatch(location.hash,/hypothesis/)
    location.hash+='&hypothesis=lower' // even an old bookmark must not seed a different event
    assert.equal(route().selection.hypothesis,undefined)
    route().navigate('replay','cpi26')
    assert.equal(route().selection.hypothesis,undefined)
    assert.doesNotMatch(location.hash,/hypothesis/)
    location.hash=source // the prior back entry still owns its explicit choice
    assert.equal(route().selection.hypothesis,'lower')
    route().navigate('graph','cpi:nov26')
    assert.equal(route().selection.hypothesis,undefined)
    assert.doesNotMatch(location.hash,/hypothesis/)
  } finally {
    for (const [k,v] of Object.entries(backup)) {
      if (v) Object.defineProperty(globalThis,k,v)
      else delete globalThis[k]
    }
  }
})

test('T04: fixed event window timestamps cannot be changed by the visible selection',()=>{
  const iso='2022-09-13T12:30Z'
  const span=fixedWindow(iso,5)
  assert.deepEqual(Object.values(span).map(t=>bj(t)),['2022-09-13 20:25','2022-09-13 20:30','2022-09-13 20:35'])
  const bars=Array.from({length:20},(_,i)=>({end:span.event-(19-i)*60000,close:1}))
  assert.deepEqual(Object.values(selectedCloses(bars)).map(t=>bj(t)),['2022-09-13 20:11','2022-09-13 20:30'])
  assert.deepEqual(Object.values(selectedCloses(bars.slice(12))).map(t=>bj(t)),['2022-09-13 20:23','2022-09-13 20:30'])
  assert.equal(bj(span.start),'2022-09-13 20:25')
  assert.equal(selectedCloses([]),null)
  assert.equal(fixedWindow(iso,-5),undefined)
})

test('T05: all twelve checked-in labels identify their actual destination',()=>{
  const source=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const match=source.match(/hj=(\[\{title:.*?\}\]),mj=/s)
  assert(match)
  const groups=vm.runInNewContext(match[1])
  assert.equal(groups.length,3)
  const decisions=Array.from(groups).flatMap(({steps},section)=>Array.from(steps,([,,id],index)=>
    checklistDestination(section,index,id,atlas)))
  assert.equal(decisions.length,12)
  assert.deepEqual(decisions[0],{page:'calendar',id:'',label:'查看经济日历'})
  assert.deepEqual(decisions[11],{page:'learn',id:'notes',label:'查看历史研究笔记'})
  for (const item of decisions.slice(1,-1)) {
    assert.equal(item.page,'atlas')
    assert.equal(item.label,'查看'+atlas.find(e=>e.id===item.id).name)
  }
  assert.equal(new Set(decisions.map(d=>d.label)).size,12)
  assert.equal(checklistDestination(1,0,'bogus',atlas),undefined)
})

test('T05/T06: learning controls live in one document and require the exact original or receipted visit',()=>{
  const first=createStudyVisits(),fork=createStudyVisits()
  const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
  const path='#learn'+query,notes='#learn/notes'+query
  const a={hash:path,entry:'A'},b={hash:path,entry:'B'},c={hash:notes,entry:'C'}
  const clean={tab:0,puzzle:null,note:'',course:null,answer:null}
  assert.deepEqual(first.read(a.entry),clean)
  first.update(a.entry,{tab:1,puzzle:'fed'})
  first.update(a.entry,{course:4,answer:2})
  assert.deepEqual(first.read(b.entry),clean)
  assert.deepEqual(fork.read(a.entry),clean) // retained History keys after reload are not a session
  assert.equal(first.update(null,{puzzle:'war'}),false)
  assert.equal(first.arrive('A','notes',undefined,c,{note:'not owned'}),false)
  assert.equal(first.arrive('A','notes',{...c,entry:'A'},c,{note:'source reused'}),false)
  assert.equal(first.arrive('A','notes',c,{...c,entry:'D'},{note:'different visit'}),false)
  assert.equal(first.arrive('A','notes',c,{...c,hash:notes.replace('days=7','days=30')},{note:'different query'}),false)
  assert.equal(first.arrive('A','notes',b,b,{note:'wrong section'}),false)
  assert.deepEqual(first.read(c.entry),clean)
  assert.equal(first.arrive('A','notes',c,c,{note:'this specific public exercise key'}),true)
  assert.deepEqual(first.read(c.entry),{...clean,note:'this specific public exercise key'})
  assert.equal(first.arrive('C','',b,b,{tab:3}),true)
  assert.deepEqual(first.read(b.entry),{...clean,tab:3})
  assert.deepEqual(first.read(a.entry),{...clean,tab:1,puzzle:'fed',course:4,answer:2})
  first.update(a.entry,{puzzle:null})
  assert.equal(first.read(a.entry).puzzle,null)
  assert.equal(first.read(b.entry).puzzle,null)
  assert.deepEqual(fork.read(c.entry),clean)
})

test('T03 + N01 + C01: ordinary navigation carries neither legacy reference nor private choice or disclosure',()=>{
  const assets=Object.fromEntries(['btc','nasdaq','gold'].map(key=>[key,{points:[['2026-12-15',1]]}]))
  const pages={home:0,replay:1,graph:2,calendar:3,cross:4}
  const react={useState:f=>[f(),()=>{}],useRef:current=>({current}),useEffect(){},useLayoutEffect(){}}
  const stamp='days=7&assets=btc%2Cnasdaq&chartFrom=2026-12-08&chartTo=2026-12-15&pairDays=30'
  const source='#graph/cpi%3Aus22?'+stamp+'&span=60&hypothesis=same'
  const location={hash:source,get href(){return 'https://example.invalid/'+this.hash}}
  const reveal={mode:'trained',direction:'same',signals:cpiSignals.slice(0,2)}
  const trainingReveal={eventId:'us22',documentId:'this-doc',attempt:7,reveal}
  const records=[{hash:source,state:{trainingReveal}}]
  function record(state,url) {
    location.hash=new URL(url,location.href).hash
    return {hash:location.hash,state}
  }
  const history={
    get state(){return records.at(-1).state},
    pushState(state,_title,url){records.push(record(state,url))},
    replaceState(state,_title,url){records[records.length-1]=record(state,url)}
  }
  const locals={location,history,window:{scrollTo(){}}}
  const descriptors=Object.entries(locals).map(([key,value])=>{
    const saved=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    return [key,saved]
  })
  try {
    const route=()=>createRouter(react,pages)(assets)
    route()
    const origin=history.state.tidalEntry
    assert.equal(typeof origin,'string')
    assert(origin.trim())
    assert.equal(location.hash,source)
    assert.deepEqual(history.state,{trainingReveal,tidalEntry:origin})
    assert.deepEqual(restoreTraining(history.state.trainingReveal,'us22',7,'this-doc'),reveal)
    const seen=new Set([origin])
    function navigate(page,id,patch) {
      const count=records.length
      route().navigate(page,id,patch)
      assert.equal(records.length,count+1,'a route destination is a distinct history entry')
      const state=history.state
      assert.deepEqual(Reflect.ownKeys(state),['tidalEntry'],
        'the URL route cannot transfer the training result or any other history field')
      const entry=state.tidalEntry
      assert.equal(typeof entry,'string')
      assert(entry.trim())
      assert(!seen.has(entry),'the router must stamp a new identity for every pushed entry')
      assert.equal(restoreTraining(state.trainingReveal,'us22',7,'this-doc'),null)
      seen.add(entry)
      return entry
    }
    navigate('replay','us22')
    assert.equal(location.hash,'#replay/us22?'+stamp+'&span=60')
    navigate('graph','cpi:nov26')
    assert.equal(location.hash,'#graph/cpi%3Anov26?'+stamp+'&span=60')
    const fed=navigate('graph','fed')
    const count=records.length
    route().update({scene:'fed',node:2,reverse:true})
    assert.equal(records.length,count,'changing the graph must not push another visit')
    assert.equal(history.state.tidalEntry,fed)
    assert.equal(Object.hasOwn(history.state,'trainingReveal'),false)
    assert.equal(route().selection.node,2)
    assert.equal(route().selection.reverse,true)
    navigate('graph','cpi:us22',{hypothesis:'higher'})
    assert.equal(route().selection.hypothesis,undefined)
    assert.equal(route().selection.node,undefined)
    assert.equal(route().selection.reverse,undefined)
    assert.equal(route().selection.chartFrom,'2026-12-08')
    assert.equal(route().selection.pairDays,30)
    navigate('cross','gold')
    assert.equal(location.hash,'#cross/gold?days=7&assets=btc%2Cgold')
    assert.equal(seen.size,6) // source plus five distinct destinations
    assert.equal(records.length,seen.size)
    assert.deepEqual(records[0],{hash:source,state:{trainingReveal,tidalEntry:origin}})
  } finally {
    for(const [key,prior] of descriptors) {
      if (prior) Object.defineProperty(globalThis,key,prior)
      else delete globalThis[key]
    }
  }
})

test('T03: redoing an independent visit cannot invalidate a different practice of the same event',()=>{
  const training=createTrainingChains('current-document')
  const event='us22'
  const trained={mode:'trained',direction:'same',signals:cpiSignals.slice(0,2)}
  const browse={mode:'browse'}
  const a=training.enter(event)
  const visitA=training.capture(a,trained)
  const b=training.enter(event)
  const visitB=training.capture(b,browse)
  assert.notEqual(visitB.chainId,visitA.chainId)
  assert.deepEqual(training.restore(b,visitB),browse)
  assert.equal(training.restore(b,visitA),null)
  training.restart(b)
  assert.equal(training.restore(b,visitB),null)
  assert.equal(training.capture(b).attempt,1)
  assert.equal(training.capture(a).attempt,0)
  assert.deepEqual(training.restore(training.enter(event,visitA),visitA),trained)
})

test('T03: explicit linked entries share a chain, not stale answers or any other event or document',()=>{
  const first=createTrainingChains('this-tab')
  const event='us22'
  const initial=first.enter(event)
  const firstBlind=first.capture(initial)
  const graph=first.enter(event,firstBlind)
  assert.equal(graph,initial)
  assert.equal(first.restore(graph,firstBlind),null)
  const trained={mode:'trained',direction:'lower',signals:cpiSignals.slice(1,3)}
  const graphRevealed=first.capture(graph,trained)
  const returnedReplay=first.enter(event,graphRevealed)
  const replayRevealed=first.capture(returnedReplay,trained)
  assert.equal(returnedReplay,initial)
  assert.deepEqual(first.restore(returnedReplay,graphRevealed),trained)
  first.restart(returnedReplay)
  for(const oldVisit of [firstBlind,graphRevealed,replayRevealed]) {
    const backOrForward=first.enter(event,oldVisit)
    assert.equal(backOrForward,initial)
    assert.equal(first.restore(backOrForward,oldVisit),null)
  }
  const secondAttempt=first.capture(graph,{mode:'browse'})
  assert.equal(secondAttempt.attempt,replayRevealed.attempt+1)
  assert.deepEqual(first.restore(first.enter(event,secondAttempt),secondAttempt),{mode:'browse'})
  const otherCase=first.enter('nov26',secondAttempt)
  assert.notEqual(otherCase,initial)
  assert.equal(first.restore(otherCase,secondAttempt),null)
  for(const doc of ['refreshed-tab','independent-copy']) {
    const other=createTrainingChains(doc)
    const isolated=other.enter(event,secondAttempt)
    assert.equal(other.restore(isolated,secondAttempt),null)
    assert.equal(other.capture(isolated).attempt,0)
  }
})

test('T03: a parsed old link is not training-ready with saved notes and two signals until a user chooses',()=>{
  const event='cpi26'
  const text='先核对公开数据与美元。'
  const signals=cpiSignals.slice(0,2)
  const address='#graph/cpi%3Acpi26?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd&hypothesis=lower'
  const reference=comparisonState(...readRoute(address),{}).hypothesis
  assert.equal(reference,'lower')
  const machine=createTrainingChains('document-A')
  const origin=machine.enter(event)
  const candidate=()=>machine.restoreChoice(origin,undefined)
  assert.equal(candidate(),null)
  assert.equal(trainingReadiness(candidate(),text,signals).ready,false)
  assert.equal(openTraining('trained',candidate(),text,signals,true),null)
  const selected=machine.capture(origin,null,'same')
  const chosen=machine.restoreChoice(origin,selected)
  assert.equal(chosen,'same')
  assert.equal(trainingReadiness(chosen,text,signals).ready,true)
  const result=machine.capture(origin,openTraining('trained',chosen,text,signals,true),chosen)
  assert.equal(machine.restoreChoice(machine.enter(event,result),result),'same')
  assert.equal(machine.restoreChoice(machine.enter(event),result),null)
  assert.equal(machine.restoreChoice(machine.enter('us22',result),result),null)
  const reopened=createTrainingChains('fresh-document')
  const another=reopened.enter(event,result)
  assert.equal(reopened.restoreChoice(another,result),null)
  assert.equal(reopened.restore(another,result),null)
  machine.restart(origin)
  assert.equal(machine.restoreChoice(origin,result),null)
  assert.equal(machine.restore(origin,result),null)
  assert.equal(machine.restoreChoice(origin,machine.capture(origin,null,'invalid')),null)
})

// These deliberately run the built application code. DOM, animation frames
// and Native Navigation event ordering are modeled; actual device behavior
// is covered separately by the browser scenarios.
const shippedHTML=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
const shipped=new vm.Script(shippedHTML.split('/* TIDAL_UI_START */')[1].split('/* TIDAL_UI_END */')[0]+';TidalUI')
const runBundle=globals=>shipped.runInContext(vm.createContext({URL,URLSearchParams,TextEncoder,performance:{now:()=>0},...globals}))
const exactQuery='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const plainNode=(tag,props,...children)=>({tag,props:props||{},children})
const elements=node=>Array.isArray(node)?node.flatMap(elements):node?.tag?[node,...elements(node.children)]:[]
const wording=node=>Array.isArray(node)?node.map(wording).join(''):typeof node==='string'?node:node?.children?wording(node.children):''

test('T05/T06: built learning hook and router keep the original pane, question and course without sharing them',()=>{
  const where='#learn'+exactQuery, slots=[{hash:where,state:{tidalEntry:'source'}}]
  let at=0,block=false
  const push=next=>slots.splice(++at,Infinity,next)
  const location={get hash(){return slots[at].hash},set hash(hash){if(!block&&hash!==this.hash)push({hash,state:null})},
    get href(){return 'https://example.invalid/tidal-macro/'+this.hash}}
  const entry=(state,url)=>({hash:new URL(url,location.href).hash,state:structuredClone(state)})
  const history={get state(){return slots[at].state},
    pushState(state,_title,url){push(entry(state,url))},
    replaceState(state,_title,url){slots[at]=entry(state,url)}}
  const keys=['study-puzzle-note:etf','study-lesson-case:4','study-checklist:2:3']
  const anchors=keys.map(key=>({dataset:{return:key},getBoundingClientRect:()=>({top:168})}))
  const document={readyState:'complete',body:{},activeElement:null,
    querySelector:()=>null,querySelectorAll:selector=>selector.startsWith('.viewport ')?anchors:[]}
  const React={createElement:plainNode,Fragment:'fragment',useState:init=>[typeof init==='function'?init():init,()=>{}],
    useLayoutEffect(){},useEffect(){},useRef:current=>({current})}
  function documentApp(id){
    const ui=runBundle({document,location,history,window:{location,scrollTo(){}},crypto:{randomUUID:()=>id}})
    const replay=Object.fromEntries(ui.events.map(item=>[item.id,{iso:item.iso}]))
    return ui.createViews({React,events:ui.events,replay,pages:{home:1,learn:1,atlas:1,graph:1},indicators:atlas})
  }
  const app=documentApp('learning-doc'),market={btc:{},nasdaq:{},gold:{},usd:{}}
  const route=()=>app.useRoute(market,false)
  const view=()=>{const r=route();return app.useStudyTab(r.focus,r.navigate)}
  assert.equal(view().tab,0);assert.equal(view().puzzle,null)
  view().select(3)
  assert.equal(view().tab,3)
  const monthly=app.ChecklistTarget({go:route().navigate,period:2,index:3,id:'mstr'})
  assert.equal(monthly.props['data-return'],keys[2])
  monthly.props.onClick()
  assert.equal(location.hash,'#learn/notes'+exactQuery)
  assert.equal(history.state.tidalFrom.entry,'source')
  --at
  assert.equal(view().tab,3)
  assert.equal(history.state.tidalStudyPending.key,keys[2])
  view().select(0);view().pickCourse(4);view().pickAnswer(4,1)
  view().lessonLink(4,'graph','msci',keys[1])
  assert.equal(location.hash,'#graph/msci'+exactQuery)
  --at
  assert.equal(view().course,4);assert.equal(view().answer,1)
  assert.equal(history.state.tidalStudyPending.key,keys[1])
  view().select(1);view().pickPuzzle('etf')
  const noteKey='an identified topic, no note body'
  block=true
  view().openNote(noteKey,keys[0])
  assert.equal(location.hash,where);assert.equal(view().puzzle,'etf');assert.equal(view().note,'')
  block=false
  view().openNote(noteKey,keys[0])
  assert.equal(location.hash,'#learn/notes'+exactQuery)
  assert.equal(history.state.tidalFrom.entry,'source')
  assert.equal(view().note,noteKey)
  assert(!JSON.stringify(slots).includes(noteKey))
  for(const row of slots) for(const key of ['tab','puzzle','course','answer','note'])
    assert.equal(row.state?.[key],undefined)
  --at
  assert.equal(view().puzzle,'etf');assert.equal(view().tab,1)
  assert.equal(history.state.tidalStudyPending.key,keys[0])
  ++at
  assert.equal(view().note,noteKey)
  route().navigate('learn')
  assert.equal(location.hash,where);assert.notEqual(history.state.tidalEntry,'source')
  assert.equal(view().puzzle,null);assert.equal(view().tab,0)
  at=0
  assert.equal(view().puzzle,'etf')
  const next=documentApp('new-document'),r=next.useRoute(market,false),fresh=next.useStudyTab(r.focus,r.navigate)
  assert.equal(history.state.tidalEntry,'source')
  assert.equal(fresh.tab,0);assert.equal(fresh.puzzle,null);assert.equal(fresh.note,'')
})

function learningHistory({native=true}={}) {
  const home='#learn'+exactQuery
  const slots=[{hash:home,state:{tidalEntry:'source'},key:'native-source'}]
  let at=0,sequence=0,active,loading=false,denySource=false,denyReceipt=false,navigationTrap=null
  const activeHash=()=>slots[at].hash
  const resolve=hash=>new URL(hash,'https://fixture.invalid/tidal-macro/'+activeHash()).hash
  function moveTo(state,hash) {slots.splice(++at,Infinity,{state,hash,key:'native-'+(++sequence)})}
  function firePush(hash) {
    const event={navigationType:'push',destination:{url:'https://fixture.invalid/tidal-macro/'+hash,sameDocument:true},
      cancelable:true,defaultPrevented:false,preventDefault(){this.defaultPrevented=true}}
    navigationTrap?.(event)
    active?.fireNavigation(event)
    return !event.defaultPrevented
  }
  const location={get hash(){return activeHash()},set hash(value){
    const hash=resolve(value)
    if(hash!==this.hash && firePush(hash))moveTo(null,hash)
  },get href(){return 'https://fixture.invalid/tidal-macro/'+this.hash}}
  const history={get state(){return slots[at].state},get length(){return slots.length},
    pushState(state,_,url){const hash=resolve(url);if(firePush(hash))moveTo(structuredClone(state),hash)},
    replaceState(state,_,url){
      if(denySource&&state.tidalStudyPending)throw Error('source writes denied')
      if(denyReceipt&&state.tidalFrom?.study)throw Error('receipt writes denied')
      slots[at]={...slots[at],hash:resolve(url),state:structuredClone(state)}
    }}
  function createDocument(docId) {
    const nativeEvents=new Set(),listeners=new Map(),body={},focusEvents=[]
    const window={location,scrollTo(){this.scrolls=(this.scrolls??0)+1},scrollBy(){},
      navigation:native?{
        get currentEntry(){return {key:slots[at].key,index:at}},
        entries(){return slots.map((item,index)=>({index,key:item.key,url:'https://fixture.invalid/tidal-macro/'+item.hash}))},
        addEventListener(_,cb){nativeEvents.add(cb)},removeEventListener(_,cb){nativeEvents.delete(cb)}
      }:undefined,
      addEventListener(type,cb){listeners.set(type,cb)},removeEventListener(type){listeners.delete(type)}}
    const anchors=['study-puzzle-metric:gold','study-puzzle-metric:fedwatch','study-puzzle-note:crowded',
      'study-checklist:2:1','study-lesson-graph:0'].map(key=>({
        dataset:{return:key},getBoundingClientRect:()=>({top:144,bottom:188,left:20,width:90,height:44}),
        focus(){document.activeElement=this;focusEvents.push(key)},blur(){document.activeElement=body},
        contains(node){return node===this},scrollIntoView(){}
      }))
    const launcher={dataset:{return:'global-search'},getBoundingClientRect:()=>({top:92}),
      focus(){document.activeElement=this;focusEvents.push('global-search')}}
    const document={readyState:'complete',body,activeElement:body,querySelector:()=>null,
      getElementById:id=>id==='global-search'?launcher:null,elementFromPoint:()=>document.activeElement,
      querySelectorAll:k=>k.startsWith('.viewport ')?anchors:[],addEventListener(){},removeEventListener(){}}
    const ui=runBundle({document,window,location,history,innerHeight:936,requestAnimationFrame:()=>1,
      crypto:{randomUUID:()=>docId}})
    let hooks=[],cursor=0,effects=[]
    const cell=newValue=>hooks[cursor++]??={state:typeof newValue==='function'?newValue():newValue}
    const React={createElement:plainNode,Fragment:'fragment',
      useState(init){const c=cell(init);return [c.state,value=>{c.state=typeof value==='function'?value(c.state):value}]},
      useRef(ref){return cell(()=>({current:ref})).state},useEffect(){},
      useLayoutEffect(run,deps){const c=cell(null);if(!c.state||deps?.some((v,i)=>!Object.is(v,c.state[i]))){
        c.state=deps;effects.push(run)
      }}}
    const replay=Object.fromEntries(ui.events.map(item=>[item.id,{iso:item.iso}]))
    const app=ui.createViews({React,events:ui.events,replay,pages:{home:1,learn:1,atlas:1,graph:1},indicators:atlas})
    function render() {
      cursor=0;effects=[]
      const route=app.useRoute({btc:{},nasdaq:{},gold:{},usd:{}},loading)
      const learn=route.page==='learn'?app.useStudyTab(route.focus,route.navigate):null
      // Router and learning hooks represent separate component fibers in
      // the application; preserve the router slots and clear detached view.
      if(!learn){
        hooks=hooks.slice(0,cursor)
        if(anchors.includes(document.activeElement))document.activeElement=body
      }
      for(const run of effects)run()
      return {route,learn}
    }
    return {render,app,window,focusKey:()=>document.activeElement?.dataset?.return??null,focusEvents,
      focusElsewhere:()=>{document.activeElement={dataset:{return:'untouched-user-choice'}}},
      fireNavigation:e=>{for(const run of nativeEvents)run(e)},
      fire:type=>listeners.get(type)?.({type,state:history.state})}
  }
  function load(id){active=createDocument(id);return active.render()}
  function step(delta){
    at+=delta;assert(at>=0&&at<slots.length)
    active.fire('popstate');active.fire('hashchange')
    return active.render()
  }
  let id=0
  const navigate=(...args)=>{active.render().route.navigate(...args);return active.render()}
  load('learning-'+(++id))
  return {
    load:()=>load('learning-'+(++id)),step,history,slots,location,at:()=>at,
    setLoading:value=>{loading=value;return active.render()},
    denySource:value=>{denySource=value},denyReceipt:value=>{denyReceipt=value},
    trap:callback=>{navigationTrap=callback},
    read:()=>active.render(),navigate, active:()=>active,
    open(puzzle){active.render().learn.select(1);active.render().learn.pickPuzzle(puzzle)},
    questionMetric(puzzle){return navigate('atlas',puzzle,undefined,'study-puzzle-metric:'+puzzle,true,{puzzle})},
    note(key){active.render().learn.openNote(key,'study-puzzle-note:crowded',null);return active.render()}
  }
}

test('T05/T06: only a verified destination unload/return restores the exact public study pane',()=>{
  assert.deepEqual(studyReturnView('study-puzzle-note:crowded','#learn/notes','gold'),{tab:1,puzzle:'gold'})
  assert.deepEqual(studyReturnView('study-checklist:2:1','#atlas/jobs'),{tab:3})
  assert.deepEqual(studyReturnView('study-lesson-graph:0','#graph/cpi%3Aus22'),{tab:0,course:0})
  for(const [key,hash,puzzle] of [
    ['study-puzzle-metric:gold','#atlas/cpi','gold'],
    ['study-puzzle-metric:gold','#atlas/gold','cpi'],
    ['study-puzzle-note:garbage','#learn/notes',null],
    ['study-checklist:2:1','#atlas/fedwatch',null],
    ['study-checklist:2:7','#atlas/jobs',null],
    ['study-lesson-graph:4','#graph/cpi%3Aus22',null]
  ]) assert.equal(studyReturnView(key,hash,puzzle),null,key)
  for(const native of [true,false]){
    const f=learningHistory({native})
    f.open('gold')
    f.questionMetric('gold')
    const proof=f.history.state.tidalFrom.study
    const destination=f.history.state.tidalEntry
    assert.notEqual(destination,'source')
    assert.equal(proof.key,'study-puzzle-metric:gold')
    assert.equal(proof.entry,destination)
    assert.equal(f.slots[0].state.tidalSpot,undefined)
    assert.equal(f.slots[0].state.tidalStudyPending.token,proof.token)
    assert.equal(f.read().route.page,'atlas')
    f.read().route.update({days:30})
    assert.equal(f.history.state.tidalEntry,destination)
    assert.match(f.location.hash,/days=30/)
    for (let i=0;i<2;i++){
      f.load()
      const returned=f.step(-1)
      assert.equal(returned.route.page,'learn')
      assert.equal(returned.learn.tab,1)
      assert.equal(returned.learn.puzzle,'gold')
      assert.equal(f.active().focusKey(),'study-puzzle-metric:gold')
      f.step(1)
      assert.equal(f.history.state.tidalEntry,destination)
    }
    f.step(-1)
    const fresh=f.load()
    assert.equal(f.history.state.tidalEntry,'source')
    assert.equal(fresh.learn.tab,0)
    assert.equal(fresh.learn.puzzle,null)
    f.open('gold');f.note('private test note key for another question')
    assert.equal(f.read().learn.note,'private test note key for another question')
    assert(!JSON.stringify(f.slots).includes('private test note key'))
    f.load()
    assert.equal(f.read().learn.note,'')
    assert.equal(f.step(-1).learn.puzzle,'gold')
  }
})

test('T05/T06: abandoned, redirected, wrong or denied claims never get a study return focus',()=>{
  for(const mode of ['cancel','nested','wrong pane','wrong payload','same URL other visit','source denied','receipt denied']){
    const f=learningHistory()
    f.open('gold')
    if(mode==='cancel'||mode==='nested'){
      f.questionMetric('gold')
      f.step(-1)
      const good=f.history.state.tidalStudyPending.token
      f.trap(event=>{
        if(!event.destination.url.includes('#learn/notes'))return
        event.preventDefault()
        if(mode==='nested')f.navigate('atlas','gold')
      })
      f.note('never saved')
      if(mode==='cancel'){
        assert.equal(f.history.state.tidalStudyPending.token,good)
        f.navigate('atlas','gold')
      }
      assert.equal(f.history.state.tidalFrom,undefined)
      assert.equal(f.step(-1).learn.puzzle,'gold') // the live document did not lose what was open
      assert.equal(f.active().focusKey(),null)
      assert.equal(f.active().app.ReturnLink({page:'learn'}),null)
      assert.equal(f.load().learn.puzzle,null)
      continue
    }
    if(mode==='source denied')f.denySource(true)
    if(mode==='receipt denied')f.denyReceipt(true)
    f.questionMetric('gold')
    if(mode==='wrong pane')f.history.replaceState(f.history.state,'','#atlas/fedwatch'+exactQuery)
    if(mode==='wrong payload')f.slots[0].state.tidalStudyPending.puzzle='fedwatch'
    if(mode==='same URL other visit')f.history.pushState(f.history.state,'',f.location.hash)
    f.load()
    if(mode==='same URL other visit')assert.equal(f.step(-2).learn.puzzle,null)
    else assert.equal(f.step(-1).learn.puzzle,null)
    assert.equal(f.active().app.ReturnLink({page:'learn'}),null)
  }
})

test('T-early: only the verified static learning origin acquires focus during loading, and only once',()=>{
  for(const readerMoves of [false,true]){
    const f=learningHistory()
    f.open('gold')
    f.questionMetric('gold')
    f.setLoading(true)
    f.load()
    const returning=f.step(-1)
    assert.equal(returning.learn.puzzle,'gold')
    assert.equal(f.active().focusKey(),'study-puzzle-metric:gold')
    assert.deepEqual(f.active().focusEvents,['study-puzzle-metric:gold'])
    if(readerMoves)f.active().focusElsewhere()
    f.setLoading(false)
    assert.equal(f.active().focusKey(),readerMoves?'untouched-user-choice':'study-puzzle-metric:gold')
    assert.deepEqual(f.active().focusEvents,['study-puzzle-metric:gold'])
  }
  const generic=learningHistory()
  generic.navigate('atlas','gold',undefined,'global-search',true)
  generic.setLoading(true)
  generic.load()
  generic.step(-1)
  assert.equal(generic.active().focusKey(),null)
  assert.deepEqual(generic.active().focusEvents,[])
  generic.setLoading(false)
  assert.equal(generic.active().focusKey(),'global-search')
  const unpaired=learningHistory()
  unpaired.history.replaceState({...unpaired.history.state,tidalSpot:{key:'study-puzzle-metric:gold',top:144}},'',unpaired.location.hash)
  unpaired.setLoading(true)
  unpaired.load()
  assert.equal(unpaired.read().learn.puzzle,null)
  assert.equal(unpaired.active().focusKey(),null)
  unpaired.setLoading(false)
  assert.deepEqual(unpaired.active().focusEvents,[])
})

test('T04: built analogy controls name the historical case, observable and separate BJT/NY clock',()=>{
  const ui=runBundle({location:{href:'http://127.0.0.1/tidal-macro/#graph',hash:'#graph',protocol:'http:',
    origin:'http://127.0.0.1',pathname:'/tidal-macro/'},performance:{now:()=>0,getEntriesByType:()=>[]},
    fetch(){throw Error('unexpected network')}})
  const archive=vm.runInNewContext('('+shippedHTML.match(/var ty=(\{.*?\});/s)[1]+')')
  const views=ui.createViews({React:{createElement:plainNode,Fragment:'fragment'},events:ui.events,replay:archive,pages:{},indicators:atlas})
  const seen=new Set()
  const cases=[
    ['fed',false,'cut24','2024-09-19 02:00','2024-09-18 14:00',/短端利率.*信用利差/],
    ['etf',false,'etp24','2024-01-11 22:30',null,/申赎净流量/],
    ['oi',false,'tariff','2025-10-11 05:00','2025-10-10 17:00',/强平量.*不能核实清算链/],
    ['hike',false,'dec26','2026-12-10 03:00','2026-12-09 14:00',/政策指引.*实际利率/],
    ['cool',false,'nov26','2026-12-10 21:30',null,/增长.*现货 ETF 申赎/],
    ['priced',false,'us22','2022-09-13 20:30',null,/消息前已计价/],
    ['priced',true,'us22','2022-09-13 20:30',null,/消息前已计价/],
    ['cpi',true,'us22','2022-09-13 20:30',null,/CPI 公告.*利率预期/]
  ]
  const scenarios=vm.runInNewContext(shippedHTML.match(/Kg=(\[\{name:.*?\}\]),ij=/s)[1])
  for(const [topic,reverse,caseId,beijing,eastern,limit] of cases) {
    const event=ui.events.find(e=>e.id===caseId), actions=[]
    assert.equal(scenarios.find(e=>e.topic===topic).caseId,caseId)
    assert.equal(archive[caseId].iso,event.iso)
    assert.equal(bj(event.iso),beijing)
    const resolution=['us22','nov26'].includes(caseId)?5:240, asOf=Date.parse('2026-12-16T14:00:00Z')
    assert.deepEqual([false,true].map(disclosed=>candleSeries(event,archive[caseId],resolution,asOf,disclosed).length),
      resolution===5?[20,25]:[20,36])
    const root=views.ReplayAnalogy({caseId,topic,reverse,go(...args){actions.push(args)}})
    const rows=elements(root), action=rows.find(el=>el.tag==='button')
    const time=rows.find(el=>el.tag==='time'), date=rows.find(el=>el.props.className==='desc analogyTime')
    const key='replay-analogy:'+topic+':'+(reverse?'reverse':'forward')+':'+caseId
    const title=caseId==='tariff'?'关税消息与美股盘后观察':event.title
    assert.equal(root.props['data-case-id'],caseId)
    assert.equal(action.props['data-return'],key)
    assert(wording(action).includes(beijing.slice(0,10)+'（北京）「'+title+'」BTC/USDT 现货 K 线'))
    assert.equal(time.props.dateTime,event.iso)
    assert.equal(wording(time),beijing+' 北京时间')
    if(eastern) assert(wording(date).includes(eastern+' 美东；两地日期不同'))
    const scope=wording(rows.find(el=>el.props.className==='desc analogyScope'))
    assert.match(scope,limit)
    assert.match(scope,/收盘变化.*同一时段出现不代表因果关系/)
    if(caseId==='tariff')assert.match(wording(date),/盘后观察锚点.*不是消息首次发布时刻/)
    if(caseId==='nov26') {
      assert.match(wording(date),/2026-12-10 21:30.*统计期与口径：2026-11.*整体环比/)
      assert.doesNotMatch(wording(date),/2026-11-10/)
    }
    assert.doesNotMatch(wording(root),/8\.3%|25 bp|21,913\.52|清算放大/)
    action.props.onClick()
    assert.deepEqual(actions,[['replay',caseId,undefined,key]])
    seen.add(key)
  }
  assert.equal(seen.size,8)
  assert.match(shippedHTML,/views\.ReplayAnalogy,\{caseId:f\.caseId,topic:f\.topic,reverse:s,go:t\}/)
  assert.equal(wording(views.ReplayAnalogy({caseId:'absent',topic:'oi',go(){}})),'没有可核实的历史类比。')
})

function caseModel({graph=false,onGo}={}) {
  const location={hash:(graph?'#graph/cpi%3Aus22':'#replay/us22')+exactQuery,get href(){return 'https://fixture.invalid/'+this.hash}}
  const history={state:{tidalEntry:'origin'},replaceState(state,_,url){this.state=state;location.hash=new URL(url,location.href).hash}}
  const body={}, together=new Map(), callbacks=new Map(), buttons=new Map(), hooks=[], effects=[]
  let cursor=0, serial=0, y=0, isKeyboard=true, root
  const scrolls=[], document={body,activeElement:body,querySelector:()=>null,
    addEventListener(type,f){if(!together.has(type))together.set(type,new Set());together.get(type).add(f)},
    removeEventListener(type,f){together.get(type)?.delete(f)},
    elementFromPoint(x,h){return x>0 && h>56 && h<844?this.activeElement:body}}
  const requestAnimationFrame=f=>{callbacks.set(++serial,f);return serial}
  const window={location,innerHeight:844,requestAnimationFrame,cancelAnimationFrame:id=>callbacks.delete(id)}
  document.defaultView=window
  const emit=(type,target=document.activeElement)=>[...together.get(type)||[]].forEach(f=>f({type,target,isTrusted:true}))
  const control=(name,inside=true)=>({name,isConnected:true,ownerDocument:document,tabIndex:0,
    matches:s=>s===':focus-visible'&&isKeyboard,
    closest:s=>s==='main'?{querySelector:()=>({contains:()=>false,getBoundingClientRect:()=>({bottom:56})})}:null,
    getBoundingClientRect:()=>({left:20,right:164,width:144,top:500-y,bottom:544-y,height:44}),
    contains(node){return node===this},scrollIntoView(){scrolls.push([this.name,y]);y=100},
    focus(){document.activeElement=this;emit('focusin',this);if(inside)root.props.onFocus({target:this})}})
  const slot=initial=>hooks[cursor++]??={value:typeof initial==='function'?initial():initial}
  const React={Fragment:'fragment',createElement:plainNode,
    useState(initial){const cell=slot(initial);return [cell.value,next=>{cell.value=typeof next==='function'?next(cell.value):next}]},
    useRef(initial){return slot(()=>({current:initial})).value},
    useLayoutEffect(run,deps){const cell=slot(()=>({deps:null}))
      if(!cell.value.deps||deps.some((d,i)=>!Object.is(d,cell.value.deps[i]))){cell.value.deps=deps;effects.push(run)}}}
  const notes={hypous22:'Check both signals.','signals:us22':'美元指数,BTC/USDT'}
  const ui=runBundle({document,window,history,location,requestAnimationFrame,
    localStorage:{getItem:key=>notes[key]||null},crypto:{randomUUID:()=>'test-doc'}})
  const replay=Object.fromEntries(ui.events.map(e=>[e.id,{iso:e.iso}]))
  const views=ui.createViews({React,events:ui.events,replay,pages:{},indicators:atlas})
  const props={focus:graph?'cpi:us22':'us22',selection:{},now:Date.parse('2026-12-16T12:00:00Z'),
    go:(...args)=>onGo?.({location,history},...args)}
  const render=()=>{
    const caseElement=(graph?views.Graph:views.Replay)(props)
    cursor=0;root=caseElement.tag(caseElement.props)
    const names=new Set()
    for(const node of elements(root).filter(row=>row.tag==='button')) {
      const name=wording(node);names.add(name)
      if(!buttons.has(name))buttons.set(name,control(name))
      const button=buttons.get(name);button.node=node;button.disabled=node.props.disabled===true
      if(node.props.ref)node.props.ref.current=button
    }
    for(const [name,node] of buttons)if(!names.has(name)) {
      node.isConnected=false
      if(document.activeElement===node)document.activeElement=body
      buttons.delete(name)
    }
    for(const effect of effects.splice(0))effect()
  }
  render()
  return {history,location,press(name,beforeCommit,isTrusted=true){const b=buttons.get(name);assert(b&&!b.disabled,name)
    b.node.props.onClick({currentTarget:b,isTrusted});beforeCommit?.();render()},
    input(name,handler,props={}){
      const b=buttons.get(name)
      let prevented=false
      b.node.props[handler]({currentTarget:b,isTrusted:true,button:0,cancelable:true,
        preventDefault(){prevented=true},...props})
      return prevented
    },
    focus(name){buttons.get(name).focus()},pointer(){isKeyboard=false},
    userScroll(at,type){if(type)emit(type);y=at},outside(){control('reader next',false).focus()},
    frame(){for(const [id,f] of [...callbacks])if(callbacks.delete(id))f()},
    status:()=>({focus:document.activeElement.name||'BODY',y,scrolls:[...scrolls],pending:callbacks.size})}
}

test('INT-140-04: only a focused, trusted primary tap may suppress compatibility mouse blur',()=>{
  const submit='提交盲测并核验',hide='隐藏后续行情',browse='仅查看 · 揭晓实际结果与行情'
  const touch={isPrimary:true,pointerType:'touch'}
  const f=caseModel()
  f.press('高于预期')
  f.pointer()
  for (const [name,next] of [[submit,hide],[hide,browse],[browse,hide]]) {
    f.focus(name)
    assert.equal(f.input(name,'onPointerDown',touch),false)
    assert.equal(f.input(name,'onMouseDown'),true)
    assert.equal(f.input(name,'onMouseDown'),false)
    f.press(name)
    assert.equal(f.status().focus,next)
  }
  for (const [pointer,mouse,interrupt] of [
    [{pointerType:'mouse'}],[{pointerType:'pen'}],[{isPrimary:false}],[{isTrusted:false}],
    [{defaultPrevented:true}],[{button:2}],[{},{button:2}],[{},{isTrusted:false}],
    [{},{cancelable:false}],[{},{defaultPrevented:true}],
    [{},{},'onBlur'],[{},{},'onPointerCancel'],[{},{},'other'],[{},{},'unfocused']
  ]) {
    const g=caseModel()
    if (interrupt!=='unfocused') g.focus(browse)
    g.input(browse,'onPointerDown',{...touch,...pointer})
    if (interrupt==='other') g.outside()
    else if (interrupt==='unfocused') g.focus(browse)
    else if (interrupt) g.input(browse,interrupt)
    assert.equal(g.input(browse,'onMouseDown',mouse),false)
    if (interrupt==='other') {
      g.press(browse)
      assert.equal(g.status().focus,'reader next')
    }
  }
  const script=caseModel()
  script.focus(browse)
  script.press(browse,undefined,false)
  script.frame();script.frame()
  assert.equal(script.status().focus,'BODY')
})

test('T01/T02: the actual managed frame shows replacement but never recaptures a reader',()=>{
  const submit='提交盲测并核验',hide='隐藏后续行情',browse='仅查看 · 揭晓实际结果与行情'
  for(const [modality,from,to,input,expected] of [
    ['key',submit,hide,'none',0],['key',submit,hide,'wheel',850],['key',hide,browse,'wheel',850],
    ['key',submit,hide,'earlyWheel',850],['key',submit,hide,'lateWheel',850],
    ['key',submit,hide,'outside',850],['pointer',browse,hide,'pointerdown',850],
    ['pointer',hide,browse,'touchstart',850],['pointer',browse,hide,'geometry',100],
    ['unfocused',browse,hide,'none',0]
  ]) {
    const f=caseModel()
    f.press('高于预期')
    if(from===hide)f.press(submit)
    if(modality!=='key')f.pointer()
    if(modality!=='unfocused')f.focus(from)
    f.frame();f.frame();f.press(from,()=>{
      if(input==='geometry')f.userScroll(850)
      if(input==='earlyWheel')f.userScroll(850,'wheel')
    })
    f.frame()
    const moved=input==='earlyWheel'||modality==='unfocused'?'BODY':to
    assert.equal(f.status().focus,moved,[from,input].join(':'))
    if(input==='outside'){f.userScroll(850,'wheel');f.outside()}
    if(input==='lateWheel'){f.frame();f.frame();f.userScroll(850,'wheel')}
    if(['wheel','pointerdown','touchstart'].includes(input))f.userScroll(850,input)
    f.frame();f.frame();f.frame()
    assert.deepEqual(f.status(),{focus:input==='outside'?'reader next':moved,
      y:expected,scrolls:input==='geometry'?[[to,850]]:[],pending:0},[from,input].join(':'))
  }
})

test('T03: replay commits its replacement focus before the first paint and cancels any borrowed turn',()=>{
  const browse='仅查看 · 揭晓实际结果与行情',hide='隐藏后续行情'
  const normal=caseModel()
  normal.focus(browse)
  normal.press(browse,()=>assert.equal(normal.status().focus,browse))
  // No animation frame has been flushed. The actual built layout callback
  // has already focused the replacement rather than leaving it on BODY.
  assert.equal(normal.status().focus,hide)
  normal.userScroll(850,'wheel')
  normal.frame();normal.frame();normal.frame()
  assert.deepEqual(normal.status(),{focus:hide,y:850,scrolls:[],pending:0})
  normal.press(hide)
  assert.equal(normal.status().focus,browse)
  normal.frame();normal.frame();normal.frame()
  assert.equal(normal.status().pending,0)
  for(const takeControl of ['focus','touch','route']) {
    const interrupted=caseModel()
    interrupted.focus(browse)
    interrupted.press(browse,()=>{
      if(takeControl==='focus')interrupted.outside()
      if(takeControl==='touch')interrupted.userScroll(850,'touchstart')
      if(takeControl==='route') {
        interrupted.history.state={tidalEntry:'another slot'}
        interrupted.location.hash='#learn'+exactQuery
      }
    })
    interrupted.frame();interrupted.frame();interrupted.frame()
    // This virtual route deliberately keeps the stale component mounted
    // until its own render: the old still-connected control must not be
    // displaced by the previous route's managed request.
    assert.deepEqual(interrupted.status(),{focus:takeControl==='focus'?'reader next':takeControl==='route'?browse:'BODY',
      y:takeControl==='touch'?850:0,scrolls:[],pending:0},takeControl)
  }
})

test('T03: focusable soft search receipts must not authorize training writes',()=>{
  const exact='#replay/us22'+exactQuery
  for(const mode of ['owned','soft','originMismatch','originPageMismatch','noReceipt','wrongHash','wrongEntry','sameEntry','differentCase']) {
    const f=caseModel({graph:true,onGo({history,location},...args){
      assert.deepEqual(args,['replay','us22',undefined,'case-next:us22',true])
      location.hash=mode==='differentCase'?exact.replace('us22','nov26'):exact
      history.state={tidalEntry:mode==='sameEntry'?'origin':'dest'}
      if(mode!=='soft')history.state.tidalFrom={
        page:mode==='originPageMismatch'?'home':'graph',entry:mode==='originMismatch'?'other':'origin'}
      if(mode!=='noReceipt')return {hash:mode==='wrongHash'?exact.replace('days=7','days=30'):location.hash,
        entry:mode==='wrongEntry'?'other':history.state.tidalEntry}
    }})
    f.press('高于预期');f.press('提交盲测并核验');f.press('在历史 K 线上验证 →')
    const saved=f.history.state.trainingReveal
    assert.equal(saved?.choice,mode==='owned'?'higher':undefined,mode)
    assert.equal(saved?.reveal?.mode,mode==='owned'?'trained':undefined,mode)
  }
})

test('T03/S6: built router verifies native and early receipts without fake origins or reader scroll',()=>{
  const modes=[
    ['mature normal','complete',true,null,null,true,true],
    ['early normal','interactive',true,null,null,true,true],
    ['no API early readonly','interactive',false,'deny','allow',true,false],
    ['no API mature metadata readonly','complete',false,null,'allow',true,false],
    ['early push-only denied','interactive',true,'deny','allow',true,false],
    ['mature rejected','complete',true,null,'cancel',false,false],
    ['early readonly rejected','interactive',false,'deny','reject',false,false],
    ['early readonly diverted','interactive',false,'deny','other',false,false],
    ['mature native same URL reentry','complete',true,null,'same',false,false],
    ['mature native different days','complete',true,null,'different',false,false],
    ['early cancel throws, no fallback','interactive',true,'cancel',null,false,false],
    ['early same URL reentry throws, no fallback','interactive',true,'same',null,false,false],
    ['early other days reentry throws, no fallback','interactive',true,'different',null,false,false],
    ['early denied then fallback same URL reentry','interactive',true,'deny','same',false,false],
    ['early denied then fallback different days','interactive',true,'deny','different',false,false],
  ]
  for(const [page,id,key,label] of [['asset','mu','global-search','home'],['replay','us22','case-next:us22','graph/cpi%3Aus22']]) {
    for(const [name,ready,hasAPI,historyPolicy,fragmentPolicy,wantReceipt,wantOrigin] of modes) {
      const start='#'+label+exactQuery, target='#'+page+'/'+id+exactQuery
      const tag=[page,name].join(':')
      const log=[], listeners=new Set(), rows=[{hash:start,state:{tidalEntry:'source'}}]
      let index=0, seenFirst=false
      const navigation={addEventListener(_,fn){listeners.add(fn)},removeEventListener(_,fn){listeners.delete(fn)}}
      const source={dataset:{return:key},getBoundingClientRect:()=>({top:200})}
      const window={navigation:hasAPI?navigation:undefined,scrollTo(...args){log.push(['scroll',...args])}}
      const document={readyState:ready,getElementById:()=>source,querySelector:()=>null,querySelectorAll:q=>q.startsWith('.viewport ')?[source]:[]}
      const location={get hash(){return rows[index].hash},set hash(hash){physical(hash,'fragment')},
        get href(){return 'https://example.invalid/tidal-macro/'+this.hash}}
      function physical(hash,method,state=null) {
        if(method==='fragment'&&hash===location.hash)return
        log.push([method,hash])
        let type=method==='push'?historyPolicy:fragmentPolicy
        if(method==='fragment' && !['reject','other'].includes(type) && seenFirst)type='allow'
        if(type==='deny')throw Error('test disallows pushState')
        if(type==='reject')return
        if(type==='other')hash=hash.replace('days=7&','days=30&')
        const event={navigationType:'push',hashChange:method==='fragment',defaultPrevented:false,
          destination:{sameDocument:true,url:new URL(hash,location.href).href}}
        // Simulate an earlier native listener, which may call into a
        // completely independent fragment before this event is observed.
        if(['cancel','same','different'].includes(type)&&!seenFirst) {
          seenFirst=true;event.defaultPrevented=true
          if(type!=='cancel')location.hash=type==='same'?hash:hash.replace('days=7&','days=30&')
        }
        for(const fn of [...listeners])fn(event)
        if(event.defaultPrevented){if(method==='push')throw Error('cancelled by earlier capture');return}
        rows.splice(++index,Infinity,{hash,state})
      }
      const readonly=!hasAPI&&name.includes('readonly')
      const history={get state(){return rows[index].state},pushState(state,_,url){physical(url,'push',state)},
        replaceState(state,_,uri){
          if(readonly&&index)throw Error('test file cannot attach metadata')
          rows[index]={hash:new URL(uri,location.href).hash,state}
        }}
      const ui=runBundle({document,window,location,history,crypto:{randomUUID:()=>tag}})
      const React={useState:initial=>[initial(),()=>{}],useRef:current=>({current}),useLayoutEffect(){}}
      const app=ui.createViews({React,events:ui.events,pages:{home:1,asset:1,graph:1,replay:1},replay:{},indicators:[]})
      const series=Object.fromEntries(['btc','nasdaq','gold','usd','mu'].map(k=>[k,{}]))
      const router=app.useRoute(series,false)
      const receipt=router.navigate(page,id,undefined,key,true)
      assert.equal(Boolean(receipt),wantReceipt,tag)
      assert.equal(Boolean(history.state?.tidalFrom),wantOrigin,tag)
      assert.equal(log.filter(([event])=>event==='scroll').length,wantReceipt?1:0,tag)
      assert.equal(listeners.size,0,tag+' releases transient observer')
      assert.equal(rows[0].state.tidalEntry,'source',tag)
      if(receipt) {
        assert.equal(location.hash,target,tag)
        assert.equal(receipt.hash,target,tag)
        assert.notEqual(receipt.entry,'source',tag)
      }
      if(wantOrigin)assert.equal(history.state.tidalFrom.entry,'source',tag)
      if(name.startsWith('early cancel throws'))assert(!log.some(([x])=>x==='fragment'),tag)
      if(name.includes('readonly')&&!wantOrigin)assert.equal(history.state?.tidalFrom,undefined,tag)
      if(name.includes('diverted')||name.includes('different days')||name.includes('other days'))assert.match(location.hash,/days=30&/,tag)
      if(name==='mature native same URL reentry'||name==='early denied then fallback same URL reentry')assert.equal(location.hash,target,tag)
    }
  }
})

test('T03: each submitted evidence snapshot is immutable, exact, and absent from history and other documents',()=>{
  const doc=createTrainingChains('original-document')
  const a=doc.enter('us22'), linked=doc.enter('us22',doc.capture(a)), b=doc.enter('us22')
  assert.equal(a,linked)
  const one='first private rationale',two='second private rationale'
  const signalsA=cpiSignals.slice(2,4), signalsB=cpiSignals.slice(0,2)
  const draftA=openTraining('trained','higher',one,signalsA,true)
  const draftB=openTraining('trained','lower',two,signalsB,true)
  const first=doc.submit(a,draftA,one), second=doc.submit(linked,draftB,two)
  assert.notEqual(first.submissionId,second.submissionId)
  const firstState=doc.capture(a,{...first,text:one,reason:one,private:{one}},'higher')
  const secondState=doc.capture(linked,{...second,text:two},'lower')
  assert(!JSON.stringify([firstState,secondState]).includes('private rationale'))
  assert.deepEqual(Object.keys(firstState.reveal),['mode','direction','signals','submissionId'])
  const kept=doc.submission(a,doc.restore(a,firstState))
  assert.equal(kept.text,one)
  assert.deepEqual(kept.signals,signalsA)
  assert.equal(doc.submission(linked,doc.restore(linked,secondState)).text,two)
  assert.throws(()=>kept.signals.pop(),TypeError)
  draftA.signals.pop()
  assert.deepEqual(kept.signals,signalsA)
  assert.equal(doc.submission(b,first),null)
  assert.equal(doc.submission(a,{...first,direction:'same'}),null)
  assert.equal(doc.submission(a,{...first,signals:signalsB}),null)
  assert.equal(doc.submission(a,{...first,submissionId:second.submissionId}),null)
  assert.equal(doc.submit(a,openTraining('browse',null,one,signalsA,true),one),null)
  assert.equal(doc.submit(a,first,'   '),null)
  assert.deepEqual(doc.capture(a,{mode:'browse',text:one}).reveal,{mode:'browse'})
  for(const id of ['new-tab','refresh','original-document']) {
    const fresh=createTrainingChains(id)
    const chain=fresh.enter('us22',firstState)
    assert.equal(fresh.submission(chain,first),null)
    assert.equal(fresh.restore(chain,firstState),null)
  }
  doc.restart(b)
  assert.equal(doc.submission(a,first),kept)
  doc.restart(a)
  assert.equal(doc.submission(a,first),null)
  assert.equal(doc.submission(a,second),null)
  assert.equal(doc.restore(a,firstState),null)
})

function historyTrainingSession(documentId,storage,where='#graph/cpi%3Aus22'+exactQuery,initial={tidalEntry:'A'}) {
  const slots=[{hash:where,state:initial}]
  let at=0,activeHooks,offset=0,lastKey,caseHooks=[],notesHooks=[],denied=false,historyWrite='',blockFragment=false
  const visit=node=>{slots.splice(++at,Infinity,node)}
  const location={get hash(){return slots[at].hash},set hash(hash){if(!blockFragment && hash!==this.hash)visit({hash,state:null})},
    get href(){return 'https://example.invalid/tidal-macro/'+this.hash}}
  const history={get state(){return slots[at].state},
    replaceState(state,_,url){
      if(historyWrite==='deny')throw Error('fixture denied replaceState')
      if(historyWrite!=='silent')slots[at]={hash:new URL(url,location.href).hash,state:structuredClone(state)}
    },
    pushState(state,_,url){visit({hash:new URL(url,location.href).hash,state:structuredClone(state)})}}
  const body={}, trigger={dataset:{return:'case-next:us22'},getBoundingClientRect:()=>({top:235})}
  const document={readyState:'complete',body,activeElement:body,querySelector:()=>null,querySelectorAll:q=>
    q.startsWith('.viewport ')?[trigger]:[]}
  const localStorage={getItem:key=>storage.get(key)??null,
    setItem(key,value){if(denied)throw Error('test storage denied');storage.set(key,value)}}
  const ui=runBundle({document,location,history,window:{location,scrollTo(){}},localStorage,crypto:{randomUUID:()=>documentId}})
  const React={Fragment:'fragment',createElement:plainNode,
    useState(init){const slot=activeHooks[offset++]??={value:typeof init==='function'?init():init}
      return [slot.value,v=>{slot.value=typeof v==='function'?v(slot.value):v}]},
    useRef(current){return activeHooks[offset++]??={current}},useLayoutEffect(){},useEffect(){}}
  const rendering=(hooks,run)=>{activeHooks=hooks;offset=0;return run()}
  const app=ui.createViews({React,events:ui.events,replay:Object.fromEntries(ui.events.map(e=>[e.id,{iso:e.iso}])),
    pages:{home:1,news:1,replay:1,graph:1,calendar:1},indicators:atlas})
  const route=()=>rendering([],()=>app.useRoute(Object.fromEntries(['btc','nasdaq','gold','usd'].map(k=>[k,{}])),false))
  function render() {
    const current=route()
    if(!['graph','replay'].includes(current.page)) {lastKey=null;caseHooks=[];notesHooks=[];return null}
    const component=current.page==='graph'?app.Graph:app.Replay
    const row=component({focus:current.focus,go:current.navigate,update:current.update,selection:current.selection,
      now:Date.parse('2026-12-16T12:00:00Z')})
    if(lastKey!==row.props.key){lastKey=row.props.key;caseHooks=[];notesHooks=[]}
    const root=rendering(caseHooks,()=>row.tag(row.props))
    const memo=elements(root).find(n=>typeof n.tag==='function'&&n.props.setSignals)
    const inputs=elements(rendering(notesHooks,()=>memo.tag(memo.props)))
    const note=inputs.find(n=>n.tag==='textarea')
    const audit=elements(root).find(n=>typeof n.tag==='function'&&n.props.audit)
    return {root,note,inputs,audit}
  }
  return {history,location,deny(){denied=true},denyHistory(mode){historyWrite=mode},
    cancelFragment(value){blockFragment=value},move(delta){at+=delta;assert(at>=0&&at<slots.length);render()},
    copySameSlotData(){history.pushState({...history.state,tidalEntry:'different-native-slot'},'',location.href);render()},
    changeCase(id){
      const row=elements(render().root).find(n=>typeof n.tag==='function'&&n.props.change&&n.props.event)
      const input=row.tag(row.props)
      assert.equal(input.tag,'select')
      input.props.onChange({target:{value:id}});render()
    },
    go(page,id){route().navigate(page,id);render()},
    press(name){const action=elements(render().root).find(n=>n.tag==='button'&&wording(n)===name)
      assert(action&&!action.props.disabled,name);action.props.onClick({});render()},
    note(value){const t=render().note;assert(!t.props.readOnly);t.props.onChange({target:{value}})},
    toggle(name){const label=render().inputs.find(n=>n.tag==='label'&&n.children.includes(name))
      const input=elements(label).find(n=>n.tag==='input');assert(input&&!input.props.disabled,name);input.props.onChange()},
    journal:()=>structuredClone(slots),
    view(){
      const {root,note,inputs,audit}=render()
      const tag=elements(root).find(n=>n.tag==='span'&&n.props.className==='tag')
      return {tag:wording(tag),value:note.props.value,readonly:note.props.readOnly,
        picks:inputs.filter(n=>n.tag==='label'&&elements(n).some(k=>k.tag==='input'&&k.props.checked)).map(wording),
        audited:audit?Array.from(audit.props.signals):null}
    }}
}

test('T03: real Case/router Back and Forward show A exactly after B edits or removes shared drafts',()=>{
  const storage=new Map(), a='A-提交当时的依据', b='B-改用短端利率'
  const f=historyTrainingSession('practice-tab',storage)
  const initial=['美元指数','BTC/USDT'], revised=['政策利率预期','美债 2 年期收益率']
  f.press('高于预期');f.note(a)
  for(const name of initial)f.toggle(name)
  f.press('提交盲测并核验')
  assert.deepEqual(f.view(),{tag:'已提交盲测',value:a,readonly:true,picks:initial,audited:initial})
  f.press('在历史 K 线上验证 →')
  const linked=f.history.state.trainingReveal.reveal.submissionId
  assert.deepEqual(f.view(),{tag:'已提交盲测',value:a,readonly:true,picks:initial,audited:initial})
  f.go('replay','cpi26');f.go('replay','us22')
  assert.equal(f.view().tag,'当时已知')
  assert.equal(f.history.state.trainingReveal,undefined)
  f.press('低于预期');f.note(b)
  for(const name of [...initial,...revised])f.toggle(name)
  // Removing or replacing a shared signal must not change the old result.
  f.toggle(revised[1])
  assert.deepEqual(f.view(),{tag:'当时已知',value:b,readonly:false,picks:[revised[0]],audited:null})
  f.move(-3)
  assert.equal(f.history.state.tidalEntry,'A')
  assert.equal(f.history.state.trainingReveal.reveal.submissionId,linked)
  assert.deepEqual(f.view(),{tag:'已提交盲测',value:a,readonly:true,picks:initial,audited:initial})
  assert(!JSON.stringify(f.journal()).includes(a))
  assert(!JSON.stringify(f.journal()).includes(b))
  assert.deepEqual(Object.fromEntries(storage),{hypous22:b,'signals:us22':revised[0]})
  f.move(1);assert.deepEqual(f.view(),{tag:'已提交盲测',value:a,readonly:true,picks:initial,audited:initial})
  f.move(2);assert.equal(f.view().value,b)
  f.move(-3)
  for(const id of ['new-tab','reloaded-tab']) {
    const copy=historyTrainingSession(id,storage,f.location.hash,structuredClone(f.history.state))
    assert.deepEqual(copy.view(),{tag:'当时已知',value:b,readonly:false,picks:[revised[0]],audited:null})
  }
  f.press('隐藏后续行情')
  assert.deepEqual(f.view(),{tag:'当时已知',value:b,readonly:false,picks:[revised[0]],audited:null})
  f.press('仅查看 · 揭晓历史数据')
  assert.equal(f.view().tag,'仅查看 · 未计入盲测')
  assert.equal(f.view().value,b)
  assert(!f.history.state.trainingReveal?.reveal?.submissionId)
  f.move(1)
  assert.equal(f.view().tag,'当时已知','restarting A expires only its linked prior receipt')
  f.move(2)
  assert.equal(f.view().value,b)
})

test('T03: retraining uses latest available shared drafts but keeps local input on a denied write',()=>{
  const storage=new Map([['hypous22','older shared draft'],['signals:us22','美元指数,BTC/USDT']])
  const f=historyTrainingSession('readonly-draft-tab',storage)
  f.deny();f.note('just typed');f.toggle('BTC/USDT');f.toggle('政策利率预期')
  f.press('高于预期');f.press('提交盲测并核验')
  assert.deepEqual(f.view().picks,['政策利率预期','美元指数'])
  assert.deepEqual(f.view().audited,['美元指数','政策利率预期'])
  storage.set('hypous22','changed in an independent tab')
  f.press('隐藏后续行情')
  assert.equal(f.view().value,'just typed')
  assert.deepEqual(f.view().picks,['政策利率预期','美元指数'])

  const next=new Map([['hypous22','previous'],['signals:us22','美元指数,BTC/USDT']])
  const g=historyTrainingSession('clear-draft-tab',next)
  g.press('高于预期');g.press('提交盲测并核验')
  next.clear()
  g.press('隐藏后续行情')
  assert.equal(g.view().value,'')
  assert.deepEqual(g.view().picks,[])
})

test('T03: an accepted disclosure survives ordinary navigation to another case or to the calendar, in exactly its slot',()=>{
  const picks=['美元指数','BTC/USDT']
  function train(f,note,choice='高于预期') {
    f.press(choice); f.note(note); f.press('提交盲测并核验')
  }
  const seed=()=>new Map([['hypous22',''],['signals:us22',picks.join(',')]])
  for(const mode of ['trained picker','browse picker','new attempt calendar','non-CPI picker']){
    const f=historyTrainingSession('ordinary '+mode,seed(),
      mode==='non-CPI picker'?'#replay/etp24'+exactQuery:undefined)
    const from=f.location.hash, before=f.journal().length
    let text='First explanation'
    if(mode==='trained picker'||mode==='new attempt calendar')train(f,text)
    if(mode==='browse picker')f.press('仅查看 · 揭晓历史数据')
    if(mode==='non-CPI picker')f.press('揭晓实际结果与行情')
    let retired
    if(mode==='new attempt calendar'){
      retired=f.history.state.trainingReveal.reveal.submissionId
      f.press('隐藏后续行情')
      assert.equal(f.history.state.trainingReveal.reveal,null)
      text='New explanation after restarting'
      train(f,text,'低于预期')
    }
    assert.equal(f.journal().length,before,mode)
    assert.equal(f.location.hash,from,mode)
    const actual=f.history.state.trainingReveal
    assert.equal(actual.entry,'A',mode)
    const trained=mode==='trained picker'||mode==='new attempt calendar'
    assert.equal(actual.reveal.mode,trained?'trained':'browse',mode)
    assert(!JSON.stringify(actual).includes(text),mode)
    if(retired)assert.notEqual(actual.reveal.submissionId,retired)
    const exposed=f.view()
    if(trained){
      assert.equal(exposed.value,text,mode)
      assert.deepEqual(exposed.audited,picks,mode)
    }else assert.equal(actual.reveal.submissionId,undefined,mode)
    if(mode==='new attempt calendar')f.press('返回日历 ↗')
    else f.changeCase(mode==='non-CPI picker'?'us22':'cpi26')
    const target=f.location.hash
    assert.notEqual(target,from,mode)
    assert.equal(f.history.state?.trainingReveal,undefined,mode)
    if(mode!=='new attempt calendar')assert.equal(f.view().tag,'当时已知',mode)
    f.move(-1)
    assert.equal(f.location.hash,from,mode)
    assert.equal(f.history.state.tidalEntry,'A',mode)
    assert.deepEqual(f.view(),exposed,mode)
    f.move(1)
    assert.equal(f.location.hash,target,mode)
    assert.equal(f.history.state?.trainingReveal,undefined,mode)
    f.move(-1)
    assert.deepEqual(f.view(),exposed,mode)
    const fresh=historyTrainingSession('reloaded '+mode,seed(),from,structuredClone(f.history.state))
    assert.equal(fresh.view().tag,'当时已知',mode)
  }
})

test('T03: cancellation keeps the source result, a copied same-document entry cannot adopt it, and storage denial is local',()=>{
  const picks=['美元指数','BTC/USDT']
  const start=()=>new Map([['hypous22','reason used for this activation'],['signals:us22',picks.join(',')]])
  const f=historyTrainingSession('same document slots',start())
  f.press('高于预期');f.press('提交盲测并核验')
  const source=f.location.hash,state=f.history.state.trainingReveal, count=f.journal().length
  f.cancelFragment(true)
  f.changeCase('cpi26')
  assert.equal(f.location.hash,source)
  assert.equal(f.journal().length,count)
  assert.equal(f.view().tag,'已提交盲测')
  assert.deepEqual(f.history.state.trainingReveal,state)
  f.cancelFragment(false)
  f.copySameSlotData()
  assert.equal(f.location.hash,source)
  assert.equal(f.history.state.tidalEntry,'different-native-slot')
  assert.deepEqual(f.history.state.trainingReveal,state,'fixture reuses the old opaque payload but not the visit')
  assert.equal(f.view().tag,'当时已知')
  assert.equal(f.view().audited,null)
  f.move(-1)
  assert.equal(f.view().tag,'已提交盲测')

  for(const failure of ['deny','silent']){
    const g=historyTrainingSession('write refusal '+failure,start())
    g.press('高于预期');g.denyHistory(failure)
    g.press('提交盲测并核验')
    assert.equal(g.view().tag,'已提交盲测',failure)
    assert.equal(g.view().readonly,true,failure)
    assert.equal(g.history.state.trainingReveal.reveal,null,failure)
    g.changeCase('cpi26')
    assert.equal(g.view().tag,'当时已知',failure)
    g.move(-1)
    assert.equal(g.view().tag,'当时已知','a rejected record never claims persistence')
  }
})

test('only an empty replay id selects the default case; unknown links never mount its training view',()=>{
  const ui=runBundle({location:{hash:'#replay/not-a-case'},history:{state:null}})
  const replay={cpi26:{},cut24:{}}
  const views=ui.createViews({React:{createElement:plainNode,Fragment:'fragment'},events:ui.events,replay,pages:{},indicators:atlas})
  const open=focus=>views.Replay({focus,go(){}})
  assert.equal(open('').props.event.id,'cpi26')
  assert.equal(open('cut24').props.event.id,'cut24')
  assert.notEqual(open('similar').tag,open('').tag)
  for(const focus of ['not-a-case','CPI26','constructor','__proto__',' ']){
    const view=open(focus)
    assert.equal(view.tag,'section')
    assert.equal(view.props['data-unavailable-case'],'')
    assert.match(wording(view),/未收录此案例/)
    assert.match(wording(view),/返回日历/)
    assert(!elements(view).some(node=>node.props.event||node.tag===open('').tag))
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {atlas} from '../content/atlas.ts'
import {bj} from '../lib/events.ts'
import {pathFor,verdict} from '../ui/cpi.js'
import {checklistDestination} from '../ui/studyPlan.js'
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

test('T03 + N01: ordinary navigation carries neither legacy reference nor private choice or disclosure',()=>{
  const assets=Object.fromEntries(['btc','nasdaq','gold'].map(key=>[key,{points:[['2026-12-15',1]]}]))
  const pages={home:0,replay:1,graph:2,calendar:3,cross:4}
  const react={useState:f=>[f(),()=>{}],useRef:current=>({current}),useEffect(){},useLayoutEffect(){}}
  const stamp='days=7&assets=btc%2Cnasdaq'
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

import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {setImmediate} from 'node:timers/promises'
import {createReader,createSnapshotRefresh,startupInterrupted} from '../ui/refresh.js'

const official='https://disketr.github.io/tidal-macro/'
const time='2026-12-13T05:00:00Z'
const initial={
  market:{asOf:time,series:{btc:{points:[['2026-12-13',1]]}}},
  news:{checked:time,items:[{}]},calendar:{checked:time,items:[{}]}
}
const hash=s=>createHash('sha256').update(s).digest('hex')
const files=Object.fromEntries(Object.entries(initial).map(([key,value])=>[key,hash(JSON.stringify(value))]))
const version={marketAt:time,newsAt:time,built:time,hash:hash('release'),files,reportHash:hash('report')}
const reply=key=>Response.json(key==='version'?version:initial[key])
const batch=['version','market','news','calendar','version']

function fixture(t,{url=official,pages=true}={}) {
  const window=new EventTarget(),document=Object.assign(new EventTarget(),{hidden:false}),navigator={onLine:true}
  for (const [key,value] of Object.entries({location:new URL(url),window,document,navigator})) {
    const saved=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>saved?Object.defineProperty(globalThis,key,saved):delete globalThis[key])
  }
  t.mock.timers.enable({apis:['setTimeout']})
  const first=new AbortController(),mounted=new AbortController()
  let generation=0,initializing=true,intercept
  const calls=[],commits=[],states=[]
  function local(value,reason) {
    if (initializing) first.abort(reason)
    initializing=false
    if (value) generation++
    states.push(value?'local':'synced')
  }
  const read=createReader({clock:()=>Date.parse(time),storage:()=>null,subtle:null,request:(key,{signal})=>{
    calls.push(key)
    return intercept?.(key,signal) ?? reply(key)
  }})
  const React={useRef:current=>({current}),useState:x=>[x,()=>{}]}
  const {refresh}=createSnapshotRefresh(React,read)({
    pages,url:key=>key,initial,commit:value=>commits.push(value),setLocal:local,notify:()=>{},
    beginSync() {
      const id=generation,signal=initializing?first.signal:undefined
      return {generation:id,signal,lifetime:mounted.signal,active:()=>id===generation && !signal?.aborted}
    }
  })
  window.addEventListener('offline',()=>local(true,startupInterrupted))
  setTimeout(()=>{if (initializing) local(true,startupInterrupted)},8000)
  return {
    calls,commits,states,refresh,unmount:()=>mounted.abort(),
    route:fn=>{intercept=fn},
    online:value=>{navigator.onLine=value;window.dispatchEvent(new Event(value?'online':'offline'))},
    hide:value=>{document.hidden=value;document.dispatchEvent(new Event('visibilitychange'))},
    advance:async ms=>{t.mock.timers.tick(ms);await setImmediate()}
  }
}

test('Pages startup abandons an uncooperative fetch at 8s and accepts a slow verified retry only once',async t=>{
  const f=fixture(t)
  const holds=[]
  f.route((key,signal)=>{
    if (key==='market') {
      const gate=Promise.withResolvers()
      holds.push({signal,gate})
      return gate.promise
    }
  })
  const pending=f.refresh()
  await f.advance(7999)
  assert(!holds[0].signal.aborted)
  await f.advance(1)
  await pending
  assert(holds[0].signal.aborted)
  assert.deepEqual(f.states,['local'])
  await f.advance(1499)
  assert.equal(holds.length,1)
  await f.advance(1)
  await f.advance(12000)
  assert(!holds[1].signal.aborted)
  assert.equal(f.commits.length,0)
  holds[1].gate.resolve(reply('market'))
  await f.advance(0)
  holds[0].gate.resolve(reply('market'))
  await f.advance(45000)
  assert.deepEqual(f.calls,[...batch.slice(0,-1),...batch])
  assert.deepEqual(f.states,['local','synced'])
  assert.equal(f.commits.length,1)
  assert.deepEqual(f.commits[0].version,version)
})

test('A 20s timeout releases the busy slot for the last retry without waiting for the old marker',async t=>{
  const f=fixture(t),signals=[]
  f.route((key,signal)=>{
    if (key==='version' && signals.length<2) {
      signals.push(signal)
      return new Promise(()=>{})
    }
  })
  void f.refresh()
  for (const ms of [8000,1500,19999]) await f.advance(ms)
  assert(!signals[1].aborted)
  await f.advance(1)
  assert(signals[1].aborted)
  await f.advance(3999)
  assert.deepEqual(f.calls,['version','version'])
  await f.advance(1)
  assert.deepEqual(f.calls,['version','version',...batch])
  assert.equal(f.commits.length,1)
})

test('Transient failures get at most two retries and a later regular poll cannot rearm them',async t=>{
  const f=fixture(t)
  f.route(()=>{
    if (f.calls.length===1) throw new TypeError('Network request failed')
    return new Response('',{status:503})
  })
  await f.refresh()
  await f.advance(1500)
  await f.advance(4000)
  await f.advance(60000)
  assert.equal(f.calls.length,3)
  await f.refresh()
  await f.advance(60000)
  assert.equal(f.calls.length,4)
  assert.equal(f.commits.length,0)
})

test('Manual sync supersedes a pending timer or a stalled retry, without a second automatic commit',async t=>{
  for (const running of [false,true]) await t.test(running?'running':'queued',async t=>{
    const f=fixture(t)
    f.route(()=>new Response('',{status:503}))
    await f.refresh()
    let superseded
    if (running) {
      f.route((key,signal)=>{superseded=signal;return new Promise(()=>{})})
      await f.advance(1500)
    }
    f.route(null)
    await f.refresh(true)
    await f.advance(60000)
    if (running) assert(superseded.aborted)
    assert.equal(f.calls.length,running?7:6)
    assert.equal(f.commits.length,1)
    assert.deepEqual(f.states,['local','synced'])
  })
})

test('Offline or hidden pages wait for both conditions, then use only the remaining retry budget',async t=>{
  const f=fixture(t)
  f.online(false)
  await f.refresh()
  f.hide(true)
  f.online(true)
  await f.advance(70000)
  assert.equal(f.calls.length,0)
  f.hide(false)
  await f.advance(1499)
  assert.equal(f.calls.length,0)
  let signal
  f.route((key,s)=>{signal=s;return new Promise(()=>{})})
  await f.advance(1)
  f.hide(true)
  await f.advance(8000)
  assert(signal.aborted)
  f.route(null)
  f.hide(false)
  await f.advance(3999)
  assert.equal(f.calls.length,1)
  await f.advance(1)
  assert.deepEqual(f.calls,['version',...batch])
  assert.equal(f.commits.length,1)
})

test('Only transient failures on the official Pages document may schedule short retries',async t=>{
  for (const [name,options,intercept] of [
    ['file',{url:'file:///offline/index.html'},null],
    ['private',{url:'http://127.0.0.1:3188/',pages:false},null],
    ['local Pages mirror',{url:'http://127.0.0.1/tidal-macro/'},null],
    ['429',{},()=>new Response('',{status:429,headers:{'Retry-After':'300'}})],
    ['invalid marker',{},()=>Response.json({hash:'wrong'})],
    ['wrong body',{},key=>key==='calendar'?Response.json({items:[]}):reply(key)]
  ]) await t.test(name,async t=>{
    const f=fixture(t,options)
    f.route(intercept || (()=>new Response('',{status:503})))
    await f.refresh()
    const count=f.calls.length
    await f.advance(60000)
    if (name==='429') await f.refresh(true)
    assert.equal(f.calls.length,count)
    assert.equal(f.commits.length,0)
  })
})

test('Unmount cancels a queued recovery, including an online event delivered after teardown',async t=>{
  const f=fixture(t)
  f.route(()=>new Response('',{status:503}))
  await f.refresh()
  f.unmount()
  f.online(true)
  await f.advance(90000)
  assert.deepEqual(f.calls,['version'])
})

// BE-132L-R1: a truncated transfer errors the stream, while a clean EOF
// after the very same bytes is malformed JSON and must not cause a retry.
for (const [position,index] of [['head',1],['tail',2]]) {
  for (const failure of ['TypeError','NetworkError','bad JSON']) {
    test(`Pages version ${position}: ${failure} after a partial body`,async t=>{
      const f=fixture(t)
      let markers=0
      f.route(key=>{
        if (key!=='version' || ++markers!==index) return
        return new Response(new ReadableStream({
          start(controller) {controller.enqueue(new TextEncoder().encode('{"hash":'))},
          pull(controller) {
            if (failure==='bad JSON') controller.close()
            else controller.error(failure==='TypeError'?new TypeError('Failed to fetch'):new DOMException('Interrupted','NetworkError'))
          }
        }))
      })
      const first=index===1?['version']:batch
      await f.refresh()
      await f.advance(1499)
      assert.deepEqual(f.calls,first)
      assert.deepEqual(f.states,['local'])
      assert.equal(f.commits.length,0)
      await f.advance(1)
      const retry=failure!=='bad JSON'
      assert.deepEqual(f.calls,retry?[...first,...batch]:first)
      await f.advance(5500)
      assert.equal(f.commits.length,retry?1:0)
      assert.deepEqual(f.states,retry?['local','synced']:['local'])
      assert.equal(markers,retry?index+2:index)
    })
  }
}

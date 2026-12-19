import assert from 'node:assert/strict'
import test from 'node:test'
import {hookFixture} from './reactHookFixture.mjs'
import {createQuoteHook,privateSession} from '../ui/watchStream.js'
import {createHistoryHook} from '../ui/watchHistoryHook.js'

// QA-002: synthetic transport deliberately ignores abort so late successes
// reach the session boundary even after its underlying requests are cancelled.
const id='NVDA',day='2025-11-25',at=n=>day+'T14:'+n+':00Z'
const source={symbol:id,source:'alpaca',feed:'iex',tradingDate:day}
const bar=n=>({time:at(n),open:100,high:110,low:99,close:105,volume:123})
const trade=(price,n=33)=>({...source,type:'trade',venueCode:'V',session:'regular',currency:'USD',
  eventTime:at(n),receivedAt:at(n),price})
const cached=(price=110,n=33)=>({...source,venueCode:'V',session:'regular',currency:'USD',
  eventTime:at(n),receivedAt:at(n),price,isCached:true,isStale:false,eventAgeSeconds:3})
const history={...source,range:'1D',timeframe:'1Min',sessionFilter:'regular',adjustment:'raw',
  requestedStart:at(30),requestedEnd:at(32),fetchedThrough:at(32),asOf:at(32),
  historyIntegrityPending:false,historyAffectedTradingDates:[],historyPendingTradingDates:[],
  isPartial:false,coverageStatus:'provider',bars:[bar(30),bar(31)],
  regularCalendar:{timeZone:'America/New_York',sessions:[{tradingDate:day,opensAt:at(30),closesAt:day+'T21:00:00Z'}]},
  regularBarEvidence:{asOf:at(32),verifiedTimes:[at(30),at(31)],conflictingTimes:[]}}
const flush=()=>new Promise(resolve=>setImmediate(resolve))

function fixture(t){
  const React=hookFixture(),apps=[],sockets=[],quotes=[],bars=[]
  React.useRef=initial=>React.useState(()=>({current:initial}))[0]
  React.useCallback=fn=>fn
  const useQuotes=createQuoteHook(React),useHistory=createHistoryHook(React)
  const environment={window:new EventTarget(),document:Object.assign(new EventTarget(),{hidden:false}),navigator:{onLine:true}}
  const previous={}
  for(const [key,value] of Object.entries(environment)){
    previous[key]=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
  }
  t.after(()=>{
    for(const app of apps)app.dispose()
    for(const [k,v] of Object.entries(previous))if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k]
  })
  const pending=queue=>(...args)=>new Promise((resolve,reject)=>queue.push({signal:args.at(-1),resolve,reject}))
  const transport={quotes:pending(quotes),detail:pending(bars),stream(){
    const socket={readyState:1,send(){},close(){this.readyState=3}}
    sockets.push(socket)
    return socket
  }}
  let denials=0
  function mount(){
    const app=React.instance(),client=privateSession(transport,()=>denials++)
    apps.push(app)
    function render(){
      const value=app.render(()=>{
        const q=useQuotes(client,[id],0)
        const h=useHistory({key:id,id,client,range:'1D',recovery:q.recovery,live:q.bars[id],quote:q.rows[id]})
        return {q,h}
      })
      app.commit()
      return value
    }
    const initial=render(),socket=sockets.at(-1)
    const receive=socket.onmessage
    const push=(seq,msg)=>receive({data:JSON.stringify({epoch:1,seq,...msg})})
    socket.onopen()
    return {client,socket,initial,push,render}
  }
  return {mount,quotes,bars,sockets,denials:()=>denials}
}

async function repairing(f){
  const view=f.mount(),{render,push}=view
  await flush()
  f.quotes[0].resolve({items:[trade(110)]})
  f.bars[0].resolve(history)
  await flush()
  push(1,{type:'status',stream:'live'})
  push(2,{type:'ack',active:[id]})
  push(3,{...source,type:'bar',session:'regular',bar:bar(32)})
  push(5,{type:'heartbeat'}) // skip 4 to trigger both quote and history repairs
  const {q,h}=render()
  assert.deepEqual(q.active,[id])
  assert.equal(q.rows[id].price,110)
  assert.equal(q.bars[id].length,1)
  assert.equal(h.data,history)
  await new Promise(resolve=>setTimeout(resolve,210))
  assert.equal(f.bars.length,2)
  assert.equal(f.quotes.length,2)
  return view
}

for(const [channel,status] of [['WS',1008],['WS',4401],['WS',4403],
  ['quotes',401],['quotes',403],['bars',401],['bars',403]]){
  test(channel+' '+status+' revokes the whole view during recovery; old HTTP and socket events stay fenced',async t=>{
    const f=fixture(t),{client,socket,push,render}=await repairing(f)
    if(channel==='WS'){
      socket.close()
      socket.onclose({code:status})
    }else{
      f[channel][1].reject({status})
      await flush()
    }
    assert.equal(client.signal.aborted,true)
    assert.equal(socket.readyState,3)
    assert.equal(f.quotes[1].signal.aborted,true)
    assert.equal(f.bars[1].signal.aborted,true)
    assert.throws(()=>client.stream(),{name:'AbortError'})
    await assert.rejects(client.quotes([id],new AbortController().signal),{name:'AbortError'})
    function withdrawn(){
      const {q,h}=render()
      assert.equal(q.label,'无访问权限')
      assert.deepEqual(q.active,[])
      assert.deepEqual(q.rows,{})
      assert.deepEqual(q.bars,{})
      assert.equal(h.data,null)
      assert.equal(f.denials(),1)
      assert.ok(!q.syncDetail(id))
    }
    withdrawn()
    f.quotes[1].resolve({items:[trade(141.39,34)]})
    f.bars[1].resolve(history)
    push(6,trade(678.91,35))
    push(7,{...source,type:'bar',session:'regular',bar:bar(34)})
    for(const hidden of [true,false]){
      document.hidden=hidden
      document.dispatchEvent(new Event('visibilitychange'))
    }
    window.dispatchEvent(new Event('online'))
    await flush()
    withdrawn()
    assert.equal(f.sockets.length,1)
    assert.equal(f.quotes.length,2)
    assert.equal(f.bars.length,2)
    if(status===1008){
      const fresh=f.mount()
      assert.equal(fresh.initial.h.data,null)
      assert.deepEqual(fresh.initial.q.rows,{})
      await flush()
      f.quotes[2].resolve({items:[trade(122,36)]})
      f.bars[2].resolve(history)
      await flush()
      push(8,trade(800,37))
      assert.equal(fresh.render().q.rows[id].price,122)
      assert.equal(fresh.render().h.data,history)
      withdrawn()
    }
  })
}

test('temporary 503 during recovery preserves verified history and live quote updates',async t=>{
  const f=fixture(t),{render,push,client,socket}=await repairing(f)
  for(const queue of [f.quotes,f.bars])queue[1].reject({status:503})
  await flush()
  assert.equal(render().q.quoteFailures[id],true)
  push(6,trade(115,35))
  const {q,h}=render()
  assert.equal(socket.readyState,1)
  assert.equal(client.signal.aborted,false)
  assert.equal(f.denials(),0)
  assert.equal(q.rows[id].price,115)
  assert.ok(!Object.hasOwn(q.quoteFailures,id))
  assert.equal(h.data,history)
  assert.match(h.recoveryWarning,/补查失败/)
})

// QA-009: after a gap, quote freshness is independent of the socket and
// historical coverage. The last good trade remains readable with a warning.
for(const failure of ['503','empty snapshot']){
  test(failure+' marks only the failed quote and a subsequent snapshot clears it',async t=>{
    const f=fixture(t),{render,push}=await repairing(f)
    const bars=[...history.bars,bar(32)]
    const newer={...history,bars,requestedEnd:at(33),fetchedThrough:at(33),asOf:at(33),
      regularBarEvidence:{asOf:at(33),verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}}
    f.bars[1].resolve(newer)
    if(failure==='503')f.quotes[1].reject({status:503})
    else f.quotes[1].resolve({items:[]})
    await flush()
    const {q,h}=render()
    assert.equal(q.quoteFailures[id],true)
    assert.equal(q.rows[id].price,110)
    assert.equal(q.rows[id].eventTime,at(33))
    assert.deepEqual(q.active,[id])
    assert.equal(h.data,newer)
    assert.equal(h.recoveryWarning,null)
    push(6,{type:'status',stream:'live'})
    assert.equal(render().q.quoteFailures[id],true)
    push(8,{type:'heartbeat'})
    f.quotes[2].resolve({items:[trade(137,34)]})
    await flush()
    const recovered=render()
    assert.equal(recovered.q.rows[id].price,137)
    assert.ok(!Object.hasOwn(recovered.q.quoteFailures,id))
    assert.equal(recovered.h.data,newer)
  })
}

test('an empty delayed snapshot cannot mark a newer live trade stale',async t=>{
  const f=fixture(t),{render,push}=await repairing(f)
  push(6,trade(137,34))
  assert.equal(render().q.rows[id].price,137)
  f.quotes[1].resolve({items:[]})
  f.bars[1].resolve(history)
  await flush()
  const {q,h}=render()
  assert.equal(q.rows[id].price,137)
  assert.ok(!Object.hasOwn(q.quoteFailures,id))
  assert.equal(h.data,history)
})

// QA-013 / QA-014: a successful cache hit can answer a quote refresh, but
// only a real trade can create a provisional minute.
test('a fresh cached first quote is usable without inventing a live minute',async t=>{
  const f=fixture(t),{render}=f.mount()
  await flush()
  f.quotes[0].resolve({items:[cached()]})
  f.bars[0].resolve(history)
  await flush()
  const {q}=render()
  assert.equal(q.rows[id].price,110)
  assert.equal(q.rows[id].eventTime,at(33))
  assert.equal(q.rows[id].isCached,true)
  assert.deepEqual(q.rows[id].observedMinutes,[])
  assert.ok(!Object.hasOwn(q.quoteFailures,id))
})

test('a fresh cache hit clears a 503 warning without requiring a new trade',async t=>{
  const f=fixture(t),{render}=f.mount()
  await flush()
  f.quotes[0].reject({status:503})
  f.bars[0].resolve(history)
  await flush()
  assert.equal(render().q.quoteFailures[id],true)
  assert.ok(render().q.syncDetail(id))
  f.quotes[1].resolve({items:[cached()]})
  await flush()
  const {q}=render()
  assert.equal(q.rows[id].price,110)
  assert.equal(q.rows[id].isCached,true)
  assert.deepEqual(q.rows[id].observedMinutes,[])
  assert.ok(!Object.hasOwn(q.quoteFailures,id))
})

test('an identical cache hit after a live print preserves the original observed minutes',async t=>{
  const f=fixture(t),{render,push}=f.mount()
  await flush()
  f.quotes[0].resolve({items:[]})
  f.bars[0].resolve(history)
  await flush()
  const verified={quoteRevision:2,quoteIntegrity:'verified'}
  push(1,{...trade(110),...verified})
  push(2,{...trade(137,34),...verified})
  const before=render().q
  const observed=before.rows[id].observedMinutes.map(b=>({...b}))
  assert.deepEqual(observed.map(b=>b.close),[110,137])
  assert.ok(before.syncDetail(id))
  f.quotes[1].resolve({items:[{...cached(137,34),...verified}]})
  await flush()
  const {q}=render()
  assert.equal(q.rows[id].price,137)
  assert.equal(q.rows[id].eventTime,at(34))
  assert.deepEqual(q.rows[id].observedMinutes,observed)
  assert.ok(!Object.hasOwn(q.quoteFailures,id))
})

for(const [name,flags] of [['expired',{isStale:true,eventAgeSeconds:125}],
  ['provider error',{error:'provider_unavailable',isStale:true}]]){
  test(name+' cache hits do not count as successful refreshes',async t=>{
    const f=fixture(t),{render}=f.mount()
    await flush()
    f.quotes[0].resolve({items:[{...cached(),...flags}]})
    f.bars[0].resolve(history)
    await flush()
    const {q}=render()
    assert.equal(q.quoteFailures[id],true)
    assert.deepEqual(q.rows[id].observedMinutes,[])
  })
}

for(const [name,item] of [['older print',cached()],
  ['expired repeat',{...cached(137,34),isStale:true,eventAgeSeconds:125}]]){
  test('a late '+name+' cannot replace a live print or reintroduce a warning',async t=>{
    const f=fixture(t),{render,push}=f.mount()
    await flush()
    push(1,trade(137,34))
    f.quotes[0].resolve({items:[item]})
    f.bars[0].resolve(history)
    await flush()
    const {q}=render()
    assert.equal(q.rows[id].price,137)
    assert.equal(q.rows[id].eventTime,at(34))
    assert.equal(q.rows[id].isStale,false)
    assert.deepEqual(q.rows[id].observedMinutes.map(b=>b.close),[137])
    assert.ok(!Object.hasOwn(q.quoteFailures,id))
  })
}

test('a previously fresh cache hit cannot restore a cancelled trade',async t=>{
  const f=fixture(t),{render,push}=f.mount()
  await flush()
  push(1,trade(110))
  push(2,{...source,type:'quote',invalidateQuote:true,quoteRevision:1})
  f.quotes[0].resolve({items:[cached()]})
  f.bars[0].resolve(history)
  await flush()
  f.quotes[1].resolve({items:[cached()]})
  await flush()
  const {q}=render()
  assert.equal(q.rows[id].invalidateQuote,true)
  assert.equal(q.rows[id].price,undefined)
  assert.deepEqual(q.rows[id].observedMinutes,[])
  assert.equal(q.quoteFailures[id],true)
})

test('a cancelled lookup cannot revoke a different view, but a current list denial cancels sibling panels',async()=>{
  const pending=[]
  const request=(...args)=>new Promise((resolve,reject)=>pending.push({signal:args.at(-1),resolve,reject}))
  let denials=0
  const client=privateSession({list:request,search:request,detail:request},()=>denials++)
  const old=new AbortController(),active=new AbortController()
  const lookup=client.search('NV',old.signal)
  old.abort()
  pending[0].reject({status:403})
  await assert.rejects(lookup)
  assert.equal(denials,0)
  const profile=client.detail(id,'profile',null,active.signal)
  const list=client.list(active.signal)
  pending[2].reject({status:401})
  await assert.rejects(list,{status:401})
  assert.equal(pending[1].signal.aborted,true)
  pending[1].resolve({symbol:id})
  await assert.rejects(profile,{name:'AbortError'})
  assert.equal(denials,1)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {pairs,readTick,refreshTick,spotUrl,tickerUrl,tickDue,tickStatus} from '../ui/spot.js'

const now=Date.parse('2026-12-16T03:00:00Z')
const tick=(instId='BTC-USDT',patch={})=>({code:'0',data:[{instType:'SPOT',instId,ts:String(now),last:'12345.6789',...patch}]})

test('spot quote is matched by pair, time and type; unknown prices and older packets do not replace it',()=>{
  for(const id of pairs) {
    assert.equal(new URL(spotUrl(id)).pathname,'/trade-spot/'+id.toLowerCase())
    assert.equal(new URL(tickerUrl(id)).searchParams.get('instId'),id)
    const q=readTick(id,tick(id),now+80)
    assert.deepEqual(q,{ts:now,received:now+80,price:'12,345.6789'})
    for (const patch of [{instType:'SWAP'},{instId:'BTC-USD'},{ts:now-1},{ts:now+10001},{ts:'bad'},
      {ts:[now]},{last:null},{last:0},{last:'Infinity'},{last:'-12'},{last:['42']},{last:'0x20'}])
      assert.equal(readTick(id,tick(id,patch),now,q),undefined)
    for(const invalid of [{...tick(id),code:'1'},null,{},tick(pairs.find(k=>k!==id))])
      assert.equal(readTick(id,invalid,now),undefined)
    assert.equal(tickStatus({quote:q},now+90000),'')
    assert.equal(tickStatus({quote:q},now+90001),'已过期')
    assert.equal(tickStatus({quote:q},now-10001),'时钟异常')
  }
})

test('ticker retries remain per instrument and last good prices survive rate limits, malformed data and timeouts',async t=>{
  t.mock.method(Date,'now',()=>now)
  t.mock.method(performance,'now',()=>now)
  const state={next:0,failures:0}
  let response=Response.json(tick())
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,tickerUrl('BTC-USDT'))
    assert.deepEqual([init.credentials,init.referrerPolicy,init.cache,init.redirect],['omit','no-referrer','no-store','error'])
    return response
  })
  const run=()=>refreshTick('BTC-USDT',state,new AbortController())
  await run()
  const quote=state.quote
  assert.equal(quote.price,'12,345.6789')
  assert.equal(state.next-now,15000)
  response=new Response('',{status:429})
  for(const delay of [30000,60000,120000,240000,240000]) {
    await run()
    assert.equal(state.next-now,delay)
    assert.equal(state.quote,quote)
    assert.match(state.error,/429/)
    assert.equal(tickStatus(state,now),'更新失败')
  }
  response=Response.json(tick('ETH-USDT'))
  await run()
  assert.match(state.error,/同币对/)
  const controller=new AbortController()
  controller.abort('timeout')
  response=Response.json(tick())
  await refreshTick('BTC-USDT',state,controller)
  assert.equal(state.error,'请求超时')
  assert.equal(state.quote,quote)
  response=Response.json(tick('BTC-USDT',{last:'123.4'}))
  await run()
  assert.equal(state.quote.price,'123.40')
  assert.equal(state.error,'')
  assert.equal(state.failures,0)
  assert.equal(state.next-now,15000)
})

// Synthetic protocol-boundary matrix for the single-instrument endpoint.
for (const id of pairs) {
  const other=pairs.find(k=>k!==id)
  const item={instType:'SPOT',instId:id,ts:String(now),last:'51000.11'}
  const alternate={...item,instId:other}
  const wrap=data=>({code:'0',data})
  const one=patch=>wrap([{...item,...patch}])
  const previous={ts:now-15000,received:now-14750,price:'49,000.00'}
  const table=[
    ['decimal string',one({}),'51,000.11'],
    ['integer millisecond and ordinary numeric price',one({ts:now,last:51000.11}),'51,000.11'],
    ['equal millisecond',one({ts:String(now-15000)}),'51,000.11',now-15000],
    ['accepted skew boundary',one({ts:String(now+10000)}),'51,000.11',now+10000],
    ['beyond skew boundary',one({ts:String(now+10001)})],
    ['older than retained quote',one({ts:String(now-15001)})],
    ['older first quote marked expired',one({ts:String(now-90001)}),'51,000.11',now-90001,'已过期'],
    ['first quote at expiry cutoff',one({ts:String(now-90000)}),'51,000.11',now-90000,''],
    ['array-like object',wrap({'0':item})],
    ['empty array',wrap([])],
    ['duplicate member',wrap([item,item])],
    ['newer-first duplicate',wrap([{...item,ts:String(now+1)},item])],
    ['mixed pair last',wrap([item,alternate])],
    ['mixed pair first',wrap([alternate,item])],
    ['null member',wrap([null])],
    ['array member',wrap([[item]])],
    ['non-spot member',one({instType:'SWAP'})],
    ['hex timestamp',one({ts:'0x'+now.toString(16)})],
    ['binary timestamp',one({ts:'0b'+now.toString(2)})],
    ['exponent timestamp',one({ts:now.toExponential()})],
    ['whitespace timestamp',one({ts:' '+now+' '})],
    ['signed timestamp',one({ts:'+'+now})],
    ['decimal-point timestamp',one({ts:now+'.0'})],
    ['sub-millisecond timestamp',one({ts:now+'.000001'})],
    ['line-end timestamp',one({ts:now+'\n'})],
    ['noncoercible timestamp object',one({ts:{toString:'1234'}})],
    ['noncoercible price object',one({last:{toString:null}})],
    ['zero price',one({last:'0.000'})],
    ['tiny decimal',one({last:'0.000000001'}),'<0.00000001'],
    ['tiny decimal with trailing zero',one({last:'0.0000000010'}),'<0.00000001'],
    ['tiny decimal below half-place',one({last:'0.000000004999'}),'<0.00000001'],
    ['tiny decimal at half-place',one({last:'0.000000005'}),'<0.00000001'],
    ['unsafe integer part',one({last:'99999999999999999.99'})],
    ['decimal precision before display rounding',one({last:'1000000000000000.11000001'}),'1,000,000,000,000,000.11000001'],
  ]
  assert.equal(table.length,34)
  for (const [label,body,want,ts=now,status] of table) test(id+' protocol: '+label,async t=>{
    const prior=status===undefined ? previous : undefined
    const state={quote:prior,failures:0,next:0}
    const sibling={quote:{...previous,price:'2,350.55'},failures:2,next:now+60000,error:'独立等待'}
    const twin={...sibling,quote:{...sibling.quote}}
    t.mock.method(Date,'now',()=>now)
    t.mock.method(performance,'now',()=>now)
    t.mock.method(globalThis,'fetch',async url=>{
      assert.equal(url,tickerUrl(id))
      assert.notEqual(url,tickerUrl(other))
      return Response.json(body)
    })
    await refreshTick(id,state,new AbortController())
    if (want===undefined) {
      assert.equal(readTick(id,body,now,prior),undefined)
      assert.equal(state.quote,prior)
      assert.deepEqual(state.quote,previous)
      assert.equal(state.next,now+30000)
      assert.equal(state.failures,1)
      assert.match(state.error,/未收到有效的同币对现货报价/)
      assert.equal(tickStatus(state,now),'更新失败')
    } else {
      const expected={ts,received:now,price:want}
      assert.deepEqual(readTick(id,body,now,prior),expected)
      assert.deepEqual(state.quote,expected)
      assert.equal(state.next,now+15000)
      assert.equal(state.failures,0)
      assert.equal(state.error,'')
      assert.equal(tickStatus(state,now),status || '')
    }
    assert.deepEqual(sibling,twin)
  })
}

test('an interrupted initial attempt waits for its original deadline, and a late response cannot overwrite recovery',async t=>{
  const a='BTC-USDT', b='ETH-USDT'
  const states={[a]:{failures:0,next:0},[b]:{failures:0,next:0}}
  let clock=now, calls=0, finish
  t.mock.method(Date,'now',()=>clock)
  t.mock.method(performance,'now',()=>clock)
  t.mock.method(globalThis,'fetch',async url=>{
    if (url===tickerUrl(b)) return Response.json(tick(b,{last:'2200.55'}))
    assert.equal(url,tickerUrl(a))
    if (++calls===1) return new Promise(resolve=>{finish=resolve})
    return Response.json(tick(a,{ts:String(clock),last:'55000.02'}))
  })
  const controller=new AbortController()
  const first=refreshTick(a,states[a],controller)
  await refreshTick(b,states[b],new AbortController())
  assert.equal(tickStatus(states[a],clock),'连接中')
  controller.abort('navigation')
  assert.equal(tickStatus(states[a],clock),'等待重新查询')
  assert.equal(states[a].error,undefined)
  assert.equal(states[a].next,now+15000,'navigation does not shorten or extend the request window')
  assert.equal(states[a].failures,0)
  assert.equal(states[a].quote,undefined)
  clock=states[a].next
  await refreshTick(a,states[a],new AbortController())
  const recovered=states[a].quote
  assert.deepEqual(recovered,{ts:clock,received:clock,price:'55,000.02'})
  finish(Response.json(tick(a,{ts:String(clock+1),last:'99999'})))
  await first
  assert.equal(states[a].quote,recovered)
  assert.equal(tickStatus(states[a],clock),'')
  assert.deepEqual(states[b].quote,{ts:now,received:now,price:'2,200.55'})
})

test('spot polling uses elapsed time despite wall-clock jumps, and leaves timestamp, freshness and price rules intact',async t=>{
  const [id]=pairs, state={failures:0,next:0}, hour=3600000
  let wall=now+hour, elapsed=250, requests=0
  t.mock.method(Date,'now',()=>wall)
  t.mock.method(performance,'now',()=>elapsed)
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url,tickerUrl(id));requests++
    return Response.json(tick(id,{ts:String(now+elapsed-250)}))
  })
  const poll=async()=>{if(tickDue(state)) await refreshTick(id,state,new AbortController())}
  await poll()
  const first=state.quote
  assert.deepEqual(first,{ts:now,received:now+hour,price:'12,345.6789'})
  assert.equal(tickStatus(state,wall),'已过期')

  wall=now-10001
  elapsed=15249
  assert.equal(tickStatus(state,wall),'时钟异常')
  await poll()
  wall=now+2*hour
  await poll()
  assert.equal(requests,1,'neither direction of wall jump can make the deadline early')
  assert.equal(state.quote,first)
  wall=now+15000
  elapsed=15250
  await poll()
  assert.equal(requests,2)
  assert.deepEqual(state.quote,{ts:now+15000,received:now+15000,price:first.price})
  assert.equal(tickStatus(state,wall),'')
  assert.equal(tickDue(state),false,'the next request is not due at the same elapsed time')
})

test('a delayed 429 starts a full independent elapsed cooldown; no forward clock, resume or pending leg may skip it',async t=>{
  const [btc,eth]=pairs
  const states=Object.fromEntries(pairs.map(id=>[id,{failures:0,next:0}]))
  const requests=Object.fromEntries(pairs.map(id=>[id,[]]))
  let wall=now, elapsed=0
  const denied=Promise.withResolvers()
  t.mock.method(Date,'now',()=>wall)
  t.mock.method(performance,'now',()=>elapsed)
  t.mock.method(globalThis,'fetch',async url=>{
    const id=new URL(url).searchParams.get('instId')
    const list=requests[id];list.push(elapsed)
    if(id===btc && list.length===2) return denied.promise
    if(id===btc && list.length===3) return new Response(null,{status:429})
    return Response.json(tick(id,{ts:String(now+elapsed),last:id===btc?'55000.02':'2200.55'}))
  })
  const kickoff=(id)=>refreshTick(id,states[id],new AbortController())
  for(const id of pairs) await kickoff(id)
  const btcGood=states[btc].quote
  elapsed=15000;wall=now+15000
  const pending=kickoff(btc)
  await kickoff(eth)
  elapsed=16200;wall=now+3600000+16200
  denied.resolve(new Response(null,{status:429}))
  await pending
  assert.equal(states[btc].next,46200)
  assert.equal(states[btc].quote,btcGood)
  assert.match(states[btc].error,/429/)
  assert.equal(tickDue(states[btc]),false)
  assert.equal(tickDue(states[eth]),false)

  elapsed=30000;wall=now+30000
  assert.equal(tickDue(states[eth]),true)
  await kickoff(eth)
  assert.equal(tickDue(states[btc]),false)
  assert.equal(states[btc].quote,btcGood)
  elapsed=46199;wall=now+3*3600000
  assert.equal(tickDue(states[btc]),false)
  assert.equal(tickDue(states[eth]),true)
  elapsed=46200;wall=now+46200
  await kickoff(btc)
  assert.equal(states[btc].next,106200,'second 429 waits 60 seconds from the second rejection')
  assert.equal(states[btc].quote,btcGood)

  elapsed=106199;wall=now-3600000
  assert.equal(tickDue(states[btc]),false)
  elapsed=106200;wall=now+106200
  assert.equal(tickDue(states[btc]),true)
  await kickoff(btc)
  assert.equal(tickDue(states[btc]),false)
  assert.deepEqual(requests,{[btc]:[0,15000,46200,106200],[eth]:[0,15000,30000]})
  assert.equal(states[btc].quote.ts,now+106200)
  assert.equal(states[btc].failures,0)
  assert.equal(states[eth].quote.price,'2,200.55')
  assert.equal(states[eth].failures,0)
})

const okxLimit='请求受限（OKX 50011）'
const invalidTicker='未收到有效的同币对现货报价'

test('documented HTTP 200 / OKX 50011 is a limit on only the requested spot pair',async t=>{
  for(const id of pairs) for (const seeded of [true,false]) await t.test(id+(seeded?' with price':' without price'),async sub=>{
    const other=pairs.find(key=>key!==id)
    const states=Object.fromEntries(pairs.map(key=>[key,{failures:0,next:0}]))
    const calls=[]
    const pending=Promise.withResolvers()
    let elapsed=0, wall=now, answer
    sub.mock.method(Date,'now',()=>wall)
    sub.mock.method(performance,'now',()=>elapsed)
    sub.mock.method(globalThis,'fetch',async url=>{
      const key=pairs.find(pair=>tickerUrl(pair)===url)
      assert(key)
      calls.push([key,elapsed])
      return key===id && answer ? answer() : Response.json(tick(key))
    })
    const run=key=>refreshTick(key,states[key],new AbortController())
    await run(other)
    if(seeded) await run(id)
    const peer=structuredClone(states[other])
    const prior=states[id].quote
    const start=seeded?15000:0
    elapsed=start;wall=now+elapsed
    const rejected={...tick(id,{ts:String(now+start+1200),last:'98765.01'}),
      code:'50011',msg:'untrusted provider detail: do not show'}
    answer=()=>pending.promise
    const attempting=run(id)
    elapsed=start+1200;wall=now+elapsed
    pending.resolve(Response.json(rejected))
    await attempting
    assert.equal(states[id].error,okxLimit)
    assert.doesNotMatch(states[id].error,/429|untrusted/)
    assert.equal(readTick(id,rejected,wall,prior),undefined,'the error can never supply a quote')
    assert.equal(states[id].quote,prior,'both old observation and old receipt time stay on the same snapshot')
    assert.equal(tickStatus(states[id],wall),seeded?'更新失败':'暂时不可用')
    assert.equal(states[id].failures,1)
    assert.deepEqual(states[other],peer)

    const next=start+1200+30000
    assert.equal(states[id].next,next)
    elapsed=next-1;wall=now+3600000
    assert.equal(tickDue(states[id]),false,'wall jump does not bypass this limit')
    elapsed=next;wall=now+elapsed
    assert.equal(tickDue(states[id]),true)
    const http429=new Response('not JSON',{status:429})
    answer=()=>http429
    await run(id)
    assert.equal(states[id].error,'请求受限（429）')
    assert.equal(http429.bodyUsed,false)
    assert.equal(states[id].next,next+60000)
    assert.equal(states[id].failures,2)
    assert.equal(states[id].quote,prior)
    elapsed=next+60000;wall=now+elapsed
    answer=()=>Response.json(tick(id,{ts:String(wall),last:'23456.78'}))
    await run(id)
    assert.deepEqual(states[id].quote,{ts:wall,received:wall,price:'23,456.78'})
    assert.equal(states[id].error,'')
    assert.equal(states[id].failures,0)
    assert.equal(states[id].next,elapsed+15000)
    assert.deepEqual(states[other],peer)
    assert.deepEqual(calls.map(([k,at])=>[k,at]),seeded?[[other,0],[id,0],[id,start],[id,next],[id,elapsed]]:
      [[other,0],[id,start],[id,next],[id,elapsed]])
  })
})

test('ordinary HTTP errors, invalid objects and non-ticker or malformed codes are not reclassified',async t=>{
  const fallback=invalidTicker
  for(const id of pairs) await t.test(id,async sub=>{
    const other=pairs.find(key=>key!==id)
    const fakeLimit={code:'50011',data:[],msg:'secret provider details'}
    const cases=[
      ['wrong pair despite rate-limit text',()=>Response.json({...tick(other),msg:'rate limit 50011'}),fallback],
      ['empty success',()=>Response.json({code:'0',data:[],msg:'50011'}),fallback],
      ['no body',()=>new Response(null),fallback],
      ['non-JSON body',()=>new Response('malformed 50011'),fallback],
      ['JSON null',()=>Response.json(null),fallback],
      ['numeric code',()=>Response.json({code:50011,data:[]}),fallback],
      ['string root',()=>Response.json('50011'),fallback],
      ['nested field',()=>Response.json({data:[fakeLimit]}),fallback],
      ['array root',()=>Response.json([fakeLimit]),fallback],
      ['suffix is not the literal code',()=>Response.json({code:'50011_not_this',data:[]}),fallback],
      ['same code on different HTTP success',()=>Response.json(fakeLimit,{status:201}),fallback],
      ['same code on HTTP 503',()=>Response.json(fakeLimit,{status:503}),'接口响应 503'],
      ...['50040','50061','60014'].map(code=>[code,()=>Response.json({...fakeLimit,code}),fallback]),
    ]
    const prior={ts:now-20000,received:now-17000,price:'42.11'}
    let response
    sub.mock.method(Date,'now',()=>now)
    sub.mock.method(performance,'now',()=>500)
    sub.mock.method(globalThis,'fetch',async url=>{assert.equal(url,tickerUrl(id));return response})
    for(const [label,create,message] of cases) {
      const state={quote:prior,failures:0,next:0}
      response=create()
      await refreshTick(id,state,new AbortController())
      assert.equal(state.error,message,label)
      assert.equal(state.quote,prior,label)
      assert.equal(state.next,30500,label)
      assert.equal(state.failures,1,label)
    }
  })
})

test('late HTTP 200 rate code keeps cancellation and timeout priority',async t=>{
  const id=pairs[0], state={failures:0,next:0}, pending=Promise.withResolvers()
  let elapsed=0,current=pending.promise
  const limit=()=>Response.json({code:'50011',msg:'ignore me',data:[]})
  t.mock.method(Date,'now',()=>now+elapsed)
  t.mock.method(performance,'now',()=>elapsed)
  t.mock.method(globalThis,'fetch',async()=>current)
  const controller=new AbortController()
  const old=refreshTick(id,state,controller)
  controller.abort('navigation')
  assert.equal(tickStatus(state,now),'等待重新查询')
  assert.equal(state.next,15000)
  elapsed=15000
  current=Response.json(tick(id,{ts:String(now+elapsed)}))
  await refreshTick(id,state,new AbortController())
  const quote=state.quote
  pending.resolve(limit())
  await old
  assert.equal(state.quote,quote)
  assert.equal(state.error,'')
  assert.equal(state.failures,0)
  assert.equal(state.next,30000)
  elapsed=30000
  const timeout=new AbortController()
  timeout.abort('timeout')
  current=limit()
  await refreshTick(id,state,timeout)
  assert.equal(state.error,'请求超时')
  assert.equal(state.quote,quote)
  assert.equal(state.next,60000)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {pairs,readTick,refreshTick,spotUrl,tickerUrl,tickStatus} from '../ui/spot.js'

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

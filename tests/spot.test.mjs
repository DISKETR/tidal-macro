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

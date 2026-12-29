import assert from 'node:assert/strict'
import test from 'node:test'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

const header='date,open,high,low,close,volume,sox,ixic,event,source'
const now=Date.parse('2026-12-24T18:00:00Z')
const dates=tradingCalendar.dates.filter(d=>d<='2026-12-24').slice(-261)
const line=d=>d+',140.02,143.57,139.88,141.83,116821500,9743.25,25187.15,,'
const csv=(ds=dates.slice(-251))=>[header,...ds.map(line),''].join('\n')
const fresh=async id=>(await import('../ui/nvdaSeries.js?case='+id)).loadNvdaSeries
function reject(result) {
  assert.deepEqual(result.rows,[])
  assert.equal(result.stale,true)
  assert.ok(result.issue)
}

test('only requests the fixed public CSV on demand, without application context',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://disketr.github.io/nvda/data/daily.csv')
    assert.equal(options.credentials,'omit')
    assert.equal(options.redirect,'error')
    assert.equal(options.referrerPolicy,'no-referrer')
    assert.equal(options.cache,'no-store')
    assert.equal(options.headers,undefined)
    assert.equal(options.body,undefined)
    return new Response(csv().replaceAll('\n','\r\n'))
  })
  const load=await fresh('valid')
  assert.equal(fetch.mock.callCount(),0)
  const result=await load({now})
  assert.equal(fetch.mock.callCount(),1)
  assert.equal(result.issue,'')
  assert.equal(result.stale,false)
  assert.deepEqual(result.rows.map(r=>r.date),dates.slice(-251))
  assert.deepEqual(result.rows.at(-1),{date:'2026-12-24',open:140.02,high:143.57,low:139.88,
    close:141.83,volume:116821500,sox:9743.25,ixic:25187.15})
})

test('no partial acceptance of malformed, short, discontinuous or misaligned files',async t=>{
  let text
  t.mock.method(globalThis,'fetch',async()=>new Response(text))
  const load=await fresh('bad')
  const good=csv()
  for (text of [csv(dates.slice(-199)),csv(dates),csv(dates.filter((_,i)=>i!==100).slice(1)),
    good.replace('sox,ixic','ixic,sox'),good.replace('2026-12-23','2026-12-22'),
    good.replace('2026-12-23','2026-12-25'),good.replace('2026-12-24','2026-12-28'),
    good.replace(',,',',extra,'),good.replace(',,',','),good+'\n',good+' '.repeat(65537),
    good.replace('143.57','141.82'),good.replace('139.88','140.03'),
    good.replace('116821500','0'),good.replace('116821500','9007199254740992'),
    good.replace('116821500','3.0'),good.replace('25187.15',''),good.replace('9743.25','NaN'),
    ...['0.00','1e3','+1.00','1.234','Infinity','1000000000.01'].map(s=>good.replace('9743.25',s))])
    reject(await load({now}))
  for (const size of [200,260]) {
    text=csv(dates.slice(-size))
    assert.equal((await load({now})).rows.length,size)
  }
})

test('New York early and regular closes are inclusive, holiday has no invented bar',async t=>{
  let text=csv()
  t.mock.method(globalThis,'fetch',async()=>new Response(text))
  const load=await fresh('clock')
  reject(await load({now:now-1}))
  reject(await load({now:NaN}))
  reject(await load({now:Date.UTC(2029,5)}))
  text=csv(dates.slice(-251,-1))
  const normal=Date.parse('2026-12-23T21:00:00Z')
  reject(await load({now:normal-1}))
  assert.equal((await load({now:normal})).stale,false)
  text=csv()
  assert.equal((await load({now})).stale,false)
  assert.equal((await load({now:now+2*86400000})).stale,false)
  const delayed=await load({now:Date.parse('2026-12-28T21:00:00Z')})
  assert.equal(delayed.stale,true)
  assert.match(delayed.issue,/2026-12-28/)
  assert.equal(delayed.rows.at(-1).date,'2026-12-24')
})

test('failed, redirected and partial replies cannot poison or rewind session data',async t=>{
  let reply=()=>new Response(csv())
  const fetch=t.mock.method(globalThis,'fetch',async()=>reply())
  const load=await fresh('cache')
  const first=await load({now})
  first.rows.at(-1).close=0
  for (reply of [()=>new Response(csv(),{status:206}),()=>new Response(csv(),{status:429}),
    ()=>new Response(csv(),{headers:{'Content-Range':'bytes 1-3/8'}}),
    ()=>Object.defineProperty(new Response(csv()),'url',{value:'https://example.org/daily.csv'}),
    ()=>new Response(csv(dates.slice(-251,-1))),()=>new Response('bad'),()=>{throw Error('private')}]) {
    const n=fetch.mock.callCount()
    const r=await load({now})
    assert.equal(fetch.mock.callCount(),n+1)
    assert.equal(r.stale,true)
    assert.match(r.issue,/会话/)
    assert.doesNotMatch(r.issue,/private/)
    assert.equal(r.rows.at(-1).close,141.83)
  }
  reject(await load({now:now-1}))
  reject(await (await fresh('unrelated'))({now}))
})

test('timeout retries once; caller cancellation stops an unresponsive transport',async t=>{
  const timers=[]
  t.mock.method(globalThis,'setTimeout',(fn,delay)=>{assert.equal(delay,6000);timers.push(fn);return timers.length})
  t.mock.method(globalThis,'clearTimeout',()=>{})
  const load=await fresh('timeouts')
  let calls=0
  t.mock.method(globalThis,'fetch',async()=>++calls===2?new Response(csv()):new Promise(()=>{}))
  const pending=load({now})
  timers.shift()()
  assert.equal((await pending).stale,false)
  assert.equal(calls,2)
  const controller=new AbortController()
  const cancelled=load({now,signal:controller.signal})
  controller.abort()
  reject(await cancelled)
  reject(await load({now,signal:controller.signal}))
  assert.equal(calls,3)
})

test('a late response cannot overwrite a newer accepted close',async t=>{
  const load=await fresh('race')
  let resolve
  t.mock.method(globalThis,'fetch',()=>resolve?Promise.resolve(new Response(csv())):new Promise(r=>{resolve=r}))
  const slow=load({now})
  assert.equal((await load({now})).stale,false)
  resolve(new Response(csv().replaceAll('141.83','142.50')))
  const late=await slow
  assert.equal(late.stale,true)
  assert.equal(late.rows.at(-1).close,141.83)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {hookFixture} from './reactHookFixture.mjs'
import {selectPublicQuote} from '../ui/stockResearch/publicQuote.js'
import {currentPost,rememberPost} from '../ui/stockResearch/postDirectory.js'
import {boardRows,initialBoard} from '../ui/stockResearch/boardModel.js'
import {STOCK_CODES} from '../ui/stockDirectory.js'
import {readIex,createIexCache} from '../ui/stockResearch/publicIexModel.js'
import {
  directorySeed,readDirectory,reconcileDirectory,acceptDirectory,directoryRow,withdrawal,rememberWithdrawal,
  maskDetailWithdrawals,useDirectoryFeed
} from '../ui/stockResearch/directoryFeed.js'

const seed=JSON.parse(readFileSync(new URL('../content/stock-iex-start.json',import.meta.url),'utf8'))
const symbols=STOCK_CODES.filter(s=>s!=='000660.KS')
const input=()=>({version:1,rows:structuredClone(directorySeed(seed))})
const at=i=>new Date(Date.parse(seed.NVDA.generatedAt)+i*60000).toISOString()
const turn=()=>new Promise(resolve=>setImmediate(resolve))

test('embedded day samples exactly forty genuine completed observations per liquid stock',()=>{
  const rows=directorySeed(seed)
  assert.deepEqual(Object.keys(rows),symbols)
  assert.equal(rows['000660.KS'],undefined)
  for(const s of symbols){
    const {history:h,quote}=rows[s],{bars}=seed[s].history
    assert.equal(quote.symbol,s)
    assert.equal(h.points.length,Math.min(40,bars.length))
    for(const [i,point] of h.points.entries()){
      const b=bars.length>40?bars[Math.floor(i*(bars.length-1)/39)]:bars[i]
      assert.deepEqual(point,[b.time,b.close])
    }
  }
  const initial={...seed,NVDA:structuredClone(seed.NVDA)}
  const h=initial.NVDA.history
  h.regularBarEvidence.verifiedTimes=[h.bars[0].time,h.bars[2].time,h.bars.at(-1).time]
  h.regularBarEvidence.conflictingTimes=[h.bars[0].time]
  h.fetchedThrough=h.bars.at(-1).time
  assert.deepEqual(directorySeed(initial).NVDA.history.points,[[h.bars[2].time,h.bars[2].close]])
})

test('a malformed directory is rejected atomically before any withdrawals are remembered',()=>{
  const valid=input()
  assert.equal(readDirectory(valid),valid.rows)
  for(const mutate of [
    v=>v.version=2,v=>v.extra=true,v=>delete v.rows.MU,v=>v.rows['000660.KS']=v.rows.MU,
    v=>v.rows.NVDA.symbol='AAPL',v=>v.rows.NVDA.generatedAt='invalid',
    v=>v.rows.NVDA.quote.symbol='AAPL',v=>v.rows.NVDA.quote.isMock=true,
    v=>v.rows.NVDA.quote.feed='sip',v=>v.rows.NVDA.quote.venueCode='P',
    v=>v.rows.NVDA.quote.price=Infinity,v=>v.rows.NVDA.quote.price=-1,
    v=>v.rows.NVDA.quote.receivedAt=at(6),v=>v.rows.NVDA.quote.invalidateQuote=true,
    v=>v.rows.NVDA.quote.quoteRevision=9,v=>v.rows.NVDA.quote.baselineDate='2099-03-01',
    v=>v.rows.NVDA.history.points.push(v.rows.NVDA.history.points[0]),
    v=>v.rows.NVDA.history.points.reverse(),v=>v.rows.NVDA.history.points=[],
    v=>v.rows.NVDA.history.points[0][1]=0,v=>v.rows.NVDA.history.points[0].push('extra'),
    v=>v.rows.NVDA.history.points[0][0]='2026-12-18T14:30:01Z',
    v=>v.rows.NVDA.history.points[0][0]='2026-12-18T13:30:00Z',
    v=>v.rows.NVDA.history.points[1]=v.rows.NVDA.history.points[0],
    v=>v.rows.NVDA.history.asOf=v.rows.NVDA.history.points.at(-1)[0],
    v=>v.rows.NVDA.history.tradingDate='2026-02-30',v=>v.rows.NVDA.history.asOf=at(4),
  ]){
    const bad=input()
    bad.rows.AAPL.quote=null
    mutate(bad)
    assert.throws(()=>reconcileDirectory(valid.rows,bad),/directory/,String(mutate))
    assert.deepEqual(withdrawal('AAPL'),{})
  }
})

test('old files, event clocks, revisions and history timestamps do not regress newer rows',()=>{
  const old=input().rows,packet=input()
  packet.rows.MU.generatedAt=at(2)
  packet.rows.MU.quote.price=12
  packet.rows.INTC.generatedAt=at(-1)
  packet.rows.INTC.quote=null
  packet.rows.INTC.history=null
  packet.rows.AMD.quote.eventTime='2026-12-18T15:10:00Z'
  packet.rows.AMD.generatedAt=at(1)
  const before=old.AMD.quote.eventTime
  assert(Date.parse(packet.rows.AMD.quote.eventTime)<Date.parse(before))
  packet.rows.TSM.history.asOf='2026-12-18T23:59:59Z'
  packet.rows.TSM.generatedAt=at(1)
  const next=reconcileDirectory(old,packet)
  assert.equal(next.state,'older')
  assert.equal(next.rows.MU.quote.price,12)
  assert.equal(next.rows.AMD.quote,old.AMD.quote)
  assert.equal(next.rows.TSM.history,old.TSM.history)
  assert.equal(next.rows.INTC.quote,old.INTC.quote)
  assert.deepEqual(withdrawal('INTC'),{})
  Object.assign(packet.rows.AMD.quote,{quoteRevision:3,quoteIntegrity:'verified'})
  const corrected=reconcileDirectory(next.rows,packet)
  assert.equal(corrected.rows.AMD.quote.eventTime,packet.rows.AMD.quote.eventTime)
  assert.equal(reconcileDirectory(corrected.rows,input()).rows.AMD.quote.quoteRevision,3)
})

function fixture(t){
  const saved=new Map(),requests=[],timeouts=new Map(),polls=new Map(),instances=[]
  let id=0
  const base={origin:'https://disketr.github.io',pathname:'/tidal-macro/'}
  const environment={
    location:{...base},window:new EventTarget(),document:Object.assign(new EventTarget(),{hidden:false}),
    sessionStorage:{getItem:key=>saved.get(key)??null,setItem:(key,x)=>saved.set(key,x)},
    fetch:(url,options)=>new Promise((resolve,reject)=>requests.push({
      url,options,reject,deliver:(input,ok=true,status=ok?200:500)=>resolve({ok,status,text:async()=>typeof input==='string'?input:JSON.stringify(input)})
    })),
    setInterval:(fn,ms)=>{polls.set(++id,{fn,ms});return id},clearInterval:id=>polls.delete(id),
    setTimeout:(fn,ms)=>{timeouts.set(++id,{fn,ms});return id},clearTimeout:id=>timeouts.delete(id),
  }
  const prior={}
  for(const [key,value] of Object.entries(environment)){
    prior[key]=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
  }
  t.after(()=>{
    for(const app of instances)app.dispose()
    for(const [key,v] of Object.entries(prior))if(v)Object.defineProperty(globalThis,key,v);else delete globalThis[key]
  })
  const initial={...seed},React=hookFixture()
  React.useRef=x=>React.useState(()=>({current:x}))[0]
  React.useCallback=fn=>fn
  React.useMemo=create=>create()
  function mount(){
    const app=React.instance()
    instances.push(app)
    function render(active=true){
      const feed=app.render(()=>useDirectoryFeed(React,initial,active))
      app.commit()
      return feed
    }
    return {render,dispose:app.dispose}
  }
  function hide(hidden){
    document.hidden=hidden
    document.dispatchEvent(new Event('visibilitychange'))
  }
  return {mount,base,saved,requests,timeouts,polls,hide,initial}
}

test('only an active, visible public list polls one anonymous file per minute and coalesces requests',async t=>{
  const {mount,base,requests,polls,hide}=fixture(t)
  const {render,dispose}=mount()
  for(const site of [{origin:'http://127.0.0.1:8765'},{origin:'https://disketr.github.io.example'},{pathname:'/other/'}]){
    Object.assign(location,base,site)
    render().refresh()
  }
  Object.assign(location,base)
  render(false).refresh()
  hide(true)
  const first=render()
  first.refresh()
  assert.equal(first.state,'initial')
  assert.equal(first.checkedAt,null)
  assert.equal(first.latestGeneratedAt,seed.NVDA.generatedAt)
  assert.equal(requests.length,0)
  assert.equal(polls.size,1)
  const [timer]=polls.values()
  assert.equal(timer.ms,60000)
  hide(false)
  timer.fn()
  window.dispatchEvent(new Event('online'))
  render().refresh()
  assert.equal(requests.length,1)
  const {options,url}=requests[0]
  assert.match(url,/^https:\/\/raw\.githubusercontent\.com\/DISKETR\/tidal-macro\/public-iex-v1\/directory-v2\.json\?v=\d+$/)
  assert.deepEqual({...options,signal:undefined},{signal:undefined,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'})
  requests[0].deliver(input())
  await turn()
  assert.equal(render().state,'synced')
  assert(Number.isFinite(Date.parse(render().checkedAt)))
  timer.fn()
  assert.equal(requests.length,2)
  hide(true)
  assert(options.signal.aborted===false&&requests[1].options.signal.aborted)
  hide(false)
  assert.equal(requests.length,3)
  const stale=input()
  stale.rows.TEM.quote=null
  requests[1].deliver(stale)
  requests[2].deliver(input())
  await turn()
  assert.notEqual(render().rows.TEM.quote,null)
  assert.deepEqual(withdrawal('TEM'),{})
  render(false)
  assert.equal(polls.size,0)
  window.dispatchEvent(new Event('online'))
  assert.equal(requests.length,3)
  render()
  dispose()
  assert(requests.at(-1).options.signal.aborted)
})

test('timeout, malformed data, oversized body, http failure and late responses retain prior observations',async t=>{
  const {mount,requests,timeouts}=fixture(t)
  const {render,dispose}=mount()
  render()
  const packet=input()
  packet.rows.COHR.generatedAt=at(5)
  packet.rows.COHR.quote.price=321.01
  requests[0].deliver(packet)
  await turn()
  assert.equal(render().rows.COHR.quote.price,321.01)
  render().refresh()
  const [timeout]=timeouts.values()
  assert.equal(timeout.ms,15000)
  timeout.fn()
  assert(requests[1].options.signal.aborted)
  assert.equal(render().state,'offline')
  for(const [value,ok] of [['{',true],[' '.repeat(256001),true],[input(),false],[{version:2},true]]){
    render().refresh()
    requests.at(-1).deliver(value,ok)
    await turn()
    assert.equal(render().state,'offline')
    assert.equal(render().rows.COHR.quote.price,321.01)
  }
  requests[1].deliver(input())
  await turn()
  assert.equal(render().state,'offline')
  window.dispatchEvent(new Event('online'))
  requests.at(-1).deliver(input())
  await turn()
  assert.equal(render().state,'older')
  assert.equal(render().rows.COHR.quote.price,321.01)
  dispose()
  assert.equal(mount().render().rows.COHR.quote.price,321.01)
})

function updated(symbol,n){
  const raw=structuredClone(seed[symbol])
  raw.generatedAt=at(n)
  const q=raw.quote
  q.receivedAt=at(n)
  q.eventTime=new Date(Date.parse(q.eventTime)+1000*n).toISOString()
  q.price+=n
  q.change=q.price-q.previousClose
  q.changePercent=q.change/q.previousClose*100
  raw.history.asOf=raw.history.regularBarEvidence.asOf=at(n)
  return raw
}
function listing(raw){
  const packet=input()
  const {symbol,generatedAt,quote,history}=raw
  packet.rows[symbol]={generatedAt,quote,history:history&&{...packet.rows[symbol].history,asOf:history.asOf}}
  return packet
}

test('list to detail retains the current quote but does not manufacture bars from the sparkline',()=>{
  const initial={...seed},detail=createIexCache(initial),s='NVDA'
  const latest=updated(s,3)
  acceptDirectory(initial,listing(latest))
  const opened=detail.startingPoint(s)
  assert.equal(opened.q.price,latest.quote.price)
  assert.equal(opened.quoteFromDirectory,true)
  assert.equal(opened.chartBehind,true)
  assert.equal(opened.history.asOf,seed[s].history.asOf)
  assert.equal(opened.history.bars.length,390)
  assert.equal(detail.receive(s,updated(s,2)),null)
  assert.equal(detail.receive(s,{...updated(s,4),history:updated(s,2).history}),null)
  assert.equal(detail.startingPoint(s).q.price,latest.quote.price)
  const full=detail.receive(s,latest)
  assert.equal(full.chartBehind,false)
  assert.equal(full.history.asOf,latest.history.asOf)
  const priceOnly=updated(s,4)
  priceOnly.history=latest.history
  acceptDirectory(initial,listing(priceOnly))
  const reopened=detail.startingPoint(s)
  assert.equal(reopened.q.price,priceOnly.quote.price)
  assert.equal(reopened.chartBehind,false)
  assert.equal(reopened.history,full.history)
  assert.equal(detail.startingPoint(s,false).q.price,seed[s].quote.price)
})

test('return to a mounted list preserves a newer detail after an outdated directory and then a disconnect',async t=>{
  const {initial,mount,requests}=fixture(t)
  const detail=createIexCache(initial),s='NVDA'
  const {render}=mount()
  render()
  requests[0].deliver(input())
  await turn()
  const first=render()
  render(false)
  const raw=updated(s,5)
  raw.history.bars.at(-1).close=raw.history.bars.at(-1).high
  const accepted=detail.receive(s,raw)
  const back=render()
  assert.equal(back.latestGeneratedAt,raw.generatedAt)
  assert.equal(back.checkedAt,first.checkedAt)
  assert.equal(back.rows[s].quote.price,accepted.q.price)
  assert.equal(back.rows[s].history.points.at(-1)[1],raw.history.bars.at(-1).close)
  assert.equal(back.rows[s].history.points.length,40)
  requests.at(-1).deliver(listing(updated(s,3)))
  await turn()
  assert.equal(render().state,'older')
  assert.equal(render().rows[s].quote.price,accepted.q.price)
  render().refresh()
  requests.at(-1).reject(Error('offline'))
  await turn()
  assert.equal(render().state,'offline')
  assert.equal(render().rows[s].history.asOf,accepted.history.asOf)
})

test('detail protects receipt time, revision order and microsecond event time',()=>{
  const initial={...seed},detail=createIexCache(initial),s='TSM'
  const packet=updated(s,1)
  for(const stamp of [undefined,'bad',at(2)]){
    const bad=structuredClone(packet)
    bad.quote.receivedAt=stamp
    assert.throws(()=>detail.receive(s,bad),/quote/)
  }
  const newer=updated(s,2)
  newer.quote.eventTime=newer.quote.eventTime.slice(0,23)+'200Z'
  Object.assign(newer.quote,{quoteRevision:2,quoteIntegrity:'verified'})
  assert.equal(detail.receive(s,newer).q.quoteRevision,2)
  assert.equal(detail.receive(s,updated(s,3)),null)
  const micro=structuredClone(newer)
  micro.quote.eventTime=micro.quote.eventTime.replace(/200Z$/,'100Z')
  assert.equal(detail.receive(s,micro),null)
  micro.quote.quoteRevision=3
  assert.equal(detail.receive(s,micro).q.quoteRevision,3)
})

test('a masked old response never extends the actual withdrawal and blockades a reverified replacement',()=>{
  const initial={...seed},detail=createIexCache(initial),s='AVGO'
  acceptDirectory(initial,listing({...updated(s,6),quote:null}))
  assert.equal(detail.startingPoint(s).q,null)
  const stale=updated(s,8)
  stale.quote.receivedAt=at(4)
  assert.equal(detail.receive(s,stale),null)
  assert.equal(withdrawal(s).quote,Date.parse(at(6)))
  const recovered=updated(s,9)
  recovered.quote.receivedAt=at(7)
  assert.equal(detail.receive(s,recovered).q.price,recovered.quote.price)
  assert.equal(directoryRow(initial,s).quote.price,recovered.quote.price)
  assert.equal(detail.receive(s,{...updated(s,10),history:null}).history,null)
  assert.equal(directoryRow(initial,s).history,null)
  const masked=updated(s,11)
  masked.history=updated(s,7).history
  masked.quote=null
  const removed=detail.receive(s,masked)
  assert.equal(removed.q,null)
  assert.equal(removed.history,null)
  assert.equal(withdrawal(s).history,Date.parse(at(10)))
  assert.equal(withdrawal(s).quote,Date.parse(at(11)))
  const restored=updated(s,12)
  assert.equal(detail.receive(s,restored).history.asOf,at(12))
  assert.equal(directoryRow(initial,s).history.asOf,at(12))
})

test('detail and list share per-channel withdrawal clocks even after remount and without storage',async t=>{
  const {mount,saved,requests}=fixture(t)
  const code='CRWV',key='tidal.public-iex-v1.withdrawn.'+code
  saved.set(key,JSON.stringify({history:Date.parse(at(1))}))
  const {render}=mount()
  const first=render()
  assert.equal(first.rows[code].history,null)
  assert(first.rows[code].quote)
  requests[0].deliver(input())
  await turn()
  assert.equal(render().rows[code].history,null)
  assert.equal(render().state,'older')
  const packet=input()
  packet.rows[code].generatedAt=at(6)
  packet.rows[code].quote=null
  packet.rows[code].history.asOf=at(5)
  render().refresh()
  requests.at(-1).deliver(packet)
  await turn()
  const result=render()
  assert.equal(result.rows[code].quote,null)
  assert(result.rows[code].history)
  assert.deepEqual(JSON.parse(saved.get(key)),{history:Date.parse(at(1)),quote:Date.parse(at(6))})
  render(false)
  sessionStorage.setItem=()=>{throw Error('disabled')}
  rememberWithdrawal(code,at(7),seed[code].quote,null)
  assert.equal(render().rows[code].history,null)
  const detail=maskDetailWithdrawals(code,readIex(code,seed[code]))
  assert.equal(detail.history,null)
  assert.equal(detail.periods,null)
  assert.equal(detail.q,null)
})

test('a conflicted sibling cannot suppress a withdrawal and later old observations cannot revive it',()=>{
  const old=input().rows,packet=input()
  packet.rows.PLTR.generatedAt=at(3)
  packet.rows.PLTR.quote=null
  packet.rows.PLTR.history.asOf='2026-12-18T23:59:59Z'
  const first=reconcileDirectory(old,packet)
  assert.equal(first.rows.PLTR.quote,null)
  assert.equal(first.rows.PLTR.history,old.PLTR.history)
  const detail=readIex('PLTR',seed.PLTR)
  const masked=maskDetailWithdrawals('PLTR',detail)
  assert.equal(masked.q,null)
  assert.equal(masked.quote.price,null)
  assert.equal(masked.periods,detail.periods)
  const late=input()
  late.rows.PLTR.generatedAt=at(4)
  const stale=reconcileDirectory(first.rows,late)
  assert.equal(stale.rows.PLTR.quote,null)
  assert.equal(stale.state,'older')
  late.rows.PLTR.summary=1
  assert.throws(()=>reconcileDirectory(first.rows,late))
  delete late.rows.PLTR.summary
  late.rows.PLTR.quote.receivedAt=at(4)
  assert.notEqual(reconcileDirectory(stale.rows,late).rows.PLTR.quote,null)
})

test('QA-032: a one-microsecond boundary is identical for list, detail and same-tab reload',async t=>{
  const {saved,initial}=fixture(t),s='SOXL'
  const cache=createIexCache(initial),key='tidal.public-iex-v1.withdrawn.'+s
  const instant=n=>at(30).slice(0,20)+String(n)+'Z'
  const message=(n,proof=n)=>{
    const data=updated(s,30)
    data.generatedAt=instant(n)
    data.quote.receivedAt=instant(proof)
    data.history.asOf=data.history.regularBarEvidence.asOf=instant(proof)
    return data
  }
  const atStop={...message(123400),quote:null,history:null}
  acceptDirectory(initial,listing(atStop))
  const millis=Date.parse(instant(123400))
  assert.deepEqual(JSON.parse(saved.get(key)),{quote:millis,history:millis,quoteUs:400,historyUs:400})
  // A reordered earlier withdrawal cannot lower either watermark.
  rememberWithdrawal(s,instant(123399),null,null)
  assert.equal(withdrawal(s).quoteUs,400)
  for(const older of [123399,123400]){
    assert.equal(cache.receive(s,message(123401,older)),null)
    assert.equal(cache.startingPoint(s).history,null)
    assert.equal(cache.startingPoint(s).q,null)
    const packets=reconcileDirectory(directorySeed(seed),listing(message(123401,older)))
    assert.equal(packets.rows[s].quote,null)
    assert.equal(packets.rows[s].history,null)
  }
  // A fresh module reads only the saved timestamps, without the memory map.
  const reloaded=await import('../ui/stockResearch/directoryFeed.js?qa032')
  assert.equal(reloaded.predatesWithdrawal(instant(123399),reloaded.withdrawal(s)),true)
  assert.equal(reloaded.predatesWithdrawal(instant(123400),reloaded.withdrawal(s)),false)
  const fresh=message(123401)
  const rows=reloaded.reconcileDirectory(reloaded.directorySeed(seed),listing(fresh)).rows
  assert.equal(rows[s].quote.receivedAt,instant(123401))
  assert.equal(rows[s].history.asOf,instant(123401))
  const accepted=cache.receive(s,fresh)
  assert.equal(accepted.q.receivedAt,instant(123401))
  assert.equal(accepted.history.asOf,instant(123401))
  assert.equal(cache.receive(s,atStop),null)
})

test('QA-032: legacy millisecond stops remain conservative while six-digit zero is exact',t=>{
  const {saved}=fixture(t),s='MSTR'
  const iso=at(31),ms=Date.parse(iso)
  saved.set('tidal.public-iex-v1.withdrawn.'+s,JSON.stringify({quote:ms}))
  const payload=updated(s,31)
  payload.generatedAt=at(32)
  payload.quote.receivedAt=iso.slice(0,-1)+'001Z'
  const old=readIex(s,payload)
  assert.equal(maskDetailWithdrawals(s,old).q,null)
  payload.quote.receivedAt=new Date(ms+1).toISOString()
  assert(maskDetailWithdrawals(s,readIex(s,payload)).q)
  const stop=at(33).slice(0,-1)+'000Z'
  rememberWithdrawal(s,stop,null,payload.history)
  assert.equal(withdrawal(s).quote,Date.parse(stop))
  assert.equal(withdrawal(s).quoteUs,0)
  payload.generatedAt=at(34)
  payload.quote.receivedAt=stop.slice(0,-2)+'1Z'
  assert(maskDetailWithdrawals(s,readIex(s,payload)).q)
})

function verifiedAgain(){
  const packet=input()
  for(const row of Object.values(packet.rows))
    row.generatedAt=row.quote.receivedAt=row.history.asOf=at(60)
  return packet
}
function joined(){
  const iex=verifiedAgain(),rows={}
  iex.version=2
  for(const [symbol,row] of Object.entries(iex.rows)){
    const b=seed[symbol].history.bars.at(-1)
    row.regularClose={time:b.time,price:b.close,volume:b.volume}
    rows[symbol]={symbol,generatedAt:'2026-12-19T01:16:00.000Z',tradeDate:'2026-12-18',
      previousDate:'2026-12-17',close:'2026-12-18T21:00:00.000Z',end:'2026-12-19T01:00:00.000Z',
      through:'2026-12-19T01:00:00.000Z',
      regularClose:{time:'2026-12-18T20:59:00.000Z',price:153.98,volume:100},
      post:{time:'2026-12-19T00:59:00.000Z',price:154.5934,open:154,high:155,low:153,volume:1000}}
  }
  return {iex,delayed:{version:1,rows}}
}
const displayed=(view,symbol='SPCX')=>boardRows(view.rows,initialBoard,[]).find(r=>r.symbol===symbol).selected

test('v2 polls a single delayed directory, keeps the selected trade on refresh and honors a superseding withdrawal',async t=>{
  let now=Date.parse('2026-12-19T16:00:00Z')
  t.mock.method(Date,'now',()=>now)
  const {mount,requests,initial,hide}=fixture(t),{render}=mount()
  const {iex,delayed}=joined()
  render()
  requests[0].deliver(iex)
  await turn()
  assert.equal(render().postState,'loading')
  assert.equal(displayed(render()).source,'IEX')
  assert.equal(requests.length,2)
  const req=requests[1]
  assert.equal(req.url,'https://raw.githubusercontent.com/DISKETR/tidal-macro/public-sessions-v1/directory.json?v='+Math.floor(now/300000))
  assert.deepEqual({...req.options,signal:undefined},{signal:undefined,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'})
  req.deliver(delayed)
  await turn()
  const first=displayed(render())
  assert.equal(first.source,'SIP')
  assert.equal(render().postState,'synced')
  assert.equal(first.values.price,154.5934)
  for(const state of ['initial','synced']){
    const detail=createIexCache(initial).startingPoint('SPCX')
    assert.deepEqual(selectPublicQuote({symbol:'SPCX',...detail,state,delayedState:'loading',
      postRow:currentPost('SPCX')}),first)
  }
  now+=60000
  render().refresh()
  requests[2].deliver(iex)
  await turn()
  assert.equal(requests.length,3)
  now+=240000
  render().refresh()
  requests[3].deliver(iex)
  await turn()
  assert.equal(requests.length,5)
  assert.equal(render().postState,'loading')
  assert.deepEqual(displayed(render()),first)
  const removal={...delayed.rows.SPCX,generatedAt:'2026-12-19T01:20:00.000Z',post:null}
  // Simulate the detail response reaching the shared state before the directory.
  assert(rememberPost(removal))
  requests[4].deliver(delayed)
  await turn()
  assert.equal(render().postState,'older')
  assert.equal(displayed(render()).source,'IEX')
  assert.equal(displayed(render(),'GOOG').source,'SIP')
  now+=300000
  render().refresh()
  requests[5].deliver(iex)
  await turn()
  hide(true)
  assert(requests[6].options.signal.aborted)
  requests[6].deliver(delayed)
  await turn()
  assert.equal(displayed(render()).source,'IEX')
  hide(false)
  requests[7].deliver(iex)
  await turn()
  requests[8].reject(Error('offline'))
  await turn()
  assert.equal(render().state,'synced')
  assert.equal(render().postState,'offline')
  assert.equal(displayed(render(),'GOOG').source,'IEX')
})

test('a missing v2 deployment alone permits the legacy URL, whose quote still carries the daily baseline',async t=>{
  const {requests,mount}=fixture(t),{render}=mount()
  render()
  requests[0].deliver('',false,404)
  await turn()
  assert.equal(requests[1].url,requests[0].url.replace('directory-v2.json','directory.json'))
  requests[1].deliver(verifiedAgain())
  await turn()
  assert.equal(render().state,'synced')
  assert.equal(displayed(render(),'AAPL').values.baseline,seed.AAPL.quote.previousClose)
  assert.equal(requests.length,2)
  render().refresh()
  requests[2].deliver('',false,403)
  await turn()
  assert.equal(requests.length,3)
  assert.equal(render().state,'offline')
})

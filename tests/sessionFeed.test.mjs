import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'

const site='https://disketr.github.io/tidal-macro/'
const base='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-sessions-v1/'
const d=i=>'2026-12-'+String(i).padStart(2,'0')
function day(n=18,rev=0,symbol='NVDA'){
  const tradeDate=d(n),nightStart=tradeDate+'T01:00:00.000Z'
  const bar={time:tradeDate+'T09:00:00.000Z',open:142.75,high:148,low:137,close:143.125,volume:9134567}
  return {version:1,symbol,tradeDate,previousDate:d(n===14||n===21?n-3:n-1),previousClose:142.375,
    nightStart,preStart:bar.time,open:tradeDate+'T14:30:00.000Z',close:tradeDate+'T21:00:00.000Z',
    end:d(n+1)+'T01:00:00.000Z',through:d(n+1)+'T01:00:00.000Z',
    generatedAt:d(n+1)+'T01:'+String(16+rev)+':00.000Z',reference:null,
    sessions:{overnight:[],pre:[bar],regular:[],post:[]}}
}
const archive=rev=>[14,15,16,17].map(i=>day(i,rev))
const deferred=()=>Promise.withResolvers()
let count=0

// A minimal effect runner lets these tests drive real network cancellation
// signals and tab reloads without building the UI or contacting a provider.
async function mount(ctx){
  const calls=[],storage=new Map(),doc=new EventTarget()
  let win=new EventTarget()
  doc.hidden=false
  let now=Date.parse('2026-12-24T00:00:00Z')
  ctx.mock.method(Date,'now',()=>now)
  const globals={window:win,document:doc,location:new URL(site),
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    fetch:(url,options)=>{
      const response=deferred()
      calls.push({url,...options,reply:p=>response.resolve(new Response(JSON.stringify(p))),
        fail:()=>response.reject(new Error('offline')),respond:response.resolve})
      return response.promise
    }}
  const saved=Object.fromEntries(Object.keys(globals).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
  for(const [k,v] of Object.entries(globals))Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true})
  let hook,status,cleanup,deps,effect,params,ref={}
  const React={
    useState:()=>[status,next=>{status=next}],
    useRef:()=>ref,
    useEffect:(fn,keys)=>{
      if(!deps||keys.some((k,i)=>k!==deps[i])){deps=keys;effect=fn}
    }
  }
  const read=()=>hook(React,...params)
  const select=(symbol='NVDA',enabled=true,week=false)=>{
    params=[symbol,enabled,week]
    read()
    if(effect){cleanup?.();cleanup=effect();effect=null}
    return read()
  }
  const reload=async()=>{
    cleanup?.()
    // A reload replaces the window and its in-memory shared quote cache.
    // Only the explicitly retained sessionStorage clocks survive.
    globalThis.window=win=new EventTarget()
    status=cleanup=deps=effect=null
    ref={}
    hook=(await import('../ui/stockResearch/sessionFeed.js?tab='+count++)).useSessionFeed
  }
  ctx.after(()=>{
    cleanup?.()
    for(const [k,v] of Object.entries(saved)){
      if(v)Object.defineProperty(globalThis,k,v)
      else delete globalThis[k]
    }
  })
  await reload()
  async function until(state,predicate=()=>true){
    for(let i=0;i<500;i++){
      const view=read()
      if(view.state===state&&predicate(view))return view
      await wait(2)
    }
    assert.fail('Expected '+state+', got '+read().state)
  }
  return {calls,storage,read,select,until,reload,
    online:()=>win.dispatchEvent(new Event('online')),
    hide:hidden=>{doc.hidden=hidden;doc.dispatchEvent(new Event('visibilitychange'))},
    advance:minutes=>{now+=minutes*60000}}
}

test('only a visible, opted-in US symbol on the public path can issue a credential-free GET',async ctx=>{
  const a=await mount(ctx)
  assert.equal(a.select('NVDA',false).state,'idle')
  assert.equal(a.select('000660.KS').state,'local')
  assert.equal(a.select('../NVDA').state,'local')
  globalThis.location=new URL('http://127.0.0.1:9876/tidal-macro/')
  assert.equal(a.select().state,'local')
  globalThis.location=new URL(site)
  a.hide(true)
  a.select()
  a.online()
  assert.equal(a.calls.length,0)
  a.hide(false)
  const [req]=a.calls
  assert.equal(req.url,base+'NVDA.json?v='+Math.floor(Date.now()/300000))
  assert.equal(req.credentials,'omit')
  assert.equal(req.referrerPolicy,'no-referrer')
  assert.equal(req.cache,'no-store')
  assert.equal(req.redirect,'error')
  req.reply(day())
  const fresh=await a.until('ready')
  assert.equal(fresh.data.symbol,'NVDA')
  assert.equal(fresh.days,null)
  a.select('NVDA',false)
  a.advance(4)
  assert.equal(a.select().state,'ready')
  assert.equal(a.calls.length,1)
  a.hide(true)
  a.advance(1)
  a.hide(false)
  assert.equal(a.calls.length,2)
})

test('older and malformed refreshes preserve a good day, explicit cancellation replaces it across a reload',async ctx=>{
  const a=await mount(ctx)
  a.select()
  const live=day(18,2)
  a.calls[0].reply(live)
  await a.until('ready')
  a.online()
  const stale=day(18,1)
  stale.sessions.pre=null
  a.calls[1].reply(stale)
  assert.deepEqual((await a.until('older')).data,live)
  a.online()
  a.calls[2].fail()
  const failed=await a.until('offline')
  assert.deepEqual(failed.data,live)
  failed.retry()
  const cancel=day(18,3)
  cancel.sessions.pre=null
  a.calls[3].reply(cancel)
  assert.deepEqual((await a.until('ready')).data,cancel)
  assert.doesNotMatch([...a.storage.values()].join(''),/142\.375|9134567|143\.125|sessions|volume|previousClose/)
  await a.reload()
  a.select()
  a.calls[4].reply(day(18,3))
  assert.equal((await a.until('older')).data,null)
  a.online()
  a.calls[5].reply(day(18,4))
  assert.equal((await a.until('ready')).data.sessions.pre.length,1)
  a.online()
  const changed=day(18,4)
  changed.sessions.pre[0].close=145
  a.calls[6].reply(changed)
  assert.equal((await a.until('older')).data.sessions.pre[0].close,143.125)
  a.online()
  const yesterday=day(17)
  yesterday.generatedAt=day(18,5).generatedAt
  a.calls[7].reply(yesterday)
  await wait(10)
  assert.equal(a.read().data.tradeDate,d(18))
})

test('five days fetch in parallel, observe opt-in caching and apply current withdrawals before archive response',async ctx=>{
  const a=await mount(ctx)
  a.select('NVDA',true,true)
  assert.equal(a.calls.length,2)
  assert.ok(a.calls[0].url.startsWith(base+'NVDA.json?v='))
  assert.ok(a.calls[1].url.startsWith(base+'NVDA.previous.json?v='))
  a.calls[1].reply(archive(0))
  assert.equal(a.read().days,null)
  a.calls[0].reply(day())
  const first=await a.until('ready')
  assert.deepEqual(first.days.map(p=>p.tradeDate),[14,15,16,17,18].map(d))
  assert.equal(first.days[4],first.data)
  a.online()
  const cancel=day(18,1)
  cancel.sessions.pre=null
  a.calls[2].reply(cancel)
  const loading=await a.until('loading',v=>v.data?.sessions.pre===null)
  assert.equal(loading.days[4].sessions.pre,null)
  assert.equal(loading.currentState,'ready')
  a.calls[3].fail()
  const noHistory=await a.until('offline')
  assert.equal(noHistory.data.sessions.pre,null)
  assert.equal(noHistory.currentState,'ready')
  a.select()
  a.select('NVDA',true,true)
  assert.equal(a.calls.length,4)
  a.online()
  a.calls[4].reply(day(21))
  const shifted=await a.until('loading',v=>v.data?.tradeDate===d(21))
  assert.equal(shifted.days,null)
  a.calls[5].reply(archive(1))
  assert.equal((await a.until('offline')).days,null)
  a.select()
  a.select('NVDA',true,true)
  assert.equal(a.calls.length,7)
  assert.match(a.calls[6].url,/NVDA\.previous\.json\?v=/)
  a.calls[6].reply([day(15,1),day(16,1),day(17,1),day(18,2)])
  assert.equal((await a.until('ready')).days[0].tradeDate,d(15))
})

test('previous dates reject foreign, misordered, unlinked, later, oversized and invalid documents',async ctx=>{
  const a=await mount(ctx)
  a.select()
  a.calls[0].reply(day())
  await a.until('ready')
  const bad=[
    rows=>rows.pop(),rows=>rows.reverse(),rows=>rows[0].symbol='AAPL',rows=>rows[2].previousDate=d(14),
    rows=>rows[2].generatedAt=d(20)+'T01:16:00.000Z',rows=>rows[1].sessions.pre[0].volume=-1,
    rows=>rows[0].reference={time:rows[0].nightStart,bid:1,ask:2}
  ]
  for(const mutate of bad){
    a.select('NVDA',true,true)
    const packet=archive(0)
    mutate(packet)
    a.calls.at(-1).reply(packet)
    assert.equal((await a.until('offline')).days,null)
    a.select()
  }
  a.select('NVDA',true,true)
  a.calls.at(-1).respond(new Response(' '.repeat(1024*1024)+JSON.stringify(archive(0))))
  assert.equal((await a.until('offline')).days,null)
})

test('archived generation checks persist across reload and stale dates cannot mask another cancellation',async ctx=>{
  const a=await mount(ctx)
  a.select('NVDA',true,true)
  a.calls[0].reply(day())
  a.calls[1].reply(archive(2))
  await a.until('ready')
  a.online()
  const mixed=archive(3)
  mixed[1]=day(15,1)
  mixed[2].sessions.pre=null
  a.calls[2].reply(day(18,1))
  a.calls[3].reply(mixed)
  const view=await a.until('older')
  assert.deepEqual(view.days[1],day(15,2))
  assert.equal(view.days[2].sessions.pre,null)
  await a.reload()
  a.select('NVDA',true,true)
  a.calls[4].reply(day(18,1))
  a.calls[5].reply(archive(3))
  assert.equal((await a.until('older')).days,null)
  a.online()
  a.calls[6].reply(day(18,2))
  a.calls[7].reply(archive(4))
  assert.equal((await a.until('ready')).days[2].sessions.pre.length,1)
})

test('hidden tabs, mode changes and navigation abort pending work and ignore a late response',async ctx=>{
  const a=await mount(ctx)
  a.select('NVDA',true,true)
  a.hide(true)
  assert.ok(a.calls.every(r=>r.signal.aborted))
  a.hide(false)
  a.select('AAPL')
  assert.ok(a.calls.every(r=>r.url.includes('AAPL')||r.signal.aborted))
  assert.equal(a.read().data,null)
  a.calls[2].reply(day())
  a.calls[3].reply(archive(0))
  a.calls[4].reply(day(18,0,'AAPL'))
  assert.equal((await a.until('ready')).data.symbol,'AAPL')
  assert.equal(a.select().data,null)
  const pending=a.calls.at(-1)
  a.select('NVDA',false)
  assert.equal(pending.signal.aborted,true)
  pending.reply(day())
  await wait(10)
  assert.equal(a.read().state,'idle')
  assert.equal(a.read().data,null)
})

function night(generated,event,bid=120.375,date=18){
  const p=day(date),at=ms=>new Date(Date.parse(p.nightStart)+ms).toISOString()
  p.generatedAt=at(generated*60000)
  p.through=at((generated-16)*60000)
  p.sessions.pre=[]
  p.sessions.overnight=[{time:p.nightStart,open:99,high:104,low:96,close:101,volume:generated}]
  p.reference=event===null?null:{time:at(event),bid,ask:bid+1}
  return p
}

test('an older overnight quote or simultaneous conflict cannot overwrite a good one or block minute updates',async ctx=>{
  const a=await mount(ctx),minute=60000
  a.select()
  const initial=night(60,58*minute)
  a.calls[0].reply(initial)
  await a.until('ready')
  for(const packet of [night(65,38*minute,90),night(66,58*minute,180)]){
    a.online()
    a.calls.at(-1).reply(packet)
    const {data}=await a.until('ready',v=>v.data.generatedAt===packet.generatedAt)
    assert.deepEqual(data.reference,initial.reference)
    assert.deepEqual(data.sessions.overnight,packet.sessions.overnight)
  }
  assert.doesNotMatch([...a.storage.values()].join(''),/120\.375|121\.375|bid|ask|volume/)
  await a.reload()
  a.select()
  const stale=night(67,58*minute,110)
  a.calls.at(-1).reply(stale)
  const masked=await a.until('ready')
  assert.equal(masked.data.reference,null)
  assert.equal(masked.data.sessions.overnight[0].volume,67)
  a.online()
  const later=night(68,58*minute+1,121)
  a.calls.at(-1).reply(later)
  assert.deepEqual((await a.until('ready',v=>v.data.generatedAt===later.generatedAt)).data.reference,later.reference)
})

test('reference cancellation survives a reload and releases only on a later event, with independent trading days',async ctx=>{
  const a=await mount(ctx),minute=60000
  a.select()
  a.calls[0].reply(night(60,58*minute))
  await a.until('ready')
  for(const i of [65,66]){
    a.online()
    const packet=night(i,null)
    a.calls.at(-1).reply(packet)
    assert.equal((await a.until('ready',v=>v.data.generatedAt===packet.generatedAt)).data.reference,null)
  }
  for(const [i,event] of [[67,65*minute+1],[68,66*minute],[69,66*minute+1]]){
    await a.reload()
    a.select()
    const packet=night(i,event,127)
    a.calls.at(-1).reply(packet)
    const {data}=await a.until('ready')
    assert.deepEqual(data.reference,i===69?packet.reference:null)
    assert.equal(data.sessions.overnight[0].volume,i)
  }
  a.online()
  const next=night(20,minute,119,21)
  a.calls.at(-1).reply(next)
  assert.deepEqual((await a.until('ready',v=>v.data.tradeDate===d(21))).data,next)
})

test('a daily-only publication invalidates an older four-day cache and a later calendar cannot erase the prior day',async ctx=>{
  const a=await mount(ctx)
  a.select('NVDA',true,true)
  a.calls[0].reply(day())
  a.calls[1].reply(archive(0))
  await a.until('ready')
  a.select()
  a.online()
  function denySip(p){
    p.previousClose=null
    Object.assign(p.sessions,{pre:null,regular:null,post:null})
    return p
  }
  a.calls[2].reply(denySip(day(18,1)))
  await a.until('ready',v=>v.data.previousClose===null)
  assert.equal(a.select('NVDA',true,true).days,null)
  assert.equal(a.calls.length,4)
  a.calls[3].reply(archive(1).map(denySip))
  const week=await a.until('ready')
  assert.ok(week.days.every(p=>p.previousClose===null&&p.sessions.pre===null))
  await a.reload()
  a.select()
  a.calls[4].reply({...day(18,2),previousDate:d(16)})
  assert.equal((await a.until('older')).data,null)
  a.online()
  a.calls[5].reply(day(18,3))
  assert.equal((await a.until('ready')).data.previousDate,d(17))
})

// The publisher may reuse a complete archive with an older generatedAt,
// whereas a newly collected batch shares the current publication timestamp.
function publication(date,revision,withdrawn){
  const p=day(date)
  p.generatedAt=day(18,revision).generatedAt
  p.sessions.overnight=[{...p.sessions.pre[0],time:p.nightStart}]
  if(withdrawn==='sip'){
    p.previousClose=null
    Object.assign(p.sessions,{pre:null,regular:null,post:null})
  }
  if(withdrawn==='boats')p.sessions.overnight=null
  return p
}
const four=(revision,withdrawn)=>[14,15,16,17].map(date=>publication(date,revision,withdrawn))

test('a current-only revocation blocks a replayed archive after recovery, independently per source and across reloads',async ctx=>{
  const a=await mount(ctx)
  for(const source of ['sip','boats'])for(const reload of [false,true]){
    a.storage.clear()
    await a.reload()
    a.select('NVDA',true,true)
    a.calls.at(-2).reply(publication(18,0))
    a.calls.at(-1).reply(four(0))
    await a.until('ready')
    a.select()
    a.online()
    const denied=publication(18,1,source)
    a.calls.at(-1).reply(denied)
    await a.until('ready',v=>v.data.generatedAt===denied.generatedAt)
    // The denied four-day file was never requested.
    if(reload){await a.reload();a.select()}else a.online()
    const restored=publication(18,2)
    a.calls.at(-1).reply(restored)
    await a.until('ready',v=>v.data?.generatedAt===restored.generatedAt)
    a.select('NVDA',true,true)
    a.calls.at(-1).reply(four(0))
    const blocked=await a.until('older')
    assert.deepEqual(blocked.days[4],restored)
    for(const past of blocked.days.slice(0,4)){
      assert.equal(past.previousClose,source==='sip'?null:142.375)
      assert.equal(past.sessions.overnight===null,source==='boats')
      for(const k of ['pre','regular','post'])assert.equal(past.sessions[k]===null,source==='sip')
    }
    a.online()
    a.calls.at(-2).reply(publication(18,3))
    a.calls.at(-1).reply(four(3))
    const fresh=await a.until('ready')
    assert.deepEqual(fresh.days.slice(0,4),four(3))
  }
})

test('independent cutoffs filter each historical date, including equality, without blocking a different symbol',async ctx=>{
  const a=await mount(ctx)
  a.select()
  for(const [revision,source] of [[1,'sip'],[2,'boats'],[3,'sip'],[4,null]]){
    if(revision!==1)a.online()
    const current=publication(18,revision,source)
    a.calls.at(-1).reply(current)
    await a.until('ready',v=>v.data?.generatedAt===current.generatedAt)
  }
  await a.reload()
  a.select('NVDA',true,true)
  a.calls.at(-2).reply(publication(18,4))
  a.calls.at(-1).reply([14,15,16,17].map((date,i)=>publication(date,i+1)))
  const {days}=await a.until('older')
  assert.deepEqual(days.map(p=>!!p.sessions.overnight),[false,false,true,true,true])
  assert.deepEqual(days.map(p=>!!p.sessions.pre),[false,false,false,true,true])
  a.select('AAPL',true,true)
  a.calls.at(-2).reply({...publication(18,4),symbol:'AAPL'})
  a.calls.at(-1).reply(four(0).map(p=>({...p,symbol:'AAPL'})))
  const other=await a.until('ready')
  assert.ok(other.days.every(p=>p.sessions.pre&&p.sessions.overnight))
})

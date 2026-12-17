import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {createReader,createSnapshotRefresh,readBatch} from '../ui/refresh.js'
import {publicationAt} from './storeFixture.mjs'

const original=publicationAt(process.env.TIDAL_NAV_STORE || 'public/store')
const RAW=original.raw
const slices=['market','news','calendar']
const five=['version',...slices,'version']
const origin='https://disketr.github.io/tidal-macro/'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const json=val=>Buffer.from(JSON.stringify(val))
const initial=Object.fromEntries(slices.map(k=>[k,JSON.parse(RAW[k])]))
const baseAt=Math.floor(Date.parse(original.meta.built)/1000)*1000
const iso=ms=>new Date(ms).toISOString()
const near=seconds=>iso(baseAt+seconds*1000)
const http=date=>new Date(Date.parse(date)).toUTCString()
const provisionalAt='2040-01-01T00:01:00.000Z'
const laterProvisional='2040-01-01T00:02:00.000Z'
const active=()=>true
const correction=near(15)
const strong=(raw,built)=>{
  const marketAt=JSON.parse(raw.market).asOf,newsAt=JSON.parse(raw.news).checked
  return {built,hash:sha(Buffer.concat([...slices,'report'].map(k=>raw[k]))),reportHash:sha(raw.report),
    files:Object.fromEntries(slices.map(k=>[k,sha(raw[k])])),marketAt,newsAt,
    freshAt:Date.parse(marketAt)<Date.parse(newsAt)?marketAt:newsAt}
}
const mixedNews=(()=>{const changed=JSON.parse(RAW.news);changed.items[0].title+=' · D8 受控不同来源原件';return {...RAW,news:json(changed)}})()
const weak=v=>{delete v.files}
function exchange(raw=RAW,{built=correction,dates={},force=false,payload={},alter=()=>{},tail=()=>{},
  response={},active:still=active,signal,bodyReader=true,onStableBuild,beforeResponse=()=>{},clock=()=>baseAt}={}) {
  const first=strong(raw,built)
  alter(first)
  const last=structuredClone(first)
  tail(last)
  const calls=[]
  let opened=false
  const request=async(address,options)=>{
    const k=address.split('/').at(-1).slice(0,-5)
    assert.equal(options.cache,'no-store')
    assert.equal(options.redirect,'error')
    assert.equal(options.mode,'same-origin')
    assert(k==='version'||slices.includes(k),'dashboard does not download report.json')
    const role=k==='version'&&opened?'tail':k
    if (k==='version') opened=true
    calls.push(k)
    beforeResponse(role)
    if (response[role]) return response[role]
    const served=Object.hasOwn(dates,role)?dates[role]:k==='version'?http(built):null
    const bytes=k==='version'?json(role==='tail'?last:first):payload[k]??raw[k]
    return new Response(bytes,{headers:served?{Date:served}:{}})
  }
  const read=createReader({clock,storage:()=>undefined,request})
  if (!bodyReader) delete read.readBody
  const url=key=>origin+'store/'+key+'.json'
  return {calls,request,read,first,last,go:previous=>readBatch({read,url,pages:true,strict:true,
    active:still,previous,force,signal,onStableBuild})}
}
const goodBase=()=>exchange(RAW,{built:near(0)}).go(initial)
async function provisional() {
  const initialPair=await goodBase()
  const stage=exchange(RAW,{built:provisionalAt,dates:{tail:null}})
  const before=await stage.go(initialPair)
  assert.deepEqual(stage.calls,['version'])
  assert.equal(before.clock.hard,baseAt)
  assert.equal(before.clock.secondary,undefined)
  assert.equal(before.clock.pending.time,Date.parse(provisionalAt))
  assert.equal(before.clock.singleReceipt.time,Date.parse(provisionalAt))
  return before
}
const stateValue=before=>structuredClone({clock:before.clock,version:before.version,paired:before.paired,
  market:before.market,news:before.news,calendar:before.calendar})
const noAdvance=()=>assert.fail('unpaired head must never commit a stable marker callback')
function corrected(next) {
  assert.equal(next.version.built,correction)
  assert.equal(next.paired,true)
  assert.equal(next.clock.hard,Date.parse(correction))
  assert.equal(next.clock.pending,undefined)
  assert.equal(next.clock.singleReceipt,undefined)
  assert.equal(next.clock.secondary,undefined)
  for (const k of slices) assert.deepEqual(next[k],initial[k],k)
}

test('D8 force alone asks for the existing five requests and restores the same raw publication twice, without a head callback',async()=>{
  const before=await provisional(), saved=stateValue(before)
  const old=exchange(RAW,{onStableBuild:noAdvance})
  await assert.rejects(old.go(before),e=>e.clockConflict===true && /Older report publication/.test(e.message))
  assert.deepEqual(old.calls,['version'])
  for (let i=0;i<2;i++) {
    const fresh=exchange(RAW,{force:true,onStableBuild:noAdvance,clock:()=>i?0:Date.parse(laterProvisional)})
    assert.deepEqual(fresh.first.files,before.version.files)
    assert.equal(fresh.first.reportHash,before.version.reportHash)
    assert.equal(fresh.first.hash,before.version.hash)
    corrected(await fresh.go(before))
    assert.deepEqual(fresh.calls,five)
  }
  assert.deepEqual(stateValue(before),saved)
})

test('D8 an exact hard-time receipt can recover only its still-known identical publication',async()=>{
  const before=await provisional()
  const aligned=exchange(RAW,{force:true,built:near(0),onStableBuild:noAdvance})
  const fixed=await aligned.go(before)
  assert.equal(fixed.clock.hard,baseAt)
  assert.equal(fixed.paired,true)
  assert.deepEqual(aligned.calls,five)
  const older=exchange(RAW,{force:true,built:near(-1),onStableBuild:noAdvance})
  await assert.rejects(older.go(before),/older build/)
  assert.deepEqual(older.calls,['version'])
  const tiny=exchange(RAW,{force:true,built:near(0).replace('.000Z','.000001Z'),onStableBuild:noAdvance})
  await assert.rejects(tiny.go(before),/Older report publication/)
  assert.deepEqual(tiny.calls,['version'])

  const other=await exchange(mixedNews,{built:provisionalAt,dates:{tail:null}}).go(await goodBase())
  assert.equal(other.clock.hard,baseAt)
  assert.equal(other.paired,false)
  assert.notEqual(other.version.hash,before.version.hash)
  const rebound=exchange(mixedNews,{force:true,built:near(0),onStableBuild:noAdvance})
  await assert.rejects(rebound.go(other),/Older report publication/)
  assert.deepEqual(rebound.calls,['version'])
})

test('D8 same-marker retries retain the original when either Date, identity, clocks, or actual bytes do not corroborate',async t=>{
  for (const [name,options,calls,why] of [
    ['missing head Date',{dates:{version:null}},['version'],/Older report publication/],
    ['missing tail Date',{dates:{tail:null}},five,/Older report publication/],
    ['malformed tail Date',{dates:{tail:'not an HTTP Date'}},five,/Older report publication/],
    ['too-future peer cannot disprove the prior pending witness',{dates:{tail:http(laterProvisional)}},five,/Older report publication/],
    ['different tail build at equal digests',{tail:v=>{v.built=near(16)}},five,/Older report publication/],
    ['tail aggregate changed',{tail:v=>{v.hash='0'.repeat(64)}},five,/Mixed releases/],
    ['tail report digest changed',{tail:v=>{v.reportHash='1'.repeat(64)}},five,/Mixed releases/],
    ['tail slice digest changed',{tail:v=>{v.files.market='2'.repeat(64)}},five,/Mixed releases/],
    ['tail source clock changed',{tail:v=>{v.newsAt=near(60)}},five,/Mixed releases/],
    ['head source clock changed',{alter:v=>{v.marketAt=near(60)}},['version'],/Mixed releases/],
    ['tail weak',{tail:weak},five,/file receipts required/],
    ['head weak',{alter:weak},['version'],/file receipts required/],
    ['incomplete news bytes',{payload:{news:json({items:[]})}},five.slice(0,4),/checksum mismatch/],
    ['bytes older than the allowed body Date',{dates:{calendar:http(near(-122))}},five,/body clock disagrees/],
    ['reader without checked byte bodies',{bodyReader:false},['version'],/Older report publication/]
  ]) await t.test(name,async()=>{
    const previous=await provisional(), original=stateValue(previous)
    const read=exchange(RAW,{force:true,onStableBuild:noAdvance,...options})
    await assert.rejects(read.go(previous),why)
    assert.deepEqual(read.calls,calls)
    assert.deepEqual(stateValue(previous),original)
  })
})

test('D8 missing trustworthy history, hard proof, corroborating different receipts and multiple pending times cannot be bypassed',async t=>{
  for (const [name,setup,retag,built] of [
    ['no prior hard anchor',()=>exchange(RAW,{built:provisionalAt,dates:{tail:null}}).go(initial),RAW,correction],
    ['real hard pair',async()=>exchange(RAW,{built:provisionalAt,force:true}).go(await goodBase()),RAW,correction],
    ['second distinct actual singly witnessed body',async()=>exchange(mixedNews,
      {built:laterProvisional,dates:{tail:null}}).go(await provisional()),mixedNews,correction],
    ['more than one provisional pending time',async()=>exchange(RAW,{built:laterProvisional}).go(await provisional()),RAW,correction],
  ]) await t.test(name,async()=>{
    const previous=await setup()
    if (name==='no prior hard anchor') assert.equal(previous.clock.hard,undefined)
    if (name==='real hard pair') assert.equal(previous.clock.hard,Date.parse(provisionalAt))
    if (name==='second distinct actual singly witnessed body') assert.equal(previous.clock.secondary,Date.parse(laterProvisional))
    if (name==='more than one provisional pending time') assert.equal(previous.clock.pending.previous.time,Date.parse(provisionalAt))
    const state=stateValue(previous)
    const retry=exchange(retag,{force:true,built,onStableBuild:noAdvance})
    await assert.rejects(retry.go(previous),/Older report publication|older build/)
    assert.deepEqual(retry.calls,['version'])
    assert.deepEqual(stateValue(previous),state)
  })
})

test('D8 observed Date grace remains 119/120/121 seconds on the forced five-leg path',async t=>{
  const previous=await provisional()
  for (const limb of ['version','tail',...slices]) for (const seconds of [119,120,121]) {
    await t.test(limb+' '+seconds,async()=>{
      const read=exchange(RAW,{force:true,built:near(seconds),dates:{[limb]:http(near(0))},onStableBuild:noAdvance})
      if (seconds<=120) {
        const valid=await read.go(previous)
        assert.equal(valid.paired,true)
        assert.equal(valid.clock.hard,Date.parse(near(seconds)))
        assert.deepEqual(read.calls,five)
      } else {
        await assert.rejects(read.go(previous),/publication clock|body clock disagrees/)
        assert.deepEqual(read.calls,limb==='version'?['version']:five)
      }
    })
  }
})

test('D8 a 429 keeps cooldown, and canceled or obsolete generations do not advance the retained snapshot',async t=>{
  for (const status of ['limited','canceled','new generation']) await t.test(status,async()=>{
    const previous=await provisional(), saved=stateValue(previous)
    let current=true
    const signal=new AbortController()
    const dial=exchange(RAW,{force:true,active:()=>current,signal:signal.signal,onStableBuild:noAdvance,
      response:status==='limited'?{news:new Response('',{status:429,headers:{'Retry-After':'120',Date:http(correction)}})}:{},
      beforeResponse:k=>{
        if (k!=='tail') return
        if (status==='new generation') current=false
        if (status==='canceled') signal.abort()
      }})
    if (status==='limited') {
      await assert.rejects(dial.go(previous),error=>Number.isFinite(error.retryAt) && error.retryAt>=baseAt+120000)
      assert.deepEqual(dial.calls,five.slice(0,4))
      await assert.rejects(dial.go(previous),e=>!!e.retryAt)
      assert.deepEqual(dial.calls,five.slice(0,4),'cooldown issues no additional request')
    } else {
      await assert.rejects(dial.go(previous),/Superseded request/)
      assert.deepEqual(dial.calls,five)
    }
    assert.deepEqual(stateValue(previous),saved)
  })
})

test('D8 the actual automatic refresh bridge makes the next attempt forced only after retaining a failed view',async t=>{
  const previous=await provisional()
  const first=exchange(), second=exchange()
  let round=0
  const read=createReader({clock:()=>baseAt,storage:()=>undefined,request:(...args)=>(round?second:first).request(...args)})
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'location')
  Object.defineProperty(globalThis,'location',{value:new URL(origin),configurable:true})
  t.after(()=>descriptor?Object.defineProperty(globalThis,'location',descriptor):delete globalThis.location)
  const states=[],local=[],commits=[]
  const React={useRef:current=>({current}),useState:value=>[value,next=>states.push(next)]}
  const handle=createSnapshotRefresh(React,read)({pages:true,strict:true,url:key=>origin+'store/'+key+'.json',
    initial:{...previous,clock:previous.clock,paired:previous.paired,online:true},
    beginSync:()=>({active,generation:7,signal:new AbortController().signal}),
    commit:snapshot=>commits.push(snapshot),setLocal:bool=>local.push(bool),notify:noAdvance})
  await handle.refresh()
  assert.deepEqual(first.calls,['version'])
  assert.deepEqual(local,[true])
  assert.equal(commits.length,0)
  assert.match(states[0],/保留上次联网快照/)
  round=1
  await handle.refresh()
  assert.deepEqual(second.calls,five)
  assert.deepEqual(local,[true,false])
  assert.equal(commits.length,1)
  corrected(commits[0])
  assert.equal(states[1],'')
})

test('D8 ordinary stable and changed paths retain the original request and callback behavior',async()=>{
  const before=await goodBase()
  const slow=exchange(RAW)
  assert.equal((await slow.go(before)).clock.hard,baseAt)
  assert.deepEqual(slow.calls,['version'])
  const callbacks=[]
  const manual=exchange(RAW,{force:true,onStableBuild:marker=>callbacks.push(marker.built)})
  corrected(await manual.go(before))
  assert.deepEqual(manual.calls,five)
  assert.deepEqual(callbacks,[correction])
  const changed=exchange(mixedNews,{force:true,onStableBuild:noAdvance})
  const newContent=await changed.go(before)
  assert.equal(newContent.version.hash,changed.first.hash)
  assert.deepEqual(changed.calls,five)
  const legacy=exchange(RAW,{alter:weak,force:true})
  await assert.rejects(legacy.go(before),e=>e.missingStrongReceipt===true)
  assert.deepEqual(legacy.calls,['version'])
})

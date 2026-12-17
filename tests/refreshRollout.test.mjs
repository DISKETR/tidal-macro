import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {createReader,readBatch,readPublishedReport} from '../ui/refresh.js'
import {requiresFileReceipts} from '../ui/snapshotPublication.js'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const frozen=publicationAt(process.env.TIDAL_NAV_STORE || 'public/store')
const names=['market','news','calendar']
const json=raw=>JSON.parse(raw)
const start=Object.fromEntries(names.map(k=>[k,json(frozen.raw[k])]))
const stable=storeFixture(frozen)
const clock=Date.parse(frozen.meta.built)
const sha=raw=>createHash('sha256').update(raw).digest('hex')
const legacy={hash:sha(Buffer.concat([...names,'report'].map(k=>frozen.raw[k]))),built:frozen.meta.built}
assert.equal(legacy.hash,frozen.meta.hash)
assert(!Object.hasOwn(legacy,'files') && !Object.hasOwn(legacy,'reportHash'))
const trace=()=> {
  let reading=()=>{},called=[]
  const read=createReader({clock:()=>clock,storage:()=>null,request:async key=>{
    called.push(key)
    const result=reading(key,called)
    return new Response(result===undefined?stable.body(key):result,{headers:{Date:new Date(clock).toUTCString()}})
  }})
  return {read,called,set(f){reading=f}}
}
const run=(t,location,options={})=>readBatch({read:t.read,url:k=>k,pages:true,previous:start,active:()=>true,location,...options})
const base='https://disketr.github.io/tidal-macro/'

test('only exact official Pages document and explicit opt-in require strong receipts; mirrors can read the old bytes',async()=>{
  const tested=[base,'http://disketr.github.io/tidal-macro','https://disketr.github.io/tidal-macro//index.html',
    base+'#home?days=7']
  const preview=['http://127.0.0.1:3188/tidal-macro/','https://mirror.example/tidal-macro/',
    'https://disketr.github.io/tidal-macro-next/','https://disketr.github.io/tidal-macro/a/index.html',
    'https://disketr.github.io:4318/tidal-macro/','https://disketr.github.io./tidal-macro/']
  for (const url of tested) {
    assert(requiresFileReceipts(url),url)
    const t=trace()
    t.set(k=>k==='version'?JSON.stringify(legacy):undefined)
    await assert.rejects(run(t,url),e=>e.missingStrongReceipt)
    assert.deepEqual(t.called,['version'])
  }
  for (const url of preview) {
    assert(!requiresFileReceipts(url),url)
    const t=trace()
    t.set(k=>k==='version'?JSON.stringify(legacy):undefined)
    const loaded=await run(t,url)
    assert(!loaded.version.files)
    assert.deepEqual(loaded.market,start.market)
    assert.deepEqual(t.called,['version','market','news','calendar','version'])
  }
  const explicit=trace()
  explicit.set(k=>k==='version'?JSON.stringify(legacy):undefined)
  await assert.rejects(run(explicit,preview[1],{strict:true}),e=>e.missingStrongReceipt)
  assert.deepEqual(explicit.called,['version'])
})

test('verified protocol sticks after a qualifying head or tail, even before adoption; invalid or cancelled candidates cannot lock upgrade',async()=>{
  const url='http://127.0.0.1/tidal-macro/'
  const strong=stable.body('version')
  for (const witness of ['head','tail']) {
    const t=trace()
    t.set((k,seen)=>k==='version'?(witness==='head' || seen.length>1?strong:JSON.stringify(legacy)):
      witness==='head' && k==='calendar'?Buffer.concat([stable.body(k),Buffer.from(' ')]):undefined)
    await assert.rejects(run(t,url),/checksum mismatch|Mixed releases/)
    assert.equal(t.called[0],'version')
    const count=t.called.length
    t.set(k=>k==='version'?JSON.stringify(legacy):undefined)
    await assert.rejects(run(t,url,{force:true}),e=>e.missingStrongReceipt)
    assert.equal(t.called.length,count+1)
  }
  const malformed=trace()
  malformed.set(k=>k==='version'?JSON.stringify({...json(strong),built:'2099-01-01T00:00:00.000Z'}):undefined)
  await assert.rejects(run(malformed,url),/publication clock/)
  malformed.set(k=>k==='version'?JSON.stringify(legacy):undefined)
  assert.equal((await run(malformed,url)).version.hash,legacy.hash)

  const cancel=trace(), pending=new AbortController()
  cancel.set(k=>{if(k==='version')pending.abort(); return undefined})
  await assert.rejects(run(cancel,url,{signal:pending.signal}),/Superseded/)
  cancel.set(k=>k==='version'?JSON.stringify(legacy):undefined)
  assert.equal((await run(cancel,url)).version.hash,legacy.hash)
})

test('same-calendar-time edits do not pass either its original digest or a changed tail marker',async()=>{
  const t=trace()
  const extra=Buffer.concat([frozen.raw.calendar,Buffer.from(' ')])
  t.set(k=>k==='calendar'?extra:undefined)
  await assert.rejects(run(t,base),/checksum mismatch/)
  const u=trace()
  const good=json(stable.body('version'))
  u.set((k,calls)=>k==='version' && calls.length>1?JSON.stringify({...good,files:{...good.files,calendar:sha(extra)}}):undefined)
  await assert.rejects(run(u,base,{force:true}),/Mixed releases/)
  assert.deepEqual(u.called,['version','market','news','calendar','version'])
})

test('verified date-only report never fetches dashboard shards and keeps raw archive buffer separate',async()=>{
  const t=trace()
  const r=await readPublishedReport({read:t.read,url:'report',versionUrl:'version',active:()=>true})
  assert.equal(r.release.reportHash,sha(frozen.raw.report))
  assert.deepEqual(r.archive,json(frozen.raw.report))
  assert.equal(r.publication.paired,true)
  assert.deepEqual(t.called,['version','report'])
})

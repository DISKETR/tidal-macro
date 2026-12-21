import {test} from 'node:test'
import assert from 'node:assert/strict'
import {hookFixture} from './reactHookFixture.mjs'
import {sampleArchive,site,branch} from './fullHistoryFixture.mjs'
import {loadFullHistory,useFullHistory} from '../ui/stockResearch/fullHistory.js'

function environment(t){
  const files=sampleArchive(),calls=[]
  globalThis.location=new URL(site)
  globalThis.document=new EventTarget()
  t.after(()=>{delete globalThis.location;delete globalThis.document})
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(options.credentials,'omit')
    assert.equal(options.redirect,'error')
    assert.equal(options.referrerPolicy,'no-referrer')
    assert.equal(options.cache,'no-store')
    calls.push([url,options.signal])
    return new Response(await files.get(url))
  })
  return {files,calls}
}
test('public archive only loads listed symbols and requested verified quarter',async t=>{
  const {calls}=environment(t)
  const load=(mode,id,prev)=>loadFullHistory('NVDA',mode,id,new AbortController().signal,prev)
  await assert.rejects(load('intraday'))
  await assert.rejects(loadFullHistory('../NVDA','1Hour',undefined,new AbortController().signal))
  location.pathname='/'
  await assert.rejects(load('1Day'))
  location.pathname='/tidal-macro/'
  assert.equal(calls.length,0)
  const day=await load('1Day')
  assert.equal(calls.length,1)
  assert.equal(day.data.rows.length,14)
  const hour=await load('1Hour','2021-10')
  assert.equal(hour.data.rows.length,112)
  assert.equal((await load('4Hour','2021-10',hour)).data.rows.length,28)
  assert.equal(calls.length,3)
  await assert.rejects(load('1Hour','../file'))
  assert.equal(calls.length,4)
})
test('rejects wrong hash, symbol, oversized decoded body and malformed UTF-8',async t=>{
  const {files}=environment(t),root=branch+'NVDA.json'
  const load=()=>loadFullHistory('NVDA','1Hour',undefined,new AbortController().signal)
  const file=branch+'NVDA.2026-10.json'
  files.set(file,files.get(file)+' ')
  await assert.rejects(load())
  const text=files.get(root)
  files.set(root,text.replace('NVDA','AAPL'))
  await assert.rejects(load())
  files.set(root,text+' '.repeat(262144))
  await assert.rejects(load())
  files.set(root,new Uint8Array([255]))
  await assert.rejects(load())
})
test('cancelled archive never overtakes a newer selection or return to recent',async t=>{
  const hooks=hookFixture(),instance=hooks.instance(),applied=[]
  t.after(()=>instance.dispose())
  const {calls,files}=environment(t)
  const react={...hooks,useRef:x=>hooks.useState(()=>({current:x}))[0]}
  const render=()=>{const result=instance.render(()=>useFullHistory(react,'NVDA',true,id=>applied.push(id)));instance.commit();return result}
  const pending=Promise.withResolvers(),root=branch+'NVDA.json',manifest=files.get(root)
  files.set(root,pending.promise)
  assert.equal(render().current,null)
  assert.equal(calls.length,0)
  const old=render().load('1Hour')
  files.set(root,manifest)
  await render().load('1Day')
  assert.equal(calls[0][1].aborted,true)
  assert.equal(render().current.mode,'1Day')
  pending.resolve(manifest)
  await old
  const abandoned=render().load('5Min')
  render().reset()
  await abandoned
  assert.deepEqual(applied,['1Day'])
  assert.equal(render().current,null)
})

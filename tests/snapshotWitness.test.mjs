import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {createReader,readBatch} from '../ui/refresh.js'
import {publicationAt} from './storeFixture.mjs'

const original=publicationAt(process.env.TIDAL_NAV_STORE || 'public/store')
const RAW=original.raw
const parts=['market','news','calendar']
const full=['version',...parts,'version']
const origin='https://disketr.github.io/tidal-macro/'
const local='http://127.0.0.1:3188/tidal-macro/'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const json=value=>Buffer.from(JSON.stringify(value))
const active=()=>true
const fundamental=Math.floor(Date.parse(original.meta.built)/1000)*1000
const iso=ms=>new Date(ms).toISOString()
const http=value=>new Date(Date.parse(value)).toUTCString()
const near=(seconds)=>iso(fundamental+seconds*1000)
const af='2040-01-01T00:01:00.000Z'
const bf='2040-01-01T00:02:00.000Z'
const cf='2040-01-01T00:04:00.000Z'
const initial=Object.fromEntries(parts.map(key=>[key,JSON.parse(RAW[key])]))

function revise(raw,key,change) {
  const changed=JSON.parse(raw[key])
  change(changed)
  return {...raw,[key]:json(changed)}
}

function fixture(raw=RAW,{built=near(0),dates={},amend=()=>{},tail=()=>{},payload={},force=false,
  strict=true,pages=true,location=origin,clock=Date.now,onStableBuild}={}) {
  const fields={built,hash:sha(Buffer.concat([...parts,'report'].map(k=>raw[k]))),reportHash:sha(raw.report),
    files:Object.fromEntries(parts.map(k=>[k,sha(raw[k])])),marketAt:JSON.parse(raw.market).asOf,
    newsAt:JSON.parse(raw.news).checked}
  fields.freshAt=Date.parse(fields.marketAt)<Date.parse(fields.newsAt)?fields.marketAt:fields.newsAt
  amend(fields)
  const second=structuredClone(fields)
  tail(second)
  const calls=[]
  let versionRead=false
  const read=createReader({clock,storage:()=>undefined,request:async(url,options)=>{
    assert.equal(options.redirect,'error')
    assert.equal(options.mode,'same-origin')
    const key=url.split('/').at(-1).slice(0,-5)
    assert(key==='version'||parts.includes(key),'the dashboard must never fetch report.json')
    const part=key==='version'&&versionRead?'tail':key
    if (key==='version') versionRead=true
    calls.push(key)
    const served=Object.hasOwn(dates,part)?dates[part]:key==='version'?http(built):null
    const selected=key==='version'?json(part==='tail'?second:fields):payload[key]??raw[key]
    return new Response(selected,{headers:served?{Date:served}:{}})
  }})
  return {fields,calls,go:previous=>readBatch({read,url:key=>location+'store/'+key+'.json',
    pages,strict,location,active,previous,force,onStableBuild})}
}

test('D5 same verified slices cannot corroborate only a report or aggregate retag',async()=>{
  const paired=await fixture().go(initial)
  const f1=fixture(RAW,{built:af,dates:{tail:null}})
  const staged=await f1.go(paired)
  assert.deepEqual(f1.calls,['version'])
  assert.equal(staged.clock.singleReceipt.time,Date.parse(af))
  for (const [type,raw,amend] of [
    ['changed unfetched report',revise(RAW,'report',obj=>{obj.reports[0].lead+=' D5控制。'}),()=>{}],
    ['changed aggregate only',RAW,m=>{m.hash='9'.repeat(64)}],
  ]) {
    const differentTag=fixture(raw,{built:bf,dates:{tail:null},amend})
    const again=await differentTag.go(staged)
    assert.deepEqual(differentTag.fields.files,f1.fields.files,type)
    assert.notEqual(differentTag.fields.hash,f1.fields.hash,type)
    assert.deepEqual(differentTag.calls,full,type)
    assert.equal(again.clock.secondary,undefined,type)
    assert.equal(again.clock.singleReceipt.time,Date.parse(af),type)
    const recovery=fixture(RAW,{built:near(40)})
    const fresh=await recovery.go(again)
    assert.deepEqual(recovery.calls,full)
    assert.equal(fresh.version.built,near(40))
    assert.equal(fresh.clock.hard,Date.parse(near(40)))
    assert.equal(fresh.clock.secondary,undefined)
    assert.equal(fresh.paired,true)
  }
})

test('D5 stable marker retiming and forced reads use the same ordered verified identity',async()=>{
  const base=await fixture().go(initial)
  const first=await fixture(RAW,{built:af,dates:{tail:null}}).go(base)
  for (const force of [false,true]) {
    const echoed=[]
    const previous=fixture(RAW,{built:bf,dates:{tail:null},force,
      amend:m=>{m.files={calendar:m.files.calendar,market:m.files.market,news:m.files.news}},
      onStableBuild:marker=>{echoed.push(marker.built)}})
    const stable=await previous.go(first)
    assert.deepEqual(previous.calls,force?full:['version'])
    assert.deepEqual(echoed,force?[bf]:[])
    assert.equal(stable.version.built,bf)
    assert.equal(stable.clock.secondary,undefined)
    assert.equal(stable.clock.singleReceipt.identity,first.clock.singleReceipt.identity)
    assert.equal(stable.clock.singleReceipt.time,Date.parse(af))
    // An older stable head alone still cannot repair the provisional time;
    // only a full, newer-in-content coherent round can supply both Dates.
    const headOnly=fixture(RAW,{built:near(40)})
    await assert.rejects(headOnly.go(stable),/Older report publication/)
    assert.deepEqual(headOnly.calls,['version'])
    const arrived=revise(RAW,'calendar',data=>{data.items[0].title+=' new verified calendar batch'})
    const both=fixture(arrived,{built:near(40)})
    assert.equal((await both.go(stable)).version.built,near(40))
    assert.deepEqual(both.calls,full)
  }
})

test('D5 genuinely changed individual market, news, or calendar data can still corroborate a second one-Date observation',async()=>{
  const changes={
    market:value=>{value.series.btc.points.at(-1)[1]+=1},
    news:value=>{value.items[0].title+=' D5 news revision'},
    calendar:value=>{value.items[0].title+=' D5 calendar revision'},
  }
  const base=await fixture().go(initial)
  const initialWitness=await fixture(RAW,{built:af,dates:{tail:null}}).go(base)
  for (const key of parts) {
    const changed=revise(RAW,key,changes[key])
    const source=fixture(changed,{built:bf,dates:{tail:null}})
    const combined=await source.go(initialWitness)
    assert.deepEqual(source.calls,full,key)
    assert.notEqual(combined.clock.singleReceipt.identity,initialWitness.clock.singleReceipt.identity,key)
    assert.equal(combined.clock.secondary,Date.parse(bf),key)
    const early=fixture(RAW,{built:near(40)})
    await assert.rejects(early.go(combined),error=>/Older report publication/.test(error.message) && error.clockConflict===true,key)
    const beyondCommonCap=fixture(changed,{built:cf,dates:{tail:null}})
    assert.equal((await beyondCommonCap.go(initialWitness)).clock.secondary,undefined,key)
  }
})

test('D5 the file names are part of the identity, not the unordered set of digest values',async()=>{
  const common={series:{btc:{points:[['2026-12-12',50000]]}},items:[{title:'受控角色位置，保留完整合法形状'}],
    asOf:initial.market.asOf,checked:initial.news.checked}
  const templates={...RAW,market:json({...common,caseTag:'market'}),news:json({...common,caseTag:'news'}),calendar:json({...common,
    checked:initial.calendar.checked,caseTag:'calendar'})}
  const swapped={...templates,market:templates.news,news:templates.market}
  const base=await fixture().go(initial)
  const first=fixture(templates,{built:af,dates:{tail:null}}), second=fixture(swapped,{built:bf,dates:{tail:null}})
  assert.deepEqual(Object.values(first.fields.files).sort(),Object.values(second.fields.files).sort())
  assert.notDeepEqual(first.fields.files,second.fields.files)
  const one=await first.go(base), both=await second.go(one)
  assert.deepEqual(second.calls,full)
  assert.notEqual(one.clock.singleReceipt.identity,both.clock.singleReceipt.identity)
  assert.equal(both.clock.secondary,Date.parse(bf))
})

test('D5 independent clock identity never relaxes the head-tail marker or per-file checks',async()=>{
  const before=await fixture().go(initial)
  for (const alteration of [
    marker=>{marker.hash='9'.repeat(64)},
    marker=>{marker.reportHash='2'.repeat(64)},
    marker=>{[marker.files.market,marker.files.news]=[marker.files.news,marker.files.market]},
    marker=>{marker.marketAt=near(700)},
  ]) {
    const different=fixture(RAW,{built:near(40),force:true,tail:alteration})
    await assert.rejects(different.go(before),e=>e.inconsistent===true && /Mixed releases/.test(e.message))
    assert.deepEqual(different.calls,full)
    assert.equal(before.clock.hard,Date.parse(near(0)))
  }
  const damaged=fixture(RAW,{built:near(40),force:true,payload:{news:Buffer.concat([RAW.news,Buffer.from(' ')])}})
  await assert.rejects(damaged.go(before),/checksum mismatch/)
  assert.deepEqual(damaged.calls,['version',...parts])
})

test('D5 all response legs keep their original +119/+120/+121 second boundary',async()=>{
  const anchored=http(near(0))
  for (const limb of ['version','tail',...parts]) for (const seconds of [119,120,121]) {
    const payload=fixture(RAW,{built:near(seconds),dates:{[limb]:anchored}})
    if (seconds<=120) {
      const accepted=await payload.go(initial)
      assert.equal(accepted.paired,true,limb)
      assert.equal(accepted.version.built,near(seconds),limb)
      assert.deepEqual(payload.calls,full)
    } else {
      await assert.rejects(payload.go(initial),/publication clock|body clock disagrees/,limb)
      assert.equal(payload.calls.length,limb==='version'?1:full.length,limb)
    }
  }
})

test('D5 older weak mirror identity and strict anti-downgrade stay unchanged',async()=>{
  for (const keepReportHash of [false,true]) {
    const demote=m=>{delete m.files;if (!keepReportHash) delete m.reportHash}
    const weak=fixture(RAW,{location:local,strict:false,amend:demote})
    const accepted=await weak.go(initial)
    assert.deepEqual(weak.calls,full)
    assert.equal(accepted.paired,false)
    assert.equal(accepted.clock.receipt.identity,weak.fields.hash+'∕'+weak.fields.reportHash+'∕::')
    assert.equal(accepted.clock.singleReceipt,undefined)
    const changed=fixture(RAW,{location:local,strict:false,built:near(40),dates:{tail:null},amend:m=>{
      demote(m);m.hash='1'.repeat(64)
    }})
    const next=await changed.go(accepted)
    assert.equal(next.clock.secondary,undefined)
    const strict=fixture(RAW,{amend:demote})
    await assert.rejects(strict.go(initial),e=>e.missingStrongReceipt===true)
    assert.deepEqual(strict.calls,['version'])
  }
  const preview=fixture(RAW,{location:local,strict:false,pages:false})
  assert.equal((await preview.go(initial)).version,null)
  assert.deepEqual(preview.calls,parts)
})

test('D5 old observed shard cannot replace a newer view and the audience clock cannot forge a witness',async()=>{
  let audience=fundamental+3600_000
  const live=await fixture(RAW,{clock:()=>audience}).go(initial)
  for (const key of parts) {
    const label=key==='market'?'asOf':'checked'
    const old=revise(RAW,key,body=>{body[label]=iso(Date.parse(body[label])-1000)})
    const skewed=fixture(old,{built:near(40)})
    await assert.rejects(skewed.go(live),/Incomplete or older snapshot/,key)
    assert.deepEqual(skewed.calls,['version',...parts])
  }
  audience=0
  const next=fixture(RAW,{built:near(40),clock:()=>audience,force:true})
  const fresh=await next.go(live)
  assert.equal(fresh.paired,true)
  assert.equal(fresh.clock.hard,Date.parse(near(40)))
  audience=Date.parse(cf)
  const unknown=fixture(RAW,{built:af,dates:{version:null,tail:null},clock:()=>audience})
  const pending=await unknown.go(fresh)
  assert.equal(pending.paired,true,'same fully verified visible marker retains prior pair status on stable re-read')
  assert.equal(pending.clock.hard,fresh.clock.hard)
  assert.equal(pending.clock.secondary,undefined)
  assert.equal(pending.clock.tentative,true)
  assert.equal((await fixture(RAW,{built:near(60),force:true}).go(pending)).clock.hard,Date.parse(near(60)))
})

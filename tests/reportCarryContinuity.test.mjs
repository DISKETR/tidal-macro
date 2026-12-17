import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import test from 'node:test'
import {createReportViewState,readPublishedReport} from '../ui/refresh.js'
import {reportLinks,selectArchive} from '../ui/evidence.js'

const original=readFileSync(resolve(process.env.TIDAL_NAV_STORE || 'public/store','report.json'))
const archive=JSON.parse(original)
const leadFor=text=>Buffer.from(JSON.stringify({reports:archive.reports.map((r,i)=>i?r:{...r,lead:text})}))
const a=original,b=leadFor('同一期的后一次正常发行，受控样本B。')
const faked=leadFor('独立测试用的冲突文案，不应进入暖浏览器的导出。')
const sha=payload=>createHash('sha256').update(payload).digest('hex')
const json=value=>Buffer.from(JSON.stringify(value))
const base=Date.parse(archive.reports[0].created)+36_000
const at=(delta,finer='')=>new Date(base+delta).toISOString().slice(0,-1)+finer+'Z'
const A=at(1000,'123'),B=at(2000,'124'),C=at(4000,'345'),D=at(6000,'456'),E=at(9000,'789')
const endOfIssue=at(2999)
const full=['version','report','market','news','calendar','version']
const short=['version','report']
const conflict=e=>e?.inconsistent===true && e?.unverifiedCarry===true

function ticket(report,{built=A,prior,heldAt=endOfIssue,level='strong',late='market',date={},retag=()=>{},repack=()=>{}}={}) {
  const current=new Date(Date.parse(heldAt)+1).toISOString()
  const marketAt=late==='news'?heldAt:current, newsAt=late==='market'?heldAt:current
  const parts={market:json({asOf:marketAt,series:{btc:{points:[['2026-12-01',19000]]}}}),
    news:json({checked:newsAt,items:[{}]}),calendar:json({checked:heldAt,items:[{}]}),report}
  repack(parts)
  const marker={hash:sha(Buffer.concat(Object.values(parts))),built}
  if (level!=='weak') marker.reportHash=sha(report)
  if (level==='strong') marker.files=Object.fromEntries(['market','news','calendar'].map(k=>[k,sha(parts[k])]))
  if (prior!==undefined) Object.assign(marker,{marketAt,newsAt,
    freshAt:late==='news'?marketAt:newsAt,reportCarry:{kind:'cutoff',heldAt,priorBuilt:prior,reportHash:marker.reportHash,blocked:late}})
  retag(marker)
  const timestamp=new Date(Date.parse(built)+2000).toUTCString(), calls=[]
  let seenVersion=false
  const read={bytesDigest:sha,async consume(url,signal,take) {
    const key=url.split('/').at(-1).slice(0,-5)
    const leg=key==='version'&&seenVersion?'tail':key
    if (key==='version') seenVersion=true
    calls.push(key)
    const stamp=Object.hasOwn(date,leg)?date[leg]:timestamp
    return take(new Response(key==='version'?json(marker):parts[key],{headers:stamp?{Date:stamp}:{}}))
  }}
  return {calls,marker,query:options=>readPublishedReport({read,active:()=>true,url:'./store/report.json',
    versionUrl:'./store/version.json',...options})}
}

function runningTab() {
  const state=createReportViewState(()=>archive.reports)
  const options=()=>({previousRelease:state.archive?.release,publicationClock:state.publicationClock})
  return {state,options,async refresh(response,{shouldFail=false}={}) {
    try {
      const result=await response.query(options())
      state.accept({...result.archive,release:result.release},'',result.publication)
      assert.equal(shouldFail,false,'This network response should have been rejected before promotion.')
      return result
    } catch(e) {
      if (!shouldFail || !conflict(e)) throw e
      state.reject('本次日报沿用凭据未通过核对。')
      return e
    }
  }}
}

function pinFrom(raw) {return reportLinks(JSON.parse(raw).reports[0]).issue}
function confirmPin(state,raw) {
  const orig=JSON.parse(raw).reports[0], pin=pinFrom(raw)
  assert.deepEqual(selectArchive(state.view().reports,orig.day,new URLSearchParams(pin)).report,orig)
}
function rejectPin(state,raw) {
  const orig=JSON.parse(raw).reports[0], pin=pinFrom(raw)
  assert.deepEqual(selectArchive(state.view().reports,orig.day,new URLSearchParams(pin)),{})
}

test('R5d2c an older real already observed edition cannot displace a newer paired normal edition',async()=>{
  const tab=runningTab()
  for (const [raw, built] of [[a,A],[b,B]]) {
    const feed=ticket(raw,{built})
    assert.equal((await tab.refresh(feed)).publication.paired,true)
    assert.deepEqual(feed.calls,short)
  }
  const oldProof=tab.state.archive, oldClock=tab.state.publicationClock
  const attacked=ticket(a,{built:C,prior:A})
  await tab.refresh(attacked,{shouldFail:true})
  assert.deepEqual(attacked.calls,short)
  assert.equal(tab.state.archive,oldProof)
  assert.equal(tab.state.publicationClock,oldClock)
  assert.equal(tab.state.view().release.reportCarry,undefined)
  confirmPin(tab.state,b)
  rejectPin(tab.state,a)

  const correction=ticket(b,{built:C,prior:B})
  assert.equal((await tab.refresh(correction)).release.reportCarry.priorBuilt,B)
  assert.deepEqual(correction.calls,full)
  confirmPin(tab.state,b)
})

test('R5d2c successive separately verified markers cannot equivocate on one predecessor build',async()=>{
  const tab=runningTab()
  await tab.refresh(ticket(a,{built:A}))
  const held=ticket(a,{built:C,prior:A})
  await tab.refresh(held)
  assert.deepEqual(held.calls,full)
  const oldProof=tab.state.archive, oldClock=tab.state.publicationClock
  const attack=ticket(faked,{built:D,prior:A,heldAt:at(5000),late:'news'})
  await tab.refresh(attack,{shouldFail:true})
  assert.deepEqual(attack.calls,short)
  assert.equal(tab.state.archive,oldProof)
  assert.equal(tab.state.publicationClock,oldClock)
  assert.equal(tab.state.view().carryRetained,true)
  confirmPin(tab.state,a)
  rejectPin(tab.state,faked)

  const stable=ticket(a,{built:C,prior:A})
  await tab.refresh(stable)
  assert.deepEqual(stable.calls,full)
  assert.equal(tab.state.view().carryRetained,undefined)
  const changedTail=ticket(a,{built:D,prior:C,heldAt:at(5000),late:'news',date:{tail:null}})
  await tab.refresh(changedTail,{shouldFail:true})
  assert.deepEqual(changedTail.calls,full)
  assert.equal(tab.state.view().release.built,C)

  const rolled=ticket(a,{built:D,prior:C,heldAt:at(5000),late:'news'})
  assert.equal((await tab.refresh(rolled)).release.reportCarry.priorBuilt,C)
  assert.deepEqual(rolled.calls,full)
  const replay=ticket(a,{built:C,prior:A})
  await tab.refresh(replay,{shouldFail:true})
  assert.deepEqual(replay.calls,['version'])
  const newOrdinary=ticket(b,{built:E})
  await tab.refresh(newOrdinary)
  assert.equal(tab.state.view().release.reportCarry,undefined)
  confirmPin(tab.state,b)
})

test('R5d2c a newer claimed unseen predecessor can retain the same content but cannot introduce unproved new text',async()=>{
  const tab=runningTab()
  await tab.refresh(ticket(b,{built:B}))
  const unobserved=at(2900,'777')
  const invalid=ticket(faked,{built:C,prior:unobserved})
  await tab.refresh(invalid,{shouldFail:true})
  assert.deepEqual(invalid.calls,short)
  confirmPin(tab.state,b)
  const compatible=ticket(b,{built:C,prior:unobserved})
  assert.equal((await tab.refresh(compatible)).release.reportCarry.reportHash,sha(b))
  assert.deepEqual(compatible.calls,full)

  const newOrdinary=ticket(faked,{built:D})
  await tab.refresh(newOrdinary)
  assert.deepEqual(newOrdinary.calls,short)
  confirmPin(tab.state,faked)
  assert.equal(tab.state.view().release.reportCarry,undefined)
})

test('R5d2c an exact paired clock remains authoritative after single-Date and no-Date tentative retags',async()=>{
  for (const date of [{version:null,report:null},{report:null},{version:null}]) {
    const tab=runningTab()
    await tab.refresh(ticket(a,{built:A}))
    await tab.refresh(ticket(b,{built:B}))
    const future='2040-12-17T05:05:00.000Z'
    const pending=ticket(b,{built:future,date})
    const staged=await tab.refresh(pending)
    assert.equal(staged.publication.paired,false)
    assert.equal(staged.release.built,future)
    assert.deepEqual(pending.calls,short)
    const currentBad=ticket(a,{built:C,prior:A})
    await tab.refresh(currentBad,{shouldFail:true})
    assert.deepEqual(currentBad.calls,short)
    confirmPin(tab.state,b)
    const current=ticket(b,{built:C,prior:B})
    assert.equal((await tab.refresh(current)).release.built,C)
    assert.deepEqual(current.calls,full)
    confirmPin(tab.state,b)
  }
})

test('R5d2c weak and incomplete readers do not manufacture a continuity anchor',async()=>{
  for (const usual of [
    {level:'weak'},
    {level:'hash',date:{report:null}},
    {date:{version:null}},
    {date:{version:null,report:null}},
  ]) {
    const tab=runningTab()
    const previous=ticket(b,{built:B,...usual})
    const limited=await tab.refresh(previous)
    assert(!limited.publication?.paired)
    const candidate=ticket(a,{built:C,prior:A})
    assert.equal((await tab.refresh(candidate)).release.reportCarry.priorBuilt,A)
    assert.deepEqual(candidate.calls,full)
    confirmPin(tab.state,a)
  }
  const first=ticket(a,{built:C,prior:A})
  assert.equal((await runningTab().refresh(first)).release.reportCarry.priorBuilt,A)
  assert.deepEqual(first.calls,full)
})

test('R5d2c hash-only plus two real Dates witnesses the report identity, not the other three bodies',async()=>{
  const tab=runningTab()
  const previous=ticket(b,{built:B,level:'hash'})
  assert(!Object.hasOwn(previous.marker,'files'))
  assert.equal((await tab.refresh(previous)).publication.paired,true)
  assert.deepEqual(previous.calls,short)
  const invalid=ticket(a,{built:C,prior:A})
  await tab.refresh(invalid,{shouldFail:true})
  assert.deepEqual(invalid.calls,short)
  const accepted=ticket(b,{built:C,prior:B})
  assert.equal((await tab.refresh(accepted)).release.reportCarry.priorBuilt,B)
  assert.deepEqual(accepted.calls,full)
})

test('R5d2c prior and seen build within one millisecond are not the same receipt',async()=>{
  const tab=runningTab()
  const before=at(2000,'123')
  assert.equal(Date.parse(before),Date.parse(B))
  await tab.refresh(ticket(b,{built:B}))
  const stale=ticket(b,{built:C,prior:before})
  await tab.refresh(stale,{shouldFail:true})
  assert.deepEqual(stale.calls,short)
  const equivalent=B.replace(/Z$/,'+00:00')
  const recovered=ticket(b,{built:C,prior:equivalent})
  assert.equal((await tab.refresh(recovered)).release.reportCarry.priorBuilt,equivalent)
  assert.deepEqual(recovered.calls,full)
})

test('R5d2c a malformed carry or missing response Date never witnesses an advertised successor',async()=>{
  const tab=runningTab()
  await tab.refresh(ticket(a,{built:A}))
  const confirmed=tab.state.publicationClock
  for (const date of [{version:null},{report:null},{tail:null}]) {
    const fail=ticket(a,{built:C,prior:A,date})
    await tab.refresh(fail,{shouldFail:true})
    assert.equal(tab.state.publicationClock,confirmed)
    assert.equal(tab.state.view().release.built,A)
  }
  const ordinary=ticket(b,{built:B})
  await tab.refresh(ordinary)
  const next=ticket(b,{built:C,prior:B})
  await tab.refresh(next)
  assert.equal(tab.state.view().release.reportCarry.priorBuilt,B)
})

test('R5d2c two paired ordinary texts at one exact build do not let a later carry choose one',async()=>{
  const tab=runningTab()
  await tab.refresh(ticket(a,{built:A}))
  // Ordinary-reader semantics remain intact. A carrier cannot resolve
  // two different authenticated report bodies at exactly the same time.
  const second=ticket(b,{built:A})
  await tab.refresh(second)
  confirmPin(tab.state,b)
  const left=ticket(a,{built:C,prior:A}),right=ticket(b,{built:C,prior:A})
  for (const candidate of [left,right]) {
    await tab.refresh(candidate,{shouldFail:true})
    assert.deepEqual(candidate.calls,['version'])
  }
  await tab.refresh(ticket(b,{built:B}))
  assert.equal((await tab.refresh(ticket(b,{built:C,prior:B}))).release.reportCarry.priorBuilt,B)
})

test('R5d2c only the same complete receipt can repeat at an already known carry build',async()=>{
  const tab=runningTab()
  await tab.refresh(ticket(a,{built:A}))
  const snapshot='a'.repeat(40)
  const marker=m=>{m.snapshot=snapshot}
  const blank=Buffer.from(' ')
  const left=parts=>{parts.market=Buffer.concat([parts.market,blank])}
  const right=parts=>{parts.news=Buffer.concat([blank,parts.news])}
  const receipt=ticket(a,{built:C,prior:A,retag:marker,repack:left})
  const original=await tab.refresh(receipt)
  assert.deepEqual(receipt.calls,full)
  const wrongSnapshot=ticket(a,{built:C,prior:A,retag:m=>{m.snapshot='b'.repeat(40)},repack:left})
  const wrongBoundary=ticket(a,{built:C,prior:A,retag:marker,repack:right})
  assert.equal(wrongBoundary.marker.hash,receipt.marker.hash)
  assert.equal(wrongBoundary.marker.reportHash,receipt.marker.reportHash)
  assert.notDeepEqual(wrongBoundary.marker.files,receipt.marker.files)
  for (const changed of [wrongSnapshot,wrongBoundary]) {
    await tab.refresh(changed,{shouldFail:true})
    assert.deepEqual(changed.calls,['version'])
    assert.equal(tab.state.view().carryRetained,true)
  }
  // "Previous release only" still has the in-memory sealed receipt, not
  // a caller-provided claim or a synthetic direct-reader timestamp.
  const repeat=ticket(a,{built:C,prior:A,retag:marker,repack:left})
  assert.deepEqual((await repeat.query({previousRelease:original.release})).release,original.release)
  assert.deepEqual(repeat.calls,full)
  const verified=ticket(a,{built:C,prior:A,retag:marker,repack:left})
  await tab.refresh(verified)
  assert.deepEqual(verified.calls,full)
  assert.equal(tab.state.view().carryRetained,undefined)
})

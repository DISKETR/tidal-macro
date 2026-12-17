import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {createReader,readBatch,readPublishedReport} from '../ui/refresh.js'
import {compareReportClocks,workflowReportMicros} from '../ui/reportClock.js'
import {publicationAt} from './storeFixture.mjs'

const original=publicationAt(process.env.TIDAL_NAV_STORE || 'public/store')
const parts=['market','news','calendar','report']
const dashboard=['version',...parts.slice(0,-1),'version']
const reportLane=['version','report',...parts.slice(0,-1),'version']
const json=value=>Buffer.from(JSON.stringify(value))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const active=()=>true
const url=key=>'./store/'+key+'.json'
const official='https://disketr.github.io/tidal-macro/'
const local='http://127.0.0.1:3188/tidal-macro/'
const t='2026-12-17T10:09:29.000Z'
const short='2026-12-17T10:09:29.001202Z'
const precise='2026-12-17T18:09:29.001202999999999+08:00'
const plus='2026-12-17T10:09:29.002Z'
const previousBuilt='2026-12-17T10:09:10.000Z'
const at=Date.parse('2026-12-17T10:09:35.000Z')
const iso=offset=>new Date(at+offset).toISOString()
const mixed=e=>e?.inconsistent===true && e.message==='Mixed releases'

function fixture({market=short,news=plus,calendar=t,mark={},weak=false,carry=false,amend=()=>{},offset=0}={}) {
  const raw={...original.raw,market:json({...JSON.parse(original.raw.market),asOf:market}),
    news:json({...JSON.parse(original.raw.news),checked:news}),calendar:json({...JSON.parse(original.raw.calendar),checked:calendar})}
  const v={built:iso(offset),hash:sha(Buffer.concat(parts.map(k=>raw[k]))),...mark}
  if (!weak) Object.assign(v,{files:Object.fromEntries(parts.slice(0,-1).map(k=>[k,sha(raw[k])])),
    reportHash:sha(raw.report)})
  if (carry) v.reportCarry={kind:'cutoff',heldAt:t,priorBuilt:previousBuilt,reportHash:v.reportHash,blocked:'both'}
  amend(v)
  const headers={Date:new Date(at+offset+2000).toUTCString()}
  function tunnel(){
    const calls=[]
    const read=createReader({request:async address=>{
      const key=address.slice('./store/'.length,-'.json'.length);calls.push(key)
      return new Response(key==='version'?json(v):raw[key],{headers})
    },storage:()=>undefined})
    return {calls,read}
  }
  const board=tunnel(),issue=tunnel()
  return {v,raw,board,issue,
    show:(previous={})=>readBatch({read:board.read,url,pages:true,strict:!weak,location:weak?local:official,
      active,previous}),
    read:()=>readPublishedReport({read:issue.read,url:url('report'),versionUrl:url('version'),active}),
  }
}

test('D7 dashboard and explicit carry agree with the workflow on legal long fractional clocks',async()=>{
  for (const [market,news,freshAt] of [
    [short,plus,short], [precise,plus,precise], [short,precise,precise],
    ['2026-12-17T10:09:29.000000000000001Z','2026-12-17T18:09:29.000000000000002+08:00',
      '2026-12-17T18:09:29.000000000000002+08:00'],
  ]) {
    const f=fixture({market,news,mark:{marketAt:market,newsAt:news,freshAt},carry:true})
    const shown=await f.show()
    const report=await f.read()
    assert.equal(shown.version.freshAt,freshAt)
    assert.equal(shown.market.asOf,market)
    assert.equal(shown.news.checked,news)
    assert.equal(report.release.reportCarry.marketAt,market)
    assert.equal(report.release.reportCarry.newsAt,news)
    assert.equal(report.release.reportHash,sha(original.raw.report))
    assert.deepEqual(f.board.calls,dashboard)
    assert.deepEqual(f.issue.calls,reportLane)
  }
})

test('D7 equivalent source representations are honored, including leap-day rollover and minute precision',async()=>{
  for (const [market,marketAt,news,newsAt,preferred] of [
    ['2024-02-29T00:00:00.001202999999999+08:00','2024-02-28T16:00:00.0012029999999990Z',
      '2024-02-28T16:00:00.002Z','2024-02-28T11:00:00.002000-05:00','market'],
    ['2026-12-17T18:09+08:00','2026-12-17T10:09:00.000Z',
      '2026-12-17T10:09:00Z','2026-12-17T05:09:00-05:00','news'],
    ['2026-12-17T10:09:29.000000000000001Z','2026-12-17T05:09:29.00000000000000100-05:00',
      '2026-12-17T18:09:29.00000000000000200+08:00','2026-12-17T10:09:29.000000000000002Z','news'],
  ]) {
    assert.equal(compareReportClocks(market,marketAt),0)
    assert.equal(compareReportClocks(news,newsAt),0)
    const freshAt=preferred==='market'?marketAt:newsAt
    const f=fixture({market,news,mark:{marketAt,newsAt,freshAt}})
    const accepted=await f.show()
    assert.equal(accepted.version.freshAt,freshAt)
    assert.equal(accepted.market.asOf,market)
    assert.equal(accepted.news.checked,news)
    assert.deepEqual(f.board.calls,dashboard)
  }
})

test('D7 wrong precision, wrong tie pick and rewritten freshAt are not equivalent receipts',async()=>{
  const microscopic='2026-12-17T10:09:29.001202000000001Z'
  const later='2026-12-17T10:09:29.001202000000002Z'
  assert.equal(workflowReportMicros(microscopic),workflowReportMicros(later))
  assert.equal(compareReportClocks(microscopic,later),-1)
  for (const [m,n,patch] of [
    [microscopic,plus,{marketAt:later,newsAt:plus,freshAt:later}],
    [plus,microscopic,{marketAt:plus,newsAt:later,freshAt:later}],
    [short,precise,{marketAt:short,newsAt:precise,freshAt:short}],
    [short,plus,{marketAt:short,newsAt:plus,freshAt:'2026-12-17T18:09:29.001202+08:00'}],
  ]) {
    const f=fixture({market:m,news:n,mark:patch,carry:true})
    await assert.rejects(f.show(),mixed)
    assert.deepEqual(f.board.calls,dashboard)
    await assert.rejects(f.read(),e=>e.unverifiedCarry===true)
  }
})

test('D7 source rollback is exact for market, news and calendar, even in a single millisecond',async()=>{
  const start='2026-12-17T10:09:29.001202000000002Z'
  const older='2026-12-17T10:09:29.001202000000001Z'
  const equal='2026-12-17T18:09:29.001202000000002000+08:00'
  const newer='2026-12-17T18:09:29.001202000000003+08:00'
  const baseline={market:start,news:start,calendar:start}
  for (const weak of [false,true]) {
    const good=await fixture({...baseline,weak}).show()
    for (const key of ['market','news','calendar']) {
      const back=fixture({...baseline,[key]:older,weak,offset:1000})
      await assert.rejects(back.show(good),/Incomplete or older snapshot/,key)
      assert.deepEqual(back.board.calls,dashboard.slice(0,-1))
      for (const acceptedClock of [equal,newer]) {
        const f=fixture({...baseline,[key]:acceptedClock,weak,offset:1500})
        const arrived=await f.show(good)
        assert.equal(arrived[key][key==='market'?'asOf':'checked'],acceptedClock)
        assert.deepEqual(f.board.calls,dashboard)
      }
    }
  }
})

test('D7 kind=cutoff requires every shared source clock; ordinary modern and historical mirrors may omit them',async()=>{
  for (const missing of ['marketAt','newsAt','freshAt']) {
    const mark={marketAt:short,newsAt:plus,freshAt:short}
    delete mark[missing]
    const notProven=fixture({carry:true,mark})
    await assert.rejects(notProven.show(),mixed)
    await assert.rejects(notProven.read(),e=>e.unverifiedCarry===true)
    const ordinary=fixture({mark})
    assert.equal((await ordinary.show()).paired,true)
    assert.deepEqual(ordinary.board.calls,dashboard)
  }
  const weak=fixture({weak:true})
  const legacy=await weak.show()
  assert.equal(legacy.paired,false)
  assert(!Object.hasOwn(legacy.version,'marketAt'))
  assert.deepEqual(weak.board.calls,dashboard)

  // Other report-only annotation fields aren't part of the dashboard's
  // time proof; a bad blocked/body field still fails at the report reader.
  const validTime=fixture({carry:true,mark:{marketAt:short,newsAt:plus,freshAt:short},
    amend:v=>{v.reportCarry.blocked={toString:null,valueOf:null};v.reportCarry.reportHash='1'.repeat(64)}})
  assert.equal((await validTime.show()).paired,true)
  await assert.rejects(validTime.read(),e=>e.unverifiedCarry===true)
})

test('D7 invalid source dates and during-normal invalid long offsets are not normalized into legal times',async()=>{
  for (const wrong of ['2026-02-29T16:09:29.001202Z','2026-12-16T24:00:00.000000000000001Z',
    '2026-12-17T10:09:29.000000000000000+08:99']) {
    const body=fixture({market:wrong})
    await assert.rejects(body.show(),/Incomplete or older snapshot/)
    const badMarker=fixture({mark:{marketAt:wrong}})
    await assert.rejects(badMarker.show(),/Invalid release/)
  }
})

test('D7 weak old wall-clock tag equality keeps its original comparison even though rollback is now precise',async()=>{
  const first='2026-12-17T10:09:29.001202Z', alias='2026-12-17T10:09:29.001203Z'
  assert.notEqual(compareReportClocks(first,alias),0)
  const legacy=fixture({weak:true,market:first,news:plus,mark:{marketAt:alias,newsAt:plus,freshAt:alias}})
  const accepted=await legacy.show()
  assert.equal(accepted.market.asOf,first)
  assert.equal(accepted.version.marketAt,alias)
  assert.equal(accepted.paired,false)
  assert.deepEqual(legacy.board.calls,dashboard)
})

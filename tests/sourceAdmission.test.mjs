import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import raw from '../public/store/market.json' with {type:'json'}
import issuedSeed from '../public/store/report.json' with {type:'json'}
import {fedOfficial,snapshotWatch,netflowInputs} from '../lib/sourceRecords.js'
import {validReport} from '../lib/reportArchive.js'
import {pct,signed} from '../lib/research.ts'
import {reportMarkdown} from '../ui/reportMarkdown.js'
import {decodeReportRelease,issueRecord,readReportArchive,readReportPublication,reportRelease} from '../ui/evidence.js'
import {site} from './site.mjs'

function render(market,issued) {
  const {root,clock:fixtureClock,cleanup}=site()
  const clock=issued ?? fixtureClock
  try {
    writeFileSync(join(root,'public/store/market.json'),JSON.stringify(market))
    const result=join(root,'packet.json')
    // Intercept fetch entirely. This validates what the writer would pass to
    // its existing optional model without sending input or relying on a model.
    const code=`import {writeFileSync} from "node:fs"; process.argv.push("--dry-run");
      Date.now=()=>${clock};
      globalThis.fetch=async (_url,req)=>{
        writeFileSync(${JSON.stringify(result)},JSON.stringify(JSON.parse(JSON.parse(req.body).messages[1].content)));
        return {ok:false}
      };
      await import("./scripts/report.mjs")`
    const output=execFileSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',code],{
      cwd:root,env:{TZ:'UTC',REPORT_API_KEY:'testing-only',REPORT_BASE_URL:'http://127.0.0.1',REPORT_MODEL:'fixture'},
    })
    const report=JSON.parse(output)
    assert(validReport(report))
    assert.equal(report.mode,'规则生成')
    return {report,packet:JSON.parse(readFileSync(result)),clock}
  } finally {cleanup()}
}
const rows=(report,index)=>report.sections[index].rows
const find=(report,index,needle)=>rows(report,index).find(row=>row.title.includes(needle))
const all=(r)=>r.sections.flatMap(section=>section.rows)
const proofs=(r)=>Object.fromEntries(all(r).flatMap(row=>row.links)
  .filter(link=>link.proof).map(link=>[link.proof.kind,link.proof]))

test('only admitted normal source observations are copied to all report outputs and the optional input',()=>{
  const {report,packet}=render(raw)
  const accepted=proofs(report)
  assert.deepEqual(Object.keys(accepted).sort(),['fedwatch','netflow','oi'])
  assert.deepEqual(packet.markets.oi,accepted.oi.points)
  assert.equal(accepted.netflow.net,raw.series.netflow.points.at(-1)[1])
  const oi=find(report,3,'杠杆清算')
  assert(oi.body.includes(signed(pct(...accepted.oi.points.map(([,v])=>v)))))
  const fed=find(report,2,'会议的市场定价')
  assert.equal(fed.kind,'事实')
  assert(fed.body.includes(accepted.fedwatch.hike+'%'))
  assert.doesNotMatch(fed.body,/缓存|未通过/)
})

test('bad clock order and arithmetic cannot reach report facts, diagnoses, markdown or model input',()=>{
  const m=structuredClone(raw)
  m.fedwatch.asOf='2026-12-15T04:36:00Z'
  m.series.oi.retrievedAt='2026-12-12T15:50:00Z'
  m.series.netflow.points.at(-1)[1]=-8888
  const suspectOi=signed(pct(...m.series.oi.points.slice(-2).map(([,v])=>v)))
  const {report,packet,clock}=render(m)
  assert.deepEqual(proofs(report),{})
  assert(!Object.hasOwn(packet.markets,'oi'))
  assert(!Object.hasOwn(packet.markets,'netflow'))
  assert(!Object.hasOwn(packet.markets,'fedwatch'))
  assert.deepEqual(packet.markets.longliq,raw.series.longliq.points.slice(-2))
  assert.deepEqual(packet.markets.shortliq,raw.series.shortliq.points.slice(-2))
  const oi=find(report,3,'杠杆清算'), net=find(report,3,'链上资金'), fed=find(report,2,'会议的市场定价')
  assert.match(oi.body,/OKX 未平仓额的来源、时点或读数未通过本期核验/)
  assert.match(oi.body,/7\.2 \/ 65\.9 百万美元/)
  assert(oi.links.some(x=>x.name==='CoinGlass'))
  assert.match(net.body,/净额与输入不符，未纳入推断/)
  assert.equal(fed.kind,'待核验')
  assert.equal(fed.links[0].url,fedOfficial)
  const out=reportMarkdown(report,{days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0},
    'https://disketr.github.io/tidal-macro/').text
  for (const text of [out,report.lead,oi.body,oi.check,net.body,fed.body]) {
    for (const bad of [suspectOi,'-8,888 BTC',m.fedwatch.hike+'%','本期未单列固化该来源的输入']) assert(!text.includes(bad),bad)
  }
  assert.equal(snapshotWatch(m,clock),null)
})

test('the parent market batch is an independent proof cutoff before issuance',()=>{
  const m=structuredClone(raw)
  m.asOf='2026-12-12T17:18:00Z'
  const {report,packet,clock}=render(m)
  assert(Date.parse(m.asOf)<Date.parse(m.fedwatch.retrievedAt))
  assert(Date.parse(m.fedwatch.retrievedAt)<clock)
  assert.deepEqual(proofs(report),{})
  assert(!Object.hasOwn(packet.markets,'oi'))
  assert.deepEqual(packet.markets.longliq,raw.series.longliq.points.slice(-2))
  assert.match(find(report,3,'杠杆清算').body,/来源、时点或读数未通过本期核验/)
  assert.match(find(report,3,'链上资金').body,/未纳入推断/)
  assert.equal(find(report,2,'会议的市场定价').kind,'待核验')
  assert.equal(snapshotWatch(m,clock),null)
  // Under the original proposed cutoff, OKX alone was already present.
  m.asOf='2026-12-12T17:27:20Z'
  const partial=render(m,clock)
  assert.deepEqual(Object.keys(proofs(partial.report)),['oi'])
  assert.deepEqual(partial.packet.markets.oi,raw.series.oi.points.slice(-2))
})

test('same-day FedWatch prose describes the captured meeting, not a not-yet-held meeting',()=>{
  const m=structuredClone(raw)
  m.errors={...m.errors,fwpage:'fixture using the archived feed'}
  const meeting=m.fedwatch.meeting
  const utcMidnight=Date.parse(meeting+'T00:00:00Z')
  // Includes 01:00 UTC next day, still the meeting day in New York.
  for (const hours of [14.5,20,25]) {
    const {report}=render(m,utcMidnight+hours*3600000)
    const row=find(report,2,'会议的市场定价')
    assert.equal(row.kind,'事实')
    assert.match(row.title,/当日快照/)
    assert.doesNotMatch(row.title,/下一次/)
    assert.match(row.body,/不表示会议尚未召开/)
    assert.equal(proofs(report).fedwatch.meeting,meeting)
  }
  const after=Date.parse(meeting+'T12:00:00Z')+86400000
  const {report}=render(m,after)
  assert.equal(find(report,2,'会议的市场定价').kind,'待核验')
  assert(!proofs(report).fedwatch)
})

test('valid cache remains a fixed historical fact but not a new directional or optional model cue',()=>{
  const m=structuredClone(raw)
  m.errors={okxoi:'reuse',fwpage:'timeout',ddpcm2:'reuse'}
  const {report,packet,clock}=render(m)
  for(const key of ['oi','fedwatch','netflow']) assert.equal(proofs(report)[key].cached,true)
  const oi=find(report,3,'杠杆清算'), net=find(report,3,'链上资金'), fed=find(report,2,'会议的市场定价')
  assert.equal(fed.kind,'事实')
  assert.match(fed.body,/沿用缓存，非本次新读数/)
  assert(fed.body.includes(m.fedwatch.hike+'%'))
  assert.match(oi.body,/OKX 未平仓额为沿用缓存，未用于本次方向判断/)
  assert.match(net.body,/净流量为沿用缓存/)
  assert(oi.body.includes(signed(pct(...m.series.oi.points.slice(-2).map(([,v])=>v)))))
  assert(!Object.hasOwn(packet.markets,'oi'))
  assert.equal(snapshotWatch(m,clock).cached,true)
})

test('live FedWatch rejects impossible clocks and keeps canonical, validated meetings',()=>{
  const now=Date.parse('2026-12-16T03:00:00Z')
  const m=structuredClone(raw), watch=m.fedwatch
  const {meeting,cut,hold,hike}=watch
  watch.meetings=[{meeting,cut:12,hold:30,hike:58},null,{meeting:'2027-01-01',cut:60,hold:60,hike:-20},...watch.meetings]
  const live=snapshotWatch(m,now)
  assert.deepEqual(live.meetings[0],{meeting,cut,hold,hike,dist:raw.fedwatch.dist})
  assert.deepEqual(live.dist,raw.fedwatch.dist)
  assert.deepEqual(live.meetings.at(-1).dist,raw.fedwatch.meetings.at(-1).dist)
  assert.equal(live.base,raw.fedwatch.base)
  assert.equal(live.meetings.length,raw.fedwatch.meetings.length)
  for (const alter of [
    w=>delete w.dist,
    w=>w.dist.push(w.dist[0]),
    w=>w.dist[0][0]++,
    w=>{w.dist[0][1]+=7; w.dist[1][1]-=7},
  ]) {
    const uncertain=structuredClone(m)
    alter(uncertain.fedwatch)
    const current=snapshotWatch(uncertain,now)
    assert.deepEqual(current.meetings[0],{meeting,cut,hold,hike},'the valid aggregate remains, without an invented distribution')
    assert(!Object.hasOwn(current,'dist'))
    assert.deepEqual(current.meetings.at(-1).dist,raw.fedwatch.meetings.at(-1).dist)
  }
  for (const m of [
    {...raw,asOf:undefined}, {...raw,asOf:'2026-11-31T17:00:00Z'},
    {...raw,asOf:new Date(now+1).toISOString()},
  ]) assert.equal(snapshotWatch(m,now),null)
  const sameInstant={...raw,asOf:'2026-12-13T01:32:20+08:00'}
  assert.equal(Date.parse(sameInstant.asOf),Date.parse(raw.asOf))
  assert.deepEqual(snapshotWatch(sameInstant,now),snapshotWatch(raw,now))
  for(const patch of [
    w=>w.asOf='2026-12-16T03:01:00Z',w=>w.retrievedAt='2026-12-16T03:01:00Z',
    w=>w.retrievedAt='2026-12-12T17:00:00Z',w=>w.date='2026-12-13',w=>w.source='other',
    w=>w.cut=-10,w=>w.hold=2,w=>delete w.retrievedAt,
  ]) {
    const broken=structuredClone(m)
    patch(broken.fedwatch)
    assert.equal(snapshotWatch(broken,now),null)
  }
})

test('V3 checks a source proof after raw checksum verification and does not drop one bad edition from a directory',async()=>{
  const {report}=render(raw)
  const old=issuedSeed.reports[0]
  const revision={...report,lead:report.lead+' 较早版原文。'}
  const built=new Date(Date.parse(report.created)+1000).toISOString()
  const directory={reports:[report,old],revisions:[revision],recovered:[]}
  const wire=async (doc,published=built)=>{
    const bytes=new TextEncoder().encode(JSON.stringify(doc))
    const reportHash=createHash('sha256').update(bytes).digest('hex')
    const release=reportRelease({hash:reportHash,built:published,reportHash},new Date(published).toUTCString())
    return decodeReportRelease(bytes,release)
  }
  const read=async (doc,last,published)=>{
    const {data,built}=await wire(doc,published)
    return readReportArchive(data,last,{built})
  }
  const accepted=await read(directory)
  const unchanged=JSON.stringify(accepted)
  const pins=[...accepted.reports,...accepted.revisions].map(issueRecord)
  assert.deepEqual(pins,[issueRecord(report),issueRecord(old),issueRecord(revision)])
  assert.notEqual(pins[0].hash,pins[2].hash)
  assert.deepEqual(Object.keys(proofs(accepted.reports[0])).sort(),['fedwatch','netflow','oi'])
  assert.equal(Object.keys(proofs(accepted.reports[1])).length,0)
  assert.equal(pins[1].hash,'1ed506d4fb719d9272956ad9d1209d6302c27484b26fc70601fa2a1bd38249a6')

  const link=(r,kind)=>r.sections.flatMap(s=>s.rows).flatMap(row=>row.links).find(l=>l.proof?.kind===kind)
  for (const [lane,bad] of [
    ['reports',r=>{link(r,'oi').proof=null}],
    ['reports',r=>{link(r,'netflow').proof.net+=1}],
    ['revisions',r=>{link(r,'fedwatch').proof.asOf='2027-01-01T00:00:00Z'}],
    ['revisions',r=>{link(r,'oi').url='https://example.invalid/altered'}],
    ['reports',r=>{r.asOf='2026-12-12T17:27:20Z'}],
    ['reports',r=>{
      const copy=structuredClone(link(r,'oi'))
      copy.proof.points.at(-1)[1]+=1
      const sameRow=r.sections[3].rows.find(row=>row.links.includes(link(r,'oi')))
      sameRow.links.push(copy)
    }],
    ['revisions',r=>{
      const duplicate=structuredClone(link(r,'fedwatch'))
      r.sections[2].rows.at(-1).links.push(duplicate)
    }],
  ]) {
    const broken=structuredClone(directory)
    bad(broken[lane][0])
    const decoded=await wire(broken)
    assert.equal(decoded.built,built,'same verified HTTP bytes are still semantically suspect')
    assert.throws(()=>readReportArchive(decoded.data,accepted,{built:decoded.built}),/Invalid daily issues|Invalid revisions/)
    assert.equal(JSON.stringify(accepted),unchanged,'previous complete snapshot must remain available')
    assert.deepEqual([...accepted.reports,...accepted.revisions].map(issueRecord),pins)
  }
  const oldIndex=await read({reports:[null,old]})
  assert.deepEqual(oldIndex.reports,[old])
  assert.equal(issueRecord(oldIndex.reports[0]).hash,pins[1].hash)
  await assert.rejects(read({reports:[report,old]},oldIndex),/Source proofs require a verified versioned report archive/)
  assert.throws(()=>readReportArchive({reports:[report,old]},oldIndex),/Source proofs require a verified versioned report archive/)
  assert.deepEqual(oldIndex.reports,[old])
  await assert.rejects(read(directory,undefined,new Date(Date.parse(report.created)-1000).toISOString()),
    /Issue is later than the published build/)
})

test('Coin Metrics rounds each point, displays the decimal reconciliation and rejects ambiguous inputs',()=>{
  const m=structuredClone(raw)
  const point=m.series.netflow.points.at(-1)
  point[1]=Number((point[1]+2e-8).toFixed(8))
  const rowText=r=>reportMarkdown(r,{days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0},
    'https://disketr.github.io/tidal-macro/').text
  const {report}=render(m)
  const p=proofs(report).netflow
  assert.equal(p.net,m.series.netflow.points.at(-1)[1])
  const exported=rowText(report)
  assert(exported.includes('快照原存净额 '+String(p.net)))
  assert(exported.includes('按已公布小数重算 '+String(raw.series.netflow.points.at(-1)[1])))
  assert.match(exported,/重算减原存 -0\.00000002 BTC/)
  assert.match(exported,/可能来自舍入/)
  assert.doesNotMatch(exported,/FlowOutExNtv[^\n]* = /)
  for (const key of ['inflow','outflow','netflow']) {
    const duplicate=structuredClone(m)
    const points=duplicate.series[key].points
    points.push([...points.at(-1)])
    const {report:missing,packet}=render(duplicate)
    assert(!proofs(missing).netflow,key)
    assert.match(find(missing,3,'链上资金').body,/未纳入推断/)
    assert(!Object.hasOwn(packet.markets,'netflow'))
  }
})

test('Coin Metrics uses the same exact inclusive ±3 sat threshold in the source card, signed facts and release reader',async t=>{
  const inflow=27174.34463977, outflow=34869.78644482
  const base=render(raw).report
  const locate=r=>r.sections[3].rows.flatMap(row=>row.links).find(link=>link.proof?.kind==='netflow')
  const variants=[
    ['-7695.44180505','0'],
    ['-7695.44180508','+0.00000003'], ['-7695.44180502','-0.00000003'],
    ['-7695.44180509',null], ['-7695.44180501',null],
    // Finer than the usual 8 places: do not round a violation down to 3 sat.
    ['-7695.441805084',null], ['-7695.441805016',null],
    ['-7695.4418050801',null], ['-7695.4418050199',null],
    ['-7695.4418050799','+0.0000000299'], ['-7695.4418050201','-0.0000000299'],
  ]
  for (const [literal,difference] of variants) await t.test(literal,async()=>{
    const net=Number(literal), allowed=difference!==null
    assert.equal(String(net),literal,'fixture decimal must survive JSON Number decoding')
    const fixture=structuredClone(raw)
    for (const [key,value] of Object.entries({inflow,outflow,netflow:net})) fixture.series[key].points.at(-1)[1]=value
    const point=fixture.series.netflow.points.at(-1)
    assert.equal(Boolean(netflowInputs(fixture.series,point)),allowed,'source card eligibility')
    const {report}=render(fixture)
    const link=locate(report)
    assert.equal(Boolean(link),allowed,'newly signed source proof')
    if (allowed) {
      assert.equal(link.proof.net,net)
      const txt=reportMarkdown(report,{days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0},
        'https://disketr.github.io/tidal-macro/').text
      assert(txt.includes('快照原存净额 '+literal+' BTC'))
      assert(txt.includes('按已公布小数重算 -7695.44180505 BTC'))
      assert(txt.includes('重算减原存 '+difference+' BTC'))
    } else assert.match(find(report,3,'链上资金').body,/未纳入推断/)

    // A digest match does not establish valid arithmetic in the signed data.
    const offered=structuredClone(base)
    Object.assign(locate(offered).proof,{net,inflow,outflow})
    const bytes=new TextEncoder().encode(JSON.stringify({reports:[offered],revisions:[],recovered:[]}))
    const built=new Date(Date.parse(offered.created)+1000).toISOString()
    const reportHash=createHash('sha256').update(bytes).digest('hex')
    const decoded=await decodeReportRelease(bytes,reportRelease({hash:reportHash,built,reportHash},
      new Date(built).toUTCString()))
    if (allowed) assert.equal(locate(readReportArchive(decoded.data,undefined,{built:decoded.built}).reports[0]).proof.net,net)
    else assert.throws(()=>readReportArchive(decoded.data,undefined,{built:decoded.built}),/Invalid daily issues/)
  })
})

if (process.env.TIDAL_NAV_STORE) test('the unchanged 68-series archive yields its exact separately dated source proofs',()=>{
  const dir=process.env.TIDAL_NAV_STORE
  const quote=JSON.parse(readFileSync(join(dir,'market.json')))
  const archive=JSON.parse(readFileSync(join(dir,'report.json')))
  const old=archive.reports.find(r=>r.asOf===quote.asOf)
  assert(old,'published issue must refer to these immutable market bytes')
  assert.equal(Object.keys(quote.series).length,68)
  assert.equal(Object.keys(raw.series).length,65)
  const {report,packet}=render(quote,Date.parse(old.created))
  const p=proofs(report)
  assert.deepEqual(Object.keys(p).sort(),['fedwatch','netflow','oi'])
  assert.deepEqual(p.oi.points,quote.series.oi.points.slice(-2))
  assert.deepEqual(packet.markets.oi,p.oi.points)
  assert.equal(p.oi.asOf,'2026-12-15T16:00:00Z')
  assert.deepEqual([p.netflow.asOf,p.netflow.inflow,p.netflow.outflow,p.netflow.net],
    ['2026-12-14',27174.34463977,34869.78644482,-7695.44180505])
  assert.deepEqual([p.fedwatch.date,p.fedwatch.meeting,p.fedwatch.cut,p.fedwatch.hold,p.fedwatch.hike,p.fedwatch.cached],
    ['2026-12-14','2027-01-27',0,17.33,82.67,true])
  assert.match(find(report,2,'会议的市场定价').body,/82\.67%/)
  assert.match(find(report,3,'杠杆清算').body,/-0\.89%/)
  assert.match(find(report,3,'链上资金').body,/-7,695 BTC/)
  assert.equal(issueRecord(old).hash,'54977f602898ceb022ca06017766db9dc90b2f077af0b1445583e906f48512c0')
  assert.deepEqual(proofs(old),{},'a newer proof must never be added to the original issue')
})

// This combines the source-proof gate with V6's full, tentative
// publication pipeline. The distant day is an in-memory fault injection,
// never a publisher input or a substitute for recovered source evidence.
test('V6 and source proofs: tentative age-out cannot erase an exact proof-bearing pin',async()=>{
  const {report}=render(raw)
  const old=issuedSeed.reports[0]
  const revision={...report,lead:report.lead+' 同毫秒的独立核验原稿。'}
  const revisionPin=issueRecord(revision)
  assert.equal(revision.created,report.created)
  assert.notEqual(revisionPin.hash,issueRecord(report).hash)
  assert.deepEqual(Object.keys(proofs(revision)).sort(),['fedwatch','netflow','oi'])
  const original={reports:[report,old],revisions:[revision],recovered:[]}
  const actual=new Date(Date.parse(report.created)+5000).toISOString()
  const warm=new Date(Date.parse(report.created)+1000).toISOString()
  const impossible='2040-12-16T02:41:53.307Z'
  const later={...report,day:'2040-12-16',created:impossible,lead:'受控的错误未来日头。'}
  const farBuild=new Date(Date.parse(impossible)+1000).toISOString()
  const take=async(doc,built,serverDate,prior)=>{
    const bytes=new TextEncoder().encode(JSON.stringify(doc))
    const digest=createHash('sha256').update(bytes).digest('hex')
    const decoded=await decodeReportRelease(bytes,reportRelease({hash:digest,built,reportHash:digest},serverDate))
    return readReportPublication(decoded.data,prior?.archive,undefined,prior?.clock,
      {built:decoded.built,serverDate})
  }
  const seed=await take(original,warm,undefined)
  const seedState=JSON.stringify(seed)
  assert.equal(seed.attested,false)
  const corrupt=structuredClone({...original,reports:[later,report,old],revisions:[]})
  all(corrupt.reports[0]).flatMap(row=>row.links).find(link=>link.proof?.kind==='netflow').proof.net+=1
  await assert.rejects(take(corrupt,farBuild,undefined,seed),/Invalid daily issues/)
  assert.equal(JSON.stringify(seed),seedState,'an invalid proof cannot advance visible or tentative state')
  const stage=await take({...original,reports:[later,report,old],revisions:[]},farBuild,undefined,seed)
  assert.equal(stage.attested,false)
  assert.equal(stage.archive.revisions.length,0)
  assert(stage.clock.omissions.omitted.some(item=>item.issued===revisionPin.issued&&item.hash===revisionPin.hash))
  const before=JSON.stringify(stage)
  const date=new Date(actual).toUTCString()
  await assert.rejects(take({...original,revisions:[]},actual,date,stage),/Missing retained edition/)
  assert.equal(JSON.stringify(stage),before,'the failed correction cannot erase the remembered proof pin')
  const fixed=await take(original,actual,date,stage)
  assert(fixed.attested)
  assert.equal(fixed.clock.confirmed,Date.parse(actual))
  assert.equal(fixed.clock.omissions,undefined)
  assert.deepEqual(fixed.archive.revisions.map(issueRecord),[revisionPin])
  assert.deepEqual(proofs(fixed.archive.revisions[0]),proofs(revision))
})

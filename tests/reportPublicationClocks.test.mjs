import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {createReportViewState,readPublishedReport} from '../ui/refresh.js'
import {issueRecord,selectArchive} from '../ui/evidence.js'
import {bjTime} from '../ui/freshness.js'
import {stamp} from '../ui/closed.js'
import {version} from '../ui/version.js'

const original=JSON.parse(readFileSync(new URL('../public/store/report.json',import.meta.url))).reports[0]
const issue=(created,changes={})=>({...original,created,...changes})
const built='2026-12-12T17:40:03.123Z'
const standardDate='Sat, 12 Dec 2026 17:40:05 GMT'
const sha=value=>createHash('sha256').update(value).digest('hex')
const live=()=>true

function frame(reports,options={}) {
  const {build=built,dates='both',date=standardDate,weak=false,hash,extra={},omitBuild=false}=options
  const raw=Buffer.from(JSON.stringify({reports,...extra}))
  const marker={hash:'8'.repeat(64),built:build,marketAt:original.asOf,newsAt:original.newsAsOf,
    ...(weak?{}:{reportHash:hash || sha(raw)})}
  if (omitBuild) delete marker.built
  const calls=[]
  const seen={bytesDigest:sha,consume:async(part,signal,step)=>{
    calls.push(part)
    return step(new Response(part==='version'?JSON.stringify(marker):raw,{
      headers:dates==='both' || dates===part?{Date:date}:{},
    }))
  }}
  function request(previous={}) {
    return readPublishedReport({read:seen,url:'report',versionUrl:'version',active:live,...previous})
  }
  return {raw,marker,calls,request}
}

const conflict=message=>error=>error?.inconsistent===true && error?.clockConflict===true && error.message===message
const after='Report issue clock is later than its build', malformed='Invalid report issue clock'

// Matching issue time is legal; two independent transport reads do not
// authenticate an issue authored after the actual candidate artifact build.
test('strong report requires every issue time no later than the matching artifact build',async()=>{
  const same=frame([issue(built)]), result=await same.request()
  assert(result.publication.paired)
  assert.equal(result.archive.reports[0].created,built)
  assert.equal(result.release.reportHash,sha(same.raw))
  assert.deepEqual(same.calls,['version','report'])
  const older=frame([original]), genuine=await older.request()
  assert.deepEqual(genuine.archive.reports,[original])
  assert(genuine.publication.paired)
  for (const dates of ['both','version','report','none']) {
    const future=frame([issue('2026-12-12T17:40:03.124Z')],{dates})
    await assert.rejects(future.request(),conflict(after))
    assert.deepEqual(future.calls,['version','report'])
    const legal=await frame([issue(built)],{dates}).request()
    assert.equal(legal.publication.paired,dates==='both')
  }
})

test('strong issue comparison uses the absolute offset and exact fractional order',async()=>{
  const build='2026-12-12T17:40:03.123456Z'
  for (const created of ['2026-12-13T01:40:03.123456+08:00','2026-12-12T12:10:03.123455-05:30',
    '2026-12-12T17:40:03.123Z','2026-12-12T17:40:03Z']) {
    const original=issue(created)
    assert.deepEqual((await frame([original],{build}).request()).archive.reports,[original])
  }
  for (const created of ['2026-12-13T01:40:03.123457+08:00','2026-12-12T17:40:03.123457Z']) {
    assert.equal(Date.parse(created),Date.parse(build),'millisecond truncation would hide the contradiction')
    await assert.rejects(frame([issue(created)],{build}).request(),conflict(after))
  }
  const offsetBuild='2026-12-13T01:40:03.123456+08:00'
  assert.equal((await frame([issue(build)],{build:offsetBuild}).request()).release.built,offsetBuild)
  await assert.rejects(frame([issue('2026-12-12T17:40:03.123457Z')],{build:offsetBuild}).request(),conflict(after))
})

test('strong candidate must own a usable seconds-and-zone time, not implicit/rounded/invalid clock input',async()=>{
  for (const invalid of [undefined,null,1,'2026-12-12T17:40Z','2026-12-12T17:40:03',
    '2026-12-12T17:40:03.Z','2026-12-12T17:40:03.1234567Z','2026-12-12T17:40:03,12Z',
    '2026-12-12T17:40:03+08:99','2026-12-12T17:40:03+0800','2026-02-30T17:40:03Z',
    '2026-12-12T24:00:00Z','2026-12-12T17:40:60Z']) {
    await assert.rejects(frame([issue(invalid)],{dates:'none'}).request(),conflict(malformed),String(invalid))
  }
  // The marker's existing shape errors take priority; a parseable but
  // non-canonical build (or a strong marker missing built) is a clock error.
  for (const build of [null,'','2026-12-12T17:40:03.Z']) {
    const f=frame([original],{build,dates:'none'})
    await assert.rejects(f.request(),error=>error.inconsistent===true && !error.clockConflict && error.message==='Invalid report release')
    assert.deepEqual(f.calls,['version'])
  }
  for (const build of [undefined,'2026-12-12T17:40Z','2026-12-12T17:40:03.1234567Z','2026-12-12T24:00:00Z']) {
    const f=frame([original],{build,omitBuild:build===undefined,dates:'none'})
    await assert.rejects(f.request(),conflict('Invalid report publication clock'),String(build))
    assert.deepEqual(f.calls,['version'])
  }
})

test('strong directory rejects a single bad issue atomically; rejected build cannot advance last accepted clock',async()=>{
  const memory=createReportViewState(()=>[original])
  const refresh=f=>f.request({previousRelease:memory.archive?.release,publicationClock:memory.publicationClock})
  const accept=({archive,release,publication})=>memory.accept({reports:archive.reports,release},'',publication)
  const first=await frame([original]).request()
  accept(first)
  const prior=memory.archive, priorClock=memory.publicationClock
  const past=issue('2026-12-11T17:39:04.834Z',{day:'2026-12-12',asOf:'2026-12-11T17:32:20Z',newsAsOf:'2026-12-11T17:29:13+00:00'})
  // The root shape/day key stays valid; the single last item violates the build clock.
  const newer='2026-12-12T17:40:03.125Z'
  for(const bad of [issue('2026-12-12T17:40:03.126Z'),issue(null)]) {
    const invalid=frame([past,bad],{build:newer})
    await assert.rejects(refresh(invalid),conflict(bad.created?after:malformed))
    memory.reject('kept last signed report')
    assert.equal(memory.archive,prior)
    assert.equal(memory.publicationClock,priorClock)
    assert.deepEqual(memory.view().reports,[original])
    assert.deepEqual(invalid.calls,['version','report'])
  }
  const goodReport=issue('2026-12-12T17:40:03.124Z',{lead:original.lead+'；真实签发时间的受控对照'})
  accept(await refresh(frame([goodReport],{build:goodReport.created})))
  assert.equal(memory.archive.reports[0].created,goodReport.created)
  assert.equal(memory.publicationClock.hard,Date.parse(goodReport.created))
})

test('checksum and existing directory-shape errors remain distinct; only bound reports require closed issue clocks',async()=>{
  const future=issue('2026-12-12T17:40:04Z')
  const wrong=frame([future],{hash:'0'.repeat(64)})
  await assert.rejects(wrong.request(),error=>error.inconsistent===true && !error.clockConflict && /checksum mismatch/.test(error.message))
  const hidden=frame([future],{extra:{revisions:[]}})
  await assert.rejects(hidden.request(),error=>error.inconsistent===true && error.unsupportedReportIndex===true && !error.clockConflict)
  await assert.rejects(frame([future,future]).request(),error=>error.inconsistent===true && !error.clockConflict && /Unreadable/.test(error.message))
  const historical=frame([issue(null)],{weak:true})
  const prior=await historical.request()
  assert.equal(prior.release,undefined)
  assert.equal(prior.archive.reports[0].created,null)
  assert.deepEqual(historical.calls,['version','report'])
  const api=frame([issue(undefined)])
  const direct=await api.request({versionUrl:null})
  assert(!Object.hasOwn(direct.archive.reports[0],'created'))
  assert.equal(direct.release,undefined)
  assert.deepEqual(api.calls,['report'])
})

test('the release clock bound still has exactly the existing +120s grace',async()=>{
  const date='Sat, 12 Dec 2026 17:38:03 GMT'
  const at='2026-12-12T17:40:03.000000Z'
  assert((await frame([original],{build:at,date}).request()).publication.paired)
  const beyond='2026-12-12T17:40:03.000001Z'
  const fromMarker=frame([original],{build:beyond,date,dates:'version'})
  await assert.rejects(fromMarker.request(),conflict('Invalid report publication clock'))
  assert.deepEqual(fromMarker.calls,['version'])
  const fromBody=frame([original],{build:beyond,date,dates:'report'})
  await assert.rejects(fromBody.request(),conflict('Report body clock disagrees'))
  assert.deepEqual(fromBody.calls,['version','report'])
})

test('same older-body new marker retains the original pending/hard anti-rollback outcome',async()=>{
  const initial=await frame([original]).request()
  const repro=async f=>f.request({previousRelease:initial.release,publicationClock:initial.publication.clock})
  for(const dates of ['none','version','report']){
    const same=await repro(frame([original],{dates}))
    assert(!same.publication.paired)
    assert.equal(same.publication.clock.hard,initial.publication.clock.hard)
  }
  const later='2026-12-12T17:40:23.123Z'
  const tentative=await repro(frame([original],{build:later,dates:'none'}))
  assert(!tentative.publication.paired)
  assert.equal(tentative.publication.clock.pending.time,Date.parse(later))
  const competing=frame([issue('2026-12-12T17:40:13.123Z',{lead:original.lead+' paired control'})],
    {build:'2026-12-12T17:40:13.123Z',date:'Sat, 12 Dec 2026 17:40:30 GMT'})
  await assert.rejects(competing.request({previousRelease:tentative.release,publicationClock:tentative.publication.clock}),/Older report publication/)
})

const wrongDay='Report issue day disagrees with its Beijing date'
const invalidMarket='Invalid report market clock', afterMarket='Report market clock is later than its issue'
const invalidNews='Invalid report news clock', afterNews='Report news clock is later than its issue'

test('a strong directory uses the Beijing day of each precise absolute issue, not the UTC or offset-local date',async()=>{
  const marker='2026-12-12T16:00:00.000001Z'
  const date='Sat, 12 Dec 2026 16:00:01 GMT'
  for (const [created,day] of [
    ['2026-12-12T15:59:59.999999Z','2026-12-12'],
    ['2026-12-12T16:00:00Z','2026-12-13'],
    ['2026-12-13T00:00:00.000001+08:00','2026-12-13'],
    ['2026-12-12T11:00:00-05:00','2026-12-13'],
  ]) {
    const row=issue(created,{day,asOf:'2026-12-12T15:57:00Z',newsAsOf:'2026-12-12T15:56:00Z'})
    const request=frame([row],{build:marker,date})
    const checked=await request.request()
    assert.deepEqual(checked.archive.reports,[row])
    assert.equal(checked.publication.paired,true)
    await assert.rejects(frame([{...row,day:day==='2026-12-12'?'2026-12-13':'2026-12-12'}],
      {build:marker,date}).request(),conflict(wrongDay))
  }
  await assert.rejects(frame([issue(built,{day:'2026-02-31'})]).request(),conflict(wrongDay))
})

test('wrong-day or unaddressable market times fail before the hard watermark, including a bad last entry',async()=>{
  const state=createReportViewState(()=>[original])
  const read=f=>f.request({previousRelease:state.archive?.release,publicationClock:state.publicationClock})
  const accept=({archive,release,publication})=>state.accept({reports:archive.reports,release},'',publication)
  accept(await frame([original]).request());const previous=state.archive, clock=state.publicationClock
  const proper=issue('2026-12-12T17:40:03.124Z',{lead:original.lead+'；核对期'})
  const wrong={...proper,day:'2026-12-14'}
  const past=issue('2026-12-11T17:39:04.834Z',{day:'2026-12-12',asOf:'2026-12-11T17:32:20Z',newsAsOf:'2026-12-11T17:29:13+00:00'})
  for(const [bad,reason] of [
    [wrong,wrongDay],
    [{...proper,asOf:undefined},invalidMarket],
    [{...proper,asOf:'not a source time'},invalidMarket],
    [{...proper,asOf:'2026-12-12T17:40:03.124001Z'},afterMarket],
  ]) {
    for(const dates of ['both','version','report','none']) {
      const f=frame([past,bad],{build:'2026-12-12T17:40:05.000Z',dates})
      await assert.rejects(read(f),conflict(reason))
      await assert.rejects(frame([bad],{build:'2026-12-12T17:40:05.000Z',dates}).request(),conflict(reason))
      assert.deepEqual(f.calls,['version','report'])
      state.reject('hold accepted original')
      assert.equal(state.archive,previous)
      assert.equal(state.publicationClock,clock)
      assert.deepEqual(state.view().reports,[original])
    }
  }
  // This real successor in the controlled sequence would be rejected if a
  // bad directory's later built had falsely moved the accepted watermark.
  accept(await read(frame([proper,past],{build:proper.created})))
  assert.equal(state.publicationClock.hard,Date.parse(proper.created))
  assert.deepEqual(state.archive.reports,[proper,past])
})

test('fixed-link market cutoff admits existing source formats but compares their full fractional order',async()=>{
  const created='2026-12-12T17:40:03.123456Z'
  for(const asOf of ['2026-12-12T17:39Z','2026-12-13T01:40:03.123456+08:00',
    '2026-12-12T17:40:03.123456000Z','2026-12-12T17:40:03.123455999Z']){
    const r=issue(created,{asOf})
    assert.deepEqual((await frame([r],{build:created}).request()).archive.reports,[r])
  }
  for(const asOf of ['2026-12-12T17:40:03.123456001Z','2026-12-12T17:40:03.123457Z','2026-12-12T17:41:00Z']){
    await assert.rejects(frame([issue(created,{asOf})],{build:created}).request(),conflict(afterMarket))
  }
})

test('day and source checks do not upgrade old date-only transport or override existing diagnostic precedence',async()=>{
  const wrong=issue(built,{day:'2026-12-14',asOf:null})
  const old=frame([wrong],{weak:true})
  const copy=await old.request()
  assert.deepEqual(copy.archive.reports,[wrong])
  assert.equal(copy.release,undefined)
  assert.equal(copy.publication,undefined)
  assert.deepEqual((await frame([wrong]).request({versionUrl:null})).archive.reports,[wrong])
  const live=(await frame([original]).request()).release
  await assert.rejects(frame([wrong],{weak:true}).request({previousRelease:live}),e=>e.missingReceipt===true)
  await assert.rejects(frame([wrong]).request(),conflict(wrongDay))
  await assert.rejects(frame([{...wrong,created:'2026-12-12T17:40:03.124Z'}]).request(),conflict(after))
  await assert.rejects(frame([{...wrong,day:undefined}]).request(),e=>e.message==='Unreadable daily reports' && !e.clockConflict)
  await assert.rejects(frame([wrong],{hash:'0'.repeat(64)}).request(),e=>/checksum mismatch/.test(e.message)&&!e.clockConflict)
})

test('bound news cutoffs use the same exact clock comparison as market cutoffs, across absolute offsets and midnight',async()=>{
  // The UTC date is a day behind the report's Beijing date at the boundary.
  const created='2026-12-12T16:00:00.123456Z'
  const acceptedTimes=[
    '2026-12-12T15:59Z',
    '2026-12-12T15:59:59.999999Z',
    '2026-12-12T16:00:00.123455Z',
    '2026-12-12T16:00:00.123455999Z',
    '2026-12-13T00:00:00.123456+08:00',
    '2026-12-12T10:30:00.123456000-05:30',
  ]
  const badTimes=[
    '2026-12-12T16:00:00.123457Z',
    '2026-12-13T00:00:00.123457+08:00',
    '2026-12-12T10:30:00.123456001-05:30',
    '2026-12-13T00:00:01+08:00',
  ]
  const options={build:'2026-12-12T16:00:01Z',date:'Sat, 12 Dec 2026 16:00:02 GMT'}
  for(const newsAsOf of acceptedTimes) {
    const row=issue(created,{asOf:'2026-12-12T15:57:00Z',newsAsOf})
    const result=await frame([row],options).request()
    assert(result.publication.paired)
    assert.deepEqual(result.archive.reports,[row])
  }
  for(const newsAsOf of badTimes) {
    const bad=issue(created,{asOf:'2026-12-12T15:57:00Z',newsAsOf})
    await assert.rejects(frame([bad],options).request(),conflict(afterNews))
  }
  assert.equal(Date.parse(badTimes[2]),Date.parse(created),'sub-microsecond inversion is invisible to a millisecond parser')
  for(const newsAsOf of [null,1700000000000,'unavailable','2026-12-12T15:59',
    '2026-12-12T15:59:00+08:75','2026-02-30T15:59:00Z']) {
    const bad=issue(created,{asOf:'2026-12-12T15:57:00Z',newsAsOf})
    await assert.rejects(frame([bad],options).request(),conflict(invalidNews),String(newsAsOf))
  }
})

test('bad bound news cutoff anywhere rejects before keeping, exporting or advancing the last good edition',async()=>{
  const state=createReportViewState(()=>[original])
  const load=(f,memory=state)=>f.request({previousRelease:memory.archive?.release,publicationClock:memory.publicationClock})
  const keep=({archive,release,publication})=>state.accept({reports:archive.reports,release},'',publication)
  keep(await frame([original]).request())
  const previous=state.archive,clock=state.publicationClock
  const successor=issue('2026-12-12T17:40:03.124Z',{lead:original.lead+'；有效下一版'})
  const past=issue('2026-12-11T17:39:04.834Z',{
    day:'2026-12-12',asOf:'2026-12-11T17:32:20Z',newsAsOf:'2026-12-11T17:29:13+00:00'})
  const probes=[
    [[{...successor,newsAsOf:undefined},past],invalidNews],
    [[{...successor,newsAsOf:'unavailable'},past],invalidNews],
    [[{...successor,newsAsOf:'2026-12-12T17:40:03.124001Z'},past],afterNews],
    [[successor,{...past,newsAsOf:null}],invalidNews],
    // This is the former test companion with its inherited later news clock.
    [[successor,{...past,newsAsOf:original.newsAsOf}],afterNews],
  ]
  for(const [rows,expect] of probes) {
    for(const dates of ['both','version','report','none']) {
      const cold=createReportViewState(()=>[original])
      const opts={dates,build:'2026-12-12T17:40:07.000Z'}
      const first=frame(rows,opts), warm=frame(rows,opts)
      await assert.rejects(load(first,cold),conflict(expect))
      assert.equal(cold.publicationClock,undefined)
      assert.equal(cold.archive,undefined)
      cold.reject('using built-in report rather than bad candidate')
      assert.deepEqual(cold.view().reports,[original])
      await assert.rejects(load(warm),conflict(expect))
      assert.deepEqual(first.calls,['version','report'])
      assert.deepEqual(warm.calls,['version','report'])
      state.reject('keeping original accepted report')
      assert.equal(state.archive,previous)
      assert.equal(state.publicationClock,clock)
      assert.deepEqual(state.view().reports,[original])
    }
  }
  keep(await load(frame([successor,past],{build:successor.created})))
  assert.equal(state.publicationClock.hard,Date.parse(successor.created))
  assert.deepEqual(state.archive.reports,[successor,past])
})

test('weak historical news cutoff diagnostics remain readable without a publication receipt or downgrade',async()=>{
  const live=(await frame([original]).request()).release
  const created='2026-12-12T17:40:03.123456Z'
  for(const [newsAsOf,expect] of [[undefined,invalidNews],['unavailable',invalidNews],['2026-12-12T17:41:00Z',afterNews]]) {
    const r=issue(created,{newsAsOf}),expected=JSON.parse(JSON.stringify([r]))
    const weak=frame([r],{build:created,weak:true})
    await assert.rejects(frame([r],{build:created}).request(),conflict(expect))
    const copy=await weak.request()
    const local=await frame([r],{build:created}).request({versionUrl:null})
    for(const result of [copy,local]) {
      assert.deepEqual(result.archive.reports,expected)
      assert.equal(result.release,undefined)
      assert.equal(result.publication,undefined)
    }
    assert.deepEqual(weak.calls,['version','report'])
    await assert.rejects(weak.request({previousRelease:live}),e=>e.missingReceipt===true)
  }
  // The existing error ordering still protects invalid market clocks and the
  // artifact checksum before the new source-specific diagnostic can apply.
  const invalid=issue(built,{asOf:null,newsAsOf:null})
  await assert.rejects(frame([invalid]).request(),conflict(invalidMarket))
  await assert.rejects(frame([invalid],{hash:'0'.repeat(64)}).request(),e=>/checksum mismatch/.test(e.message)&&!e.clockConflict)
})

test('market and news compare arbitrary source fractions before advancing a valid fixed archive',async()=>{
  const created='2026-12-15T16:00:00.001203Z'
  const opts={build:created,date:'Tue, 15 Dec 2026 16:00:01 GMT'}
  for (const [key,late] of [['asOf',afterMarket],['newsAsOf',afterNews]]) {
    for (const value of [
      '2026-12-16T00:00:00.001202999999999+08:00', // one fs early
      '2026-12-15T10:30:00.001203000000000-05:30', // exact offset equality
      '2026-12-15T16:00:00.001203'+'0'.repeat(100)+'Z',
      '2026-12-16T00:00:00.001202+08:00',          // one µs early
      '2026-12-15T16:00:00.000000000000000Z',
      '2026-12-15T16:00:00Z','2026-12-15T16:00Z',
      '2026-12-15T24:00:00.000000000000000+08:00',
    ]) {
      const row=issue(created,{day:'2026-12-16',asOf:'2026-12-15T15:57Z',newsAsOf:'2026-12-15T15:56Z',[key]:value})
      const transport=frame([row],opts)
      const result=await transport.request()
      assert(result.publication.paired)
      assert.equal(result.release.reportHash,sha(transport.raw))
      assert.equal(result.archive.reports[0][key],value,'never rewrite a signed source timestamp')
      const pin={issued:created,hash:version('report',row)}
      assert.deepEqual(issueRecord(result.archive.reports[0]),pin)
      assert.deepEqual(selectArchive(result.archive.reports,row.day,new URLSearchParams(pin)),{report:row})
      assert.equal(bjTime(value),'2026-12-16 00:00:00')
    }
    for(const value of ['2026-12-16T00:00:00.001203000000001+08:00', // one fs late
      '2026-12-15T16:00:00.001203'+'0'.repeat(100)+'1Z',
      '2026-12-16T00:00:00.001204+08:00']) {        // one µs late
      const row=issue(created,{day:'2026-12-16',asOf:'2026-12-15T15:57Z',newsAsOf:'2026-12-15T15:56Z',[key]:value})
      const input=frame([row],opts)
      await assert.rejects(input.request(),conflict(late))
      const copy=await frame([row],{...opts,weak:true}).request()
      assert.equal(copy.release,undefined)
      assert.equal(copy.publication,undefined)
      // Keeping the old weak pin's millisecond rule does not upgrade this
      // raw, readable copy into a strongly admitted issue.
      assert.deepEqual(issueRecord(copy.archive.reports[0]),{issued:created,hash:version('report',row)})
    }
  }
})

test('normalizing a report source fraction does not repair malformed dates, offsets or time-of-day',async()=>{
  const created='2026-12-15T16:00:00.001203Z'
  for(const [key,reason] of [['asOf',invalidMarket],['newsAsOf',invalidNews]]) {
    for(const invalid of [
      '2026-12-15T16:00:00.001203000000000',
      '2026-12-15T16:00:00.001203000000000+24:00',
      '2026-12-15T16:00:00.001203000000000-00:60',
      '2026-12-15T16:00:00.001203000000000+0800',
      '2026-12-15T24:00:00.000000000000001+08:00',
      '2026-12-15T24:01:00.000000000000000+08:00',
      '2026-12-15T15:59:60.000000000000000Z',
      '2026-02-30T16:00:00.001203000000000Z',
      '2026-12-15T16:00:00.001203000000000Z\n',
      '2026-12-15T16:00:00.001203000000000Z extra',
    ]) {
      const row=issue(created,{day:'2026-12-16',asOf:'2026-12-15T15:57Z',newsAsOf:'2026-12-15T15:56Z',[key]:invalid})
      assert(!Number.isFinite(stamp(invalid)),invalid)
      await assert.rejects(frame([row],{build:created,date:'Tue, 15 Dec 2026 16:00:01 GMT'}).request(),
        conflict(reason),invalid)
      if(key==='asOf') assert.equal(issueRecord(row),undefined)
    }
  }
})

test('precision works across a UTC year boundary and the final row cannot poison the next release',async()=>{
  const date='Fri, 01 Jan 2027 00:00:02 GMT'
  const a=issue('2026-12-31T15:59:59.001203Z',{
    day:'2026-12-31',asOf:'2026-12-31T15:59:58Z',newsAsOf:'2026-12-31T15:59:57Z'})
  const b=issue('2027-01-01T00:00:00.001203Z',{
    day:'2027-01-01',asOf:'2027-01-01T08:00:00.001203000000000+08:00',
    newsAsOf:'2026-12-31T18:29:59.999999999999999-05:30'})
  const first=await frame([a],{build:a.created,date}).request()
  const memory=createReportViewState(()=>[original])
  const take=({archive,release,publication})=>memory.accept({reports:archive.reports,release},'',publication)
  take(first);const clock=memory.publicationClock
  const continuity=()=>({previousRelease:memory.archive.release,publicationClock:memory.publicationClock})
  const now={build:'2027-01-01T00:00:01Z',date}
  for(const [key,error] of [['asOf',afterMarket],['newsAsOf',afterNews]]){
    const late={...a,[key]:'2026-12-31T23:59:59.001203000000001+08:00'}
    await assert.rejects(frame([b,late],now).request(continuity()),conflict(error))
    memory.reject('previous trusted version retained')
    assert.equal(memory.publicationClock,clock)
    assert.deepEqual(memory.view().reports,[a])
  }
  take(await frame([b,a],{build:b.created,date}).request(continuity()))
  assert.deepEqual(memory.view().reports,[b,a])
  assert.equal(memory.publicationClock.hard,Date.parse(b.created))
})

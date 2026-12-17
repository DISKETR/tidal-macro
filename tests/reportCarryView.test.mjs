import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {build} from 'esbuild'
import {createReportViewState,readPublishedReport} from '../ui/refresh.js'
import {compareReportClocks} from '../ui/reportClock.js'
import {parseReportCarry,reportCarryNotice} from '../ui/reportCarry.js'
import {issueRecord,reportLinks,selectArchive} from '../ui/evidence.js'

const dir='./store/'
const files=['market','news','calendar','report']
const original=readFileSync(new URL('../public/store/report.json',import.meta.url))
const catalog=JSON.parse(original)
const latest=catalog.reports[0]
const hold='2026-12-13T16:00:00.123Z'
const prior='2026-12-12T17:40:03.123Z'
const buildTime='2026-12-13T16:00:00.700Z'
const sha=raw=>createHash('sha256').update(raw).digest('hex')
const body=value=>Buffer.from(JSON.stringify(value))
const active=()=>true
const mismatch=error=>error?.inconsistent===true && error?.unverifiedCarry===true
const expectedCalls=['version','report','market','news','calendar','version']

function frame({blocked='market',withCarry=true,marketAt,newsAt,built=buildTime,heldAt=hold,priorBuilt=prior,
  report=original,changeMarker=()=>{},changeTail=(marker)=>marker,serve={},dates={},contentLength={},
  snapshot,hooks,freshAt}={}) {
  marketAt??=blocked==='news'?'2026-12-13T16:00:00.123000Z':'2026-12-14T00:00:00.123000001+08:00'
  newsAt??=blocked==='market'?'2026-12-13T11:00:00.123-05:00':'2026-12-13T16:00:00.123000002Z'
  const input=snapshot ?? {
    market:body({asOf:marketAt,series:{btc:{points:[['2026-12-13',90000]]}}}),
    news:body({checked:newsAt,items:[{title:'原消息，仅测试来源读取'}]}),
    calendar:body({checked:'2026-12-13T14:00:00Z',items:[{title:'测试事件'}]}),
    report,
  }
  const raw=Buffer.concat(files.map(k=>input[k]))
  const fileHashes=Object.fromEntries(files.slice(0,3).map(k=>[k,sha(input[k])]))
  const reportHash=sha(input.report)
  const marker={hash:sha(raw),built,files:fileHashes,reportHash,marketAt,newsAt}
  if (withCarry) {
    marker.reportCarry={kind:'cutoff',heldAt,priorBuilt,reportHash,blocked}
    // The default fixture puts both source clocks in the same microsecond.
    // Pages retains the news text; explicit cases supply other expected values.
    marker.freshAt=freshAt ?? newsAt
  }
  changeMarker(marker)
  const calls=[]
  let version=0
  const date=new Date(Date.parse(built)+1000).toUTCString()
  async function consume(url,signal,decode) {
    const key=url.slice(dir.length,-'.json'.length)
    calls.push(key)
    hooks?.(key)
    const isTail=key==='version' && version++>0
    const bytes=key==='version'?body(isTail?changeTail(structuredClone(marker)):marker):serve[key]??input[key]
    const effective=Object.hasOwn(dates,isTail?'tail':key)?dates[isTail?'tail':key]:date
    const headers={...(effective?{Date:effective}:{}),...(contentLength[key]?{'Content-Length':contentLength[key]}:{})}
    return decode(new Response(bytes,{headers}))
  }
  const read={consume,bytesDigest:sha}
  return {input,marker,calls,request:(options={})=>readPublishedReport({read,url:dir+'report.json',
    versionUrl:dir+'version.json',active,...options}),read}
}

test('R5d exact bracket validates all four original bodies, classification and undisturbed old pins',async()=>{
  for (const blocked of ['market','news','both']) {
    const candidate=frame({blocked})
    const accepted=await candidate.request()
    assert.deepEqual(candidate.calls,expectedCalls)
    assert.equal(accepted.publication.paired,true)
    assert.equal(accepted.release.carryReceiptHash,candidate.marker.hash)
    assert.equal(accepted.release.reportCarry.blocked,blocked)
    assert.equal(accepted.release.reportCarry.heldAt,hold)
    assert.equal(accepted.release.reportCarry.priorBuilt,prior)
    assert.equal(accepted.release.reportHash,sha(original))
    assert.deepEqual(accepted.archive,catalog)
    const stored=issueRecord(latest)
    assert.deepEqual(issueRecord(accepted.archive.reports[0]),stored)
    assert.deepEqual(selectArchive(accepted.archive.reports,latest.day,new URLSearchParams(stored)).report,latest)
  }
  assert.equal(compareReportClocks('2026-12-14T00:00:00.123000001+08:00',hold),1)
  assert.equal(compareReportClocks('2026-12-13T11:00:00.123-05:00',hold),0)
  assert.equal(compareReportClocks('2026-12-13T16:00:00.122999999Z',hold),-1)
})

test('R5d weak, malformed, falsely classified, or unbounded markers cannot open the carry lane',async()=>{
  const variants=[
    m=>{delete m.files},m=>{delete m.reportHash},m=>{m.reportCarry.reportHash='8'.repeat(64)},
    m=>{m.files.report=m.reportHash},m=>{m.files.calendar='z'.repeat(64)},
    m=>{m.reportCarry=null},m=>{m.reportCarry.blocked='constructor'},
    m=>{m.reportCarry.blocked={toString:null,valueOf:null}},m=>{m.reportCarry.blocked=['market']},
    m=>{m.reportCarry.blocked='both'},m=>{m.reportCarry.target='https://example.invalid/'},
    m=>{m.reportCarry.heldAt=hold.replace('.123Z','.123000Z')},
    m=>{m.reportCarry.priorBuilt='2026-12-14T00:00:00.123001+08:00'},
    m=>{m.reportCarry.priorBuilt='2026-12-13T16:00:00.123001Z'},
    m=>{m.reportCarry.heldAt='2026-12-13T16:00:00.701Z'},
    m=>{m.marketAt=hold},m=>{delete m.marketAt},m=>{delete m.newsAt},
    m=>{m.freshAt=m.marketAt},m=>{delete m.freshAt},
  ]
  for (const changeMarker of variants) {
    const f=frame({changeMarker})
    await assert.rejects(f.request(),mismatch)
    assert.deepEqual(f.calls,['version'])
  }
  const exactly=frame({blocked:'news',marketAt:'2026-12-14T00:00:00.123000+08:00'})
  assert.equal((await exactly.request()).release.reportCarry.blocked,'news')
  const oldFullPrecisionPick=frame({blocked:'both',changeMarker:m=>{m.freshAt=m.marketAt}})
  await assert.rejects(oldFullPrecisionPick.request(),/freshness declaration/)
  assert.deepEqual(oldFullPrecisionPick.calls,['version'])
  const validBoth=frame({blocked:'both'})
  assert.equal(parseReportCarry(validBoth.marker).blocked,'both')
})

test('R5d2b freshness matches exactly the Pages datetime selection, not the full-width cutoff gate',async()=>{
  const choices=[
    // 1 fs is significant to the cutoff (both), not to Python's derived min.
    ['submicro tie uses news, market actually earlier',
      '2026-12-13T16:00:00.123000000000001Z','2026-12-14T00:00:00.123000000000002+08:00','news','both'],
    ['submicro tie uses news, market actually later',
      '2026-12-14T00:00:00.123000000000002+08:00','2026-12-13T16:00:00.123000000000001Z','news','both'],
    ['1 femtosecond after the held issue is a market hold even on a derived tie',
      '2026-12-13T16:00:00.123000000000001Z','2026-12-13T11:00:00.123-05:00','news','market'],
    ['offset and omitted fractions preserve original news string',
      '2026-12-13T16:00:01.000000Z','2026-12-13T11:00:01-05:00','news','both'],
    ['minute-precision equality accepts the original news minute',
      '2026-12-13T16:01:00Z','2026-12-14T00:01+08:00','news','both'],
    ['pick market when a full microsecond separates sources',
      '2026-12-14T00:00:00.123000999+08:00','2026-12-13T16:00:00.123001000Z','market','both'],
    ['pick news when it is truly older across UTC rollover',
      '2026-12-14T00:00:01.000001+08:00','2026-12-13T15:59:59.999999Z','news','market'],
    ['pick market when news lies across UTC rollover',
      '2026-12-14T00:00:00.123+08:00','2026-12-13T16:00:00.124Z','market','news'],
  ]
  for (const [label,marketAt,newsAt,chosen,blocked] of choices) {
    const at=chosen==='market'?marketAt:newsAt
    const other=chosen==='market'?newsAt:marketAt
    const good=frame({marketAt,newsAt,blocked,freshAt:at,built:'2026-12-13T16:02:00Z'})
    const accepted=await good.request()
    assert.equal(accepted.release.reportCarry.blocked,blocked,label)
    assert.deepEqual(good.calls,expectedCalls)
    const wrong=frame({marketAt,newsAt,blocked,freshAt:other,built:'2026-12-13T16:02:00Z'})
    await assert.rejects(wrong.request(),e=>mismatch(e) && /freshness declaration/.test(e.message),label)
    assert.deepEqual(wrong.calls,['version'])
  }
  const substituted=frame({changeMarker:m=>{m.freshAt='2026-12-13T16:00:00.123Z'}})
  assert.equal(compareReportClocks(substituted.marker.newsAt,substituted.marker.freshAt),0)
  await assert.rejects(substituted.request(),/freshness declaration/)
  const noFresh=frame({changeMarker:m=>{delete m.freshAt}})
  await assert.rejects(noFresh.request(),/freshness declaration/)
  const unchangedLegacy=frame({withCarry:false})
  assert.equal(Object.hasOwn(unchangedLegacy.marker,'freshAt'),false)
  assert.equal((await unchangedLegacy.request()).publication.paired,true)
  assert.deepEqual(unchangedLegacy.calls,['version','report'])
})

test('R5d2b rejects invalid Python timestamp ranges only in an explicit carry',async()=>{
  for (const wrong of ['0000-12-13T16:00:00Z','2026-12-12T24:00:00.000Z',
    '2026-12-13T16:00:00Z\n','2026-12-13T16:60:00Z','2026-12-13T16:00:00+00:60','2026-11-31T16:00:00Z']) {
    const bad=frame({marketAt:wrong,newsAt:'2026-12-13T16:00:00.124Z',blocked:'news',freshAt:wrong})
    await assert.rejects(bad.request(),mismatch,wrong)
    assert.deepEqual(bad.calls,['version'])
  }
  const validHistorical=frame({withCarry:false,changeMarker:m=>{m.marketAt='2026-12-12T24:00:00.000Z'}})
  assert.equal((await validHistorical.request()).publication.paired,true)
  const zeroPrior=frame({changeMarker:m=>{m.reportCarry.priorBuilt='0000-12-13T16:00:00Z'}})
  await assert.rejects(zeroPrior.request(),mismatch)
  assert.deepEqual(zeroPrior.calls,['version'])
})

test('R5d2b carried raw input clocks require valid source times and keep finer receipt precision',async()=>{
  const marketAt='2026-12-14T00:00:00Z',built='2026-12-14T00:00:02Z'
  const healthy=frame({marketAt,built})
  const copy=asOf=>({...healthy.input,market:body({...JSON.parse(healthy.input.market),asOf})})
  const normalized=frame({marketAt,built,snapshot:copy('2026-12-14T08:00:00+08:00')})
  assert.equal((await normalized.request()).release.reportCarry.blocked,'market')
  assert.deepEqual(normalized.calls,expectedCalls)
  const invalid=frame({marketAt,built,snapshot:copy('2026-12-13T24:00:00.000Z')})
  assert.equal(compareReportClocks('2026-12-13T24:00:00.000Z',marketAt),0)
  await assert.rejects(invalid.request(),/sources disagree/)
  assert.deepEqual(invalid.calls,expectedCalls.slice(0,-1))
  const fine=frame({marketAt:'2026-12-14T00:00:00.000000000000001Z',built,
    snapshot:copy('2026-12-14T00:00:00.000000000000002Z')})
  await assert.rejects(fine.request(),/sources disagree/)
  assert.deepEqual(fine.calls,expectedCalls.slice(0,-1))
})

test('R5d real raw sources, exact sub-ms claims, whole build hash, old issue clocks and tail must agree',async()=>{
  const wrongBody=frame({serve:{report:Buffer.concat([original,Buffer.from(' ')])}})
  await assert.rejects(wrongBody.request(),mismatch)
  assert.deepEqual(wrongBody.calls,['version','report'])
  for (const key of ['market','news','calendar']) {
    const checked=frame(), f=frame({serve:{[key]:Buffer.concat([checked.input[key],Buffer.from(' ')])}})
    await assert.rejects(f.request(),mismatch,key)
  }
  const minute=frame({changeMarker:m=>{m.marketAt='2026-12-13T16:00:00.123000003Z'}})
  await assert.rejects(minute.request(),/sources disagree/)
  const wrongAggregate=frame({changeMarker:m=>{m.hash='0'.repeat(64)}})
  await assert.rejects(wrongAggregate.request(),/bundle checksum mismatch/)
  const badCalendarFrame=frame()
  const badCalendar=frame({snapshot:{...badCalendarFrame.input,calendar:body({checked:'not a time',items:[{}]})}})
  await assert.rejects(badCalendar.request(),/sources disagree/)
  const forecast=body({reports:[{...latest,created:'2026-12-12T17:40:03.123001Z'}]})
  const afterPrior=frame({report:forecast})
  await assert.rejects(afterPrior.request(),/later than its prior build/)
  assert.deepEqual(afterPrior.calls,['version','report'])
  for (const shift of [
    m=>{delete m.reportCarry},m=>{m.built='2026-12-13T16:00:00.701Z'},
    m=>{m.reportCarry.priorBuilt='2026-12-12T17:40:03.122Z'},
    m=>{m.snapshot='unexpected change'},m=>{m.marketAt='2026-12-13T16:00:00.123000005Z'},
  ]) {
    const f=frame({changeTail:m=>{shift(m);return m}})
    await assert.rejects(f.request(),mismatch)
    assert.deepEqual(f.calls,expectedCalls)
  }
  const first=frame()
  const knownPrior=await frame({withCarry:false,built:prior,report:body({reports:[
    {...latest,theme:'已成对确认的不同正文'},...catalog.reports.slice(1),
  ]})}).request()
  await assert.rejects(first.request({previousRelease:knownPrior.release,publicationClock:knownPrior.publication.clock}),
    /contradicts an accepted prior build/)
  assert.deepEqual(first.calls,['version','report'])
})

test('R5d paired Dates and the existing +120s bound do not broaden the normal report lanes',async()=>{
  for (const key of ['version','report','tail']) {
    const lacking=frame({dates:{[key]:null}})
    await assert.rejects(lacking.request(),mismatch,key)
    assert.equal(lacking.calls.includes('market'),key==='tail')
  }
  const date='Sun, 13 Dec 2026 15:58:01 GMT'
  const exact=frame({built:'2026-12-13T16:00:01Z',dates:{version:date,report:date,tail:date,market:date}})
  assert((await exact.request()).release.reportCarry)
  for (const key of ['version','report','tail','market']) {
    const beyond=frame({built:'2026-12-13T16:00:01.000001Z',dates:{[key]:date}})
    await assert.rejects(beyond.request(),e=>e.clockConflict===true,key)
  }
  const staged=frame({withCarry:false,dates:{version:null,report:null}})
  assert.equal((await staged.request()).publication.paired,false)
  assert.deepEqual(staged.calls,['version','report'])
  const absent=frame({withCarry:false,changeMarker:m=>{delete m.files;delete m.reportHash}})
  assert.equal((await absent.request()).release,undefined)
  assert.deepEqual(absent.calls,['version','report'])
  const without=await frame().request({versionUrl:''})
  assert.equal(without.release,undefined)
  assert.deepEqual(without.archive,catalog)
})

test('R5d checks cancellation and body bounds before an archive can advance',async()=>{
  const stopped=new AbortController()
  const first=frame({hooks:key=>{if(key==='market') stopped.abort()}})
  await assert.rejects(first.request({signal:stopped.signal}),/Superseded/)
  assert.equal(first.calls.filter(k=>k==='version').length,1)
  const large=frame({contentLength:{report:String(4*1024**2+1)}})
  await assert.rejects(large.request(),/too large/)
  assert.deepEqual(large.calls,['version','report'])
  const streamed=frame({serve:{news:Buffer.alloc(2*1024**2+1)}})
  await assert.rejects(streamed.request(),/too large/)
  assert.equal(streamed.calls.filter(k=>k==='version').length,1)
  const absolute=frame()
  await assert.rejects(absolute.request({url:'https://outside.invalid/report.json'}))
  assert.deepEqual(absolute.calls,['version'])
})

test('R5d distinguishes transport failure while preserving the existing shared 429 lane',async()=>{
  const missing=frame({hooks:key=>{if (key==='report') throw Object.assign(Error('HTTP 404'),{status:404})}})
  await assert.rejects(missing.request(),e=>mismatch(e) && e.status===404)
  assert.deepEqual(missing.calls,['version','report'])
  for (const key of ['report','market','news']) {
    const limit=Object.assign(Error('429'),{retryAt:1700000000000})
    const limited=frame({hooks:observed=>{if (observed===key) throw limit}})
    await assert.rejects(limited.request(),e=>e===limit && e.unverifiedCarry===undefined)
  }
  const ordinary=frame({withCarry:false,hooks:key=>{if (key==='report') throw Error('HTTP 404')}})
  await assert.rejects(ordinary.request(),e=>e.message==='HTTP 404' && e.unverifiedCarry===undefined)
})

test('R5d only a newer, strong, paired normal marker clears a verified carry, even with identical report bytes',async()=>{
  const remembered=createReportViewState(()=>catalog.reports)
  const start=await frame().request()
  const install=result=>remembered.accept({...result.archive,release:result.release},'',result.publication)
  const args=()=>({previousRelease:remembered.archive?.release,publicationClock:remembered.publicationClock})
  install(start)
  const oldArchive=remembered.archive
  const equalBuild=frame({withCarry:false})
  await assert.rejects(equalBuild.request(args()),mismatch)
  const seenNormal=await frame({withCarry:false}).request()
  const inventedCarry=frame()
  await assert.rejects(inventedCarry.request({previousRelease:seenNormal.release,
    publicationClock:seenNormal.publication.clock}),mismatch)
  assert.deepEqual(inventedCarry.calls,['version'])
  const changedHold=frame({changeMarker:m=>{m.reportCarry.priorBuilt='2026-12-12T17:40:03.100Z'}})
  await assert.rejects(changedHold.request(args()),mismatch)
  const still=await frame().request(args())
  assert.deepEqual(still.release,start.release)
  const earlier='2026-12-13T16:00:00.699Z'
  const later='2026-12-13T16:00:00.701Z'
  for (const options of [
    {built:earlier},{built:later,dates:{report:null}},
    {built:later,changeMarker:m=>delete m.files},
  ]) await assert.rejects(frame({withCarry:false,...options}).request(args()))
  remembered.reject('线上核验失败')
  assert.equal(remembered.archive,oldArchive)
  assert.equal(remembered.view().carryRetained,true)
  const clearFrame=frame({withCarry:false,built:later})
  const clear=await clearFrame.request(args())
  assert.equal(clear.release.reportHash,start.release.reportHash)
  assert.equal(clear.release.reportCarry,undefined)
  assert.deepEqual(clearFrame.calls,['version','report'])
  install(clear)
  assert.equal(remembered.view().carryRetained,undefined)
  assert.equal(remembered.view().release.reportCarry,undefined)
  assert.deepEqual(remembered.view().reports,catalog.reports)
})

test('R5d bundled report renders a truthful status and adds it to the reading export, without changing pinned evidence',async()=>{
  const compiled=await build({stdin:{contents:"export {createReport} from './ui/report.jsx'",
    resolveDir:fileURLToPath(new URL('../',import.meta.url))},bundle:true,format:'esm',platform:'node',write:false,logLevel:'silent'})
  const {createReport}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'))
  const accepted=await frame().request()
  const memory=createReportViewState(()=>catalog.reports)
  const delivered=[]
  const fragment=Symbol('Fragment'), icon=()=>null, slots={Evidence:()=>null,ArchiveEvidence:()=>null}
  let state,initial=false
  const react={
    Fragment:fragment,createElement:(type,props,...children)=>({type,props:{...props,children}}),
    useState(init) {if (!initial) {initial=true;return [state,()=>{}]} return [typeof init==='function'?init():init,()=>{}]},
    useEffect() {},useLayoutEffect() {},useMemo:fn=>fn(),useRef:current=>({current}),
  }
  const report=createReport({React:react,events:[],replay:{},readStore:{},embeddedReports:catalog.reports,
    ReportChart:icon,ReportIcon:icon,CalendarIcon:icon,DownIcon:icon,DownloadIcon:icon,exportReport:r=>delivered.push(r)},slots)
  const selection={days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0}
  const inputs={selection,query:'',focus:latest.day,go:()=>{},now:Date.parse(buildTime)}
  const originals=Object.fromEntries(['location','history'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  const restore=()=>{
    for (const [key,value] of Object.entries(originals)) {
      if (value) Object.defineProperty(globalThis,key,value)
      else delete globalThis[key]
    }
  }
  function render(view,options={}) {
    initial=false
    state=view
    return report({...inputs,...options})
  }
  function* nodes(value) {
    if (Array.isArray(value)) for (const child of value) yield* nodes(child)
    else if (typeof value==='object' && value!==null) {
      yield value
      yield* nodes(value.props?.children)
    }
  }
  const textOf=value=>Array.isArray(value)?value.map(textOf).join(' '):
    typeof value==='object' && value?textOf(value.props?.children):typeof value==='string'?value:''
  const find=(tree,cb)=>[...nodes(tree)].find(cb)
  const banner=tree=>find(tree,x=>x.props?.['data-report-carry'])
  const download=tree=>find(tree,x=>x.type==='button' && textOf(x).includes('导出 Markdown'))
  try {
    Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:',hash:'#report/'+latest.day}})
    Object.defineProperty(globalThis,'history',{configurable:true,value:{state:{tidalEntry:'carry-test'}}})
    memory.accept({...accepted.archive,release:accepted.release},'',accepted.publication)
    const view=memory.view()
    const page=render(view)
    assert.equal(banner(page).props.role,'status')
    assert.equal(banner(page).props['data-report-carry'],'verified')
    const note=reportCarryNotice(accepted.release.reportCarry,latest)
    for (const phrase of Object.values(note)) assert(textOf(banner(page)).includes(phrase))
    assert.match(note.edition,new RegExp(latest.day+' 期：原签发'))
    assert.match(note.proof,/仅核对文件一致性，不作部署时间证明/)
    assert.equal(find(page,x=>x.props?.['aria-label']==='历史日报').props.value,latest.day)
    download(page).props.onClick()
    const reading=delivered.at(-1)
    assert.match(reading.note,/原始存档标识：[0-9a-f]{64}。仅标识原始存档，不校验本导出文件/)
    assert(reading.note.includes(note.edition))
    assert.equal(reading.created,latest.created)
    assert.equal(reading.asOf,latest.asOf)
    assert.equal(reading.newsAsOf,latest.newsAsOf)
    assert.equal(reading.day,latest.day)
    assert.deepEqual(reading.chart,latest.chart)
    assert.deepEqual(reading.sections.map(s=>s.rows.map(r=>r.title)),latest.sections.map(s=>s.rows.map(r=>r.title)))

    const [pin]=reportLinks(latest).quotes.values()
    assert(pin,'The frozen real report must have a fixed quote pin')
    const proofPage=render(view,{query:new URLSearchParams(pin)})
    const proof=find(proofPage,x=>x.type===slots.ArchiveEvidence)
    assert.equal(proof.props.metric.key,pin.metric)
    assert.equal(proof.props.metric.date,pin.observed)
    assert(banner(proofPage))
    assert.equal(download(proofPage),undefined)
    assert.equal(issueRecord(accepted.archive.reports[0]).hash,issueRecord(latest).hash)
    assert.deepEqual(accepted.archive,catalog)
    const forged=new URLSearchParams(pin);forged.set('hash','1'.repeat(64))
    const unavailable=render(view,{query:forged})
    assert(find(unavailable,x=>x.type===slots.Evidence))
    assert.equal(find(unavailable,x=>x.type===slots.ArchiveEvidence),undefined)
    assert.equal(download(unavailable),undefined)
    assert.match(textOf(banner(unavailable)),/整个旧日报存档/)

    memory.reject('本次日报沿用凭据未通过核对，保留上次读取的存档。')
    const retained=render(memory.view())
    assert.equal(banner(retained).props['data-report-carry'],'retained')
    assert.match(textOf(banner(retained)),/上次核对的批次/)
    assert(!textOf(banner(retained)).includes('本批行情'))
    download(retained).props.onClick()
    assert.match(delivered.at(-1).note,/保留上次核对的沿用原稿/)
    assert.doesNotMatch(delivered.at(-1).note,/日报沿用上次发布的原稿/)

    const normal=await frame({withCarry:false,built:'2026-12-13T16:00:00.701Z'}).request({
      previousRelease:accepted.release,publicationClock:memory.publicationClock})
    memory.accept({...normal.archive,release:normal.release},'',normal.publication)
    const regular=render(memory.view())
    assert.equal(banner(regular),undefined)
    download(regular).props.onClick()
    assert.doesNotMatch(delivered.at(-1).note,/沿用/)
    assert.equal(delivered.at(-1).note,reading.note.slice(0,reading.note.indexOf(' 日报沿用上次')))
    assert.equal(banner(render({reports:catalog.reports,notice:'本地内嵌存档'})),undefined)
    assert.equal(banner(render({reports:catalog.reports,notice:'弱版存档',release:{reportHash:sha(original)}})),undefined)
  } finally {restore()}
})

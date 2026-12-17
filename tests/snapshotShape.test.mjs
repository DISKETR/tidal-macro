import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {createReader,createReportViewState,createSnapshotRefresh,readBatch,readPublishedReport} from '../ui/refresh.js'
import {issueRecord,selectArchive} from '../ui/evidence.js'
import {publicationAt} from './storeFixture.mjs'

const frozen=publicationAt(process.env.TIDAL_NAV_STORE || 'public/store')
const keys=['market','news','calendar','report']
const dashboard=['version',...keys.slice(0,3),'version']
const reportFlow=['version','report',...keys.slice(0,3),'version']
const url=k=>'./store/'+k+'.json'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const json=value=>Buffer.from(JSON.stringify(value))
const active=()=>true
const reports=JSON.parse(frozen.raw.report).reports
const scheduled=Math.max(Date.parse(frozen.meta.built),Date.parse(reports[0].created))+60000
const iso=(offset)=>new Date(scheduled+offset).toISOString()
const original=frozen.raw
const embedded=Object.fromEntries(keys.slice(0,3).map(k=>[k,JSON.parse(original[k])]))

function revise(raw,key,mutate) {
  const part=JSON.parse(raw[key])
  mutate(part)
  return {...raw,[key]:json(part)}
}

function packet(raw,{offset=0,weak=false,carry=false}={}) {
  let data=raw
  const built=iso(offset+5000)
  let heldAt
  if (carry) {
    heldAt=iso(offset+1000)
    data=revise(data,'market',market=>{market.asOf=iso(offset+1001)})
    data=revise(data,'news',news=>{news.checked=heldAt})
  }
  const v={built,hash:sha(Buffer.concat(keys.map(k=>data[k])))}
  if (!weak) Object.assign(v,{files:Object.fromEntries(keys.slice(0,3).map(k=>[k,sha(data[k])])),
    reportHash:sha(data.report)})
  if (carry) Object.assign(v,{reportCarry:{kind:'cutoff',heldAt,priorBuilt:iso(5000),
    reportHash:v.reportHash,blocked:'market'},marketAt:iso(offset+1001),newsAt:heldAt,freshAt:heldAt})
  const calls=[], date=new Date(Date.parse(built)+1000).toUTCString()
  const reply=async (address,options)=>{
    assert.equal(options.mode,'same-origin')
    assert.equal(options.redirect,'error')
    const name=address.slice('./store/'.length,-'.json'.length)
    calls.push(name)
    return new Response(name==='version'?json(v):data[name],{headers:{Date:date}})
  }
  const reader=createReader({request:reply,storage:()=>undefined})
  return {calls,reply,v,
    tiles:(previous=embedded,extra={})=>readBatch({read:reader,url,pages:true,strict:!weak,
      location:weak?'http://127.0.0.1:3188/tidal-macro/':'https://disketr.github.io/tidal-macro/',
      active,previous,...extra}),
    report:(opts={})=>readPublishedReport({read:reader,url:url('report'),versionUrl:url('version'),active,...opts}),
  }
}

const notReadable=e=>e?.inconsistent===true && /Incomplete or older snapshot/.test(e.message)
const cannotCarry=e=>e?.inconsistent===true && e?.unverifiedCarry===true && /sources disagree/.test(e.message)
const tangled={toString:null,valueOf:null}
const malformed=[
  ['VIX points fake iterable', 'market',m=>{m.series.vix.points={length:7}}],
  ['non-BTC quote entry null', 'market',m=>{m.series.vix=null}],
  ['non-BTC quote entry missing points', 'market',m=>{delete m.series.vix.points}],
  ['point row noniterable object', 'market',m=>{m.series.vix.points[0]={0:'2026-12-16',1:42}}],
  ['point row null', 'market',m=>{m.series.vix.points[0]=null}],
  ['point value noncoercible', 'market',m=>{m.series.vix.points.at(-1)[1]=tangled}],
  ['date label noncoercible', 'market',m=>{m.series.vix.points.at(-1)[0]=tangled}],
  ['quote asOf number, includes would throw', 'market',m=>{m.series.vix.asOf=42}],
  ['quote retrievedAt number, includes would throw', 'market',m=>{m.series.vix.retrievedAt=42}],
  ['market title rendered as object', 'market',m=>{m.series.vix.name=tangled}],
  ['news item null', 'news',n=>{n.items[0]=null}],
  ['news item array', 'news',n=>{n.items[0]=[]}],
  ['news non-time object', 'news',n=>{n.items[0].iso=tangled}],
  ['news classification noncoercible', 'news',n=>{n.items[0].topic=tangled}],
  ['calendar item null', 'calendar',c=>{c.items[0]=null}],
  ['calendar item scalar', 'calendar',c=>{c.items[0]='bad record'}],
  ['calendar forecast non-text', 'calendar',c=>{c.items[0].forecast=tangled}],
  ['news source tile record null', 'news',n=>{n.sources={...n.sources,BLS:null}}],
  ['calendar source tile after healthy BEA null', 'calendar',c=>{c.sources={...c.sources,'美联储':null}}],
  ['unexpected indexed directory has a null record', 'calendar',c=>{c.sources=[{},null]}],
  ['non-null failedYears number', 'market',m=>{m.series.vix.failedYears=2026}],
  ['non-null failedYears false', 'market',m=>{m.series.vix.failedYears=false}],
  ['non-null failedYears noniterable object', 'market',m=>{m.series.us10y.failedYears={length:1}}],
  ['calendar enormous score would fail String.repeat', 'calendar',c=>{c.items[0].score=1e12}],
  ['calendar negative grade', 'calendar',c=>{c.items[0].score=-1}],
  ['calendar score above five', 'calendar',c=>{c.items[0].score=6}],
  ['calendar fractional grade integer contract', 'calendar',c=>{c.items[0].score='4.5'}],
  ['calendar nonfinite numeric string', 'calendar',c=>{c.items[0].score='Infinity'}],
]

for (const [label,file,fault] of malformed) test('D6 reject authenticated but unreadable '+label,async()=>{
  const raw=revise(original,file,fault)
  const signed=packet(raw,{offset:12000})
  // Not a broken checksum, untrusted writer, or mixed marker scenario.
  assert.equal(signed.v.files[file],sha(raw[file]))
  assert.equal(signed.v.hash,sha(Buffer.concat(keys.map(key=>raw[key]))))
  await assert.rejects(signed.tiles(),notReadable)
  assert.deepEqual(signed.calls,dashboard.slice(0,-1))
  const weak=packet(raw,{weak:true})
  await assert.rejects(weak.tiles(),notReadable)
  assert.deepEqual(weak.calls,dashboard.slice(0,-1))
  const carried=packet(raw,{offset:12000,carry:true})
  await assert.rejects(carried.report(),cannotCarry)
  assert.deepEqual(carried.calls,reportFlow.slice(0,-1))
})

test('D6 original three files and renderable gaps remain unmodified in strong, weak and carry readers',async()=>{
  let sparse=revise(original,'market',m=>{
    m.series.legacysparse={points:[['2026-12-12',null],['2026-12-14',10],['2026-12-17',null]],
      name:null,source:'',unit:null,asOf:'',retrievedAt:null,failedYears:['2025'],trace:[]}
    m.series.emptyfuture={points:[],frequency:null,failedYears:''}
    m.series.vix.failedYears=null
    // Missing series keys and unreported scalar metadata are compatible with
    // older feeds: they do not mean the entire renderable snapshot is broken.
    delete m.series.vix.delay
  })
  sparse=revise(sparse,'news',n=>{n.items.push({source:null,title:'',raw:null},{});delete n.sources})
  sparse=revise(sparse,'calendar',c=>{c.items.push({id:'uncatalogued',before:null,forecast:'',result:null},{});c.sources=null})
  for (const raw of [original,sparse]) for (const weak of [false,true]) {
    const x=packet(raw,{weak,offset:12000})
    const loaded=await x.tiles()
    for (const key of keys.slice(0,3)) assert.deepEqual(loaded[key],JSON.parse(raw[key]),key)
    assert.deepEqual(x.calls,dashboard)
    assert.equal(loaded.paired,!weak)
  }
  const carry=packet(sparse,{carry:true,offset:12000})
  const accepted=await carry.report()
  assert.equal(accepted.publication.paired,true)
  assert.equal(accepted.release.reportCarry.reportHash,sha(original.report))
  assert.deepEqual(accepted.archive.reports,reports)
  assert.deepEqual(carry.calls,reportFlow)
})

test('D6b current fallbacks for empty directories and unavailable URLs remain available',async()=>{
  const news=revise(original,'news',n=>{n.sources={}})
  const raw=revise(news,'calendar',c=>{c.sources={unavailable:{url:tangled,at:null},partial:{}}})
  for (const weak of [true,false]) {
    const test=packet(raw,{weak,offset:12000})
    const result=await test.tiles()
    assert.deepEqual(result.news.sources,{})
    assert.deepEqual(result.calendar.sources,JSON.parse(raw.calendar).sources)
    assert.deepEqual(test.calls,dashboard)
  }
  const carry=packet(raw,{carry:true,offset:12000})
  assert.equal((await carry.report()).release.reportCarry.reportHash,sha(original.report))
  assert.deepEqual(carry.calls,reportFlow)
})

test('D6b calendar legal/missing grades keep their original bytes, without normalizing raw news grades',async()=>{
  const grades=[0,1,2,3,4,5,'0',' 3 ','5','03','',null]
  const separate=revise(original,'news',n=>{n.items[0].score=1e12})
  const acceptable=revise(separate,'calendar',c=>{
    grades.forEach((value,index)=>{c.items[index].score=value})
    delete c.items[grades.length].score
  })
  for (const weak of [false,true]) {
    const prepared=packet(acceptable,{weak,offset:12000})
    const verified=await prepared.tiles()
    assert.deepEqual(verified.calendar.items.slice(0,grades.length).map(x=>x.score),grades)
    assert.equal(Object.hasOwn(verified.calendar.items[grades.length],'score'),false)
    assert.equal(verified.news.items[0].score,1e12)
  }
  const carried=packet(acceptable,{carry:true,offset:12000})
  assert.equal((await carried.report()).release.reportCarry.reportHash,sha(original.report))
  assert.deepEqual(carried.calls,reportFlow)
})

test('D6 ordinary report reads do not download or start gating unrelated malformed shards',async()=>{
  const sample=revise(original,'calendar',c=>{c.items[0]=null})
  for (const weak of [false,true]) {
    const ordinary=packet(sample,{offset:12000,weak})
    assert.deepEqual((await ordinary.report()).archive.reports,reports)
    assert.deepEqual(ordinary.calls,['version','report'])
  }
})

test('D6 dashboard retains the locally shown or last accepted view, then recovers at the same valid release time',async()=>{
  const broken=revise(original,'news',n=>{n.items[0]=null})
  const have=packet(original)
  const fixed=packet(original,{offset:14000})
  let serving=packet(broken,{offset:12000}),ref,notice
  const shown=[],fallback=[]
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'location')
  Object.defineProperty(globalThis,'location',{value:new URL('https://disketr.github.io/tidal-macro/'),configurable:true})
  try {
    const React={useRef:init=>ref ||= {current:init},useState:init=>[notice??init,x=>{notice=x}]}
    const read=createReader({request:(...args)=>serving.reply(...args),storage:()=>undefined})
    const refresh=createSnapshotRefresh(React,read)
    const setup={pages:true,url,initial:embedded,commit:x=>shown.push(x),strict:true,
      beginSync:()=>({generation:0,active}),setLocal:x=>fallback.push(x)}
    await refresh(setup).refresh()
    assert.deepEqual(shown,[])
    assert.equal(fallback.at(-1),true)
    assert.match(notice,/发布内容未通过一致性核对.*使用页面内嵌快照/)
    serving=have
    await refresh(setup).refresh()
    assert.equal(shown.length,1)
    assert.equal(shown[0].version.built,have.v.built)
    assert.equal(fallback.at(-1),false)

    serving=packet(broken,{offset:14000})
    await refresh(setup).refresh()
    assert.equal(shown.length,1)
    assert.equal(fallback.at(-1),true)
    assert.match(notice,/发布内容未通过一致性核对.*保留上次联网快照/)
    serving=fixed
    await refresh(setup).refresh()
    assert.equal(shown.length,2)
    assert.equal(shown.at(-1).version.built,fixed.v.built)
    assert.equal(notice,'')
    assert.equal(fallback.at(-1),false)
    assert.deepEqual(fixed.calls,dashboard)
  } finally {
    if (descriptor) Object.defineProperty(globalThis,'location',descriptor)
    else delete globalThis.location
  }
})

test('D6 a rejected carry keeps the prior visible archive and watermark, and later valid carry recovers with the same fixed pin',async()=>{
  const state=createReportViewState(()=>reports)
  const keep=({archive,release,publication})=>state.accept({...archive,release},'',publication)
  const prior=await packet(original).report()
  keep(prior)
  const opts=()=>({previousRelease:state.archive.release,publicationClock:state.publicationClock})
  const old=state.archive,oldClock=state.publicationClock
  const bad=packet(revise(original,'calendar',v=>{v.items[0]=null}),{carry:true,offset:12000})
  await assert.rejects(bad.report(opts()),cannotCarry)
  state.reject('日报沿用凭据未通过核对。')
  assert.equal(state.archive,old)
  assert.equal(state.publicationClock,oldClock)
  const good=packet(original,{carry:true,offset:12000})
  const hydrated=await good.report(opts())
  keep(hydrated)
  assert.equal(state.failed,false)
  assert.equal(state.archive.release.reportHash,prior.release.reportHash)
  assert.equal(state.archive.release.reportCarry.blocked,'market')
  assert.deepEqual(good.calls,reportFlow)
  const first=reports[0], pin=issueRecord(first)
  assert.deepEqual(selectArchive(state.view().reports,first.day,new URLSearchParams(pin)).report,first)
})

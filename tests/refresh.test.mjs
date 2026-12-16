import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {appendIssue} from '../lib/restoreReports.js'
import {issueRecord,readReportArchive,reportLinks} from '../ui/evidence.js'
import recovered from '../content/recovered-reports.json' with {type:'json'}
import seed from '../public/store/report.json' with {type:'json'}
import {createRateNotice,createReader,createReportViewState,createSnapshotRefresh,readBatch,readPublishedReport,rateMessage,retryTime,snapshotMessage} from '../ui/refresh.js'

const at=Date.parse('2026-12-16T02:11:53Z')
const minute=60000
const iso=i=>new Date(at+i*minute).toISOString()
const meta=i=>({hash:String(i).repeat(64),built:iso(i),marketAt:iso(i),newsAt:iso(i)})
const batch=i=>({market:{asOf:iso(i),series:{btc:{points:[['2026-12-16',1]]}}},
  news:{checked:iso(i),items:[{}]},calendar:{checked:iso(i),items:[{}]},version:meta(i)})
const attempt=(read,opts={})=>readBatch({read,url:k=>k,pages:true,previous:batch(0),active:()=>true,...opts})
const storage=()=>{
  const data=new Map()
  return {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k),data}
}
const limited=(retry='')=>new Response(null,{status:429,headers:{'Retry-After':retry}})

test('Retry-After seconds and HTTP dates respect the server clock and exponential fallback is bounded',()=>{
  assert.equal(retryTime(' 305 ',null,at,1),at+305000)
  assert.equal(retryTime(new Date(at+8*minute).toUTCString(),new Date(at+3*minute).toUTCString(),at,1),at+5*minute)
  assert.equal(retryTime(new Date(at+12*minute).toUTCString(),null,at,1),at+12*minute)
  assert.equal(retryTime('Wednesday, 16-Dec-26 02:30:53 GMT',null,at,1),at+19*minute)
  assert.equal(retryTime('Wed Dec 16 02:30:53 2026',null,at,1),at+19*minute)
  assert.equal(retryTime('Fri Dec  4 11:55:00 2026',null,Date.parse('2026-12-04T11:50:00Z'),1),
    Date.parse('2026-12-04T11:55:00Z'))
  for (const bad of ['-1','0','1.5','25800000','garbage',null,'9'.repeat(400),
    'Wed, 16 Dec 2026 02:30:53 GMT gibberish','Tue, 16 Dec 2026 02:30:53 GMT','Fri, 01 Jan 9999 00:00:00 GMT']) {
    assert.equal(retryTime(bad,null,at,1),at+2*minute)
    assert.equal(retryTime(bad,null,at,2),at+4*minute)
    assert.equal(retryTime(bad,null,at,8),at+15*minute)
  }
})

test('all five endpoints: no manual, automatic or remount requests during cooldown; same release can be rechecked after failure',async()=>{
  for (const file of ['version','market','news','calendar','report']) {
    let time=at,fault=true
    const calls=[]
    const data={...batch(1),report:{reports:[{}]}}
    const read=createReader({storage:()=>null,clock:()=>time,request:async url=>{
      calls.push(url)
      return fault && url===file ? limited('300') : Response.json(data[url])
    }})
    const request=()=>file==='report' ? read(file) : attempt(read)
    await assert.rejects(request,e=>e.retryAt===at+5*minute && rateMessage(e).includes('10:16:53'))
    if (file==='version') assert.deepEqual(calls,['version'])
    const count=calls.length
    fault=false
    time+=5*minute-1
    for (const path of ['version','market','news','calendar','report']) await assert.rejects(read(path),/429/)
    await assert.rejects(attempt(read,{force:true}),/429/)
    assert.equal(calls.length,count)
    time++
    await request()
    assert(calls.length>count)
    assert.deepEqual(await attempt(read,{previous:batch(1),force:true}),batch(1))
    assert.deepEqual(calls.slice(-5),['version','market','news','calendar','version'])
  }
})

test('tabs share only an expiry; blocked storage and out-of-range values cannot break network refresh',async()=>{
  const saved=storage()
  let now=at,count=0
  const request=async()=>++count===1 ? limited('200') : Response.json({ok:true})
  const tab=()=>createReader({storage:()=>saved,clock:()=>now,request})
  await assert.rejects(tab()('version'),/429/)
  const key=[...saved.data.keys()][0]
  assert.deepEqual([...saved.data.values()],[String(at+200000)])
  await assert.rejects(tab()('report'),/429/)
  assert.equal(count,1)
  now+=201000
  await tab()('market')
  assert.equal(saved.data.size,0)
  const denied=createReader({storage:()=>{throw Error('denied')},clock:()=>now,request})
  assert.deepEqual(await denied('news'),{ok:true})
  count=0
  await assert.rejects(denied('news'),/429/)
  await assert.rejects(denied('report'),/429/)
  assert.equal(count,1)
  for (const value of ['Infinity',String(now+31*86400000),'bad deadline','1e13']) {
    saved.data.set(key,value)
    await tab()('calendar')
  }
})

test('48-hour countdown is not shortened for an existing reader, reload or newly opened tab',async()=>{
  const saved=storage(),end=at+48*60*minute
  let now=at,attempts=0
  const request=async()=>++attempts===1 ? limited('172800') : Response.json({ok:true})
  const tab=()=>createReader({storage:()=>saved,clock:()=>now,request})
  const first=tab()
  await assert.rejects(first('version'),e=>e.retryAt===end)
  assert.deepEqual([...saved.data.values()],[String(end)])
  now=at+24*60*minute+1
  await assert.rejects(first('market'),e=>e.retryAt===end)
  const fresh=tab()
  await assert.rejects(fresh('version'),e=>e.retryAt===end)
  now=end-1
  await assert.rejects(tab()('report'),e=>e.retryAt===end)
  assert.equal(attempts,1)
  now=end
  assert.deepEqual(await fresh('version'),{ok:true})
  assert.equal(attempts,2)
  assert.equal(saved.data.size,0)
})

const channels=['market','news','calendar']
const bytes=value=>JSON.stringify(value,null,2)+'\n'
const sha=value=>createHash('sha256').update(value).digest('hex')
function release(data,report={reports:[{title:'本期'}]}) {
  const raw=Object.fromEntries([...channels,'report'].map(key=>[key,bytes(key==='report'?report:data[key])]))
  const version={...data.version,hash:sha(Object.values(raw).join('')),
    files:Object.fromEntries(channels.map(key=>[key,sha(raw[key])])),reportHash:sha(raw.report)}
  return {version,raw,report,data:{...data,version}}
}
function network({version,raw,after=version,subtle,calls=[],date,afterDate=date}) {
  let versions=0
  return createReader({storage:()=>null,subtle,request:async key=>{
    calls.push(key)
    if (key!=='version') return new Response(raw[key],{status:200})
    const second=versions++>0
    const received=second?afterDate:date
    return Response.json(second?after:version,received?{headers:{Date:received}}:undefined)
  }})
}

test('same-content releases advance the rollback guard without refetching or replacing any snapshot slice',async()=>{
  const a=release(batch(0))
  const c={...a,version:{...a.version,built:iso(3)}}
  const pendingB=batch(0)
  pendingB.version.built=iso(2)
  pendingB.calendar.items=[{title:'中间发布，同一个观测时间'}]
  const b=release(pendingB)
  const calls=[]
  const high=await attempt(network({...c,calls}),{previous:a.data})
  assert.deepEqual(calls,['version'])
  assert.equal(high.market,a.data.market)
  assert.equal(high.news,a.data.news)
  assert.equal(high.calendar,a.data.calendar)
  assert.equal(high.version.built,iso(3))
  assert.equal(a.data.version.built,iso(0))
  calls.length=0
  await assert.rejects(attempt(network({...b,calls}),{previous:high}),/Invalid release/)
  assert.deepEqual(calls,['version'])
  const firstOld={...a.data,version:{hash:a.version.hash}}
  const legacy={hash:a.version.hash,built:iso(1)}
  const highLegacy=await attempt(network({...a,version:legacy}),{previous:firstOld})
  assert.equal(highLegacy.version.built,iso(1))
  await assert.rejects(attempt(network({...a,version:firstOld.version}),{previous:highLegacy}),/Invalid release/)
  await assert.rejects(attempt(network({...a,version:legacy}),{previous:high}),/Invalid release/)
})

test('a corroborating server Date keeps a future same-byte build from locking the dashboard, and a real build still recovers',async()=>{
  const original=release(batch(0)),next=release(batch(1))
  const date=new Date(iso(1)).toUTCString()
  const future='2040-12-16T03:00:00.000Z'
  const bad={...original.version,built:future},calls=[]
  assert.equal(bad.hash,original.version.hash)
  assert.deepEqual(bad.files,original.version.files)
  await assert.rejects(attempt(network({...original,version:bad,calls,date}),{previous:original.data}),
    error=>error.inconsistent && /publication clock/.test(error.message))
  assert.deepEqual(calls,['version'])
  assert.equal(original.data.version.built,iso(0))

  calls.length=0
  await assert.rejects(attempt(network({...next,after:{...next.version,built:future},calls,date}),{previous:original.data}),
    /publication clock/)
  assert.deepEqual(calls,['version','market','news','calendar','version'])
  assert.deepEqual(await attempt(network({...next,date}),{previous:original.data}),next.data)

  // Date is an optional origin-side bound, never the device clock. The
  // two-minute grace is inclusive, including when collection itself is old.
  for (const legacy of [false,true]) {
    const prior=legacy?{...original.data,version:meta(0)}:original.data
    const marker=legacy?meta(0):original.version
    const max=Date.parse(date)+120000
    const boundary={...marker,built:new Date(max).toISOString()}
    const outside={...boundary,built:new Date(max+1).toISOString()}
    assert.equal((await attempt(network({...original,version:boundary,date}),{previous:prior})).version.built,boundary.built)
    await assert.rejects(attempt(network({...original,version:outside,date}),{previous:prior}),/publication clock/)
    assert.equal((await attempt(network({...original,version:boundary}),{previous:prior})).version.built,boundary.built)
  }
})

test('matching validated markers during a full read retain the newest build seen on either side',async()=>{
  const a=release(batch(0)),b=release(batch(1))
  const before={...b.version,built:iso(3)},after={...b.version,built:iso(4)}
  for (const [olderMarker,newerMarker] of [[before,after],[after,before]]) {
    const got=await attempt(network({...b,version:olderMarker,after:newerMarker}),{previous:a.data})
    assert.equal(got.version.built,iso(4))
    assert.deepEqual(got.market,b.data.market)
  }
})

test('a failed forced refresh also remembers a newer build of the already verified files',async()=>{
  const a=release(batch(0)),c={...a.version,built:iso(3)}
  let remembered
  const read=createReader({storage:()=>null,request:async key=>key==='version'?Response.json(c):limited('120')})
  await assert.rejects(attempt(read,{previous:a.data,force:true,onStableBuild:version=>{remembered=version}}),/429/)
  assert.deepEqual(remembered,c)
  const earlier=batch(0)
  earlier.version.built=iso(2)
  earlier.market.series.btc.points[0][1]=999
  await assert.rejects(attempt(network(release(earlier)),{previous:{...a.data,version:remembered}}),/Invalid release/)
})

test('a marker-only update does not republish the dashboard; a sync interruption can still resume the same files',async()=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'location')
  Object.defineProperty(globalThis,'location',{value:{protocol:'https:'},configurable:true})
  try {
    const a=release(batch(0))
    let served=a,ref,notice,generation=0
    const calls=[],commits=[],local=[]
    const read=createReader({storage:()=>null,request:async key=>{
      calls.push(key)
      return key==='version'?Response.json(served.version):new Response(served.raw[key])
    }})
    const React={useRef:init=>ref ||= {current:init},useState:init=>[notice??init,value=>{notice=value}]}
    const use=createSnapshotRefresh(React,read)
    const args={pages:true,url:key=>key,initial:batch(0),commit:value=>commits.push(value),
      beginSync:()=>{const id=generation;return {generation:id,active:()=>generation===id}},
      setLocal:failed=>{local.push(failed);if (failed) generation++}}
    await use(args).refresh()
    assert.equal(commits.length,1)
    assert.deepEqual(local,[false])
    served={...a,version:{...a.version,built:iso(3)}}
    calls.length=0
    await use(args).refresh()
    assert.deepEqual(calls,['version'])
    assert.equal(commits.length,1)
    assert.deepEqual(local,[false])
    generation++ // an offline/online interruption, but unchanged release
    await use(args).refresh()
    assert.equal(commits.length,1)
    assert.deepEqual(local,[false,false])
    const earlier=batch(0)
    earlier.version.built=iso(2)
    earlier.calendar.items=[{title:'旧发布同时间'}]
    served=release(earlier)
    await use(args).refresh()
    assert.equal(commits.length,1)
    assert.deepEqual(local,[false,false,true])
    assert.match(notice,/发布内容未通过一致性核对.*保留上次联网快照/)
  } finally {
    if (descriptor) Object.defineProperty(globalThis,'location',descriptor)
    else delete globalThis.location
  }
})

test('manual resync cancels the older body without publishing it, while preserving the single startup deadline',async()=>{
  const where=Object.getOwnPropertyDescriptor(globalThis,'location'),page=Object.getOwnPropertyDescriptor(globalThis,'window')
  Object.defineProperty(globalThis,'location',{value:{protocol:'https:'},configurable:true})
  Object.defineProperty(globalThis,'window',{value:{dispatchEvent(){}},configurable:true})
  try {
    const waiting=Promise.withResolvers(),started=Promise.withResolvers(),parent=new AbortController()
    const old=batch(1),newer=batch(2),commits=[]
    let ref,manual=false
    const React={useRef:init=>ref ||= {current:init},useState:init=>[init,()=>{}]}
    const read=createReader({storage:()=>null,request:(url,{signal})=>{
      if (!manual && url==='market') {
        started.resolve(signal)
        return waiting.promise
      }
      return Response.json((manual?newer:old)[url])
    }})
    const use=createSnapshotRefresh(React,read)
    const opts={pages:false,url:key=>key,initial:batch(0),commit:value=>commits.push(value),notify:()=>{},
      setLocal:()=>{},beginSync:()=>({signal:parent.signal,generation:0,active:()=>!parent.signal.aborted})}
    const first=use(opts).refresh()
    const superseded=await started.promise
    manual=true
    await use(opts).refresh(true)
    assert(superseded.aborted)
    assert(!parent.signal.aborted)
    waiting.resolve(Response.json(old.market))
    await first
    assert.equal(commits.length,1)
    assert.equal(commits[0].market.asOf,newer.market.asOf)
  } finally {
    for (const [key,previous] of [['location',where],['window',page]]) {
      if (previous) Object.defineProperty(globalThis,key,previous)
      else delete globalThis[key]
    }
  }
})

test('a 429 leaves in-flight siblings only their original 20-second window to report a longer cutoff',async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'location')
  Object.defineProperty(globalThis,'location',{value:{protocol:'https:'},configurable:true})
  t.mock.timers.enable({apis:['setTimeout']})
  try {
    const news=Promise.withResolvers()
    let signal,ref,notice
    const read=createReader({clock:()=>at,storage:()=>null,request:(url,options)=>{
      if (url==='market') return limited('120')
      if (url==='calendar') return new Response('',{status:503})
      signal=options.signal
      return news.promise
    }})
    const React={useRef:init=>ref ||= {current:init},useState:init=>[notice??init,value=>{notice=value}]}
    const use=createSnapshotRefresh(React,read)
    const opts={pages:false,url:key=>key,initial:batch(0),commit:()=>assert.fail('limited batch was published'),
      setLocal:()=>{},beginSync:()=>({generation:0,active:()=>true})}
    await use(opts).refresh()
    assert.equal(notice.retryAt,at+120000)
    assert(!signal.aborted)
    t.mock.timers.tick(19999)
    assert(!signal.aborted)
    t.mock.timers.tick(1)
    assert(signal.aborted)
    news.resolve(Response.json({items:[]}))
  } finally {
    t.mock.timers.reset()
    if (descriptor) Object.defineProperty(globalThis,'location',descriptor)
    else delete globalThis.location
  }
})

test('real response bytes bind same-time changes and each slice to a Pages release, with or without Web Crypto',async()=>{
  const b=batch(1),a=batch(0)
  // The newer release may legitimately republish an older calendar clock.
  // The timestamp alone cannot distinguish it from another, stale release.
  a.calendar.items=[{id:'A 原日历'}]
  b.calendar={checked:a.calendar.checked,items:[{id:'B 同时间的新日历'}]}
  const old=release(a),next=release(b)
  for (const subtle of [globalThis.crypto?.subtle,null,{digest(){throw Error('Crypto disabled')}}]) {
    const good=await attempt(network({...next,subtle}),{previous:old.data})
    assert.deepEqual(good,next.data)
    // A stale observation day is valid if those exact bytes were released.
    const retained=release({...b,calendar:a.calendar})
    assert.deepEqual(await attempt(network({...retained,subtle}),{previous:old.data}),retained.data)
    for (const fault of [
      {calendar:old.raw.calendar},
      {market:bytes({...b.market,series:{btc:{points:[['2026-12-16',999]]}}})},
      {news:bytes({...b.news,items:[{title:'同时间，不同正文'}]})},
      {market:'<html>200 but not market JSON</html>'},
      {calendar:next.raw.calendar+' '} // same JSON value, different entity bytes
    ]) {
      await assert.rejects(attempt(network({...next,raw:{...next.raw,...fault},subtle}),{previous:old.data}),
        e=>e.inconsistent && /checksum/.test(e.message))
    }
  }
})

test('legacy markers work before upgrade; a malformed marker or old format cannot downgrade a bound snapshot',async()=>{
  const old=release(batch(0)),next=release(batch(1))
  const legacy=meta(1)
  assert.deepEqual(await attempt(network({...next,version:legacy})),batch(1))
  for (const version of [
    legacy,
    {...next.version,files:{...next.version.files,calendar:undefined}},
    {...next.version,files:{...next.version.files,other:'e'.repeat(64)}},
    {...next.version,reportHash:'not a hash'},
    {...next.version,built:undefined}
  ]) {
    const calls=[]
    await assert.rejects(attempt(network({...next,version,calls}),{previous:old.data}),/Invalid release/)
    assert.deepEqual(calls,['version'])
  }
  const badAfter={...next.version,files:{...next.version.files,calendar:'d'.repeat(64)}}
  await assert.rejects(attempt(network({...next,after:badAfter}),{previous:old.data}),/Mixed releases/)
  const sameWrongTime={...old.version,marketAt:iso(2)}
  await assert.rejects(attempt(network({...old,version:sameWrongTime}),{previous:old.data}),/Mixed releases/)
  const upgraded=await attempt(network(next),{previous:{...next.data,version:legacy}})
  assert.deepEqual(upgraded,next.data)
})

test('reports use one marker and one raw digest: reject substitutions, downgrade or rollback without fetching dashboard slices',async()=>{
  const old=release(batch(0),{reports:[{title:'旧稿'}]}),next=release(batch(1))
  const read=(networkRead,options={})=>readPublishedReport({read:networkRead,url:'report',versionUrl:'version',
    previousRelease:old.version,active:()=>true,validate:data=>data,...options})
  const calls=[]
  assert.deepEqual(await read(network({...next,subtle:null,calls})),{
    archive:next.report,release:{built:next.version.built,reportHash:next.version.reportHash}})
  assert.deepEqual(calls,['version','report'])
  await assert.rejects(read(network({...next,raw:{...next.raw,report:old.raw.report}})),/checksum mismatch/)
  await assert.rejects(read(network({...next,version:meta(1)})),/Invalid report release/)
  await assert.rejects(read(network(old),{previousRelease:next.version}),/Invalid report release/)
  const legacy=await read(network({...next,version:meta(1)}),{previousRelease:undefined})
  assert.deepEqual(legacy,{archive:next.report,release:undefined})
  assert.deepEqual(await read(network(next),{versionUrl:'',previousRelease:undefined}),{archive:next.report,release:undefined})
})

test('an abort after fetch started cannot commit a late body, but an already received 429 extends the common gate',async()=>{
  const deferred=Promise.withResolvers()
  const sleepAbort=new AbortController()
  const requests=[]
  const read=createReader({clock:()=>at,storage:()=>null,request:(url,options)=>{
    requests.push(url)
    assert.equal(options.mode,'same-origin')
    assert.equal(options.redirect,'error')
    assert.equal(options.cache,'no-store')
    return deferred.promise
  }})
  const stale=read('report',sleepAbort.signal)
  sleepAbort.abort()
  deferred.resolve(limited('172800'))
  const end=at+48*60*minute
  await assert.rejects(stale,error=>error.retryAt===end)
  await assert.rejects(read('version'),error=>error.retryAt===end)
  assert.deepEqual(requests,['report'])

  const good=Promise.withResolvers(),abort=new AbortController()
  const transport=createReader({storage:()=>null,request:()=>good.promise})
  const call=transport.consume('report',abort.signal,async()=>assert.fail('aborted response was decoded'))
  abort.abort()
  good.resolve(Response.json({reports:[]}))
  await assert.rejects(call,/Superseded/)
})

test('report transport distinguishes missing receipt, corrupt proof and restored exact original while dashboard remains independent',async()=>{
  const [a,b]=recovered
  const base=appendIssue(seed,a)
  const next=appendIssue(base,b)
  const before=release(batch(20),base),after=release(batch(21),next)
  const validate=prior=>(data,built)=>readReportArchive(data,prior,{built})
  const read=(net,prior,options={})=>readPublishedReport({read:net,versionUrl:'version',url:'report',
    active:()=>true,previousRelease:prior?.release,validate:validate(prior?.archive),...options})
  const first=await read(network(before))
  const pin=issueRecord(a)
  const pinMatches=archive=>[...archive.reports,...archive.revisions,...archive.recovered]
    .some(issue=>issueRecord(issue).hash===pin.hash && reportLinks(issue).quotes.size===8)
  assert(pinMatches(first.archive))
  const markerMissing=createReader({storage:()=>null,request:async key=>{
    assert.equal(key,'version','a missing marker must not fall back to an unbound new archive')
    return new Response('',{status:404})
  }})
  await assert.rejects(read(markerMissing,first),error=>error.missingReceipt && error.status===404)
  const oldMarker={...before.version}
  delete oldMarker.reportHash
  delete oldMarker.files
  await assert.rejects(read(network({...before,version:oldMarker})),error=>error.missingReceipt)
  await assert.rejects(read(network({...before,version:oldMarker}),first),/Invalid report release/)

  const edits=structuredClone(next)
  edits.reports[0].sections.flatMap(section=>section.rows).find(row=>row.links.length).links[0].proof=null
  const bad=release(batch(21),edits)
  const calls=[]
  await assert.rejects(read(network({...bad,calls}),first),error=>
    error.inconsistent && /Invalid daily issues/.test(error.message))
  assert.deepEqual(calls,['version','report'])
  assert(pinMatches(first.archive))
  assert(pinMatches((await read(network(after),first)).archive))
  assert.equal((await attempt(network(bad),{previous:before.data})).version.hash,bad.version.hash,
    'a corrupt report proofs directory does not invalidate the independently verified market slices')

  const future={...after.version,built:'2099-12-16T03:00:00Z'}
  const fakeClock=createReader({storage:()=>null,request:async key=>{
    assert.equal(key,'version')
    return Response.json(future,{headers:{Date:new Date(iso(21)).toUTCString()}})
  }})
  await assert.rejects(read(fakeClock,first),error=>error.inconsistent && /publication clock/.test(error.message))
  let active=true
  const from=network(after)
  // The inactive generation must not adopt a decoded archive.
  await assert.rejects(read(from,first,{active:()=>active,validate:()=>{
    active=false
    return first.archive
  }}),/Superseded/)
})

test('a proof-free legacy archive can load, but the Q30 proof schema cannot enter through a reports-only downgrade',async()=>{
  const payload={reports:seed.reports}
  const original=release(batch(20),payload)
  const piece=structuredClone(payload)
  piece.reports[0].sections.flatMap(section=>section.rows).find(row=>row.links.length).links[0].proof=null
  const forged=release(batch(21),piece)
  const oldMarker={...original.version}
  delete oldMarker.reportHash
  delete oldMarker.files
  const read=(net,prior)=>readPublishedReport({read:net,url:'report',versionUrl:'version',active:()=>true,
    previousRelease:prior?.release,validate:(doc,built)=>readReportArchive(doc,prior?.archive,{built})})
  const accepted=await read(network({...original,version:oldMarker}))
  const pin=issueRecord(accepted.archive.reports[0])
  assert.equal(accepted.archive.versioned,false)
  assert.equal(accepted.release,undefined)
  const calls=[]
  await assert.rejects(read(network({...forged,calls}),accepted),error=>
    error.inconsistent && !error.missingReceipt && /proofs require a verified versioned report archive/.test(error.message))
  assert.deepEqual(calls,['version','report'])
  assert.deepEqual(issueRecord(accepted.archive.reports[0]),pin)
  const restored=await read(network(original),accepted)
  assert.deepEqual(issueRecord(restored.archive.reports[0]),pin)
})

test('remount reads the latest failure instead of a superseded recovery notice, without replacing the trusted original',()=>{
  const state=createReportViewState(()=>seed.reports)
  assert.equal(state.view().loading,true)
  state.reject('本次尚无发布凭据')
  assert.equal(state.view().reports,seed.reports)
  assert.equal(state.failed,true)
  const a=recovered[0],received=iso(15),pin=issueRecord(a)
  const archive={reports:[a],received}
  state.accept(archive,'在线存档已恢复')
  assert.equal(state.view().notice,'在线存档已恢复')
  const throttled={retryAt:at+300000,text:'保留上次读取的存档'}
  state.reject(throttled)
  const remount=state.view()
  assert.equal(remount.notice,throttled)
  assert.equal(remount.received,received)
  assert.deepEqual(issueRecord(remount.reports[0]),pin)
  assert.equal(state.archive,archive)
  assert.equal(state.failed,true)
  state.accept(archive,'在线存档已恢复')
  assert.equal(state.failed,false)
  assert.equal(state.view().notice,'在线存档已恢复')
})

test('a late success on a concurrent endpoint cannot erase a 429 or reset the failing endpoint',async()=>{
  let time=at,fault=true
  const late=Promise.withResolvers()
  const read=createReader({clock:()=>time,storage:()=>null,request:url=>
    url==='slow'?late.promise : fault && url==='market'?limited():Response.json({ok:true})})
  const waiting=read('slow')
  await assert.rejects(read('market'),e=>e.retryAt===at+2*minute)
  late.resolve(Response.json({ok:true}))
  await waiting
  await assert.rejects(read('calendar'),/429/)
  time+=2*minute
  await read('version')
  await assert.rejects(read('market'),e=>e.retryAt===time+4*minute)
  time+=4*minute
  fault=false
  await read('market')
  fault=true
  await assert.rejects(read('market'),e=>e.retryAt===time+2*minute)
})

test('a later in-flight 429 updates both notices to the longest deadline before any new scheduled or manual read',async()=>{
  let now=at
  const first=Promise.withResolvers(),late=Promise.withResolvers(),shorter=Promise.withResolvers()
  const requests=[]
  const read=createReader({clock:()=>now,storage:()=>null,request:async key=>{
    requests.push(key)
    return ({market:first.promise,news:late.promise,calendar:shorter.promise})[key] || Response.json({ok:true})
  }})
  const market=read('market').catch(error=>error)
  const news=read('news').catch(error=>error)
  const calendar=read('calendar').catch(error=>error)
  first.resolve(limited('120'))
  const shown=(await market).retryAt
  const React={Fragment:Symbol(),createElement:(render,props,...children)=>({render,props,children}),
    useSyncExternalStore:(_listen,current)=>current()}
  const Notice=createRateNotice(React,read)
  const label=text=>Notice({notice:{retryAt:shown,text}})
  const homeLabel=label('保留原行情批次'),reportLabel=label('保留上次读取的日报')
  const paint=({children:[clock,text]})=>clock.render(clock.props)+text
  assert.match(paint(homeLabel),/10:13:53.*原行情批次/)
  assert.match(paint(reportLabel),/10:13:53.*上次读取的日报/)
  const home=[],report=[]
  const dropHome=read.subscribeRetry(()=>home.push(paint(homeLabel)))
  const dropReport=read.subscribeRetry(()=>report.push(paint(reportLabel)))
  now=at+1025
  late.resolve(limited('300'))
  const longest=(await news).retryAt
  assert.equal(longest,now+300000)
  now+=1000
  shorter.resolve(limited('121'))
  assert.equal((await calendar).retryAt,longest)
  now=shown
  await assert.rejects(attempt(read,{force:true}),e=>e.retryAt===longest)
  await assert.rejects(read('report'),e=>e.retryAt===longest)
  assert.deepEqual(requests,['market','news','calendar'])
  assert.deepEqual(home,[rateMessage({retryAt:longest})+'保留原行情批次'])
  assert.deepEqual(report,[rateMessage({retryAt:longest})+'保留上次读取的日报'])
  assert.match(rateMessage({retryAt:longest}),/10:16:55/)
  dropHome()
  dropReport()
  now=longest
  assert.deepEqual(await read('version'),{ok:true})
  assert.deepEqual(requests,['market','news','calendar','version'])
})

test('an open tab sees a later shared cutoff and does not advertise a shorter storage write',async()=>{
  const saved=storage(),leftEvents=new EventTarget()
  const slow=Promise.withResolvers()
  let now=at
  const left=createReader({clock:()=>now,storage:()=>saved,events:leftEvents,request:async()=>limited('120')})
  const right=createReader({clock:()=>now,storage:()=>saved,request:()=>slow.promise})
  const pending=right('news').catch(error=>error)
  await assert.rejects(left('market'),e=>e.retryAt===at+120000)
  const first=[...saved.data.values()][0],key=[...saved.data.keys()][0]
  const updates=[],unsubscribe=left.subscribeRetry(()=>updates.push(left.getRetryUntil()))
  function changed(newValue) {
    leftEvents.dispatchEvent(Object.assign(new Event('storage'),{key,newValue}))
  }
  now=at+10
  slow.resolve(limited('180'))
  const latest=(await pending).retryAt
  changed(saved.getItem(key))
  assert.equal(latest,now+180000)
  assert.deepEqual(updates,[latest])
  saved.setItem(key,first) // stale writer between storage event dispatches
  changed(first)
  assert.equal(saved.getItem(key),String(latest))
  assert.deepEqual(updates,[latest])
  assert.match(rateMessage({retryAt:left.getRetryUntil()}),/10:14:54/)
  unsubscribe()
})

test('stable marker skips work, but changed release, mismatched tags, partial slices and rollbacks never commit',async()=>{
  const previous=batch(0)
  const calls=[]
  const same=await attempt(k=>{calls.push(k);return previous[k]},{previous})
  assert.equal(same,previous)
  assert.deepEqual(calls,['version'])
  const next=batch(1)
  assert.deepEqual(await attempt(k=>next[k]),next)
  assert.deepEqual(await attempt(k=>next[k],{pages:false}),{...next,version:null})
  for (const patch of [
    data=>data.market.asOf=iso(-1),data=>data.news.checked='',
    data=>data.calendar.checked=iso(-1),data=>data.calendar.items=[],data=>delete data.market.series.btc,
    data=>data.version.marketAt=iso(2),data=>data.version.newsAt=iso(2),
    data=>data.version.built=iso(-2),data=>data.version.hash='not a hash',data=>data.version.built='invalid',
    data=>data.news.checked='2026-12-16T02:21:00'
  ]) {
    const data=batch(1)
    patch(data)
    await assert.rejects(attempt(k=>data[k],{previous}))
    assert.deepEqual(previous,batch(0))
  }
  let versions=0
  await assert.rejects(attempt(k=>k==='version'?meta(++versions):next[k]),/Mixed releases/)
  assert.equal(versions,2)
  const old=snapshotMessage({retryAt:at+2*minute},{...previous,online:true})
  assert.match(old,/429.*10:13:53.*上次联网快照.*10:11:53/)
  assert.match(snapshotMessage({},previous),/内嵌快照/)
})

test('late version and data responses cannot start downstream requests after a timeout or interruption',async()=>{
  let active=true
  const payload=batch(1)
  const calls=[]
  await assert.rejects(attempt(async key=>{
    calls.push(key)
    active=false
    return payload[key]
  },{active:()=>active}),/Superseded/)
  assert.deepEqual(calls,['version'])
  const controller=new AbortController()
  calls.length=0
  await assert.rejects(attempt(async key=>{
    calls.push(key)
    if (key==='calendar') controller.abort()
    return payload[key]
  },{signal:controller.signal}),/Superseded/)
  assert.deepEqual(calls,['version','market','news','calendar'])
})

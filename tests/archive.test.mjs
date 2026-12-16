import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {appendIssue} from '../lib/restoreReports.js'
import {validReport,revisionHours,revisionLimit,dailyEditions} from '../lib/reportArchive.js'
import {archiveFailure,decodeReportRelease,readReportArchive,readReportPublication,reportLinks,reportRelease,selectArchive,issueRecord} from '../ui/evidence.js'
import legacy from './fixtures/legacy-headlines-20261214.json' with {type:'json'}
import {reportText} from '../ui/reportText.js'
import {reportMarkdown} from '../ui/reportMarkdown.js'
import seed from '../public/store/report.json' with {type:'json'}
import recovered from '../content/recovered-reports.json' with {type:'json'}

const [a,b]=recovered
const hashes=['23838133cbf2e463ecfbfd7c5909d30e5f6c6f26478a1e3b33c8eafd00c964b9',
  'cbcb02de1aeaa7e9e067c38f7d6621b44532bad1dcf3c41f02e54dcad23db218']
const query=pin=>new URLSearchParams(pin).toString()
const versionAt=(minutes,source=b)=>{
  const t=Date.parse(source.created)+minutes*60000
  return {...source,created:new Date(t).toISOString(),day:new Date(t+8*3600000).toISOString().slice(0,10)}
}
const newest=versionAt(15)
const known=appendIssue(appendIssue(appendIssue(seed,a),b),newest)
const atBuild=(data,previous,built='2026-12-19T09:00:00Z')=>readReportArchive(data,previous,{built})

test('atomic directory: bad 200 bodies cannot remove or substitute a previously verified fixed issue',()=>{
  const previous=atBuild(known)
  const original=JSON.stringify(previous)
  const legacy={reports:known.reports}
  const next=appendIssue(known,versionAt(20))
  const future=versionAt(60)
  const failures=[
    [{...known,reports:[{...newest,sections:[]},...seed.reports]},/Invalid daily issues/],
    [{...known,reports:[...seed.reports]},/Missing or outdated daily head/],
    [{...known,reports:[{...newest,day:'2026-12-17'},...seed.reports]},/Invalid daily issues/],
    [{...known,revisions:[Object.fromEntries(Object.entries(a).reverse())]},/Duplicate edition/],
    [{...known,recovered:[b,{...a,lead:'不是恢复原稿'}]},/Unknown restored issue/],
    [{...known,revisions:[future]},/Missing or outdated daily head/],
    [{...known,recovered:[b]},/Missing protected original/],
    [{reports:known.reports,recovered:known.recovered},/Incomplete versioned directory/],
    [{...known,retained:false},/Invalid retained flag/],
    [{...known,reports:[newest,...known.reports]},/Duplicate daily head/],
    [{...next,reports:[next.reports[0]]},/Missing or older daily head/],
    [{...next,revisions:[]},/Missing retained edition/],
    [legacy,/Refusing a legacy downgrade/]
  ]
  // The same legacy bytes work on first read. A legacy message cannot replace
  // a versioned manifest already in this tab, even with a syntactically valid head.
  assert.deepEqual(readReportArchive({reports:[null,...seed.reports]}).reports,seed.reports)
  assert.equal(readReportArchive(legacy).versioned,false)
  assert.throws(()=>atBuild(failures[0][0]),/Invalid daily issues/)
  assert.throws(()=>atBuild(failures[1][0]),/Missing or outdated daily head/)
  for (const [directory,error] of failures) {
    assert.throws(()=>atBuild(directory,previous),error)
    assert.equal(JSON.stringify(previous),original)
  }
  const accepted=atBuild(next,previous)
  const pool=[...accepted.revisions,...accepted.recovered]
  for (const r of [a,b]) {
    const {issue,quotes}=reportLinks(r)
    assert.equal(selectArchive(accepted.reports,r.day,query(issue),pool).report,r)
    assert.equal(quotes.size,8)
  }
})

test('directory upgrades retain legitimate same-time editions, ordinary age-out and a full cap roll',()=>{
  const first=atBuild(known)
  const corrected={...newest,lead:'同一签发时刻的另一份正文'}
  const next=appendIssue(known,corrected)
  const accepted=atBuild(next,first)
  assert.equal(accepted.reports[0],corrected)
  assert.equal(accepted.revisions[0],newest)
  assert.notEqual(issueRecord(corrected).hash,issueRecord(newest).hash)
  const later=appendIssue(next,versionAt(60*revisionHours+30))
  const aged=atBuild(later,accepted)
  assert.deepEqual(aged.revisions,[])
  assert.deepEqual(aged.recovered,[b,a])
  const many=Array.from({length:revisionLimit},(_,i)=>versionAt(i+1))
  const full=appendIssue({reports:[versionAt(revisionLimit+1),...seed.reports],revisions:many},versionAt(revisionLimit+2))
  const rolled=appendIssue(full,versionAt(revisionLimit+3))
  assert.equal(atBuild(rolled,atBuild(full)).revisions.length,revisionLimit)
  assert.deepEqual(rolled.recovered,[b,a])
})

test('release metadata binds exact UTF-8 bytes, not the equivalent parsed JSON or the device clock',async()=>{
  const sha=raw=>createHash('sha256').update(raw).digest('hex')
  const body={...known,reports:[{...newest,lead:'A简体☃𠮷🧪e\u0301\n'},...seed.reports]}
  const bytes=Buffer.from('\uFEFF'+JSON.stringify(body,null,2)+'\n')
  const built='2026-12-16T09:00:00Z',server='Wed, 16 Dec 2026 09:00:01 GMT'
  const marker={built,hash:'a'.repeat(64),reportHash:sha(bytes)}
  const release=reportRelease(marker,server)
  for (const crypto of [null,globalThis.crypto?.subtle,{digest(){throw new Error('disabled')}}]) {
    const decoded=await decodeReportRelease(bytes,release,crypto)
    assert.deepEqual(decoded,{data:body,built})
    assert.deepEqual(readReportArchive(decoded.data,null,{built}).reports,body.reports)
    await assert.rejects(decodeReportRelease(bytes.subarray(3),release,crypto),/checksum mismatch/)
    await assert.rejects(decodeReportRelease(Buffer.concat([bytes,Buffer.from(' ')]),release,crypto),/checksum mismatch/)
    for (const bad of [[0xc0,0xaf],[0xed,0xa0,0x80],[0xf0,0x9f,0xa7],[0xf4,0x90,0x80,0x80]])
      await assert.rejects(decodeReportRelease(Uint8Array.from(bad),release,crypto),/UTF-8/)
  }
  assert.throws(()=>reportRelease({...marker,built:'2099-12-16T03:00:00Z'},server),/publication clock/)
  assert.throws(()=>reportRelease({...marker,reportHash:''},server),/checksum/)
  assert.throws(()=>reportRelease(null,server),/marker/)
  assert.equal(reportRelease({built,hash:marker.hash},server),undefined)
  assert.throws(()=>readReportArchive(known),/Unverified report publication/)
  const future={...newest,day:'2099-12-16',created:'2099-12-16T03:00:00Z'}
  const corrupt=Buffer.from(JSON.stringify({...known,reports:[future,...known.reports]}))
  const decoded=await decodeReportRelease(corrupt,reportRelease({...marker,reportHash:sha(corrupt)},server),null)
  assert.throws(()=>readReportArchive(decoded.data,null,{built:decoded.built}),/later than the published build/)
})

test('raw verified archives recover after a disproved tentative build and future day without dropping genuine history',async()=>{
  const newer=appendIssue(known,versionAt(20))
  const future={...versionAt(20),day:'2040-12-16',created:'2040-12-16T02:41:53.307Z'}
  const toxic=appendIssue(known,future)
  const near='2026-12-16T02:44:00.000Z', ahead='2026-12-16T02:47:00.000Z'
  const far='2040-12-16T02:45:00.000Z', server='Wed, 16 Dec 2026 02:48:00 GMT'
  const record={hash:'d'.repeat(64),reportHash:'e'.repeat(64)}
  assert(reportRelease({...record,built:'2026-12-16T02:50:00.000Z'},server))
  assert.throws(()=>reportRelease({...record,built:'2026-12-16T02:50:00.001Z'},server),/publication clock/)
  const take=async (doc,built,date,prior,confirmed)=>{
    const bytes=Buffer.from(JSON.stringify(doc))
    const hash=createHash('sha256').update(bytes).digest('hex')
    const release=reportRelease({hash,built,reportHash:hash},date)
    const decoded=await decodeReportRelease(bytes,release,null)
    return readReportPublication(decoded.data,prior?.archive,confirmed?.archive,prior?.clock,{built:decoded.built,serverDate:date})
  }
  for (const date of [undefined,'not an HTTP date']) {
    const original=await take(known,near,server)
    for (const payload of [known,toxic]) {
      const provisional=await take(payload,far,date,original,original)
      assert.equal(provisional.attested,false)
      const frozen=JSON.stringify(provisional.archive)
      const verified=await take(newer,ahead,server,provisional,original)
      assert.equal(verified.attested,true)
      assert.equal(verified.archive.reports[0].created,newer.reports[0].created)
      assert.equal(JSON.stringify(provisional.archive),frozen)
      for (const issue of [a,b]) {
        const pin=issueRecord(issue)
        const result=selectArchive(verified.archive.reports,issue.day,query(pin),
          [...verified.archive.revisions,...verified.archive.recovered])
        assert.deepEqual(result.report,issue)
      }
      await assert.rejects(take({...newer,reports:[newer.reports[0],{...seed.reports[0],lead:'不可改已关闭日'}]},
        ahead,server,provisional,original),/Changed closed daily head/)
    }

    // Even with no previous Date at all, a disproved high watermark cannot
    // poison a real origin read. A plausible earlier tentative witness remains.
    const cold=await take(toxic,far,date)
    assert.deepEqual((await take(newer,ahead,server,cold)).archive.reports,newer.reports)
    const coldA=await take(known,near)
    const realC=await take(known,'2026-12-16T02:49:00.000Z',date,coldA)
    for (const nextDate of [undefined,server]) await assert.rejects(take(newer,ahead,nextDate,realC),/Older report publication/)
    const inflated=await take(known,far,date,realC)
    await assert.rejects(take(newer,ahead,server,inflated),/Older report publication/)
    assert.deepEqual((await take(newer,'2026-12-16T02:50:00.000Z',server,inflated)).archive.reports,newer.reports)
  }
})

const at=clock=>'2026-12-16T'+clock+'Z'
const date=value=>new Date(value).toUTCString()
const rawDirectory=(document,built,serverDate)=>{
  const raw=Buffer.from(JSON.stringify(document)),hash=createHash('sha256').update(raw).digest('hex')
  return {raw,marker:{built,hash,reportHash:hash},serverDate}
}
async function actualRead(document,built,serverDate,previous,confirmed) {
  const {raw,marker}=rawDirectory(document,built,serverDate)
  const release=reportRelease(marker,serverDate)
  const decoded=await decodeReportRelease(raw,release)
  return readReportPublication(decoded.data,previous?.archive,confirmed?.archive,previous?.clock,
    {built:decoded.built,serverDate})
}

test('every plausible no-Date build witness survives an arbitrarily longer sequence of disproved later builds',async()=>{
  const base=appendIssue(appendIssue(seed,a),b)
  const low=at('03:01:00.000'), middle=at('03:02:00.000'), real=at('03:03:00.000')
  for (const initial of [undefined,date(low)]) {
    const first=await actualRead(base,low,initial)
    const knownGood=initial?first:undefined
    let current=await actualRead(base,real,undefined,first,knownGood)
    for (let i=0;i<64;i++) {
      const fake=new Date(Date.UTC(2040,11,16,3,i)).toISOString()
      current=await actualRead(base,fake,i%2?'malformed':undefined,current,knownGood)
      if ([0,14,15,16,31,63].includes(i)) {
        await assert.rejects(actualRead(base,middle,date(middle),current,knownGood),/Older report publication/)
      }
    }
    const fixed=await actualRead(base,real,date(real),current,knownGood)
    assert(fixed.attested)
    assert.equal(fixed.clock.tentative,undefined)
    assert.equal(fixed.clock.confirmed,Date.parse(real))
  }
})

test('temporary age-out cannot erase a plausible issue: read-only shell warns, real recovery saves pin, actual expiry/cap remain allowed',async()=>{
  const orig=appendIssue(appendIssue(seed,a),b)
  const c1={...b,created:at('03:04:00.000'),theme:'已读 C1 普通版'}
  const c2={...c1,created:at('03:05:00.000'),theme:'后续 C2 普通版'}
  const normal=appendIssue(appendIssue(orig,c1),c2)
  const future=appendIssue(normal,{...c2,day:'2040-12-16',created:'2040-12-16T03:01:00.000Z'})
  const pin=issueRecord(c1), before=at('03:01:00.000'), next=at('03:13:00.000')
  const provisional=await actualRead(normal,at('03:06:00.000'),undefined)
  const suspicious=await actualRead(future,'2040-12-16T03:02:00.000Z','unusable',provisional)
  const missing={...normal,revisions:normal.revisions.filter(issue=>issueRecord(issue).hash!==pin.hash)}
  const pinned=(doc,issue)=>selectArchive(doc.reports,issue.day,query(issueRecord(issue)),[...doc.revisions,...doc.recovered]).report
  assert(!pinned(suspicious.archive,c1))
  await assert.rejects(actualRead(missing,next,date(next),suspicious),/Missing retained edition/)
  const restored=await actualRead(normal,next,date(next),suspicious)
  assert.deepEqual(pinned(restored.archive,c1),c1)
  for (const original of [a,b]) assert.deepEqual(pinned(restored.archive,original),original)
  assert.equal(restored.clock.omissions,undefined)

  // A real cross-day release at exactly 48 hours still owes the issue;
  // one millisecond past that time it may legally remove it.
  for (const tail of ['000','001']) {
    const created='2026-12-18T03:04:00.'+tail+'Z'
    const release={...c2,day:'2026-12-18',created}
    const complete=appendIssue(normal,release)
    const rolled={...complete,revisions:complete.revisions.filter(issue=>issueRecord(issue).hash!==pin.hash)}
    const validated=actualRead(rolled,created,date(created),suspicious)
    if (tail==='000') await assert.rejects(validated,/Missing retained edition/)
    else assert(!(pinned((await validated).archive,c1)))
  }
  const overflow=Array.from({length:revisionLimit+1},(_,i)=>({...c2,
    created:new Date(Date.parse(c2.created)+(i+1)*1000).toISOString()}))
  const capHead=overflow.pop()
  const capped={...normal,reports:[capHead,...normal.reports.slice(1)],revisions:overflow.reverse()}
  const full=await actualRead(capped,capHead.created,date(capHead.created),suspicious)
  assert.equal(full.archive.revisions.length,revisionLimit)
  assert(!pinned(full.archive,c1))

  // Render the shipped Report component and run its real polling hook in an
  // isolated in-memory shell. No outside requests or browser are needed to
  // verify the user-visible failure/provisional copy and export affordance.
  const html=readFileSync('public/index.html','utf8')
  const source=html.split('/* TIDAL_UI_START */')[1].split('/* TIDAL_UI_END */')[0]
  let interval, mount, state, initialized=false, packet, ready
  const params=query(pin)
  const ui=runInNewContext(source+';TidalUI',{
    Date,URL,URLSearchParams,TextEncoder,TextDecoder,AbortController,
    location:{protocol:'https:',hash:'#report/'+c1.day+'?'+params},history:{state:null},
    fetch:async(resource,options)=>{
      assert.equal(options.redirect,'error')
      assert.equal(options.cache,'no-store')
      assert(options.signal instanceof AbortSignal)
      const headers=packet.serverDate?{Date:packet.serverDate}:{}
      return resource==='version'?Response.json(packet.marker,{headers}):new Response(packet.raw)
    },
    setTimeout:(_fn,millis)=>{assert.equal(millis,12000);return 1},clearTimeout(){},
    setInterval:(fn,millis)=>{assert.equal(millis,300000);interval=fn;return 1},clearInterval(){}
  })
  const React={
    createElement:(type,props,...children)=>({type,props,children}),
    useState:init=>{
      if (!initialized) {state=init();initialized=true}
      return [state,value=>{state=value;ready?.resolve()}]
    },
    useEffect:cb=>{mount ||= cb},useLayoutEffect(){},useRef:value=>({current:value}),useMemo:cb=>cb()
  }
  const views=ui.createViews({React,pages:{},events:[],replay:{},embeddedReports:seed.reports,reportUrl:'report',reportVersionUrl:'version'})
  const text=tree=>tree==null || tree===false?'':Array.isArray(tree)?tree.map(text).join(''):
    typeof tree==='object'?(tree.props?.title||'')+text(tree.children):String(tree)
  const render=()=>text(views.Report({selection:{days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0},
    query:params,focus:c1.day,now:Date.parse(next),go(){}}))
  render()
  packet=rawDirectory(orig,before,date(before))
  ready=Promise.withResolvers()
  const clean=mount()
  await ready.promise
  try {
    packet=rawDirectory(normal,at('03:06:00.000'),undefined)
    await interval()
    assert.match(render(),/导出 Markdown/)
    assert.match(render(),/发布时间尚无服务器时间佐证/)
    packet=rawDirectory(future,'2040-12-16T03:02:00.000Z','unusable')
    await interval()
    assert.match(render(),/这条日报存档不可用.*暂定目录未收录.*尚不能确认已超出保留范围/)
    assert.doesNotMatch(render(),/导出 Markdown/)
    packet=rawDirectory(missing,next,date(next))
    await interval()
    assert.match(render(),/在线存档校验失败，保留上次读取/)
    assert.doesNotMatch(render(),/导出 Markdown/)
    packet=rawDirectory(normal,next,date(next))
    await interval()
    assert.match(render(),/导出 Markdown/)
    assert.doesNotMatch(render(),/尚无服务器时间佐证|校验失败/)
  } finally {clean()}
})

test('legacy upgrade retains the actual qualified open-day pin, not invalid or ambiguous older fragments',async()=>{
  const c1={...b,created:at('03:04:00.000'),theme:'原旧刊日头'}
  const c2={...c1,created:at('03:05:00.000'),theme:'升级后同日版本'}
  const issue=issueRecord(c1), old=seed.reports[0], actual=at('03:13:00.000')
  const legitimate={reports:[c1,old]}
  const complete=appendIssue(legitimate,c2)
  const missed={...complete,revisions:complete.revisions.filter(r=>issueRecord(r).hash!==issue.hash)}
  const artificial={...c2,day:'2040-12-16',created:'2040-12-16T03:01:00.000Z'}
  const provisional=appendIssue(complete,artificial)
  const fake='2040-12-16T03:02:00.000Z'
  const unknown=async reports=>{
    const bytes=rawDirectory(reports).raw
    const decoded=await decodeReportRelease(bytes,reportRelease({hash:'a'.repeat(64)},undefined))
    return readReportPublication(decoded.data)
  }
  const correctlyPinned=version=>selectArchive(version.archive.reports,c1.day,query(issue),
    [...version.archive.revisions,...version.archive.recovered]).report
  const fragment={...c1,day:'2026-12-18',created:'2026-12-18T03:05:00Z',metrics:[]}
  const impossible={...c1,day:'2099-12-16',created:'2099-12-16T03:04:00.000Z'}
  const sameDayWrong={...c1,day:'2026-12-17'}
  for (const decoration of [[],[fragment],[impossible,sameDayWrong]]) for (const badDate of [undefined,'not canonical']) {
    const legacy=await unknown({reports:[old,...decoration,c1]})
    assert.equal(legacy.archive.versioned,false)
    assert.deepEqual(correctlyPinned(legacy),c1)
    await assert.rejects(actualRead(missed,actual,date(actual),legacy),/Missing retained edition/)
    const contaminated=await actualRead(provisional,fake,badDate,legacy)
    assert.equal(contaminated.attested,false)
    assert(!correctlyPinned(contaminated))
    assert(contaminated.clock.omissions.omitted.some(r=>r.hash===issue.hash))
    await assert.rejects(actualRead(missed,actual,date(actual),contaminated),/Missing retained edition/)
    const restored=await actualRead(complete,actual,date(actual),contaminated)
    assert.deepEqual(correctlyPinned(restored),c1)
    assert.deepEqual(issueRecord(correctlyPinned(restored)),issue)
    await assert.rejects(actualRead(legitimate,actual,date(actual),restored),/Refusing a legacy downgrade/)
  }
  // No pin obligation for a duplicate day (even equivalent-time versions
  // with distinguishable bodies), an incomplete row or a date after its
  // own prior verified publication.
  const badInputs=[
    await unknown({reports:[old,c1,{...c1,theme:'同刻异文'}]}),
    await unknown({reports:[old,{...c1,metrics:[]}]}),
    await actualRead(legitimate,at('03:03:00.000'),date(at('03:03:00.000')))
  ]
  for (const oldRead of badInputs) {
    const contaminated=await actualRead(provisional,fake,undefined,oldRead)
    assert(!contaminated.clock.omissions?.omitted.some(r=>r.hash===issue.hash))
    assert((await actualRead(missed,actual,date(actual),contaminated)).attested)
  }
})

test('only a complete unique legacy head is protected on upgrade; the prior Beijing day governs finality',()=>{
  const old=seed.reports[0]
  const open='2026-12-16T15:59:59.999Z',midnight='2026-12-16T16:00:00.000Z'
  const decaf={...newest,created:open}
  const before=appendIssue(known,decaf)
  const legacy=readReportArchive({reports:[old]})
  assert.throws(()=>atBuild({...before,reports:[decaf]},legacy),/Missing or older daily head/)
  assert.deepEqual(atBuild(before,legacy).reports,before.reports)
  const future={...old,day:'2099-12-16',created:'2099-12-16T03:00:00Z'}
  const partial=readReportArchive({reports:[old,{...old,lead:'duplicate date'},future]})
  assert.deepEqual(atBuild({...before,reports:[decaf]},partial).reports,[decaf])
  const close={...decaf,lead:'同一毫秒的实际日终稿'}
  const following={...decaf,day:'2026-12-17',created:midnight}
  const advanced=appendIssue(appendIssue(before,close),following)
  const checked=atBuild(advanced,atBuild(before))
  assert.equal(checked.reports[1],close)
  assert(checked.revisions.includes(decaf))
  const rewrite={...old,lead:'试图改写超过 48 小时的日终稿'}
  assert.throws(()=>atBuild({...advanced,reports:[following,close,rewrite]},checked),/Changed closed daily head/)
  assert.throws(()=>atBuild(advanced,checked,'2026-12-18T09:00:00Z'),/Older report publication/)
})

test('published 10:11/10:26 originals: both exact report links and all 16 frozen readings survive refresh',()=>{
  assert.equal(known.reports.length,2)
  assert.equal(known.reports[0],newest)
  assert.deepEqual(known.recovered,[b,a])
  assert.equal(selectArchive(known.reports,a.day,'',known.recovered).report,newest)
  assert.deepEqual(dailyEditions(newest,known.recovered),[newest,b,a])
  for (const [i,r] of recovered.entries()) {
    const {issue,quotes}=reportLinks(r)
    assert.deepEqual(issue,{issued:r.created,hash:hashes[i]})
    assert.equal(selectArchive(known.reports,r.day,query(issue),known.recovered).report,r)
    assert.equal(quotes.size,8)
    for (const metric of r.metrics) {
      const pin=quotes.get(metric.key)
      const expected=createHash('sha256').update(JSON.stringify(['tidal-v1','metric',[hashes[i],metric.key]])).digest('hex')
      assert.equal(pin.hash,expected)
      assert.deepEqual(selectArchive(known.reports,r.day,query(pin),known.recovered),{report:r,metric})
      for (const bad of [{issued:newest.created},{metric:'etf'},{observed:'2001-01-01'},{hash:issue.hash}])
        assert.deepEqual(selectArchive(known.reports,r.day,query({...pin,...bad}),known.recovered),{})
    }
  }
})

test('same millisecond is not identity: allow distinct hashes, reject duplicates, missing digest and ambiguous or wrong day pins',()=>{
  const corrected={...newest,lead:'同一时刻的另一份正文'}
  const amended=appendIssue(known,corrected)
  const all=[...amended.revisions,...amended.recovered]
  const select=(pin,pool=all,day=corrected.day)=>selectArchive(amended.reports,day,pin,pool)
  const request=query(issueRecord(newest))
  assert.notEqual(issueRecord(corrected).hash,issueRecord(newest).hash)
  assert.equal(select(request).report,newest)
  assert.equal(select(query(issueRecord(corrected))).report,corrected)
  assert.equal(select(query(reportLinks(newest).quotes.get('btc'))).report,newest)
  assert.deepEqual(select(request,[...all,newest]),{})
  assert.deepEqual(select(request,all,'2026-12-13'),{})
  assert.deepEqual(select(request,all,''),{})
  for (const bad of [request+'&issued='+newest.created,request+'&Hash=bad',request+'&hash=',request+'&metric=btc',
    query({issued:newest.created}),query({...issueRecord(newest),issued:a.created})]) assert.deepEqual(select(bad),{})
  assert.deepEqual(appendIssue(amended,corrected),amended)
  assert.deepEqual(appendIssue(amended,newest).revisions,[corrected])
  const reason=(pin,revs=[])=>archiveFailure(amended.reports,corrected.day,pin,revs)
  assert.match(reason(query({issued:b.created})),/不完整/)
  assert.match(reason(query(issueRecord(a))),/未保留/)
  assert.match(reason(query(issueRecord(seed.reports[0]))),/日期不符/)
  assert.match(reason(request),/唯一匹配/)
})

test('daily index retained and sorted, superseded revisions capped by age and count, restored originals outside cap',()=>{
  const old=structuredClone(seed)
  const day17=versionAt(24*60)
  const issued=appendIssue(known,day17)
  assert.deepEqual(issued.reports,[day17,newest,...seed.reports])
  const next=appendIssue(issued,versionAt(24*60+1))
  assert.deepEqual(next.revisions,[day17])
  const expired=appendIssue(next,versionAt(24*60+revisionHours*60+1))
  assert.deepEqual(expired.revisions,[])
  assert.deepEqual(expired.recovered,[b,a])
  assert.equal(expired.reports.length,4)
  assert.deepEqual(seed,old)
  const many=Array.from({length:revisionLimit},(_,i)=>versionAt(i+1))
  const before={reports:[versionAt(revisionLimit+1),...seed.reports],revisions:many}
  const after=appendIssue(before,versionAt(revisionLimit+2))
  assert.equal(after.revisions.length,revisionLimit)
  assert.deepEqual(after.revisions,[before.reports[0],...many.slice(1).reverse()])
  assert.deepEqual(after.recovered,[b,a])
  assert.deepEqual(appendIssue({reports:[...after.reports].reverse(),revisions:[...after.revisions].reverse()}),after)
  assert.deepEqual(appendIssue(seed).recovered,[])
  assert.deepEqual(appendIssue(seed,a).recovered,[])
})

test('recovery never accepts additional fields, unsafe links, contradictory dates or duplicate entries',()=>{
  for (const patch of [
    r=>r.day='2026-12-15',r=>r.created='2026-02-31T00:00:00Z',r=>r.newsAsOf='',
    r=>r.metrics[0].url='file:///not-a-source',r=>r.sections[0].rows[0].links[0].url='javascript:alert(1)',
    r=>r.sections[0].rows[0].links[0].proof={unapproved:true},r=>r.chart[3][1]=null,
    r=>r.extra='unapproved',r=>delete r.sections[0].rows[0].body,r=>r.sections.reverse().pop()
  ]) {
    const report=structuredClone(a)
    patch(report)
    assert.equal(validReport(report),false)
    assert.throws(()=>appendIssue({reports:[report]},newest))
  }
  for (const manifest of [
    {...known,reports:[a,b]}, {...known,revisions:[newest]}, {...known,revisions:[versionAt(65)]},
    {...known,revisions:[seed.reports[0]],reports:[newest]}, {...known,recovered:[newest]},
    {...known,other:'unsupported'}, {...known,recovered:[a,a]}
  ]) assert.throws(()=>appendIssue(manifest))
  assert.throws(()=>appendIssue(known,a),/newer/)
})

test('exports preserve the issue-specific dates, fingerprints, fields, and links without pulling live values',()=>{
  const base='https://disketr.github.io/tidal-macro/'
  const selection={days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0}
  const files=new Set()
  for (const [i,r] of recovered.entries()) {
    const {filename,text}=reportMarkdown(r,selection,base)
    files.add(filename)
    assert(filename.includes(hashes[i].slice(0,12)))
    assert.equal((text.match(/^## /gm)||[]).length,7)
    assert(text.includes(base+'#report/'+r.day+'?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd&issued='+encodeURIComponent(r.created)+'&hash='+hashes[i]))
    for (const expected of [r.theme,r.lead,r.asOf,r.newsAsOf,r.created,'来源页可能已更新']) assert(text.includes(expected))
    for (const m of r.metrics) for (const expected of [m.value,m.date,m.asOf,m.url,m.move,m.source,reportLinks(r).quotes.get(m.key).hash])
      assert(text.includes(expected),expected)
    assert(!text.includes(hashes[1-i]))
  }
  assert.equal(files.size,2)
})

test('original editorial export keeps Windows-safe filenames, markup escapes and multilingual source text',()=>{
  const issue=structuredClone(seed.reports[0])
  const selection={days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0}
  issue.sections[1].rows[0].title='旧标题 [注释] <提醒> C:\\研究\\EUR_€\r\n跨行'
  const {filename,text}=reportMarkdown(issue,selection,'https://disketr.github.io/tidal-macro/')
  assert.doesNotMatch(filename,/[<>:"/\\|?*\u0000-\u001f]/)
  assert(!text.includes('\r'))
  assert(text.includes('旧标题 \\[注释\\] \\<提醒\\> C:\\\\研究\\\\EUR\\_€  跨行'))
  assert.equal(new TextDecoder('utf-8',{fatal:true}).decode(new TextEncoder().encode(text)),text)
  for (const row of issue.sections.flatMap(s=>s.rows)) for (const l of row.links)
    assert(text.includes(l.url),l.url)
  assert(text.includes(issue.mode))
  assert(text.includes(issue.lead))
})

test('Dec 14 BitMart court liquidation: retain original pins, show errata, old inference only in a marked appendix',()=>{
  // Five real legacy rows in a test envelope. Never publish this fixture.
  const issue=structuredClone(a)
  issue.sections[1].rows=structuredClone(legacy)
  const pins=reportLinks(issue)
  const {report,corrections}=reportText(issue)
  assert.equal(corrections.length,5)
  const first=report.sections[1].rows[0]
  assert.match(first.body,/公司清盘/)
  assert.doesNotMatch(first.body,/4\/5|持仓|合约强平/)
  assert.equal(first.check,'')
  assert.deepEqual(first.links,legacy[0].links)
  const {text}=reportMarkdown(issue,{days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0},
    'https://disketr.github.io/tidal-macro/')
  const [main,appendix]=text.split('### 附录：勘误前原文')
  assert(main.includes('正文口径：勘误版') && main.includes(pins.issue.hash))
  const news=main.split('## 02')[1].split('## 03')[0]
  assert.match(news,/公司清盘/)
  assert.doesNotMatch(news,/推演 ·|旧仓被迫退出/)
  assert(appendix.includes('已被勘误'))
  for (const row of legacy) {
    assert(appendix.includes(row.title) && appendix.includes(row.body) && appendix.includes(row.check))
    assert(news.includes(row.links[0].url) && appendix.includes(row.links[0].url))
  }
  assert.deepEqual(issue.sections[1].rows,legacy)
  assert.deepEqual(reportLinks(issue),pins)
})

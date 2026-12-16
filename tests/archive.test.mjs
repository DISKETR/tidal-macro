import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {appendIssue} from '../lib/restoreReports.js'
import {validReport,revisionHours,revisionLimit,dailyEditions} from '../lib/reportArchive.js'
import {archiveFailure,decodeReportRelease,readReportArchive,reportLinks,reportRelease,selectArchive,issueRecord} from '../ui/evidence.js'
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

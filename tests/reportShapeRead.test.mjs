import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import test from 'node:test'
import {readableReportShape} from '../lib/reportShape.js'
import {issueRecord,reportLinks,selectArchive} from '../ui/evidence.js'
import {createReportViewState,readPublishedReport} from '../ui/refresh.js'

const fixture=JSON.parse(readFileSync(resolve(process.env.TIDAL_NAV_STORE || 'public/store','report.json')))
// The shipped cold fallback has one real edition. Add a controlled next
// issue while leaving its original dates/values as the historical control.
if (fixture.reports.length===1) {
  const first=fixture.reports[0]
  const tomorrow=86400_000
  fixture.reports.unshift({...structuredClone(first),day:new Date(Date.parse(first.day)+tomorrow).toISOString().slice(0,10),
    created:new Date(Date.parse(first.created)+tomorrow).toISOString()})
}
const received=['version','report','market','news','calendar','version']
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const json=value=>Buffer.from(JSON.stringify(value))
const now=Date.parse(fixture.reports[0].created)+3600_000
const iso=ms=>new Date(ms).toISOString()
const shapeFailure=e=>e?.inconsistent===true && e.message==='Unreadable daily reports'

function supply(archive,lane='strong',{offset=0}={}) {
  const held=iso(now+offset)
  const build=iso(now+offset+5000)
  const source=iso(now+offset+1)
  const raw={market:json({asOf:source,series:{btc:{points:[['2026-12-01',100]]}}}),
    news:json({checked:held,items:[{}]}),calendar:json({checked:held,items:[{}]}),report:json(archive)}
  const marker={hash:sha(Buffer.concat(Object.values(raw))),built:build}
  if (lane==='carry' || lane==='strong') marker.files=Object.fromEntries(['market','news','calendar'].map(k=>[k,sha(raw[k])]))
  if (lane==='carry' || lane==='strong' || lane==='hash-only') marker.reportHash=sha(raw.report)
  if (lane==='carry') Object.assign(marker,{marketAt:source,newsAt:held,freshAt:held,reportCarry:{
    kind:'cutoff',heldAt:held,priorBuilt:iso(now+offset-1000),reportHash:marker.reportHash,blocked:'market',
  }})
  const calls=[]
  const read={bytesDigest:sha,async consume(url,signal,decode){
    const key=url.split('/').at(-1).slice(0,-5)
    calls.push(key)
    const bytes=key==='version'?json(marker):raw[key]
    return decode(new Response(bytes,{headers:{Date:new Date(now+offset+6000).toUTCString()}}))
  }}
  return {read,raw,marker,calls,load:options=>readPublishedReport({read,url:'./store/report.json',
    versionUrl:lane==='unmarked'?'':'./store/version.json',active:()=>true,...options})}
}

const object={label:'【本地形状验证】'}
const noncoercible={toString:null,valueOf:null}
const badField=(title,ref,key,values=[object,noncoercible])=>values.map((value,index)=>
  [title+(index?' / 无隐式类型转换':' / 错误类型'),r=>{ref(r)[key]=value}])
const priorBad=[
  ...badField('report.mode',r=>r,'mode'),...badField('report.note',r=>r,'note'),
  ...badField('section.hint',r=>r.sections[3],'hint'),...badField('row.kind',r=>r.sections[3].rows[0],'kind'),
  ...badField('metric.source',r=>r.metrics[0],'source'),...badField('metric.frequency',r=>r.metrics[0],'frequency'),
  ...badField('metric.delay',r=>r.metrics[0],'delay'),...badField('metric.date',r=>r.metrics[0],'date'),
  ['metric.key / singleton array',r=>{r.metrics[0].key=[r.metrics[0].key]}],
  ['metric.key / noncoercible',r=>{r.metrics[0].key=noncoercible}],
]
const priorGood=[
  ['valid unchanged',()=>{}],
  ['legacy optional missing',r=>{delete r.note;delete r.sections[3].hint;delete r.metrics[0].delay;delete r.sections[3].rows[0].check}],
  ['legacy optional omitted mode',r=>{delete r.mode}],
  ['legacy optional empty section',r=>{r.sections[3].rows=[]}],
  ['metric.name/unit/value/move already sanitized',r=>{for (const k of ['name','unit','value','move']) r.metrics[0][k]=object}],
  ['report theme/lead and row text already sanitized',r=>{
    r.theme=object;r.lead=object;for (const k of ['title','body','check']) r.sections[3].rows[0][k]=object
  }],
  ['malformed links and scalar row members still filtered',r=>{
    r.sections[3].rows[0].links=[object,{name:object,url:'https://www.okx.com/'},{name:'old',url:object}]
    r.sections[3].rows.push(7,'scalar',null)
  }],
  ['incompatible chart point still withheld by existing guard',r=>{r.chart=[['2026-12-14',100],['2026-12-15',object]]}],
]
assert.equal(priorBad.length,18)
assert.equal(priorGood.length,8)

for (const [label,change] of priorBad) test('R5d2b rejects the B3 negative on direct load: '+label,async()=>{
  for (const slot of [0,1]) {
    const archive=structuredClone(fixture)
    change(archive.reports[slot])
    assert.equal(readableReportShape(archive.reports[slot]),false)
    for (const lane of ['strong','hash-only','weak','unmarked','carry']) {
      const payload=supply(archive,lane)
      const classification=e=>shapeFailure(e) && !!e.unverifiedCarry===(lane==='carry')
      await assert.rejects(payload.load(),classification,`bad ${label} slot ${slot} ${lane}`)
      assert.deepEqual(payload.calls,lane==='unmarked'?['report']:['version','report'])
      if (payload.marker.reportHash) assert.equal(payload.marker.reportHash,sha(payload.raw.report))
      assert.deepEqual(JSON.parse(payload.raw.report),archive)
    }
  }
})

for (const [label,change] of priorGood) test('R5d2b keeps the B3 compatible direct load: '+label,async()=>{
  for (const slot of [0,1]) {
    const archive=structuredClone(fixture)
    change(archive.reports[slot])
    const selected=archive.reports[slot]
    assert.equal(readableReportShape(selected),true)
    for (const lane of ['strong','hash-only','weak','unmarked','carry']) {
      const payload=supply(archive,lane)
      const result=await payload.load()
      const {issue,quotes}=reportLinks(selected)
      assert.deepEqual(result.archive,archive)
      assert.deepEqual(selectArchive(result.archive.reports,selected.day,new URLSearchParams(issue)).report,selected)
      for (const pin of quotes.values()) {
        const pulled=selectArchive(result.archive.reports,selected.day,new URLSearchParams(pin))
        assert.equal(pulled.metric.key,pin.metric)
        assert.equal(pulled.metric.date,pin.observed)
      }
      if (lane==='carry') {
        assert.equal(result.release.reportCarry.blocked,'market')
        assert.deepEqual(payload.calls,received)
      } else {
        assert.equal(result.release?.reportCarry,undefined)
        assert.deepEqual(payload.calls,lane==='unmarked'?['report']:['version','report'])
      }
    }
  }
})

test('R5d2b blocks malformed section titles and rows without silently dropping entries',async()=>{
  for (const change of [
    r=>{r.sections[1].title=' '},r=>{r.sections[1].title=object},
    r=>{r.sections[1].rows=object},r=>{r.sections[1]=[]},
  ]) {
    const archive=structuredClone(fixture)
    change(archive.reports[1])
    await assert.rejects(supply(archive).load(),shapeFailure)
    await assert.rejects(supply(archive,'weak').load(),shapeFailure)
  }
})

test('R5d2b no malformed newer receipt reaches the view or its publication clock, recovery retains all original pins',async()=>{
  for (const lane of ['strong','carry']) {
    const memory=createReportViewState(()=>fixture.reports)
    const base=await supply(fixture,lane).load()
    function accept(result) {memory.accept({...result.archive,release:result.release},'',result.publication)}
    const expected=()=>({previousRelease:memory.archive?.release,publicationClock:memory.publicationClock})
    accept(base)
    const earlierView=memory.archive, earlierMarker=memory.publicationClock
    const oldPin=issueRecord(earlierView.reports[1])
    const laterBad=structuredClone(fixture)
    laterBad.reports[1].metrics[0].key=noncoercible
    const newer=await supply(laterBad,lane,{offset:30_000}).load(expected()).then(result=>{
      accept(result);return null
    },failure=>{
      memory.reject('存档核对失败，保留上次读到的原稿。')
      return failure
    })
    assert(shapeFailure(newer))
    assert.equal(memory.archive,earlierView)
    assert.equal(memory.publicationClock,earlierMarker)
    assert.deepEqual(issueRecord(memory.view().reports[1]),oldPin)
    assert.equal(!!memory.view().carryRetained,lane==='carry')
    const repaired=await supply(fixture,'strong',{offset:10_000}).load(expected())
    assert.equal(repaired.release.reportHash,base.release.reportHash)
    accept(repaired)
    assert.equal(memory.view().carryRetained,undefined)
    assert.equal(memory.view().release.reportCarry,undefined)
    assert.equal(memory.failed,false)
  }
})

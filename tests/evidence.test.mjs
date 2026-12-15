import assert from 'node:assert/strict'
import test from 'node:test'
import {events} from '../lib/events.ts'
import {comparisonState,readRoute} from '../ui/state.js'
import {readMarketSeries} from '../ui/market.js'
import {evidenceHref,linkedMetric,linkedRelease,matchesRecord,reportRecord,selectArchive,
  snapshotRecord,sourceUrl,validIssue} from '../ui/evidence.js'
import archive from '../public/store/report.json' with {type:'json'}
import market from '../public/store/market.json' with {type:'json'}

const issue=archive.reports[0]
const find=(key,r=issue)=>r.metrics.find(m=>m.key===key)
const now=Date.parse(issue.created)
const series=readMarketSeries(market)
const selection=comparisonState('home','','days=30&assets=btc,gold,vix&hidden=gold',series)
const query=record=>new URLSearchParams(record).toString()

test('edition, observation and comparison selection round trip without current prices',()=>{
  assert(validIssue(issue))
  assert.equal(issue.day,'2026-12-13')
  assert.equal(issue.metrics.length,8)
  for (const metric of issue.metrics) {
    const pin=reportRecord(issue,metric)
    assert.deepEqual(pin,{issued:issue.created,observed:metric.date,metric:metric.key})
    const href=evidenceHref('report',issue.day,selection,pin)
    const [page,date,params]=readRoute(href)
    assert.deepEqual(comparisonState(page,date,params,series),selection)
    assert.deepEqual(selectArchive([issue],date,params),{report:issue,metric})
  }
  assert.deepEqual(selectArchive([issue],issue.day,''),{report:issue})
  assert.deepEqual(selectArchive([issue],issue.day,query({issued:issue.created})),{report:issue})
})

test('do not substitute the latest report, a same-day rewrite, or an ambiguous price',()=>{
  const pin=reportRecord(issue,find('btc'))
  const replacement={...issue,created:'2026-12-12T18:00:00Z'}
  assert.deepEqual(selectArchive([replacement],issue.day,query(pin)),{})
  assert.deepEqual(selectArchive([replacement],issue.day,query({issued:pin.issued})),{})
  assert.deepEqual(selectArchive([replacement],issue.day,''),{report:replacement})
  assert.deepEqual(selectArchive([issue,replacement],issue.day,''),{})
  assert.deepEqual(selectArchive([issue],'2026-12-14',''),{})
  assert.deepEqual(selectArchive([issue],'',query(pin)),{})
  for (const q of ['metric=btc','issued=','snapshot=','observed=2026-12-12',query(pin)+'&metric=btc',
    query({...pin,issued:replacement.created}),query({...pin,observed:'2026-12-13'}),query({...pin,metric:'constructor'})]) {
    assert.deepEqual(selectArchive([issue],issue.day,q),{},q)
  }
  for (const patch of [{asOf:'2026-12-12T17:45:00Z'},{created:'2026-12-13T16:01:00Z'},
      {created:'2026-12-12T17:39:04'},{metrics:[...issue.metrics,find('btc')]}]) {
    assert.deepEqual(selectArchive([{...issue,...patch}],issue.day,query(pin)),{})
  }
})

test('unknown provenance, late or inconsistent timestamps and missing data do not produce links',()=>{
  const btc=find('btc')
  for (const patch of [{source:''},{source:find('eth').source},{url:find('eth').url},{key:'__proto__'},
    {url:'javascript:alert(1)'},{unit:'USDT'},{value:'—'},{value:'47,861.95%'},
    {asOf:'2026-12-12T17:39:05Z'},{asOf:'2026-12-13T01:18:30'},{date:'2026-12-11'},
    {date:null},{date:'2026-02-29'},{asOf:null}]) {
    const metric={...btc,...patch}
    assert.equal(reportRecord({...issue,metrics:[metric]},metric),undefined,JSON.stringify(patch))
  }
  for (const url of [null,'javascript:alert(1)','data:,test','https://user@domain.test/','//domain.test','']) {
    assert.equal(sourceUrl(url),'')
  }
  assert.equal(sourceUrl(btc.url),btc.url)
})

test('a stored reading after the batch start is bounded by report creation, never backdated',()=>{
  const metric=find('nasdaq')
  const r={...issue,asOf:'2026-12-11T22:15:45Z',metrics:[metric]}
  assert(Date.parse(metric.asOf)>Date.parse(r.asOf))
  assert(reportRecord(r,metric))
  const s={...series.nasdaq,snapshotAt:r.asOf,retrievedAt:r.asOf}
  assert.equal(snapshotRecord('nasdaq',s,now),undefined)
})

test('a stored citation must resolve to its own instrument or a unique prior release',()=>{
  const row=issue.sections[0].rows[0]
  const [usd,real]=row.links
  assert.equal(linkedMetric(issue,row,usd),find('usd'))
  assert.equal(real.name,find('us10y').source)
  assert.equal(linkedMetric(issue,row,real),undefined)
  assert.equal(linkedMetric(issue,{...row,kind:'假设'},usd),undefined)
  assert.equal(linkedMetric(issue,{...row,title:'模型解读'},usd),undefined)
  const discussion=issue.sections[2].rows[0]
  const cpi=discussion.links[1]
  const release=events.find(e=>e.id==='nov26')
  assert.equal(linkedRelease(issue,discussion,cpi,events,now),release)
  assert.equal(linkedRelease(issue,discussion,cpi,events,Date.parse(release.iso)-1),undefined)
  assert.equal(linkedRelease(issue,discussion,cpi,[...events,release],now),undefined)
  assert.equal(linkedRelease(issue,discussion,cpi,[{...release,iso:'2026-12-12T17:40:00Z'}],now+3600000),undefined)
  assert.equal(linkedRelease(issue,{...discussion,kind:'日程'},cpi,events,now),undefined)
})

test('a home link is scoped to the exact snapshot, observation and series metadata',()=>{
  for (const key of ['nasdaq','vix','real','etf']) {
    const s=series[key], obs=s.points.at(-1)
    const pin=snapshotRecord(key,s,now)
    assert.deepEqual(pin,{observed:obs[0],snapshot:market.asOf})
    const [,name,params]=readRoute(evidenceHref('asset',key,selection,pin))
    assert.equal(name,key)
    assert(matchesRecord(params,pin))
    const changed=snapshotRecord(key,{...s,snapshotAt:issue.created},now)
    assert(changed && !matchesRecord(params,changed))
    assert(!matchesRecord(params+'&observed='+pin.observed,pin))
    for (const patch of [{source:''},{url:''},{points:[]},{points:[[obs[0],null]]},
      {retrievedAt:issue.created},{retrievedAt:null},{snapshotAt:null},{asOf:'2026-12-16'}]) {
      assert.equal(snapshotRecord(key,{...s,...patch},now),undefined)
    }
    assert.equal(snapshotRecord(key,s,Date.parse(market.asOf)-1),undefined)
    const only=snapshotRecord(key,{...s,points:[obs]},now)
    assert.equal(Boolean(only),key==='etf')
  }
  assert.equal(snapshotRecord('nasdaq',series.vix,now),undefined)
  assert.equal(snapshotRecord('real',series.us10y,now),undefined)
  assert(!matchesRecord('',''))
})

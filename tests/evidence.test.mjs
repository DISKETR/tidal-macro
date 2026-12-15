import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {sha256,version} from '../ui/version.js'
import {freshness} from '../ui/freshness.js'
import {events} from '../lib/events.ts'
import {comparisonState,readRoute} from '../ui/state.js'
import {readMarketSeries} from '../ui/market.js'
import {evidenceHref,hasPin,issueRecord,reportLinks,linkedMetric,linkedRelease,matchesRecord,reportRecord,selectArchive,
  provisionalQuote,snapshotRecord,sourceUrl,validIssue} from '../ui/evidence.js'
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
    assert.match(pin.hash,/^[0-9a-f]{64}$/)
    assert.deepEqual(pin,{issued:issue.created,observed:metric.date,metric:metric.key,hash:pin.hash})
    const href=evidenceHref('report',issue.day,selection,pin)
    const [page,date,params]=readRoute(href)
    assert.deepEqual(comparisonState(page,date,params,series),selection)
    assert.deepEqual(selectArchive([issue],date,params),{report:issue,metric})
  }
  assert.deepEqual(selectArchive([issue],issue.day,''),{report:issue})
  assert.deepEqual(selectArchive([issue],issue.day,query(issueRecord(issue))),{report:issue})
})

test('do not substitute the latest report, a same-day rewrite, or an ambiguous price',()=>{
  const pin=reportRecord(issue,find('btc'))
  const replacement={...issue,created:'2026-12-12T18:00:00Z'}
  assert.deepEqual(selectArchive([replacement],issue.day,query(pin)),{})
  assert.deepEqual(selectArchive([replacement],issue.day,query(issueRecord(issue))),{})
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
    assert.match(pin.hash,/^[0-9a-f]{64}$/)
    assert.deepEqual(pin,{observed:obs[0],snapshot:market.asOf,hash:pin.hash})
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

// Compare the synchronous first-render digest with the platform implementation.
test('version bytes are stable across object order, UTF-8, padding and delimiter boundaries',()=>{
  for (const text of ['', 'abc','一条🙂 · é',...[55,56,63,64,119,120,1000000].map(n=>'a'.repeat(n)),JSON.stringify(issue)]) {
    assert.equal(sha256(text),createHash('sha256').update(text).digest('hex'))
  }
  const ordered=item=>item && typeof item==='object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:a>b?1:0)) : item
  const bytes=JSON.stringify(['tidal-v1','report',issue],(_,value)=>ordered(value))
  assert.equal(issueRecord(issue).hash,createHash('sha256').update(bytes).digest('hex'))
  assert.equal(version('a',{b:1,a:{m:1,n:2}}),version('a',{a:{n:2,m:1},b:1}))
  for(const [a,b] of [[['a|b','c'],['a','b|c']],[[1,2],[2,1]],[-0,0],[0,'0'],[null,''],['A','a']]) {
    assert.notEqual(version('a',a),version('a',b))
  }
  assert.notEqual(version('asset',issue),version('report',issue))
})

test('same timestamps do not identify changed observations, previous values, or a corrected report',()=>{
  const home=s=>snapshotRecord('nasdaq',s,now)
  const s=structuredClone(series.nasdaq)
  const pin=home(s)
  for (const index of [-1,-2]) {
    const row=s.points.at(index), old=row[1]
    row[1]+=0.000001 // even when both readings round to the same displayed number
    assert(home(s))
    assert(!matchesRecord(query(pin),home(s)))
    row[1]=old
  }
  s.points[0][1]+=1
  assert.deepEqual(home(s),pin)
  assert(!matchesRecord(query(pin),home({...s,cached:true})))
  const read=r=>reportRecord(r,find('nasdaq',r))
  const entry=query(read(issue)),permalink=query(issueRecord(issue))
  for (const edit of [
    r=>find('nasdaq',r).value='25,000.00',
    r=>find('nasdaq',r).move='+2.00%',
    r=>r.chart[0][1]+=1,
    r=>r.sections[0].rows[0].links[0].url+='#updated',
    r=>r.lead+='。',
  ]) {
    const r=structuredClone(issue)
    edit(r)
    assert.deepEqual(selectArchive([r],issue.day,entry),{})
    assert.deepEqual(selectArchive([r],issue.day,permalink),{})
    assert.equal(selectArchive([r],issue.day,'').report,r)
    assert.equal(selectArchive([r],issue.day,query(read(r))).metric,find('nasdaq',r))
  }
  const links=reportLinks(issue)
  assert.deepEqual(links.issue,issueRecord(issue))
  for(const m of issue.metrics) assert.deepEqual(links.quotes.get(m.key),reportRecord(issue,m))
  assert.notEqual(links.issue.hash,links.quotes.get('nasdaq').hash)
  assert.deepEqual(selectArchive([issue],issue.day,query({...read(issue),metric:'spx'})),{})
})

test('legacy timestamps, mixed case, duplicates, partial pins and invalid digests fail closed',()=>{
  const s=snapshotRecord('nasdaq',series.nasdaq,now)
  for(const record of [s,issueRecord(issue),reportRecord(issue,find('nasdaq'))]) {
    const {hash,...legacy}=record
    const pins=[query(legacy),query({hash}),query(record)+'&hash='+hash,query(record)+'&HASH='+hash,
      query(record).replace('hash=','Hash='),...['',hash.toUpperCase(),hash.slice(0,63),hash+'0',
        ' '+hash,hash+'\n',hash.slice(0,63)+'g','0'.repeat(64)].map(hash=>query({...record,hash}))]
    for (const bad of pins) {
      assert(hasPin(bad))
      assert(!matchesRecord(bad,record),bad)
      assert.deepEqual(selectArchive([issue],issue.day,bad),{})
    }
    assert(!matchesRecord(query(legacy),legacy))
  }
  for(const key of ['hash','Observed','ISSUED','Snapshot','Metric']) {
    assert(hasPin(key+'='))
    assert.deepEqual(selectArchive([issue],issue.day,key+'='),{})
  }
  assert(!hasPin('days=30&assets=nasdaq,btc'))
})

test('shared Treasury URLs do not authorize other maturities, units, names or timestamps',()=>{
  const m=find('us10y')
  assert.equal(series.us2y.url,m.url)
  assert(reportRecord(issue,m))
  assert(snapshotRecord('real',series.real,now))
  for (const patch of [{name:series.us2y.name,value:'4.74%'},{name:series.real.name},{unit:'bp'},
    {name:m.name+' '},{name:'美国10年期国债收益率 / 2Y'},{asOf:m.date+'T17:00:00Z'}]) {
    const item={...m,...patch}
    const r={...issue,metrics:[item]}
    assert.equal(reportRecord(r,item),undefined)
    assert.equal(reportLinks(r).quotes.size,0)
    const forged={...reportRecord(issue,m),hash:version('metric',[issueRecord(r).hash,m.key])}
    assert.deepEqual(selectArchive([r],r.day,query(forged)),{})
  }
  for (const patch of [{name:'美国5年期实际收益率'},{name:series.us10y.name},{unit:'点'},
    {asOf:'2026-12-11T22:00:00Z'},{retrievedAt:'2026-12-11T21:59:59Z'}]) {
    assert.equal(snapshotRecord('real',{...series.real,...patch},now),undefined)
  }
  assert.equal(snapshotRecord('vix',{...series.vix,asOf:'2026-12-11T21:14:59Z'},now),undefined)
  assert.equal(snapshotRecord('nasdaq',{...series.nasdaq,asOf:'2026-12-11T20:59:59Z'},now),undefined)
  assert.equal(snapshotRecord('nasdaq',{...series.nasdaq,name:'VIX'},now),undefined)
})

test('ETF finality follows the original New York collection, not the time of viewing',()=>{
  const viewed=Date.parse('2031-06-03T08:00:00Z')
  function flow(date,retrievedAt,patch={}) {
    return {...series.etf,asOf:date,points:[[date,0]],retrievedAt,snapshotAt:retrievedAt,...patch}
  }
  for (const s of [
    flow('2026-12-15','2026-12-15T06:39:00Z'),
    flow('2026-12-15','2026-12-16T00:00:00+03:00'),
    flow('2026-12-15','2026-12-15T21:59:59Z'),
    flow('2026-07-06','2026-07-06T20:59:59Z'),
    flow('2026-12-15','2026-12-15T06:39:00Z',{snapshotAt:'2026-12-16T06:39:00Z',cached:true}),
    flow('2026-12-15','2026-12-15T23:00:00Z',{snapshotAt:'2026-12-15T11:00:00Z'}),
    ...['2026-12-12','2026-12-13','2026-12-25','2026-07-03','2026-04-03','2025-01-09',
      '2026-11-26','2027-06-18','2028-12-25','2024-01-10','2029-07-06'].map(d=>flow(d,'2031-06-02T08:00:00Z')),
  ]) {
    assert.equal(snapshotRecord('etf',s,viewed),undefined,s.asOf)
    assert.doesNotMatch(freshness('etf',s,viewed).period,/已披露/)
    assert.match(freshness('etf',s,viewed).label,/待核实/)
  }
  for (const s of [
    flow('2026-12-15','2026-12-15T22:00:00Z'),
    flow('2026-07-06','2026-07-06T21:00:00Z'),
    flow('2026-07-06','2026-07-06T17:00:00-04:00'),
    flow('2026-12-14','2026-12-15T06:39:00Z'),
    flow('2026-12-11','2026-12-13T03:00:00Z',{cached:true}),
    flow('2026-11-27','2026-11-28T01:00:00Z'),
    flow('2026-03-09','2026-03-09T21:00:00Z'),
    flow('2026-11-02','2026-11-02T22:00:00Z'),
  ]) {
    const pin=snapshotRecord('etf',s,viewed)
    assert.equal(pin.observed,s.asOf)
    const status=freshness('etf',s,Date.parse(s.snapshotAt))
    assert.match(status.period,/已披露交易日/)
    if (s.cached) assert.match(status.label,/缓存/)
  }
})


test('a provisional US quote has no comparison, return or evidence pin',()=>{
  const asOf='2026-12-15T14:31:00Z', collected='2026-12-15T14:32:00Z'
  const clock=Date.parse(collected)
  for (const key of ['nasdaq','vix']) {
    const s={...series[key],retrievedAt:collected,snapshotAt:collected,asOf,
      cached:false,failedYears:[],points:[['2026-12-14',105],['2026-12-15',100]]}
    assert.deepEqual(provisionalQuote(key,s,clock),{value:100,asOf})
    assert.equal(snapshotRecord(key,s,clock),undefined)
    for (const patch of [{source:'other'},{unit:'%'},{asOf:'2026-12-15'},{points:[]},
      {cached:true},{failedYears:['2026']},{snapshotAt:asOf},{retrievedAt:'2026-12-15T14:30:00Z'},
      {asOf:'2026-12-15T00:30:00Z'},{points:[['2026-12-15',NaN]]}]) {
      assert.equal(provisionalQuote(key,{...s,...patch},clock),undefined)
    }
    assert.equal(provisionalQuote(key,s,clock-1),undefined)
    assert.equal(provisionalQuote('real',s,clock),undefined)
    const cutoff=Date.parse(key==='vix'?'2026-12-15T21:15:00Z':'2026-12-15T21:00:00Z')
    assert.equal(provisionalQuote(key,s,cutoff),undefined)
    assert.equal(provisionalQuote(key,s,cutoff+86400000),undefined)
  }
})

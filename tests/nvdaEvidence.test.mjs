import {test} from 'node:test'
import assert from 'node:assert/strict'
import {nvdaEvidence} from '../ui/nvdaEvidence.js'
import {nvdaFinancials} from '../ui/nvdaFinancials.js'

const checked='2026-12-26T14:00:00Z',now=Date.parse(checked)
const close='2026-12-24T18:00:00Z',prior='2026-12-23T21:00:00Z'
const root={
  nvidia:'investor.nvidia.com/news/press-release-details/2026/',blog:'blogs.nvidia.com/blog/',
  media:'finance.yahoo.com/news/',wire:'news.google.com/rss/articles/',
  policy:'www.federalregister.gov/documents/',micron:'investors.micron.com/news/press-release/',
  sk:'news.skhynix.com/en/',arm:'newsroom.arm.com/news/'
}
const article=(source,title,key,iso=close)=>({source,title,iso,url:'https://'+root[source]+key})
const company=article('nvidia','NVIDIA wins a major GPU contract','order')
const guidance=article('nvidia','NVIDIA raises revenue guidance','guidance')
const policy=article('policy','US bans NVIDIA H200 exports to China','ban')
const supply=article('micron','Micron expands HBM capacity for NVIDIA','capacity')
const filing={...article('nvidia','NVIDIA Announces Financial Results for Fourth Quarter Fiscal 2027','q4'),
  facts:{revenueM:150000,yoyPct:30,outlookM:165000}}
function batch(...items) {
  const sources=Object.fromEntries(Object.keys(root).map(s=>[s,{ok:true,at:checked}]))
  return {checked,nvda:{sources,items:items.sort((a,b)=>b.iso.localeCompare(a.iso))}}
}
const first=(...items)=>nvdaEvidence(batch(...items),now).rows[0]

test('independent of prices, global news, ranking, and input order within a timestamp',()=>{
  const feed=batch(company,guidance,supply)
  const before=structuredClone(feed),view=nvdaEvidence(feed,now)
  assert.deepEqual(feed,before)
  for (const price of [10,120,NaN,null]) {
    assert.deepEqual(nvdaEvidence({...feed,market:{nvda:price},items:[{...policy,score:4}]},now),view)
  }
  assert.equal(view.rows[0].verdict,'利多')
  assert.equal(first(policy).verdict,'利空')
  for (const items of [[policy,company,guidance,supply],[supply,guidance,company,policy]]) {
    const row=first(...items)
    assert.equal(row.verdict,'分歧')
    assert.equal(row.events.length,4)
    assert.deepEqual(row.events.map(e=>e.category).sort(),['company','earnings','policy','supply'])
    assert.ok(row.events.filter(e=>e.direction===1).every(e=>row.reason.includes(e.reason)))
    assert.ok(row.events.some(e=>e.direction===-1 && e.reason===row.counter))
    assert.ok(row.events.every(e=>e.url && e.topic && e.reason))
  }
})

test('open left, closed right across early close, holiday and weekend',()=>{
  const after=article('nvidia','NVIDIA cuts revenue guidance','after','2026-12-24T18:00:01Z')
  const feed=batch({...company,iso:prior},{...supply,iso:'2026-12-23T21:00:01Z'},policy,after,
    {...guidance,iso:checked})
  const {rows,live}=nvdaEvidence(feed,now)
  assert.equal(rows.length,10)
  assert.equal(rows.at(-1).date,'2026-12-11')
  assert.equal(rows[0].date,'2026-12-24')
  assert.deepEqual(rows[1].events.map(e=>e.iso),[prior])
  assert.deepEqual(rows[0].events.map(e=>e.iso),[close,'2026-12-23T21:00:01Z'])
  assert.equal(live.date,'live')
  assert.equal(live.from,rows[0].to)
  assert.deepEqual(live.events.map(e=>e.iso),[checked,after.iso])
  assert.equal(live.verdict,'分歧')
  assert.equal(nvdaEvidence(null,Date.parse(close)).live,null)
  assert.equal(nvdaEvidence(null,Date.parse(close)-1).rows[0].date,'2026-12-23')
  for (const [end,start] of [
    ['2026-03-09T20:00:00Z','2026-03-06T21:00:00Z'],
    ['2026-11-02T21:00:00Z','2026-10-30T20:00:00Z'],
    ['2025-07-03T17:00:00Z','2025-07-02T20:00:00Z'],
    ['2027-07-06T20:00:00Z','2027-07-02T20:00:00Z']
  ]) {
    const row=nvdaEvidence({},Date.parse(end)).rows[0]
    assert.equal(Date.parse(row.to),Date.parse(end))
    assert.equal(Date.parse(row.from),Date.parse(start))
  }
})

test('republication cannot move old news across closes or revive expired news',()=>{
  const wire=article('wire','NVIDIA wins a major GPU contract - Reuters','abc_X-42')
  const copy=article('media','Nvidia wins a major GPU contract.','copy')
  assert.equal(first(company,wire,copy).events.length,1)
  assert.equal(first(wire,copy,{...company,iso:prior}).events.length,0)
  assert.equal(first(company,{...company,iso:'2026-11-12T11:00:00Z'}).events.length,0)
  assert.equal(first({...wire,title:'NVIDIA raises revenue guidance - Unknown'}).events.length,0)
  assert.equal(first({...wire,url:wire.url+'/more'}).events.length,0)
  assert.equal(first(wire).verdict,'利多')
})

test('missing coverage, rumors, forecasts and stale or failed sources never create a call',()=>{
  for (const feed of [undefined,{items:[company]},batch(),batch(article('media','Rumor: NVIDIA raises revenue guidance','rumor')),
      batch(article('media','NVIDIA shares rise 10%','price')),batch(article('micron','Micron reports record results','results'))]) {
    const view=nvdaEvidence(feed,now)
    assert.ok(view.issues.length)
    assert.equal(view.rows[0].verdict,'证据不足')
    assert.equal(view.live.verdict,'证据不足')
  }
  const feed=batch(company)
  feed.nvda.sources.nvidia.ok=false
  const view=nvdaEvidence(feed,now)
  assert.equal(view.rows[0].verdict,'证据不足')
  assert.equal(view.rows[0].events[0].direction,0)
  assert.match(view.issues.join(''),/缓存/)
  const late=batch({...company,iso:'2026-12-24T18:01:00Z'})
  late.nvda.sources.nvidia.at='2026-12-24T19:00:00Z'
  assert.equal(nvdaEvidence(late,now).live.verdict,'证据不足')
})

test('official figures are date bounded and never reused as a later signal',()=>{
  const report=nvdaFinancials[0],t=Date.parse(report.iso)
  assert.notEqual(nvdaEvidence({},t-1).live?.financial?.iso,report.iso)
  assert.deepEqual(nvdaEvidence({},t).live.financial,report)
  assert.equal(nvdaEvidence({},t).live.events.length,0)
  const {live,rows}=nvdaEvidence(batch(filing),now)
  assert.deepEqual(rows[0].financial,filing)
  assert.notEqual(rows[1].financial?.iso,filing.iso)
  assert.equal(rows[0].verdict,'利多')
  assert.equal(live.verdict,'证据不足')
  assert.deepEqual(live.financial,filing)
  const {facts,...bare}=filing
  assert.deepEqual(first(bare).financial,bare)
  assert.equal(first(bare).verdict,'证据不足')
  assert.equal(first({...filing,facts:{...facts,yoyPct:0}}).verdict,'中性')
  for (const bad of [{revenueM:true},{revenueM:0},{yoyPct:10001},{outlookM:null},{raw:1}])
    assert.equal(first({...filing,facts:{...facts,...bad}}).events.length,0)
  assert.equal(first({...company,facts}).events.length,0)
})

test('INT-142-03 credit action spans closes, anchored to the first report, not each echo',()=>{
  const credit=(title,iso,id)=>article('wire',title+' - Reuters',id,iso)
  const cut='S&P lowers NVIDIA credit rating'
  const original=credit(cut,'2026-12-22T17:12:23Z','original')
  const feed=batch(original,
    credit('Nvidia’s Credit Rating Cut by S&P on Senior Management ‘Failure’','2026-12-22T20:21:24Z','echo1'),
    credit('S&P downgrades Nvidia by one notch amid governance concerns, export scrutiny','2026-12-22T21:15:11Z','echo2'),
    credit('S&P Lowers Nvidia’s Credit Rating','2026-12-22T21:45:00Z','echo3'),
    credit(cut,'2026-12-24T05:12:24Z','new'))
  const [today,yesterday,firstDay]=nvdaEvidence(feed,now).rows
  assert.equal(firstDay.events.length,1)
  assert.equal(firstDay.events[0].iso,original.iso)
  assert.equal(yesterday.events.length,0)
  assert.equal(today.events.length,1)
  const reversal=first(
    credit(cut,'2026-12-24T12:00:00Z','one'),
    credit('Fitch lowers NVIDIA credit rating','2026-12-24T13:00:00Z','two'),
    credit('S&P raises NVIDIA credit rating','2026-12-24T14:00:00Z','three'),
    credit(cut,'2026-12-24T15:00:00Z','four'))
  assert.equal(reversal.events.length,4)
  assert.equal(reversal.verdict,'分歧')
})

test('INT-142-03 legislative stages stay separate, repeated votes do not add weight',()=>{
  const senate=article('media','US Senate approves bill restricting Nvidia chip exports','s',prior)
  const house=article('media','House passes bill restricting Nvidia chip exports','h')
  const echo=article('wire','US House approves bill restricting Nvidia chip exports - WSJ','copy')
  const [a,b]=nvdaEvidence(batch(senate,house,echo),now).rows
  assert.equal(a.verdict,'利空')
  assert.equal(b.verdict,'利空')
  assert.equal(a.reason,first(house).reason)
  assert.ok(b.events.some(e=>e.url===senate.url))
  assert.ok(a.events.some(e=>e.url===house.url))
})

test('INT-142-03 failed copies do not suppress verified news, explanations span dimensions',()=>{
  const copy=article('media',company.title,'old',prior)
  const feed=batch(copy,company)
  feed.nvda.sources.media.ok=false
  const [a,b]=nvdaEvidence(feed,now).rows
  assert.equal(a.verdict,'利多')
  assert.equal(a.events[0].source,'nvidia')
  assert.equal(b.events.length,0)
  const row=first(company,supply,guidance,filing)
  assert.equal(row.events.length,4)
  for (const event of row.events) assert.ok(row.reason.includes(event.reason))
  const pending=first(article('media','Rumor: NVIDIA raises guidance','earnings'),
    article('micron','Micron reports record results','supplier'))
  assert.equal(pending.verdict,'证据不足')
  assert.equal(pending.events.length,2)
  for (const event of pending.events) assert.ok(pending.reason.includes(event.reason))
})

test('rejects unsafe paths, spoofed publishers, invalid figures and malformed frames',()=>{
  for (const url of ['http://investor.nvidia.com/news/press-release-details/order',
    'https://investor.nvidia.com.evil.org/news/press-release-details/order',
    'https://user@investor.nvidia.com/news/press-release-details/order',
    'https://investor.nvidia.com:443/news/press-release-details/order',
    ...['?token=bad','#part','/../a','/./b','%2f','//b','\\test',' ','/中'].map(s=>company.url+s)]) {
    assert.equal(first({...company,url}).events.length,0,url)
  }
  for (const bad of [{title:' NVIDIA raises guidance'},{title:'NVIDIA\u202e raises guidance'},
    {title:'NVIDIA raises guidance\n'},{title:'<NVIDIA>'},{title:'x'.repeat(301)},
    {source:'__proto__'},{source:'blog'},{iso:'2026-02-30T01:02:03Z'},{iso:'2026-12-24T18:00:00+00:00'},
    {iso:'2026-12-24T24:00:00Z'},{direction:1},{topic:'credit'}]) {
    assert.equal(first({...company,...bad}).events.length,0)
  }
  for (const bad of [{ok:'true'},{at:null},{at:prior},{at:'2026-12-26T14:00:01Z'},{raw:'hidden'}]) {
    const feed=batch(company)
    Object.assign(feed.nvda.sources.nvidia,bad)
    assert.equal(nvdaEvidence(feed,now).rows[0].events.length,0)
  }
  for (const feed of [batch(...Array(361).fill(company)),{...batch(company),checked:'2026-12-26T14:00:00.000001Z'},
    {nvda:{items:[company]}},batch(null),{nvda:null},batch({...company,iso:'2026-12-26T14:00:01Z'})]) {
    const view=nvdaEvidence(feed,now)
    assert.ok([view.live,...view.rows].every(r=>!r.events.length))
  }
  for (const t of [null,Infinity,NaN,Date.UTC(2029,5)]) assert.deepEqual(nvdaEvidence({},t).rows,[])
})

test('outer UTC clocks, item ordering and conflicting copies use the publication contract',()=>{
  const feed=batch(company)
  assert.equal(nvdaEvidence({...feed,checked:checked.replace('Z','+00:00')},now).rows[0].verdict,'利多')
  for (const stamp of ['2026-12-26T14:00:00.000Z','2026-12-26T09:00:00-05:00','2026-02-30T14:00:00Z']) {
    assert.equal(nvdaEvidence({...feed,checked:stamp},now).rows[0].events.length,0)
  }
  const reversed=batch(company,{...guidance,iso:prior})
  reversed.nvda.items.reverse()
  assert.equal(nvdaEvidence(reversed,now).rows[0].events.length,0)
  assert.equal(first(company,{...company,title:'NVIDIA loses a major GPU contract'}).events.length,0)
  const report=nvdaFinancials[0]
  const repost=first({...report,iso:close})
  assert.equal(repost.verdict,'证据不足')
  assert.equal(repost.financial.iso,report.iso)
})

test('INT-142-09 only Q4 may join the quarter and fiscal year in the official title',()=>{
  // Synthetic quarterly figures. The title does not authorize annual data.
  const report=period=>({...filing,title:'NVIDIA Announces Financial Results for '+period+' Fiscal 2026'})
  for (const period of ['First Quarter','Second Quarter','Third Quarter','Fourth Quarter','Fourth Quarter and']) {
    const item=report(period),row=first(item)
    assert.deepEqual(row.financial,item,period)
    assert.equal(row.events.length,1,period)
    assert.deepEqual(row.events[0].facts,filing.facts)
    assert.equal(row.events[0].category,'earnings')
  }
  for (const period of ['First Quarter and','Second Quarter and','Third Quarter and','Fourth Quarter And',
    'Fourth Quarter and Full Year','Fourth Quarter and and']) {
    const item=report(period),row=first(item)
    assert.notEqual(row.financial?.title,item.title)
    assert.equal(row.events.length,0,period)
  }
  const item=report('Fourth Quarter and')
  assert.equal(first({...item,facts:{...item.facts,annualRevenueM:600000}}).events.length,0)
})

test('QA-142-03 canonical URL conflicts cannot pick a direction by publication order',()=>{
  const up=article('media','NVIDIA raises revenue guidance','a','2026-12-24T17:59:00Z')
  const down='NVIDIA cuts revenue guidance'
  for (const [a,b] of [[up.title,down],[down,up.title]]) {
    for (const iso of [close,'2026-12-24T18:00:40Z']) {
      const view=nvdaEvidence(batch({...up,title:a},{...up,title:b,url:up.url+'/',iso}),now)
      assert.match(view.issues.join(''),/冲突/)
      for (const row of [view.rows[0],view.live]) {
        assert.equal(row.verdict,'证据不足')
        assert.equal(row.events.length,0)
      }
    }
  }
  const copy=nvdaEvidence(batch(up,{...up,url:up.url+'/',iso:'2026-12-24T18:00:40Z'}),now)
  assert.deepEqual(copy.rows[0].events.map(e=>e.iso),[up.iso])
  assert.equal(copy.live.events.length,0)
  assert.equal(first(up,{...up,title:down,url:up.url+'b'}).verdict,'分歧')
})

test('QA-142-04 issuer aliases collapse across close without suppressing a reversal',()=>{
  for (const alias of ['NVDA','NVIDIA (NVDA)','NVIDIA Corp. (NASDAQ:NVDA)','NVIDIA Corporation (NASDAQ: NVDA)']) {
    const original=article('media',alias+' raises revenue guidance','first','2026-12-24T17:59:00Z')
    const echo=article('wire','NVIDIA raises revenue guidance - Reuters','echo','2026-12-24T18:00:40Z')
    const cut=article('media',alias+' cuts revenue guidance','new','2026-12-24T18:02:00Z')
    const view=nvdaEvidence(batch(original,echo),now)
    assert.deepEqual(view.rows[0].events.map(e=>e.iso),[original.iso],alias)
    assert.equal(view.rows[0].verdict,'利多')
    assert.equal(view.live.events.length,0,alias)
    const reversed=nvdaEvidence(batch(original,echo,cut),now)
    assert.equal(reversed.live.verdict,'利空')
    assert.deepEqual(reversed.live.events.map(e=>e.iso),[cut.iso])
    assert.equal(reversed.rows[0].verdict,'利多')
  }
})

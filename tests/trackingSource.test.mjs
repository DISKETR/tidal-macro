import assert from 'node:assert/strict'
import test from 'node:test'
import {globalGroups,globalInfo} from '../ui/globalMarkets.js'
import {readMarketSeries} from '../ui/market.js'
import {historicalReleases} from '../ui/releaseStudy.js'
import {comparisonState,routeHash} from '../ui/state.js'
import {STOCK_CODES} from '../ui/stockDirectory.js'
import {marketSeed,releaseSeed,startTracking,stockSeed,trackingDestination,trackingSeed} from '../ui/trackingSource.js'

const ids=Object.values(globalGroups).flatMap(group=>group.ids)
const asOf='2026-12-23T04:04:02Z', now=Date.parse(asOf)+1000
const calendar=['pce','gdp'].map(topic=>({
  source:'BEA',topic,id:'auto-'+topic+'-2026-12-23',iso:'2026-12-23T13:30Z',
  title:topic==='pce'?'美国 2026 年 11 月个人收入与 PCE':'美国 2026 年第 3 季度 GDP 第三次估算',
  url:'https://www.bea.gov/news/schedule'
}))

function markets() {
  const series={}
  for (const id of ids) {
    const info=globalInfo(id),rate=info.group==='rates'
    const values=id==='curve'?[10,0,-5]:id==='us2y'?[4,4.2,4.4]:[4.1,4.2,4.35]
    const points=['2026-12-18','2026-12-21','2026-12-22'].map((d,i)=>[d,values[i]])
    if (!rate) points.push(['2026-12-23',4.5])
    series[id]={...info,delay:'日线',derived:id==='curve',asOf:rate?'2026-12-22':asOf,retrievedAt:asOf,points}
  }
  return readMarketSeries({asOf,series})
}

test('all twelve desks keep the selected date and range and use the same verified endpoints',()=>{
  const m=markets()
  for (const id of ids) {
    const seed=marketSeed(m,id,30,'2026-12-21',now)
    assert.deepEqual(seed.source,{kind:'market',id,days:30,deskDay:'2026-12-21'})
    assert.equal(seed.topic,globalInfo(id).name)
    assert.match(seed.benchmark,/2026-12-18/)
    assert.match(seed.evidence,/2026-12-21/)
    assert(!seed.evidence.includes('2026-12-22'))
    assert(seed.evidence.includes(globalInfo(id).source))
    const {page,id:focus,patch}=trackingDestination(seed.source)
    const query='days=90&assets=gold%2Cusd&through=2026-12-23'
    const hash=routeHash(page,focus,{...comparisonState('asset','tracking',query,{}),...patch})
    assert.equal(hash,'#asset/desk-'+id+'?days=30&on=2026-12-21&assets=gold%2Cusd')
  }
  assert.match(marketSeed(m,'curve',30,'2026-12-21',now).evidence,/ 0 bp /)
  assert.match(marketSeed(m,'us10y',30,'',now).evidence,/2026-12-22.*4\.35%/)
  assert.match(marketSeed(m,'gold',30,'',now).evidence,/2026-12-23.*未确认收盘/)
})

test('a missing date, expired quote, mixed identity or broken spread cannot prefill a reading',()=>{
  const m=markets()
  const missing=marketSeed(m,'us10y',30,'2026-12-20',now)
  assert.equal(missing.source.deskDay,'2026-12-20')
  assert.match(missing.notice,/2026-12-20.*缺测/)
  const expired=marketSeed(m,'us10y',30,'',now+7*86400000)
  assert.match(expired.notice,/过期/)
  m.gold=m.copper
  m.us10y.points.at(-1)[1]++
  for (const seed of [missing,expired,marketSeed(m,'gold',30,'',now),marketSeed(m,'curve',30,'',now),
    marketSeed(m,'usdcny',30,'日期无效',now)]) {
    assert.equal(seed.evidence,'')
    assert.equal(seed.benchmark,'')
    assert(seed.notice)
  }
})

test('stock defaults are code and applicable comparators only, never a stale quote',()=>{
  for (const id of STOCK_CODES) {
    const seed=stockSeed(id)
    assert(seed.topic.startsWith(id+' · '))
    assert.equal(seed.evidence,'')
    assert.deepEqual(seed.source,{kind:'stock',id})
    assert.equal(trackingDestination(seed.source).page,'market-stock')
    assert.equal(trackingDestination(seed.source).id,id)
  }
  assert.equal(stockSeed('MU').benchmark,'SOXX、QQQ')
  assert.equal(stockSeed('000660.KS').benchmark,'')
  assert.equal(stockSeed('mu'),null)
})

test('simultaneous BEA studies use their own version and only information available beforehand',()=>{
  const [pce,gdp]=calendar.map(event=>releaseSeed(event,'synced',now))
  assert.match(pce.benchmark,/核心 PCE 环比预期 0\.2%.*2026-12-18/)
  assert.match(pce.evidence,/2026-11.*月度首发.*2026-12-23 21:30 北京时间/)
  assert.match(gdp.evidence,/2026-Q3.*第三次估算/)
  assert(!releaseSeed(calendar[0],'local',Date.parse('2026-12-17')).benchmark.includes('预期'))
  for (const {source} of [pce,gdp]) {
    assert.equal(trackingDestination(source,calendar).id,'release:'+source.id)
    // Once a release is archived the stored identity survives calendar churn.
    const known=historicalReleases.some(row=>row.id===source.id)
    const expected=known ? 'release:'+source.id : null
    assert.equal(trackingDestination(source,calendar.filter(row=>row.id!==source.id))?.id??null,expected)
    assert.equal(trackingDestination(source,calendar.map(row=>({...row,source:'other'})))?.id??null,expected)
  }
  const scheduled=calendar.map(row=>({...row,id:'auto-'+row.topic+'-2027-01-28',iso:'2027-01-28T13:30Z',
    title:row.topic==='pce'?'美国 2026 年 12 月个人收入与 PCE':'美国 2026 年第 4 季度 GDP 初值'}))
  for (const {id} of scheduled) {
    const source={kind:'release',id}
    assert.equal(trackingDestination(source,scheduled).id,'release:'+id)
    assert.equal(trackingDestination(source,scheduled.filter(row=>row.id!==id)),null)
    assert.equal(trackingDestination(source,scheduled.map(row=>({...row,source:'other'}))),null)
  }
  const archived=historicalReleases.find(row=>row.id==='bea-gdp-2026-11-25')
  const seed=releaseSeed(archived,'synced',now)
  assert.match(seed.benchmark,/3\.5%/)
  assert.match(seed.evidence,/前值 3\.4%/)
  assert.doesNotMatch(JSON.stringify(seed),/4\.3%|预期差|次日/)
  assert.equal(trackingDestination(seed.source).id,'release:'+archived.id)
})

test('untrusted sources are never used as navigation targets',()=>{
  const market={kind:'market',id:'usd',days:30,deskDay:null}
  for (const item of [null,undefined,{kind:'stock',id:'https://example.com'},{kind:'stock',id:'MU',url:'bad'},
    {...market,id:'tracking'},{...market,days:8},{...market,deskDay:'2026-02-29'},
    {kind:'release',id:'bea-gdp-2026-11-25#replay'},{kind:'release',id:'auto-pce-2026-11-25'}])
    assert.equal(trackingDestination(item,calendar),null)
})

test('only a matching navigation receipt can seed a visit, bounded to the last 32 in this document',async t=>{
  globalThis.history={state:{}}
  globalThis.location={hash:''}
  t.after(()=>{delete globalThis.history;delete globalThis.location})
  function enter(entry,hash='#asset/tracking') {
    history.state={tidalEntry:entry}
    location.hash=hash
    return {entry,hash}
  }
  const seed=stockSeed('MU')
  enter('blind','#replay/release%3Abea-gdp-2026-11-25')
  startTracking(()=>assert.fail('blind replay'),releaseSeed(historicalReleases.find(e=>e.id==='bea-gdp-2026-11-25'),'synced',now))
  const open=go=>{
    enter('stock','#market-stock?symbol=MU')
    startTracking(go,seed)
  }
  open(()=>{enter('cancelled')})
  assert.equal(trackingSeed(),null)
  open(()=>({...enter('diverted'),entry:'wrong'}))
  assert.equal(trackingSeed(),null)
  open((...args)=>{
    assert.deepEqual(args,['asset','tracking',undefined,'tracking:stock',true])
    return enter('owned')
  })
  assert.deepEqual(history.state,{tidalEntry:'owned'})
  assert.equal(trackingSeed(),seed)
  assert(Object.isFrozen(seed) && Object.isFrozen(seed.source))
  assert.equal((await import('../ui/trackingSource.js?reload')).trackingSeed(),null)
  enter('direct')
  assert.equal(trackingSeed(),null)
  enter('owned','#asset/tracking?days=7')
  assert.equal(trackingSeed(),null)
  enter('owned')
  assert.equal(trackingSeed(),seed)
  for (let i=0;i<32;i++) open(()=>enter('visit-'+i))
  enter('owned')
  assert.equal(trackingSeed(),null)
})

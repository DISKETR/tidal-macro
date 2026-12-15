import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {analogs,compareDay} from '../ui/analogs.js'
import {dailyPrices} from '../ui/closed.js'
import {readMarketSeries} from '../ui/market.js'
import {day,utcDate} from '../ui/freshness.js'
import {comparisonState,readRoute,routeHash} from '../ui/state.js'

const market=JSON.parse(readFileSync('public/store/market.json'))
const series=readMarketSeries(market)
const clock=Date.parse(market.asOf)
const fixed='2026-10-30'
const extended=(data=series,date=fixed)=>analogs(data,clock,{matchDate:date,relative:true})
const dates=result=>result.rows.map(row=>row.date)
const near=(a,b)=>assert(Math.abs(a-b)<1e-8,a+' vs '+b)

test('ETH uses completed UTC days including weekends; SPX requires the NY close in summer and winter',()=>{
  for (const [key,date,hour] of [['eth','2026-11-08',24],['spx','2026-11-09',21],['spx','2026-07-15',20]]) {
    const close=Date.parse(date)+hour*3600000
    const sample={...series[key],points:[[date,100]]}
    const valid=s=>dailyPrices(key,s,close).prices.size
    assert.equal(valid(sample),1)
    assert.equal(dailyPrices(key,sample,close-1).prices.size,0)
    for(const prop of ['asOf','retrievedAt','snapshotAt']) {
      assert.equal(valid({...sample,[prop]:new Date(close-1).toISOString()}),0)
    }
  }
})

test('relative strength uses a ratio of aligned USD prices, not a difference of crypto returns',()=>{
  const date='2026-11-09' // Monday. Compare both indices with the same Friday.
  const short=(key,points)=>({...series[key],points})
  const days=Array.from({length:8},(_,i)=>utcDate(Date.parse(date)+(i-7)*day))
  const sample={
    btc:short('btc',days.map((d,i)=>[d,i===7?120:100])),
    eth:short('eth',days.map((d,i)=>[d,i===7?54:40])),
    nasdaq:short('nasdaq',[[days[4],100],[date,103]]),
    spx:short('spx',[[days[4],200],[date,203]]),
    vix:short('vix',[[date,26]]),
  }
  const r=extended(sample,date)
  assert.equal(r.target.values.length,7)
  near(r.target.values[5],12.5) // (54 / 120) / (40 / 100) − 1
  near(r.target.values[6],1.5) // 3% − 1.5%
  assert.equal(r.compared,0)
  for(const [key,points] of [
    ['eth',sample.eth.points.filter(([d])=>d!==days[6])],
    ['eth',[...sample.eth.points,[days[3],100]]],
    ['spx',[[days[3],199],[date,203]]],
    ['spx',[[days[4],200],[date,0]]],
    ['spx',[[days[4],200],[date,203],[date,203]]],
  ]) {
    const input={...sample,[key]:short(key,points)}
    assert(!extended(input,date).target)
    assert(analogs(input,clock,{matchDate:date}).target)
  }
})

test('no silent five-factor fallback on bad source, cache, unsupported unit or partial observations',()=>{
  for(const key of ['eth','spx']) {
    for(const patch of [{cached:true},{source:'unknown'},{url:series.btc.url},{derived:true},
      {frequency:'小时'},{unit:'USDT'},{asOf:fixed},{points:null}]) {
      const r=extended({btc:series.btc,nasdaq:series.nasdaq,vix:series.vix,
        eth:series.eth,spx:series.spx,[key]:{...series[key],...patch}})
      assert(r.issue && !r.target && !r.comparison && !r.rows.length)
    }
    const r=extended(readMarketSeries({...market,errors:{[key]:'cached'}}))
    assert.match(r.issue,/缓存/)
    assert.match(extended({...series,[key]:undefined}).issue,/未收录/)
  }
  assert.match(analogs(series,clock,{relative:true,btcOnly:true}).issue,/冲突/)
})

test('the complete seven-factor reference needs 180 earlier, varying rows, with no post-candidate information',()=>{
  const t=Date.parse('2025-10-10')
  const row={t,values:[1,2,3,4,5,6,7]}
  const target={...row,t:t+38*day}
  const earlier=Array.from({length:180},(_,i)=>({t:t-(i+1)*day,values:row.values.map(v=>v+i/100)}))
  const exact=compareDay(row,target,earlier)
  assert(exact.qualifies && exact.score===100)
  const later={t:t+day,values:row.values.map(v=>v*20)}
  assert.deepEqual(compareDay(row,target,[...earlier,row,later,target]),exact)
  assert(!compareDay(row,target,[...earlier.slice(1),row,later]))
  assert(!compareDay(row,target,earlier.map(item=>({...item,values:[...item.values.slice(0,-1),7]}))))
  assert(!compareDay(row,{...target,t:t+37*day},earlier))
  for(const [index,cap] of [[5,6],[6,1.5]]) {
    const values=[...target.values]
    values[index]-=cap+.01
    assert(!compareDay(row,{...target,values},earlier).qualifies)
  }
})

test('coverage changes and added factors are isolated at the same anchor, even if the latest clean days differ',()=>{
  const missing=new Set(['2024-06-12','2026-12-11'])
  const altered={...series,eth:{...series.eth,points:series.eth.points.filter(([d])=>!missing.has(d))}}
  const r=analogs(altered,clock,{relative:true})
  const baseline=analogs(series,clock,{matchDate:r.target.date})
  const {original,paired,shared,added,removed}=r.comparison
  assert(r.target.date<analogs(series,clock).target.date)
  assert.equal(r.available,paired.available)
  assert(r.available<original.available)
  assert.equal(paired.eligible,r.eligible)
  assert.equal(original.available,baseline.available)
  assert.deepEqual(original.dates,dates(baseline))
  assert.deepEqual(shared,dates(r).filter(d=>original.dates.includes(d)))
  assert.deepEqual(added,dates(r).filter(d=>!original.dates.includes(d)))
  assert.deepEqual(removed,original.dates.filter(d=>!dates(r).includes(d)))
  assert(!extended(altered,'2026-12-11').target)
})

test('same-day control, seven factors and candidate ranks ignore post-query changes',()=>{
  const r=extended()
  const base=analogs(series,clock,{matchDate:fixed})
  assert.equal(base.target.values.length,5)
  assert.equal(analogs(series,clock,{btcOnly:true,matchDate:fixed}).target.values.length,3)
  assert.deepEqual(r.target.values.slice(0,5),base.target.values)
  assert.deepEqual(r.comparison.original.dates,dates(base))
  assert(r.rows.length && r.rows.every(row=>row.gaps.length===7 && row.n>=180 &&
    row.score>=80 && row.t+38*day<=r.target.t))
  const changed=structuredClone(series)
  for(const key of ['btc','eth','nasdaq','spx','vix']) {
    for(const row of changed[key].points) if (row[0]>fixed) row[1]*=100
  }
  assert.deepEqual(extended(changed),r)
  assert.deepEqual(analogs(series,Date.parse(fixed)+day,{relative:true,matchDate:fixed}),r)
})

test('relative mode and comparison date round-trip only on the analog permalink',()=>{
  const settings={...comparisonState('home','','days=365&assets=btc%2Cnasdaq',series),
    through:'2026-10-21',matchDate:fixed,relative:true}
  const link=routeHash('replay','similar',settings)
  assert.match(link,/mode=relative/)
  assert.deepEqual(comparisonState(...readRoute(link),series),settings)
  for(const [page,id] of [['replay','cpi26'],['cross','nasdaq'],['home','']]) {
    const other=routeHash(page,id,settings)
    assert(!other.includes('mode=') && !other.includes('date='))
    assert(other.includes('through=2026-10-21') && other.includes('days=365'))
    assert(!comparisonState(page,id,'mode=relative',series).relative)
  }
})

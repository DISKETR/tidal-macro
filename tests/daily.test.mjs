import assert from 'node:assert/strict'
import test from 'node:test'
import {freshness, researchDate, day, bjTime} from '../ui/freshness.js'
import {riskContext, observations, nextEvent} from '../ui/insights.js'
import {removeAsset, comparisonState, throughDate, readRoute, routeHash, paired} from '../ui/state.js'
import {reviewStory} from '../lib/news.js'
import {translateHeadline} from '../lib/headlines.js'

const now=Date.parse('2026-12-16T05:00:00Z')
const last='2026-12-15'
const dates=['2026-12-11','2026-12-14','2026-12-15','2026-12-16']
const observationsAt=(values,asOf,unit='USD')=>({
  points:values.map((v,i)=>[dates[i],v]),asOf,unit,retrievedAt:new Date(now).toISOString(),
})
const market={
  us10y:observationsAt([5,4,3],last,'%'),
  nasdaq:observationsAt([100,90,80],last+'T21:15:00Z'),
  vix:observationsAt([10,11,12],last+'T21:15:00Z'),
  real:observationsAt([3,2,1],last,'%'),
  btc:observationsAt([120,100,90,110],'2026-12-16T04:50:00Z'),
  usd:observationsAt([9,8,7,8],'2026-12-16T04:50:00Z'),
  oi:{...observationsAt([8,7,6,9],'2026-12-16T01:00:00Z','十亿美元'),source:'OKX',frequency:'日度'},
}

test('research clock respects New York daylight saving, weekends and conservative rollover',()=>{
  assert.equal(researchDate(Date.parse('2026-06-15T20:59:59Z')),'2026-06-12')
  assert.equal(researchDate(Date.parse('2026-06-15T21:00:00Z')),'2026-06-15')
  assert.equal(researchDate(Date.parse('2026-12-14T21:59:59Z')),'2026-12-11')
  assert.equal(researchDate(Date.parse('2026-12-14T22:00:00Z')),'2026-12-14')
  assert.equal(researchDate(Date.parse('2026-12-13T20:00:00Z')),'2026-12-11')
})

test('source age, observation period and retrieval time remain independent',()=>{
  const s=market.btc
  assert.equal(freshness('btc',s,now).usable,true)
  assert.equal(freshness('btc',s,now+36*60000).label,'延迟')
  assert.equal(freshness('btc',{...s,retrievedAt:new Date(now+day).toISOString()},now+day).label,'已过期')
  assert.equal(freshness('btc',{...s,cached:true},now).usable,false)
  for (const asOf of ['2026-12-16','2026-12-15T21:59:00Z','2026-12-16T06:01:00Z','invalid']) {
    assert(!freshness('btc',{...s,asOf},now).usable)
  }
  assert.equal(bjTime(last),'时刻未收录')
  assert.equal(bjTime(last+'T20:00Z'),'2026-12-16 04:00:00')
  const monthly={points:[['2026-10-01',3]],frequency:'月度',asOf:'2026-10-01'}
  assert.equal(freshness('m2',monthly,now).period,'统计月 2026-10')
  assert.equal(freshness('m2',monthly,now).label,'按月披露')
  assert.equal(freshness('m2',monthly,now+31*day).label,'超过两个月')
  assert.equal(freshness('liquidity',{...monthly,frequency:'周度'},now).label,'超过两周')
  const etf={points:[['2026-12-11',0]],retrievedAt:new Date(now).toISOString()}
  assert.equal(freshness('etf',etf,now).period,'已披露交易日 2026-12-11')
  assert.equal(freshness('etf',etf,now).label,'跨日披露')
  assert.equal(freshness('etf',etf,now+day).label,'披露滞后 · 待核实')
  assert.equal(freshness('etf',{points:[[last,null]]},now).label,'缺测')
})

test('assessment separates evidence, counterevidence, and the next qualifying event',()=>{
  assert.match(riskContext(market,now).check,/实际利率同期回落/)
  assert.match(riskContext({...market,real:undefined},now).check,/缺少/)
  for (const vix of [undefined,{...market.vix,cached:true},{...market.vix,asOf:last+'T17:00:00Z'}]) {
    assert.match(riskContext({...market,vix},now).summary,/待确认/)
  }
  const event=(n,score)=>({iso:new Date(now+n).toISOString(),score})
  assert.deepEqual(nextEvent([event(0,5),event(20,5),event(5,3),event(10,4)],now),event(10,4))
  assert.equal(nextEvent([],now),undefined)
})

test('counts compare only adjacent complete intervals and exclude the live UTC bar',()=>{
  const [rates,dollar,oi]=observations(market,now)
  assert.deepEqual([rates.start,rates.end,rates.matches,rates.valid,rates.streak],['2026-12-14',last,2,2,2])
  assert.deepEqual([dollar.hit,dollar.matches,dollar.valid,dollar.streak],[true,1,1,1])
  assert.equal(oi.hit,false)
  const btc=observationsAt([90,100,110,80],market.btc.asOf)
  const alt=observations({...market,btc},now)
  assert.equal(alt[1].hit,false)
  assert.equal(alt[2].hit,true)
  assert.equal(alt[2].moves[0],10)
  assert.equal(alt[2].end,last)
})

test('an evolving OKX daily reading cannot trigger or change a prior alert',()=>{
  const btc=observationsAt([90,100,110,80],market.btc.asOf)
  const recent={...market.oi,asOf:last+'T16:00:00Z'}
  const check=oi=>observations({...market,btc,oi},now)[2]
  // No successor for the 15th, and the 14th has no consecutive predecessor.
  assert(!check({...recent,points:recent.points.slice(0,-1)}).hit)
  assert(!check({...market.oi,unit:'张'}).hit)
  assert(!check({...market.oi,source:'unknown'}).hit)
  for (const value of [3,12]) {
    const oi={...market.oi,points:[...market.oi.points.slice(0,3),[dates[3],value]]}
    assert.deepEqual([check(oi).hit,check(oi).end],[true,last])
  }
})

test('gaps on either or both sides, nulls, stale data and caches do not trigger alerts',()=>{
  const gap=s=>({...s,points:[s.points[0],s.points[2]]})
  const rates=patch=>observations({...market,...patch},now)[0]
  assert(!rates({us10y:gap(market.us10y)}).hit)
  assert(!rates({us10y:gap(market.us10y),nasdaq:gap(market.nasdaq)}).hit)
  assert(!rates({nasdaq:observationsAt([100,null,80],market.nasdaq.asOf)}).hit)
  assert(!rates({nasdaq:{...market.nasdaq,asOf:last+'T17:15:00Z'}}).hit)
  assert(!observations({...market,usd:{...market.usd,cached:true}},now)[1].hit)
  assert(!observations({...market,usd:observationsAt([9,8,7],last+'T23:00:00Z')},now)[1].hit)
  assert(!observations(market,now+7*day).some(item=>item.hit))
})

test('a comparison link uses the observation cutoff for both chart and correlation',()=>{
  const state={assets:['btc','usd'],days:90,window:20,hidden:[],lag:0,through:last}
  assert.deepEqual(comparisonState(...readRoute(routeHash('cross','usd',state)),market),state)
  const period=throughDate(market,state.assets,last)
  assert.equal(paired(period,state.assets,state).dates.at(-1),last)
  assert.equal(market.btc.points.at(-1)[0],'2026-12-16')
  assert.equal(comparisonState('home','','through=2026-02-31',market).through,undefined)
})

test('removing visible or hidden assets preserves all other hidden choices except the required sole survivor',()=>{
  const state={assets:['btc','nasdaq','usd','vix'],hidden:['usd','vix']}
  assert.deepEqual(removeAsset(state,'nasdaq'),{assets:['btc','usd','vix'],hidden:['usd','vix']})
  assert.deepEqual(removeAsset(state,'usd'),{assets:['btc','nasdaq','vix'],hidden:['vix']})
  assert.deepEqual(removeAsset(removeAsset(state,'nasdaq'),'btc'),{assets:['usd','vix'],hidden:['vix']})
})

test('translations preserve full publisher titles, periods and amounts, and fail closed on a different subject',()=>{
  const raw='Personal Income and Outlays, February 2026'
  const translated=reviewStory({title:raw,raw,source:'BEA',topic:'pce',score:5})
  assert.equal(translated.title,'美国 2026 年 2 月个人收入与支出')
  assert.equal(translated.raw,raw)
  assert.equal(translateHeadline('BLS',raw),undefined)
  assert.equal(translateHeadline('BEA',raw+' delayed'),undefined)
  assert.equal(translateHeadline('BEA','Personal Income and Outlays, Foo 2026'),undefined)
  assert.equal(translateHeadline('BLS','Consumer Price Index - November 2026'),'美国 2026 年 11 月消费者价格指数（CPI）')
  const headline='Live updates: Bitcoin slips to $12,345 as promising session for stocks turns ugly'
  assert.match(translateHeadline('CoinDesk',headline),/\$12,345/)
  assert.equal(translateHeadline('CoinDesk',headline+' (corrected)'),undefined)
  assert.equal(translateHeadline('CoinDesk',headline.replace('12,345','12,34')),undefined)
  assert.match(translateHeadline('CoinDesk','AI chip-backed debt climbs to $232 billion as tech stocks tumble'),/2320 亿美元/)
})

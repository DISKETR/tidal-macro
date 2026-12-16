import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {dailyPrices} from '../ui/closed.js'
import {analogs,compareDay,distribution,featureAt,nonOverlapping,outcome} from '../ui/analogs.js'
import {day,utcDate} from '../ui/freshness.js'
import {readMarketSeries} from '../ui/market.js'
import {comparisonState,readRoute,routeHash} from '../ui/state.js'

const data=JSON.parse(readFileSync('public/store/market.json'))
const market=readMarketSeries(data)
const clock=Date.parse(data.asOf)
const at=date=>Date.parse(date)
const approx=(actual,expected)=>assert(Math.abs(actual-expected)<1e-8,actual+' vs '+expected)

test('BTC uses the UTC day end, bounded by query, source, collection and snapshot independently',()=>{
  const date='2025-07-01',t=at(date)
  const rows=[[date,100],[utcDate(t+day),200]]
  const series={...market.btc,points:rows}
  const midnight=t+day
  assert.equal(dailyPrices('btc',series,midnight-1).prices.size,0)
  assert.deepEqual([...dailyPrices('btc',series,midnight).prices],[[t,100]])
  for (const key of ['asOf','retrievedAt','snapshotAt']) {
    const price=value=>dailyPrices('btc',{...series,[key]:value},clock)
    assert.equal(price('2025-07-02T07:59:59+08:00').prices.size,0)
    assert.equal(price('2025-07-02T08:00:00+08:00').prices.get(t),100)
    for (const bad of [undefined,date,date+'T12:00:00','2025-02-29T00:00:00Z']) {
      assert.match(price(bad).issue,/时点/)
    }
  }
  const tooEarly=analogs(market,midnight-1,{matchDate:date})
  assert(!tooEarly.target)
  assert.equal(analogs(market,midnight,{matchDate:date}).target.date,date)
  assert.match(analogs(market,clock,{matchDate:'2026-02-30'}).issue,/格式/)
})

test('VIX and Nasdaq closes differ in winter and summer. No day can borrow a later close',()=>{
  for(const [date,hour] of [['2026-01-14',21],['2026-07-14',20]]) {
    const t=at(date)
    for(const [key,minutes] of [['nasdaq',0],['vix',15]]) {
      const cutoff=t+(hour*60+minutes)*60000
      const series={...market[key],points:[[date,70]]}
      const map=asOf=>dailyPrices(key,{...series,asOf:new Date(asOf).toISOString()},clock).prices
      assert.equal(map(cutoff-1).size,0)
      assert.equal(map(cutoff).get(t),70)
      assert.equal(dailyPrices(key,series,cutoff-1).prices.size,0)
      assert(!analogs({...market,[key]:{...market[key],asOf:new Date(cutoff-1).toISOString()}},
        clock,{matchDate:date}).target)
    }
  }
  assert(!analogs(market,clock,{matchDate:'2026-12-05'}).target)
  assert(analogs(market,clock,{matchDate:'2026-12-05',btcOnly:true}).target)
})

test('bad provenance or a failed feed never silently changes the selected factors',()=>{
  for (const patch of [{source:'OKX'},{frequency:'小时'},{unit:'USDT'},{url:''},{derived:true},{cached:true},{points:null}]) {
    const r=analogs({...market,btc:{...market.btc,...patch}},clock)
    assert(r.issue && !r.target && !r.rows.length)
  }
  const sourceError=readMarketSeries({...data,errors:{nasdaq:'沿用旧观测'}})
  assert(analogs(sourceError,clock).issue)
  assert(analogs(sourceError,clock,{btcOnly:true}).target)
  const fixed={matchDate:'2026-10-30'}
  const other={btc:market.btc,nasdaq:market.nasdaq,vix:market.vix,
    cpi:{points:[['2026-10-30',999]]},funding:null,etf:null}
  assert.deepEqual(analogs(market,clock,fixed),analogs(other,clock,fixed))
})

test('features use positive unique consecutive closes and the exact preceding US weekday',()=>{
  const t=at('2026-11-09') // Monday
  const p=[100,100,100,100,100,100,100,107].map((v,i)=>[utcDate(t+(i-7)*day),v])
  const prices=points=>dailyPrices('btc',{...market.btc,points},clock).prices
  const book={btc:prices([...p].reverse()),nasdaq:new Map([[t-3*day,200],[t,198]]),vix:new Map([[t,23]])}
  const raw=featureAt(book,t,false)
  for(const [i,v] of [7,7,Math.sqrt(6),23,-1].entries()) approx(raw.values[i],v)
  for(const v of [0,-1,null,'100',Infinity,NaN]) {
    const rows=p.map(([d,x],i)=>[d,i===3?v:x])
    assert.equal(featureAt({...book,btc:prices(rows)},t,false),null)
  }
  assert(!featureAt({...book,btc:prices([...p,p[3]])},t,true))
  assert(!featureAt({...book,btc:prices(p.slice(1))},t,true))
  book.nasdaq.delete(t-3*day)
  book.nasdaq.set(t-4*day,200)
  assert(!featureAt(book,t,false))
  assert(featureAt(book,t,true))
})

test('both percentile ranks are strictly pre-candidate, with half ties, raw caps and no flat references',()=>{
  const t=at('2024-08-01')
  const candidate={t,values:[1,1,1]}
  const query={t:t+38*day,values:[1,1.1,1]}
  const past=Array.from({length:300},(_,i)=>({t:t-(i+1)*day,values:Array(3).fill(i%3)}))
  const score=compareDay(candidate,query,past)
  assert(score.qualifies)
  approx(score.gaps[1].rank,50)
  approx(score.gaps[1].targetRank,200/3)
  approx(score.distance,50/9)
  assert.deepEqual(compareDay(candidate,query,[...past,candidate,{t:t-366*day,values:[-1,-1,-1]},
    {t:t+day,values:[90,80,70]},query]),score)
  assert(!compareDay(candidate,query,past.slice(1)))
  assert(!compareDay(candidate,query,past.map(r=>({...r,values:[1,1,1]}))))
  assert(!compareDay(candidate,{...query,t:t+37*day},past))
  assert(!compareDay({...candidate,values:[3,1,1]},{...query,values:[10,1,1]},past).qualifies)
  assert(!compareDay({...candidate,values:[-.01,1,1]},{...query,values:[.01,1,1]},past).qualifies)
})

test('the 40-point limit includes exact boundary ranks before rounding',()=>{
  const t=at('2025-05-01')
  const reference=Array.from({length:365},(_,i)=>({t:t-(i+1)*day,values:Array(3).fill(i/100)}))
  const candidate={t,values:[.935,1,1]}
  const query={t:t+38*day,values:[2.395,1,1]}
  // 94 and 240 ranks apart by 146/365. Subtracting two floating-point
  // percentiles separately yields 40.00000000000001.
  const exact=compareDay(candidate,query,reference)
  assert.equal(exact.gaps[0].gap,40)
  assert(exact.qualifies)
  assert(!compareDay(candidate,{...query,values:[2.405,1,1]},reference).qualifies)
})

// Only day 307 has both 300 earlier vectors and the required 38-day
// separation. Its forward prices must never enter its eligibility or score.
function fixture() {
  const start=at('2021-01-01')
  const points=Array.from({length:346},(_,i)=>[utcDate(start+i*day),100+3*Math.sin(i%38)])
  const now=start+346*day
  const stamp=new Date(now).toISOString()
  const series={btc:{...market.btc,points,asOf:stamp,retrievedAt:stamp,snapshotAt:stamp}}
  const run=()=>analogs(series,now,{btcOnly:true,matchDate:points[345][0]})
  return {points,run}
}

test('changing all later prices outside a fixed query leaves the candidate and distance untouched',()=>{
  const {points,run}=fixture()
  const before=run()
  assert.equal(before.rows.length,1)
  const {outcomes,...match}=before.rows[0]
  assert.equal(match.date,points[307][0])
  assert.equal(match.score,100)
  for(let i=308;i<=337;i++) points[i][1]*=i%2 ? 1.8 : .3
  const after=run()
  const {outcomes:changed,...again}=after.rows[0]
  assert.deepEqual(again,match)
  assert.deepEqual(before.target,after.target)
  for(const n of [1,7,30]) assert.notEqual(changed[n].change,outcomes[n].change)
})

test('gaps within an outcome change only affected denominators, including when both endpoints exist',()=>{
  const {points,run}=fixture()
  points[310][1]=null
  let report=run()
  assert.equal(report.rows.length,1)
  assert.equal(report.rows[0].score,100)
  assert.deepEqual(report.distributions.map(d=>d.n),[1,0,0])
  assert.equal(report.distributions[1].median,undefined)
  points[308][1]=null
  report=run()
  assert.deepEqual(report.distributions.map(d=>d.n),[0,0,0])
  assert.equal(report.rows[0].score,100)
  points[80][1]=null
  assert.equal(run().compared,0)
})

test('historical queries ignore all post-query observations, including the query’s own outcome',()=>{
  const matchDate='2026-10-30'
  const original=analogs(market,clock,{matchDate})
  assert.equal(original.rows.length,10)
  const changed=structuredClone(market)
  for(const key of ['btc','nasdaq','vix']) {
    for(const row of changed[key].points) if (row[0]>matchDate) row[1]*=7
  }
  assert.deepEqual(analogs(changed,clock,{matchDate}),original)
  assert.deepEqual(analogs(market,at(matchDate)+day,{matchDate}),original)
  for(const item of original.rows) {
    assert(item.t+38*day<=original.target.t)
    assert(item.n>=180 && item.gaps.length===5)
    assert(item.score>=80 && item.score<=100)
  }
  // Recompute the same candidate vs a frozen, independent query after
  // dropping every later point, even the query and all other candidates.
  const candidate=original.rows[0]
  const slice=analogs(market,candidate.t+day,{matchDate:candidate.date})
  const book=Object.fromEntries(slice.inputs.map(s=>[s.key,s.prices]))
  const history=[...book.btc.keys()].map(time=>featureAt(book,time,false)).filter(Boolean)
  const {outcomes,...frozen}=candidate
  assert.deepEqual(compareDay(slice.target,original.target,history),frozen)
})

test('overlap removal keeps best first, earlier ties, both sides of the boundary and at most ten',()=>{
  const row=(d,distance,qualifies=true)=>({t:d*day,distance,qualifies})
  const many=Array.from({length:12},(_,i)=>row(500+38*i,10+i))
  const chosen=nonOverlapping([row(75,1),row(37,2),row(0,1),row(76,3),row(38,0),row(200,0,false),...many])
  assert.equal(chosen.length,10)
  assert.deepEqual(chosen.slice(0,3).map(r=>r.t/day),[38,0,76])
  assert.equal(chosen.at(-1).t/day,500+38*6)
  assert.deepEqual(nonOverlapping([row(1,5),row(0,5)]),[row(0,5)])
})

test('drawdown includes the anchor and running peaks, win rate excludes flat returns',()=>{
  const closes=new Map([100,120,90,110].map((v,i)=>[i*day,v]))
  assert(!outcome(closes,0,3,day))
  const up=outcome(closes,0,3,3*day),down=outcome(closes,day,1,3*day)
  approx(up.change,10)
  approx(up.drawdown,25)
  approx(down.change,-25)
  approx(down.drawdown,25)
  const rows=[up,down,null,{change:0,drawdown:0},{change:2,drawdown:1}]
    .map(o=>({outcomes:{1:o}}))
  const stats=distribution(rows,1)
  assert.deepEqual(stats,{days:1,n:4,median:1,min:-25,max:10,up:2,share:50,worst:25,returns:[-25,0,2,10]})
  assert.equal(distribution(rows.slice(0,4),1).median,0)
})

test('date and model stay local to the similar-history route and do not overwrite chart settings',()=>{
  const state={...comparisonState('home','','',market),through:'2025-12-01',matchDate:'2026-10-30',btcOnly:true}
  const hash=routeHash('replay','similar',state)
  assert.deepEqual(comparisonState(...readRoute(hash),market),state)
  for(const [page,id] of [['replay','us22'],['cross','nasdaq'],['home','']]) {
    const link=routeHash(page,id,state)
    assert(!link.includes('mode=') && !link.includes('date='))
    assert(link.includes('through=2025-12-01'))
  }
})

test('confirmed cash early closes require ordered source, collection, snapshot and viewing time',()=>{
  const d='2026-11-27', t=at(d), now=at(d+'T18:01:00Z')
  for (const key of ['nasdaq','spx','qqq']) {
    const series={...market[key],points:market[key].points.filter(([date])=>date<=d),
      asOf:d+'T18:00:01Z',retrievedAt:d+'T18:00:08Z',snapshotAt:d+'T18:00:12Z'}
    const prior=series.points.at(-2)
    const close=series.points.at(-1)
    assert.equal(close[0],d)
    const prices=patch=>dailyPrices(key,{...series,...patch},now).prices
    assert.equal(prices({}).get(t),close[1],key)
    for (const patch of [
      {asOf:d+'T17:59:59Z'}, // just before the exchange's confirmed 13:00 ET close
      {asOf:d+'T18:00:10Z'}, // quoted after acquisition marker, despite both being after 13:00
      {snapshotAt:d+'T18:00:05Z'}, // collection after its envelope
      {snapshotAt:d+'T18:02:00Z'}, // envelope from the future
    ]) {
      assert(!prices(patch).has(t),key+' '+JSON.stringify(patch))
      assert.equal(prices(patch).get(at(prior[0])),prior[1],key+' prior observation')
    }
  }
})

test('a historical analog query bounds the calculation without pretending the snapshot predates the selected day',()=>{
  const date='2026-11-27'
  const input={...market.nasdaq,asOf:date+'T18:00:01Z',retrievedAt:date+'T18:00:08Z',
    points:market.nasdaq.points.filter(([d])=>d<=date)}
  const markets={...market,nasdaq:input}
  assert(at(input.snapshotAt)>at(date)+day)
  const result=analogs(markets,clock,{matchDate:date})
  const prices=result.inputs.find(({key})=>key==='nasdaq').prices
  assert.equal(prices.get(at(date)),input.points.at(-1)[1])
  assert(!prices.has(at(date)+day))
  // This Wednesday-to-Friday sequence has no preceding Thursday close;
  // validating the input row should not manufacture an analog vector.
  assert.equal(result.target,undefined)
  const older={matchDate:'2026-10-30'}
  const original=analogs(market,clock,older)
  const through=analogs(markets,clock,older)
  assert.equal(through.target.date,older.matchDate)
  assert.deepEqual(through.target,original.target)
  assert.deepEqual(through.rows,original.rows)
})

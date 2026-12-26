import assert from 'node:assert/strict'
import test from 'node:test'
import {nvdaDaily} from '../ui/nvdaDaily.js'
import {readMarketSeries} from '../ui/market.js'

const now=Date.parse('2026-12-26T13:07:36Z')
const dates=['2026-12-10','2026-12-11','2026-12-14','2026-12-15','2026-12-16','2026-12-17',
  '2026-12-18','2026-12-21','2026-12-22','2026-12-23','2026-12-24']
const ids=['nvda','soxx','nasdaq']
const meta=[
  ['NVDA','英伟达','USD'],['SOXX','iShares 半导体 ETF SOXX','USD'],['^IXIC','纳斯达克综合','点']
]
function fixture(values=[104,102,101],days=dates,clock='2026-12-24T18:00:00Z',errors={}) {
  const series={}
  ids.forEach((key,i)=>{
    const [symbol,name,unit]=meta[i]
    series[key]={name,unit,source:'Yahoo Finance · '+symbol,frequency:'日线',
      url:'https://finance.yahoo.com/quote/'+encodeURIComponent(symbol)+'/',
      asOf:clock,retrievedAt:clock,points:days.map((d,j)=>[d,j===days.length-1?values[i]:100])}
  })
  return readMarketSeries({series,errors,asOf:clock})
}
const first=m=>nvdaDaily(m,now).rows[0]
function insufficient(row) {
  assert.equal(row.verdict,'证据不足')
  assert.ok(row.issue && row.reason && row.counter)
}

test('ten scheduled sessions in descending order use the same adjacent price pair',()=>{
  const m=fixture(),before=structuredClone(m)
  const daily=nvdaDaily(m,Date.parse('2026-12-24T18:00:00Z'))
  assert.equal(daily.end,dates.at(-1))
  assert.equal(daily.issue,'')
  assert.equal(daily.rows.length,10)
  assert.deepEqual(daily.rows.map(r=>r.date),dates.slice(1).reverse())
  assert.deepEqual(daily.rows.map(r=>r.from),dates.slice(0,-1).reverse())
  const r=daily.rows[0]
  assert.deepEqual([r.nvda,r.soxx,r.nasdaq,r.vsSoxx,r.vsNasdaq],[4,2,1,2,3])
  assert.equal(r.verdict,'利多')
  assert.equal(r.close,104)
  for (const k of ids) {
    const {source,url,asOf,retrievedAt,snapshotAt}=m[k]
    assert.deepEqual(daily.sources[k],{source,url,asOf,retrievedAt,snapshotAt,issue:''})
  }
  assert.deepEqual(m,before)
})

test('three-way confirmation, disagreement, flat and unavailable evidence are distinct',()=>{
  for (const [values,verdict] of [
    [[103,102,98],'利多'],[[97,98,99],'利空'],[[101,102,97],'分歧'],
    [[99,101,98],'分歧'],[[100,100,100],'中性'],[[102,102,101],'中性'],
    [[100,101,99],'分歧'],[[100.00000001,100,100],'利多']
  ]) {
    const r=first(fixture(values))
    assert.equal(r.verdict,verdict,String(values))
    assert.ok(r.reason && r.counter)
    assert.equal(r.issue,'')
  }
  const mixed=first(fixture([101,102,97]))
  assert.match(mixed.reason,/上涨/)
  assert.match(mixed.counter,/跑输 SOXX/)
  for (const k of ids) {
    const m=fixture()
    delete m[k]
    const r=first(m)
    insufficient(r)
    assert.equal(r[k],null)
    assert.equal(r.close,k==='nvda'?null:104)
    if (k!=='nasdaq') assert.equal(r.vsSoxx,null)
    if (k!=='soxx') assert.equal(r.vsNasdaq,null)
  }
})

test('Eastern regular closes, DST, half days and holidays use the actual session calendar',()=>{
  for (const [today,prior,close] of [
    ['2026-12-24','2026-12-23','18:00'],['2026-11-27','2026-11-25','18:00'],
    ['2026-03-09','2026-03-06','20:00'],['2026-11-02','2026-10-30','21:00'],
    ['2025-07-03','2025-07-02','17:00'],['2027-07-06','2027-07-02','20:00']
  ]) {
    const stamp=today+'T'+close+':00Z',t=Date.parse(stamp)
    const m=fixture(undefined,[prior,today],stamp)
    assert.equal(nvdaDaily(m,t-1).end,prior)
    const r=nvdaDaily(m,t).rows[0]
    assert.deepEqual([r.date,r.from,r.verdict],[today,prior,'利多'])
    const early=fixture(undefined,[prior,today],new Date(t-1).toISOString())
    insufficient(nvdaDaily(early,t+3600000).rows[0])
  }
  for (const day of ['25','26','27']) assert.equal(nvdaDaily(fixture(),Date.parse('2026-12-'+day+'T22:00Z')).end,'2026-12-24')
  for (const t of [NaN,Infinity,null,now+'',0,Date.UTC(2030,0,1)]) {
    const daily=nvdaDaily(fixture(),t)
    assert.equal(daily.end,null)
    assert.deepEqual(daily.rows,[])
    assert.ok(daily.issue)
  }
})

test('an intraday tail never matures by waiting and an old close is never shifted to today',()=>{
  const t=Date.parse('2026-12-24T17:59:00Z')
  const m=fixture(undefined,dates,new Date(t).toISOString())
  const prior=nvdaDaily(m,t)
  assert.equal(prior.end,'2026-12-23')
  assert.equal(prior.rows[0].verdict,'中性')
  insufficient(first(m))
  assert.match(first(m).issue,/收盘/)
  assert.equal(first(m).close,null)
  const later=nvdaDaily(fixture(),Date.parse('2026-12-28T21:00:00Z'))
  assert.equal(later.end,'2026-12-28')
  insufficient(later.rows[0])
  assert.equal(later.rows[1].date,'2026-12-24')
  assert.equal(later.rows[1].verdict,'利多')
  assert.ok(later.issue)
  const weekend=nvdaDaily(fixture(),Date.parse('2026-12-27T14:00:00Z'))
  assert.match(weekend.issue,/过期/)
  assert.equal(weekend.end,'2026-12-24')
})

test('never splice different receipts or accept forged identities, bad clocks or cached legs',()=>{
  for (const k of ids) {
    for (const patch of [{name:'other'},{unit:'BTC'},{source:'Yahoo Finance · QQQ'},
      {url:'https://example.org/'},{frequency:'分钟'},{derived:true},{cached:true},{cached:'false'},
      {failedYears:1},{failedYears:['2026']},{asOf:'2026-12-24'},{asOf:'2026-02-30T21:00:00Z'},
      {asOf:'2026-12-23T21:00:00Z'},{asOf:'2026-12-24T00:00:00Z'},
      {asOf:'2026-12-24T18:00:00.000001Z'},{retrievedAt:'2026-12-24T18:00:01Z'},
      {snapshotAt:'2026-12-26T13:07:36.000001Z'},{snapshotAt:'2026-12-24T18:01:00Z'}]) {
      const m=fixture()
      Object.assign(m[k],patch)
      const daily=nvdaDaily(m,now)
      insufficient(daily.rows[0])
      assert.doesNotMatch(JSON.stringify(daily),/example\.org/)
    }
    insufficient(first(fixture(undefined,dates,undefined,{[k]:'offline'})))
  }
})

test('gaps, duplicates, invalid quotes and large discontinuities are not bridged',()=>{
  for (const mutate of [
    p=>p.splice(-2,1),p=>p.splice(-2,0,[dates.at(-2),101]),p=>p.at(-2)[1]=0,
    p=>p.at(-2)[1]=Infinity,p=>p.at(-2)[1]='100',p=>p.at(-2).push(1),
    p=>p.at(-2)[0]='2026-02-31',p=>p.at(-2)[1]=20
  ]) {
    const m=fixture()
    mutate(m.soxx.points)
    const [latest,prior,older]=nvdaDaily(m,now).rows
    insufficient(latest)
    insufficient(prior)
    assert.equal(latest.soxx,null)
    assert.equal(latest.nvda,4)
    assert.equal(latest.vsNasdaq,3)
    assert.equal(older.verdict,'中性')
  }
  for (const value of [0,null,-1,NaN,true,'1',Infinity]) insufficient(first(fixture([value,99,98])))
  for (const append of [null,[],['2026-12-25',105],['2026-12-24',100],['2026-12-28',109]]) {
    const m=fixture()
    m.nvda.points.push(append)
    insufficient(first(m))
  }
})

test('equal proportional changes on decimal closes do not manufacture strength',()=>{
  const m=fixture([110,111.1,101])
  m.soxx.points.at(-2)[1]=101
  const r=first(m)
  assert.equal(r.vsSoxx,0)
  assert.equal(r.verdict,'中性')
  m.nvda.points.at(-1)[1]=1e9+1
  assert.equal(first(m).close,null)
})

test('absolute benchmark reversals remain visible when both spreads confirm the stock',()=>{
  for (const [values,verdict,sector,index] of [
    [[101,99,100.5],'利多','下跌',null],[[102,101,99],'利多',null,'下跌'],
    [[98,101,102],'利空','上涨','上涨'],[[98,99,100],'利空',null,null],
    [[103,102,101],'利多',null,null]
  ]) {
    const r=first(fixture(values))
    assert.equal(r.verdict,verdict)
    assert.equal(r.counter.includes('SOXX 当日'),!!sector)
    assert.equal(r.counter.includes('纳指当日'),!!index)
    if (sector) assert.ok(r.counter.includes('SOXX 当日'+sector+'，行业与个股方向不同'))
    if (index) assert.ok(r.counter.includes('纳指当日'+index+'，大盘与个股方向不同'))
  }
})

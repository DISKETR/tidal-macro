import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import archive from '../content/sector-closes.json' with {type:'json'}
import {compareStocks,sectorOptions,sectorComparison} from '../ui/sectors.js'
import {dailyPrices,stockDay} from '../ui/closed.js'
import {readMarketSeries,stocks} from '../ui/market.js'
import {comparisonState,readRoute,routeHash} from '../ui/state.js'

const old=JSON.parse(readFileSync('public/store/market.json','utf8'))
const m=readMarketSeries(old)
const now=Date.parse('2026-12-15T06:00Z')
const memory={group:'memory',basis:'cpi26',sessions:5}
const tech={group:'tech',basis:'snapshot',days:30}
const approx=(actual,expected)=>assert(Math.abs(actual-expected)<1e-7)
const read=(options,data=m)=>compareStocks(data,now,options)
const close=(k,date)=>m[k].points.find(([d])=>d===date)[1]

test('the CPI baseline precedes the release, endpoints count actual sessions and spreads use percentage points',()=>{
  const result=read(memory,{})
  assert.equal(result.event.iso,'2026-11-10T13:30Z')
  assert.deepEqual(result.dates,['2026-11-09','2026-11-10','2026-11-11','2026-11-12','2026-11-13','2026-11-16'])
  assert.deepEqual(result.rows.map(r=>r.symbol),['MU','SNDK','SOXX','QQQ'])
  const [mu,sndk,soxx,qqq]=result.rows
  approx(mu.change,(719.02001953/733.15002441-1)*100)
  approx(sndk.change,(101.13874817/110.81375122-1)*100)
  approx(qqq.change,(close('qqq','2026-11-16')/close('qqq','2026-11-09')-1)*100)
  approx(mu.industry,mu.change-soxx.change)
  approx(mu.relative,mu.change-qqq.change)
  assert.equal(qqq.relative,0)
  for (const r of result.rows) assert.equal(r.values[0],0)
  assert.equal(read({...memory,sessions:1}).dates.at(-1),'2026-11-10')
  const longer=read({...memory,sessions:20})
  assert.equal(longer.dates.at(-1),'2026-12-08')
  assert(!longer.dates.includes('2026-11-26'))
  assert(longer.dates.includes('2026-11-27'))
  assert.deepEqual(longer.rows[1].splits,[['2026-11-20','8:1']])
  assert.deepEqual(longer.rows[2].splits,[])
  approx(longer.rows[1].change,100*(89.59999847/110.81375122-1))
})

test('the December archive has only three sessions and never borrows a quote from another source',()=>{
  const dec={...memory,basis:'nov26'}
  assert.equal(read(dec).available,3)
  assert.match(read(dec).issue,/不能计算第 5 日/)
  assert(!read({...dec,sessions:20}).rows)
  assert.deepEqual(read({...dec,sessions:1}).dates,['2026-12-09','2026-12-10'])
  assert(!read({...memory,through:'2026-11-13'}).rows)
  assert(!compareStocks(m,Date.parse('2026-11-16T20:59:59Z'),memory).rows)
  assert.equal(compareStocks(m,Date.parse('2026-11-16T21:00:00Z'),memory).dates.length,6)
  for (const breakRecord of [
    r=>{r.dates.splice(1,1)},r=>{r.field='adjclose'},r=>{delete r.assets.SNDK},
    r=>{r.assets.MU.closes[2]=null},r=>{r.assets.SOXX.closes[3]=0},
  ]) {
    const copy=structuredClone(archive)
    breakRecord(copy)
    assert(!compareStocks(m,now,memory,copy).rows)
  }
})

test('all five legacy symbols share the archived daily close basis on overlapping dates',()=>{
  for (const key of ['nvda','tech','qqq','mstr','ibit']) {
    for (const [i,date] of archive.dates.entries()) {
      const row=m[key].points.find(([d])=>d===date)
      if (row) assert.equal(row[1],archive.assets[stocks[key]].closes[i])
    }
  }
  const result=read(tech)
  assert.deepEqual(result.rows.map(r=>r.symbol),['NVDA','XLK','QQQ'])
  assert.equal(result.dates[0],'2026-11-11')
  assert.equal(result.dates.at(-1),'2026-12-11')
  assert.equal(result.benchmark,'XLK')
  approx(result.rows[0].industry,result.rows[0].change-result.rows[1].change)
  assert.equal(result.rows[1].industry,null)
  const crypto=read({...tech,group:'crypto'})
  assert.equal(crypto.benchmark,'IBIT')
  approx(crypto.rows[0].industry,crypto.rows[0].change-crypto.rows[1].change)
  assert.match(read({...tech,group:'crypto',days:1825}).issue,/共同历史不足/)
  const older=read({...tech,through:'2026-11-06'})
  assert.equal(older.dates.at(-1),'2026-11-06')
  assert(older.rows.every(r=>r.prices.at(-1)===close(r.key,'2026-11-06')))
  assert.match(read({...tech,group:'memory'}).issue,/MU.*SNDK.*SOXX/)
})

test('memory snapshots accept the same optional series shape, with no pre-listing SNDK prices',()=>{
  const inputs={}
  for (const key of ['mu','sndk','soxx','qqq']) {
    const symbol=stocks[key]
    inputs[key]={...m.qqq,source:'Yahoo Finance · '+symbol,url:'https://finance.yahoo.com/quote/'+symbol+'/',
      points:archive.dates.map((d,i)=>[d,archive.assets[symbol].closes[i]])}
  }
  const window=read({...tech,group:'memory',days:7},inputs)
  assert.deepEqual(window.dates,['2026-12-04','2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'])
  assert.equal(window.rows[2].prices.at(-1),archive.assets.SOXX.closes.at(-2))
  const listing={...inputs.sndk,points:[['2025-02-13',1],['2025-02-24',2]]}
  assert.deepEqual([...dailyPrices('sndk',listing,now).prices],[[Date.parse('2025-02-24'),2]])
})

test('US close limits respect New York DST, partial last rows and all three timestamps',()=>{
  for (const [d,hour] of [['2026-12-11','21'],['2026-07-14','20']]) {
    const t=Date.parse(d+'T'+hour+':00:00Z')
    assert(stockDay(t-1)<d)
    assert.equal(stockDay(t),d)
    for (const field of ['asOf','retrievedAt','snapshotAt']) {
      const source={...m.qqq,[field]:new Date(t-1).toISOString()}
      assert(!dailyPrices('qqq',source,now).prices.has(Date.parse(d)))
      assert(dailyPrices('qqq',{...source,[field]:new Date(t).toISOString()},now).prices.has(Date.parse(d)))
    }
  }
  const partial=read(tech,{...m,nvda:{...m.nvda,asOf:'2026-12-11T20:59:59Z'}})
  assert.equal(partial.dates.at(-1),'2026-12-10')
  assert(partial.staggered)
  assert(read(tech).older===false)
  assert(compareStocks(m,now+30*86400000,tech).older)
})

test('do not splice gaps, inconsistent calendars or probable split discontinuities into a return',()=>{
  const i=m.tech.points.findIndex(([d])=>d==='2026-12-01')
  for (const mutate of [
    p=>p.splice(i,1),p=>p.push(p[i]),p=>{p[i][1]=NaN},p=>{p[i][1]*=2},
    p=>p.push(['2026-11-26',100]),p=>p.splice(i),
  ]) {
    const input=structuredClone(m.tech)
    mutate(input.points)
    assert(!read(tech,{...m,tech:input}).rows)
  }
  for (const patch of [{frequency:'周线'},{source:'其他'},{unit:'点'},{url:null},{asOf:'2026-12-11'},{cached:true}]) {
    const result=read(tech,{...m,nvda:{...m.nvda,...patch}})
    assert(!result.rows && result.issue.includes('NVDA'))
  }
  assert(!read(tech,readMarketSeries({...old,errors:{nvda:'回退'}})).rows)
  assert(read(tech,readMarketSeries({...old,errors:{mu:'回退'}})).rows)
})

test('sector links retain the conventional comparison and isolate group, event and horizon',()=>{
  const original=comparisonState('cross','nasdaq','days=90&assets=btc,nasdaq,tech&hidden=tech&lag=3',m)
  const options={group:'crypto',basis:'nov26',sessions:20}
  const hash=routeHash('cross','sectors',{...original,...options})
  const actual=comparisonState(...readRoute(hash),m)
  assert.deepEqual(actual,{...original,...options})
  assert.deepEqual(comparisonState(...readRoute(routeHash('cross','nasdaq',actual)),m),original)
  assert.deepEqual(sectorOptions(new URLSearchParams('group=__proto__&basis=bogus&sessions=3')),
    {group:'memory',basis:'snapshot',sectorDays:30,sessions:5})
})

test('a bare link defaults to 30 calendar days and never borrows the CPI archive for old snapshots',()=>{
  const route=query=>comparisonState('cross','sectors',query,m)
  const state=route('')
  assert.equal(state.group,'memory')
  assert.equal(state.basis,'snapshot')
  assert.equal(state.sectorDays,30)
  const result=sectorComparison(m,now,state)
  assert.equal(result.fixed,false)
  assert.equal(result.current,false)
  assert.match(result.issue,/MU.*SNDK.*SOXX/)
  assert.equal(result.rows,undefined)
  const techResult=sectorComparison(m,now,route('group=tech'))
  assert.equal(techResult.dates[0],'2026-11-11')
  assert.equal(techResult.dates.at(-1),'2026-12-11')
  assert.equal(techResult.historyOnly,true)
  const fixed=sectorComparison({},now,route('group=memory&basis=cpi26&sessions=5&through=2026-11-16'))
  assert.equal(fixed.fixed,true)
  assert.equal(fixed.current,false)
  assert.deepEqual(fixed.rows,read(memory).rows)
  assert(!sectorComparison({},now,route('basis=cpi26&sessions=5&through=2026-11-13')).rows)
  assert.deepEqual(sectorComparison({},now,route('basis=nov26&sessions=1')).dates,['2026-12-09','2026-12-10'])
})

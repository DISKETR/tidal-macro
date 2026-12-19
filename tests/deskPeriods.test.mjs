import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {readIex} from '../ui/stockResearch/publicIexModel.js'
import {deskPeriods,deskMeans} from '../ui/stockResearch/deskPeriods.js'
import {regularBreaks} from '../ui/watchPeriodPresentation.js'

const seed=JSON.parse(readFileSync(new URL('../content/stock-iex-start.json',import.meta.url),'utf8'))
const minute=60_000
const at=(h,n)=>new Date(Date.parse(h.requestedStart)+n*minute).toISOString().replace('.000Z','.000000Z')
const dataFor=(name='NVDA')=>readIex(name,structuredClone(seed[name]))
const five=data=>deskPeriods(data)['5Min']
const total=rows=>rows.reduce((sum,b)=>sum+b.volume,0)
const bounds=rows=>rows.map(seg=>seg.map(p=>p.time))
const snapshot=(n)=>{
  const raw=structuredClone(seed.NVDA),h=raw.history
  h.postCloseReconciled=false
  h.requestedEnd=h.fetchedThrough=h.asOf=h.regularBarEvidence.asOf=at(h,n)
  h.bars=h.bars.slice(0,Math.ceil(n))
  h.regularBarEvidence.verifiedTimes=h.bars.map(b=>b.time)
  return readIex('NVDA',raw)
}

for(const symbol of ['AAPL','NVDA'])test(symbol+' — 78 session-anchored, independently checked five-minute candles',()=>{
  const data=dataFor(symbol),before=structuredClone(data)
  const periods=deskPeriods(data),result=periods['5Min'],h=data.history
  assert.deepEqual(data,before)
  for(const [key,value] of Object.entries(data.periods))assert.equal(periods[key],value)
  assert.equal(result.status,'available')
  assert.equal(result.timeframe,'5Min')
  assert.equal(result.baseTimeframe,'1Min')
  assert.equal(result.chartKind,'candles')
  assert.equal(result.rows.length,78)
  assert.equal(regularBreaks(result.rows,result.withheldBuckets).size,0)
  for(const [i,b] of result.rows.entries()){
    const source=h.bars.slice(i*5,i*5+5)
    assert.deepEqual([b.time,b.endTime,b.open,b.high,b.low,b.close,b.volume],
      [at(h,i*5),at(h,i*5+5),source[0].open,Math.max(...source.map(x=>x.high)),
       Math.min(...source.map(x=>x.low)),source.at(-1).close,total(source)])
    assert.ok(b.intervalEnded&&!b.slotsMissing&&!b.inProgress)
  }
  for(const [key,length] of [['intraday',390],['5Min',78],['15Min',26],['1Hour',6],['4Hour',1]]){
    const rows=periods[key].rows
    for(const n of [5,10,20])for(const measure of ['close','volume']){
      const result=deskMeans(rows,n,measure)
      assert.equal(result.n,n)
      const points=result.segments.flat()
      assert.equal(points.length,Math.max(0,length-n+1),key+'/'+measure+'/'+n)
      for(const [i,p] of points.entries()){
        assert.equal(p.time,Date.parse(rows[i+n-1].time))
        assert.equal(p.value,rows.slice(i,i+n).reduce((sum,b)=>sum+b[measure],0)/n)
      }
    }
  }
})

test('a sparse stock retains real shares, empty intervals stay empty and interrupted averages restart',()=>{
  const sparse=deskPeriods(dataFor('RAM')),rows=sparse['5Min'].rows
  assert(rows.length>0&&rows.length<78)
  assert(rows.some(b=>b.slotsMissing))
  assert.equal(total(rows),total(sparse.intraday.rows))
  assert(regularBreaks(rows).size>0)
  assert.deepEqual(deskMeans(rows,5).segments,[])
  const raw=structuredClone(seed.NVDA),h=raw.history
  h.bars.splice(31,1)
  h.regularBarEvidence.verifiedTimes=h.bars.map(b=>b.time)
  const x=five(readIex('NVDA',raw)).rows.slice(0,13)
  assert.equal(x[6].baseSlotsObserved,4)
  assert.equal(x[6].volume,total(h.bars.slice(30,34)))
  assert(x[6].slotsMissing)
  for(const measure of ['volume','close']){
    assert.deepEqual(bounds(deskMeans(x,5,measure).segments),[[4,5],[11,12]].map(g=>g.map(i=>Date.parse(x[i].time))))
  }
})

test('a present unverified minute or conflict withholds its whole bucket and breaks the price line',()=>{
  for(const conflict of [false,true]){
    const raw=structuredClone(seed.NVDA),h=raw.history
    const [removed]=h.regularBarEvidence.verifiedTimes.splice(33,1)
    if(conflict)h.regularBarEvidence.conflictingTimes=[removed]
    const result=five(readIex('NVDA',raw))
    assert.deepEqual(result.withheldBuckets,[at(h,30)])
    assert.equal(result.rows.length,77)
    assert.equal(result.rows[6].time,at(h,35))
    assert.deepEqual([...regularBreaks(result.rows,result.withheldBuckets)],[Date.parse(at(h,35))])
    assert.deepEqual(deskMeans(result.rows,5).segments.map(g=>g.length),[2,67])
  }
  const data=dataFor()
  delete data.history.regularBarEvidence
  assert.equal(five(data).status,'unavailable')
  const withdrawn=readIex('NVDA',{...seed.NVDA,quote:null,history:null})
  assert.deepEqual(five(withdrawn).rows,[])
})

test('an intraday final bucket appears at its verified end only, including a lagging fetch',()=>{
  assert.equal(five(snapshot(4.5)).status,'empty')
  assert.equal(five(snapshot(5)).rows.length,1)
  const data=snapshot(29.5),h=data.history
  const mature=five(data)
  assert.equal(mature.rows.length,5)
  assert.equal(mature.rows.at(-1).endTime,at(h,25))
  assert.equal(deskMeans(mature.rows,5).segments.flat().length,1)
  assert.equal(deskMeans(data.periods['15Min'].rows,5).segments.length,0)
  const exact=snapshot(30)
  assert.equal(five(exact).rows.length,6)
  exact.history.fetchedThrough=at(h,29.5)
  assert.equal(five(exact).rows.length,5)
})

test('zero shares are data; missing, unfinished, malformed, and discontinuous slots break the window',()=>{
  const rows=five(dataFor()).rows.slice(0,11),map=patch=>rows.map((b,i)=>i===5?{...b,...patch}:b)
  const zero=map({volume:0})
  assert.equal(deskMeans(zero,5,'volume').segments[0][1].value,total(zero.slice(1,6))/5)
  for(const delta of [{volume:null},{volume:-1},{close:null},{coverageLag:true},{provisional:true},
    {formingTrade:true},{shortSessionTail:true},{inProgress:true},{slotsMissing:true},{intervalEnded:false},
    {baseSlotsObserved:4},{time:'bad'},{endTime:rows[7].endTime}]){
    assert.deepEqual(deskMeans(map(delta),5,'volume').segments.map(g=>g.length),[1,1],JSON.stringify(delta))
  }
  assert.deepEqual(deskMeans(rows.filter((_,i)=>i!==5),5).segments.map(g=>g.length),[1,1])
  assert.deepEqual(deskMeans(rows,7).segments,[])
  assert.deepEqual(deskMeans(rows,5,'open').segments,[])
})

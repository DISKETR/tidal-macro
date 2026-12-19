import test from 'node:test'
import assert from 'node:assert/strict'
import {readArchive,readQuarter,archiveRows} from '../ui/stockResearch/archiveSeries.js'
import {hourlyStudies,chartIndicators} from '../ui/stockResearch/chartIndicators.js'
import {hourStudyRuns} from '../ui/stockResearch/hourStudyRuns.js'
import {candleMetrics} from '../ui/stockResearch/candleMetrics.js'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'
import {regularBreaks} from '../ui/watchPeriodPresentation.js'

const meta={version:1,symbol:'TSLA',feed:'iex',adjustment:'raw',asOf:'2026-12-19T13:45:00.123456Z'}
const first='2021-12-01',last='2026-12-18',before='2026-12-19'
const bar=(key,i=0)=>[key,100+i,102+i,99+i,101+i,i]
const slots=(n=78)=>Array.from({length:n},(_,i)=>bar(i*5,i))
const raw=(daily=[],quarters=['2026-10'])=>({...meta,first,last,daily,quarters})
const manifest=(...args)=>readArchive('TSLA',raw(...args))
const part=(days,quarter='2026-10')=>({...meta,quarter,days})
const rejects=fn=>assert.throws(fn,/Invalid IEX archive/)

test('archive v1 validates exact identity, bounds, UTC publication, ordering and listed dates',()=>{
  const obj=raw([bar('2026-11-27'),bar(last)],['2026-10','2025-01','2021-10'])
  assert.equal(readArchive('TSLA',obj),obj)
  for(const extra of [
    {version:2},{feed:'sip'},{adjustment:'all'},{symbol:'AAPL'},{other:true},{first:'2021-12-02'},
    {last:'2026-12-19'},{asOf:'2026-12-19T05:00:00+00:00'},{asOf:'2026-12-19T04:59:59Z'},
    {asOf:'2026-12-32T10:00:00Z'},{daily:null},{daily:[bar(last),bar(last)]},
    {daily:[bar(last),bar('2026-01-02')]},{quarters:null},{quarters:['2026-10','2026-10']},
    {quarters:['2026-01','2026-04']},{quarters:['2026-02']},{quarters:['2026-4']},
    {quarters:['2021-07']},{quarters:['2027-01']},{quarters:[null]}
  ])rejects(()=>readArchive('TSLA',{...obj,...extra}))
  const {daily,...missing}=obj
  rejects(()=>readArchive('TSLA',missing))
  for(const symbol of ['000660.KS','UNKNOWN'])rejects(()=>readArchive(symbol,{...obj,symbol}))
  for(const d of ['2021-11-30','2022-06-20','2025-01-09','2026-02-30','2026-07-03',
    '2026-11-26','2026-12-12','2026-12-21','2026-12-18T00:00:00Z',null])rejects(()=>manifest([bar(d)]))
})

test('old ticker owners are rejected even within the same calendar quarter',()=>{
  for(const [symbol,day] of [['RAM','2026-06-24'],['SPCX','2026-06-12']]){
    const main={...raw([bar(day)],['2026-04']),symbol}
    const valid=readArchive(symbol,main)
    rejects(()=>readArchive(symbol,{...main,daily:[bar('2026-06-11')]}))
    rejects(()=>readArchive(symbol,{...main,quarters:['2026-01']}))
    rejects(()=>readQuarter(valid,{...part([['2026-06-11',slots()]],'2026-04'),symbol}))
    readQuarter(valid,{...part([[day,slots()]],'2026-04'),symbol})
  }
})

test('daily and five-minute tuples validate finite OHLC, price bounds and safe share counts',()=>{
  const m=manifest()
  for(const tuple of [[],[1,2,1,2],[1,2,1,2,0,9],[0,2,0,1,1],[1,2,2,2,1],[2,1,1,1,0],
    [1,2,1,3,1],[3,3,1,0,1],[1,NaN,1,1,1],[1,Infinity,1,1,1],['1',1,1,1,1],
    [1,1,1,1,-1],[1,1,1,1,1.5],[1,1,1,1,2**53]]){
    rejects(()=>manifest([[last,...tuple]]))
    rejects(()=>readQuarter(m,part([[last,[[0,...tuple]]]])))
  }
  const max=[0,1,1,1,1,Number.MAX_SAFE_INTEGER]
  rejects(()=>readQuarter(m,part([[last,[max,bar(235,1)]]])))
  assert.ok(readQuarter(m,part([[last,[max,bar(240,1)]]])))
})

test('quarter files are tied to one manifest, quarter, session and ordered five-minute grid',()=>{
  const m=manifest(),day=[last,[bar(0),bar(385)]],q=part([day])
  assert.equal(readQuarter(m,q),q)
  for(const extra of [{symbol:'AAPL'},{version:2},{feed:'sip'},{adjustment:'split'},{key:1},
    {asOf:'2026-12-19T13:45:00.123457Z'},{quarter:'2026-07'},{days:[]},{days:[day,day]},
    {days:[[last,[]]]},{days:[[last,[bar(0)],true]]},{days:[day,['2026-11-27',[bar(0)]]]}])
    rejects(()=>readQuarter(m,{...q,...extra}))
  for(const day of ['2026-09-30','2026-11-26','2026-12-21'])rejects(()=>readQuarter(m,part([[day,[bar(0)]]])))
  for(const offsets of [[-5],[2],[5.5],['5'],[390],[5,5],[5,0]])
    rejects(()=>readQuarter(m,part([[last,offsets.map(x=>bar(x))]])))
  rejects(()=>readQuarter(m,part([['2026-11-27',[bar(210)]]])))
  const other=manifest()
  rejects(()=>archiveRows(other,[q],'5Min',before))
  rejects(()=>archiveRows(m,[structuredClone(q)],'5Min',before))
  rejects(()=>archiveRows(m,[q,q],'5Min',before))
  rejects(()=>archiveRows(m,[q],'1Min',before))
  rejects(()=>archiveRows(m,[q],'1Day','2026-02-30'))
  rejects(()=>archiveRows(m,[q],'5Min',before,[]))
})

test('native daily values and NY midnight survive both DST changes and the full archive span',()=>{
  const days=[first,'2022-03-11','2022-03-14','2024-11-01','2024-11-04',last]
  const m=manifest(days.map(bar),[])
  const rows=archiveRows(m,[],'1Day',before)
  assert.deepEqual(rows.map(b=>b.time),days.map((day,i)=>day+([2,3].includes(i)?'T04':'T05')+':00:00.000000Z'))
  for(const [i,b] of rows.entries()){
    assert.deepEqual([b.tradingDate,b.open,b.high,b.low,b.close,b.volume],m.daily[i])
    assert.equal(b.sourceStamp,b.time)
    assert.equal(b.origin,'provider_bar')
    assert.equal(b.providerObservation,'observed_after_ny_day')
    assert.equal(candleMetrics(b,true).time,days[i])
  }
  assert.deepEqual(chartIndicators(rows,'MA',{periods:[2]})[0].segments.map(s=>s.length),[1,1])
  assert.deepEqual(archiveRows(m,[],'1Day',days[3],new Set([days[1]])),[rows[0],rows[2]])
  assert.deepEqual(archiveRows(m,[],'1Day',first),[])
})

test('order quarters without mutating input, apply strict cutoff and exclude entire blocked dates',()=>{
  const days=['2026-03-06','2026-03-09','2026-10-30','2026-11-02']
  const m=manifest([],['2026-10','2026-01'])
  const early=readQuarter(m,part(days.slice(0,2).map(d=>[d,[bar(0)]]),'2026-01'))
  const late=readQuarter(m,part(days.slice(2).map(d=>[d,[bar(0)]])))
  const quarters=Object.freeze([late,early])
  const rows=archiveRows(m,quarters,'5Min',before)
  assert.deepEqual(rows.map(b=>b.time),days.map((d,i)=>d+([1,2].includes(i)?'T13':'T14')+':30:00.000000Z'))
  assert(rows.every(b=>candleMetrics(b,false).time===b.tradingDate+' 09:30'&&!b.slotsMissing))
  assert.deepEqual(archiveRows(m,[early,late],'5Min',days[3],new Set([days[1]])),[rows[0],rows[2]])
  assert.deepEqual(archiveRows(m,quarters,'1Day',before),[])
})

test('all 21 quarters span five years without a week-sized cap or a break at a quarter boundary',()=>{
  const days=tradingCalendar.dates.filter(d=>d>=first&&d<=last)
  assert.equal(days.length,1268)
  const full=slots(),early=slots(42),groups=new Map()
  for(const day of days){
    const date=new Date(day)
    date.setUTCMonth(3*Math.floor(date.getUTCMonth()/3),1)
    const key=date.toISOString().slice(0,7)
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push([day,tradingCalendar.short.includes(day)?early:full])
  }
  const keys=[...groups.keys()].reverse()
  assert.equal(keys.length,21)
  const m=manifest(days.map(bar),keys)
  const quarters=keys.map(key=>readQuarter(m,part(groups.get(key),key)))
  assert.equal(archiveRows(m,[],'1Day',before).length,1268)
  const rows=archiveRows(m,quarters,'1Hour',before)
  assert.equal(rows[0].time,first+'T14:30:00.000000Z')
  assert.equal(rows.at(-1).endTime,last+'T21:00:00.000000Z')
  assert.deepEqual(hourStudyRuns(rows).map(s=>s.length),[8846])
  assert.equal(archiveRows(m,quarters,'5Min',before).length,98544)
})

test('full regular days produce 78/26/7/2 buckets, including verified short closes and continuous MA7',()=>{
  const m=manifest()
  const days=['2026-12-14','2026-12-15','2026-12-16','2026-12-17',last]
  const q=readQuarter(m,part(days.map(d=>[d,slots()])))
  for(const [mode,n] of [['5Min',78],['15Min',26],['1Hour',7],['4Hour',2]]){
    const rows=archiveRows(m,[q],mode,before)
    assert.equal(rows.length,n*5)
    const tail=rows.at(-1)
    assert.equal(tail.endTime,last+'T21:00:00.000000Z')
    assert.equal(tail.lastSourceTime,last+'T20:55:00.000000Z')
    assert.equal(tail.close,178)
    assert.equal(rows[n].open,100)
    assert.equal(rows.slice(0,n).reduce((s,b)=>s+b.volume,0),77*78/2)
    if(mode.endsWith('Min')){
      assert.equal(tail.shortSessionTail,false)
      assert.equal(chartIndicators(rows,'MA',{periods:[2]})[0].segments.length,5)
      const regularMinutes={mode,symbol:m.symbol,affectedDates:[]}
      for(const kind of ['MA','EMA']){
        const lines=chartIndicators(rows,kind,{breaks:regularBreaks(rows),regularMinutes})
        assert.deepEqual(lines[2].segments.map(s=>s.length),[5*n-98])
        const cut=archiveRows(m,[q],mode,before,new Set([days[2]]))
        const [line]=chartIndicators(cut,kind,{breaks:regularBreaks(cut),regularMinutes,periods:[25]})
        assert.deepEqual(line.segments.map(s=>s.length),[2*n-24,2*n-24])
      }
      continue
    }
    assert.equal(tail.shortSessionTail,true)
    assert.equal(tail.baseSlotsExpected,n===7?6:30)
    assert.equal(tail.baseSlotsObserved,tail.baseSlotsExpected)
    assert.equal(candleMetrics(tail,false).status,'短尾段')
    assert.deepEqual(hourStudyRuns(rows).map(s=>s.length),[5*n])
    const studies=hourlyStudies(rows,{kind:'MA',MA:[7]})
    assert.deepEqual(studies.price[0].segments.map(s=>s.length),[5*n-6])
    assert.deepEqual(studies.volume[0].segments.map(s=>s.length),[5*n-4])
    const cut=archiveRows(m,[q],mode,before,new Set([days[2]]))
    assert.deepEqual(hourStudyRuns(cut).map(s=>s.length),[2*n,2*n])
  }
})

test('early closes retain the 205 slot and count one short candle at the real 13:00 close',()=>{
  const m=manifest(),day='2026-11-27'
  const q=readQuarter(m,part([[day,slots(42)],['2026-11-30',slots()]]))
  for(const [mode,n,count] of [['1Hour',4,6],['4Hour',1,42]]){
    const rows=archiveRows(m,[q],mode,before),tail=rows[n-1]
    assert.equal(tail.endTime,day+'T18:00:00.000000Z')
    assert.equal(tail.nominalEndTime,day+'T18:30:00.000000Z')
    assert.equal(tail.lastSourceTime,day+'T17:55:00.000000Z')
    assert.equal(tail.baseSlotsElapsed,count)
    assert.equal(tail.shortSessionTail,true)
    assert.equal(tail.slotsMissing,false)
    assert.deepEqual(hourStudyRuns(rows).map(s=>s.length),[rows.length])
  }
})

test('partial and empty buckets preserve real observations, break indicators and do not move anchors',()=>{
  const m=manifest(),bars=slots().filter(([x])=>x!==0&&x!==15&&x!==55&&(x<60||x>=120)&&x!==385)
  const q=readQuarter(m,part([[last,bars]]))
  const rows=archiveRows(m,[q],'1Hour',before),a=rows[0],tail=rows.at(-1)
  assert.equal(rows.length,6)
  assert.equal(a.time,last+'T14:30:00.000000Z')
  assert.equal(a.firstSourceTime,last+'T14:35:00.000000Z')
  assert.equal(a.lastSourceTime,last+'T15:20:00.000000Z')
  assert.deepEqual([a.open,a.high,a.low,a.close,a.volume],[101,112,100,111,52])
  assert.deepEqual([a.baseSlotsExpected,a.baseSlotsElapsed,a.baseSlotsObserved],[12,12,9])
  assert.equal(rows[1].time,last+'T16:30:00.000000Z')
  assert.equal(tail.shortSessionTail,true)
  for(const row of [a,tail]){
    assert.equal(row.slotsMissing,true)
    assert.equal(candleMetrics(row,false).status,'有缺口')
    assert.equal(candleMetrics(row,false).percent,'—')
  }
  assert.deepEqual(hourStudyRuns(rows).map(s=>s.length),[4])
  assert.deepEqual([...regularBreaks(rows)],[Date.parse(rows[1].time),Date.parse(tail.time)])
  const five=archiveRows(m,[q],'5Min',before)
  assert.equal(five.length,bars.length)
  assert.deepEqual(five.map(b=>[b.open,b.high,b.low,b.close,b.volume]),bars.map(b=>b.slice(1)))
})

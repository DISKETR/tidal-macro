import test from 'node:test'
import assert from 'node:assert/strict'
import {readLongHistory,longSeries,longMeans} from '../ui/stockResearch/longPeriods.js'
import {buildWatchTimeframe} from '../ui/watchTimeframeModel.js'

const asOf='2026-12-19T10:00:00Z'
const frame={'1W':'5Min','1Y':'1Day','5Y':'1Week',ALL:'1Month'}
const starts={'1W':'2026-12-12','1Y':'2025-12-18','5Y':'2021-12-18',ALL:'2016-01-01'}
const day=(d,i)=>new Date(Date.parse(d)+i*86400000).toISOString().slice(0,10)
const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'})
const midnight=d=>d+(hour.format(Date.parse(d+'T04:00:00Z'))==='00'?'T04:00:00Z':'T05:00:00Z')
const bar=(time,i)=>({time,open:99+i,high:101+i,low:98+i,close:100+i,volume:i})
function windowFor(range,symbol){
  const regular=range==='1W',end=regular?'2026-12-18T21:00:00Z':asOf
  const h={symbol,range,source:'alpaca',feed:'iex',adjustment:'raw',timeframe:frame[range],
    sessionFilter:regular?'regular':'provider_bar',requestedStart:midnight(starts[range]),
    requestedEnd:end,tradingDate:regular?'2026-12-18':null,coverageStatus:'provider',refreshError:null,
    fetchedThrough:end,asOf,isCached:false,isPartial:false,historyIntegrityPending:false,historyIntegrityAt:null,
    historyAffectedTradingDates:[],historyPendingTradingDates:[],sparse:false,postCloseReconciled:false}
  if(regular){
    const sessions=Array.from({length:5},(_,i)=>{
      const tradingDate=day('2026-12-14',i)
      return {tradingDate,opensAt:tradingDate+'T14:30:00Z',closesAt:tradingDate+'T21:00:00Z'}
    })
    h.regularCalendar={timeZone:'America/New_York',sessions}
    h.bars=sessions.flatMap(({opensAt})=>Array.from({length:78},(_,i)=>
      bar(new Date(Date.parse(opensAt)+300000*i).toISOString(),i)))
    h.regularBarEvidence={asOf,verifiedTimes:h.bars.map(b=>b.time),conflictingTimes:[]}
  }else{
    const dates=range==='1Y'?Array.from({length:366},(_,i)=>day(starts[range],i))
      .filter(d=>![0,6].includes(new Date(d).getUTCDay())):
      range==='5Y'?Array.from({length:261},(_,i)=>day('2021-12-20',7*i)):
        Array.from({length:78},(_,i)=>new Date(Date.UTC(2020,6+i,1)).toISOString().slice(0,10))
    h.bars=dates.map((d,i)=>bar(midnight(d),i))
    if(range==='1Y')h.dailyObservedAfterNyDay=Object.fromEntries(h.bars.map(b=>[b.time,asOf]))
  }
  return h
}
function sample(keys=Object.keys(frame),symbol='AAPL'){
  return {version:1,symbol,generatedAt:'2026-12-19T11:00:00Z',
    windows:Object.fromEntries(Object.keys(frame).map(k=>[k,keys.includes(k)?windowFor(k,symbol):null]))}
}

test('a reused ticker begins with the current security, including its first partial week and month',()=>{
  for(const [symbol,first,week] of [['SPCX','2026-06-12','2026-06-08'],['RAM','2026-06-24','2026-06-22']]){
    const data=sample(undefined,symbol)
    assert.equal(longSeries(data,'1Day','1Y').rows[0].tradingDate,first)
    assert.equal(longSeries(data,'1Week','5Y').rows[0].tradingDate,week)
    assert.equal(longSeries(data,'1Month','ALL').rows[0].tradingDate,'2026-06-01')
  }
})

test('1W uses only proven 5-minute slots and restarts the SMA at each opening',()=>{
  for(const symbol of ['AAPL','NVDA']){
    const data=sample(['1W'],symbol)
    assert.equal(readLongHistory(symbol,data),data)
    for(const [mode,count,points] of [['5Min',390,370],['15Min',130,110],['1Hour',35,10],['4Hour',10,0]]){
      const s=longSeries(data,mode,'1W')
      assert.equal(s.rows.length,count)
      assert.equal(s.breaks.size,4)
      assert.equal(Date.parse(s.asOf),Date.parse(asOf))
      assert.equal(longMeans(s.rows,5).segments.flat().length,points)
      assert.equal(s.rows.reduce((sum,r)=>sum+r.volume,0),5*77*78/2)
    }
  }
})

test('missing slots do not create volume and the in-progress 15-minute aggregate stays hidden',()=>{
  const data=sample(['1W']),h=data.windows['1W']
  h.bars.splice(4,1)
  h.bars.pop()
  h.fetchedThrough=h.requestedEnd='2026-12-18T20:55:00Z'
  h.regularBarEvidence.verifiedTimes=h.bars.map(b=>b.time)
  h.sparse=true
  const {rows,breaks}=longSeries(data,'15Min','1W')
  assert.equal(rows.length,129)
  assert.equal(rows[1].volume,3+5)
  assert.equal(rows[1].slotsMissing,true)
  assert.ok(breaks.has(Date.parse(rows[1].time)))
  assert.equal(longMeans(rows,5).segments[0][0].time,Date.parse(rows[6].time))
  assert.equal(Date.parse(rows.at(-1).endTime),Date.parse('2026-12-18T20:45:00Z'))
})

test('one verified 5-minute projection matches every field of the source model for larger buckets',()=>{
  for(const kind of ['full','early','partial','missing','overflow']){
    const data=sample(['1W']),h=data.windows['1W']
    if(kind==='early'){
      h.regularCalendar.sessions.at(-1).closesAt='2026-12-18T18:00:00Z'
      h.requestedEnd=h.fetchedThrough='2026-12-18T18:00:00Z'
    }
    if(kind==='partial')h.fetchedThrough='2026-12-18T20:25:00.000001Z'
    if(kind==='overflow')h.bars[0].volume=Number.MAX_SAFE_INTEGER
    if(kind==='missing'){
      h.bars.splice(11,14)
      h.bars.splice(0,2)
      h.sparse=true
    }
    h.bars=h.bars.filter(b=>Date.parse(b.time)<Date.parse(h.fetchedThrough))
    h.regularBarEvidence.verifiedTimes=h.bars.map(b=>b.time)
    readLongHistory('AAPL',data)
    for(const option of ['5Min','15Min','1Hour','4Hour']){
      const source=buildWatchTimeframe({symbol:'AAPL',range:'1W',option,history:h})
      const rows=source.rows.filter(b=>b.intervalEnded&&!b.inProgress&&!b.coverageLag)
      assert.deepEqual(longSeries(data,option,'1W').rows,rows,kind+' / '+option)
    }
  }
})

test('daily cuts use the NY as-of day, work across DST and skip only weekends for SMA',()=>{
  const data=sample(['1Y'])
  for(const [range,first] of [['1M','2026-11-18'],['3M','2026-09-17'],['6M','2026-06-16'],
    ['YTD','2026-01-01'],['1Y','2025-12-18']]){
    const {rows,breaks}=longSeries(data,'1Day',range)
    assert.equal(rows[0].tradingDate,first)
    assert.equal(rows.at(-1).tradingDate,'2026-12-18')
    assert.equal(breaks.size,0)
    assert.deepEqual(longMeans(rows,5).segments[0][0],
      {time:Date.parse(rows[4].time),value:rows[0].close+2})
    assert.equal(longMeans(rows,10,'volume').segments[0][0].value,rows[0].volume+4.5)
    assert.equal(longMeans(rows,20).segments[0].length,rows.length-19)
    assert.deepEqual(longMeans(rows,20,'volume').segments,[])
  }
})

test('NY week and month include only complete native buckets and exclude affected dates',()=>{
  const data=sample(['5Y','ALL'])
  for(const [range,count] of [['1Y',12],['3Y',36],['5Y',60],['ALL',77]]){
    const {rows}=longSeries(data,'1Month',range)
    assert.equal(rows.length,count)
    assert.equal(rows.at(-1).tradingDate,'2026-11-01')
    assert.equal(longMeans(rows,5).segments[0].length,count-4)
  }
  for(const [range,count] of [['1Y',51],['3Y',155],['5Y',260]]){
    const {rows}=longSeries(data,'1Week',range)
    assert.equal(rows.length,count)
    assert.equal(rows.at(-1).tradingDate,'2026-12-07')
    assert.equal(longMeans(rows,5).segments[0].length,count-4)
  }
  const affected=sample(['5Y','ALL'])
  for(const [key,mode,date] of [['5Y','1Week','2026-03-09'],['ALL','1Month','2026-03-01']]){
    affected.windows[key].historyAffectedTradingDates=['2026-03-12']
    readLongHistory('AAPL',affected)
    const {rows,breaks,affectedDates}=longSeries(affected,mode,'5Y')
    assert.deepEqual(affectedDates,['2026-03-12'])
    assert.equal(rows.some(b=>b.tradingDate===date),false)
    assert.equal(breaks.size,1)
    assert.equal(longMeans(rows,5).segments.length,2)
  }
})

test('a missing or unsupported window never substitutes a different grain',()=>{
  const empty=sample([])
  assert.equal(readLongHistory('AAPL',empty),empty)
  for(const [mode,range] of [['1Day','1Y'],['1Month','ALL'],['15Min','1W']])
    assert.deepEqual(longSeries(empty,mode,range),{rows:[],asOf:null,affectedDates:[],breaks:null})
  for(const [mode,range] of [['1Day','ALL'],['5Min','1Y'],['1Week','ALL'],['1Month','1W']])
    assert.deepEqual(longSeries(sample(),mode,range).rows,[])
})

test('rejects foreign identity, invalid proof, changed provenance, invalid clocks and malformed OHLCV',()=>{
  const invalid=(key,mutate)=>{
    const data=sample([key])
    mutate(data.windows[key],data)
    assert.throws(()=>readLongHistory('AAPL',data))
  }
  invalid('1W',h=>h.regularBarEvidence.verifiedTimes.pop())
  invalid('1W',h=>h.regularBarEvidence.conflictingTimes.push(h.bars[0].time))
  invalid('1W',h=>h.regularCalendar.sessions[0].opensAt='2026-12-14T14:00:00Z')
  invalid('1W',h=>h.bars[0].symbol='NVDA')
  invalid('1Y',h=>delete h.dailyObservedAfterNyDay[h.bars[0].time])
  invalid('1Y',h=>h.dailyObservedAfterNyDay[h.bars[0].time]=h.bars[0].time)
  invalid('1Y',h=>h.bars[0].volume=null)
  invalid('1Y',h=>h.bars[0].low=110)
  invalid('1Y',h=>h.feed='sip')
  invalid('1Y',h=>h.requestedStart='2025-12-17T05:00:00Z')
  invalid('1Y',h=>h.isCached=true)
  invalid('1Y',h=>h.historyIntegrityPending=true)
  invalid('1Y',h=>h.symbol='NVDA')
  invalid('5Y',h=>h.bars[0].time='2021-12-21T05:00:00Z')
  invalid('ALL',h=>h.bars[0].time='2020-07-01T05:00:00Z')
  invalid('ALL',h=>h.bars[1].time=h.bars[0].time)
  invalid('ALL',(_,p)=>p.generatedAt='2026-12-18T00:00:00Z')
  invalid('ALL',(_,p)=>p.version=2)
  invalid('ALL',(_,p)=>delete p.windows['1W'])
  assert.throws(()=>readLongHistory('NVDA',sample([])))
})

test('affectedAt requires real calendar dates, microsecond clocks and removal from every overlapping window',()=>{
  const stamp='2026-12-19T10:54:00.123456Z'
  const data=sample([])
  for(const map of [null,{},[],{'2026-02-29':stamp},{'2026-1-01':stamp},{'0000-01-01':stamp},
    {'2026-12-17':asOf},{'2026-12-17':'2026-12-20T00:00:00.000000Z'},
    Object.fromEntries(Array.from({length:721},(_,i)=>[day('2020-01-01',i),stamp]))]){
    assert.throws(()=>readLongHistory('AAPL',{...data,affectedAt:map}))
  }
  const affectedAt={'2026-11-10':stamp}
  assert.ok(readLongHistory('AAPL',{...data,affectedAt}))
  assert.ok(readLongHistory('AAPL',{...sample(['1W']),affectedAt}))
  const mixed={...sample(['1Y','5Y','ALL']),affectedAt}
  assert.throws(()=>readLongHistory('AAPL',mixed))
  for(const [key,date] of [['1Y','2026-11-10'],['5Y','2026-11-09'],['ALL','2026-11-01']]){
    const h=mixed.windows[key]
    h.historyAffectedTradingDates=['2026-11-10']
    assert.throws(()=>readLongHistory('AAPL',mixed))
    h.bars=h.bars.filter(b=>b.time.slice(0,10)!==date)
    if(key==='1Y')delete h.dailyObservedAfterNyDay[midnight(date)]
  }
  assert.equal(readLongHistory('AAPL',mixed),mixed)
})

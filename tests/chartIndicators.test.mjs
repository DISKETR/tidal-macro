import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chartIndicators} from '../ui/stockResearch/chartIndicators.js'
import {readIex} from '../ui/stockResearch/publicIexModel.js'
import {deskMeans,deskPeriods} from '../ui/stockResearch/deskPeriods.js'
import {longMeans} from '../ui/stockResearch/longPeriods.js'
import {sessionMeans} from '../ui/stockResearch/sessionModel.js'

const begin=Date.parse('2026-12-18T14:30:00Z')
const time=i=>new Date(begin+i*60000).toISOString()
const point=(i,close=i+2)=>({time:time(i),endTime:time(i+1),tradingDate:'2026-12-18',
  timeframe:'1Min',origin:'regular_source_point',intervalEnded:true,baseSlotsExpected:1,
  baseSlotsElapsed:1,baseSlotsObserved:1,open:close,high:close+2,low:close-.5,close,volume:i+1})
const rows=n=>Array.from({length:n},(_,i)=>point(i))
const points=line=>line.segments.flat()
const values=line=>points(line).map(p=>p.value)
const approx=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-10,actual+' vs '+expected)

test('MA and EMA return overlay points at the last contributing candle and seed each EMA from a complete SMA',()=>{
  const data=[1,2,6,4,10].map((close,i)=>point(i,close))
  const before=structuredClone(data)
  const [ma]=chartIndicators(data,'MA',{periods:[3]})
  const [ema]=chartIndicators(data,'EMA',{periods:[3]})
  assert.deepEqual(values(ma),[3,4,20/3])
  assert.deepEqual(values(ema),[3,3.5,6.75])
  assert.deepEqual(points(ema).map(p=>p.time),[2,3,4].map(i=>Date.parse(time(i))))
  assert.deepEqual(data,before)
  for(const kind of ['MA','EMA']){
    const lines=chartIndicators(rows(100),kind)
    assert.deepEqual(lines.map(l=>l.n),[7,25,99])
    assert.deepEqual(lines.map(l=>points(l).length),[94,76,2])
    assert.deepEqual(lines.map(l=>l.label),[7,25,99].map(n=>kind+'('+n+')'))
    assert.deepEqual(lines.map(l=>l.color),['#B77900','#DB3A87','#7357DC'])
    assert.deepEqual(chartIndicators(rows(3),kind).map(l=>l.segments),[[],[],[]])
  }
  assert.deepEqual(chartIndicators(data,'MA',{periods:[3,3,0,2.5,-2,NaN]}),[ma])
  assert.deepEqual(chartIndicators(data,'NONE'),[])
})

test('BOLL uses two population standard deviations and rolls all three lines together',()=>{
  const lines=chartIndicators(rows(21),'BOLL')
  assert.deepEqual(lines.map(l=>l.label),['BOLL(20,2)','UP','DN'])
  assert.deepEqual(lines.map(l=>l.n),[20,20,20])
  assert.equal(new Set(lines.map(l=>l.color)).size,3)
  for(const [i,line] of lines.entries()){
    assert.deepEqual(points(line).map(p=>p.time),[19,20].map(j=>Date.parse(time(j))))
    for(const [j,value] of values(line).entries())approx(value,11.5+j+[0,1,-1][i]*Math.sqrt(133))
  }
  const flat=rows(5).map((_,i)=>point(i,22))
  for(const line of chartIndicators(flat,'BOLL',{periods:[5]}))assert.deepEqual(values(line),[22])
})

test('rolling VWAP uses HLC3, genuine zero volume, and no line across a zero denominator',()=>{
  const [line]=chartIndicators(rows(15),'VWAP')
  assert.equal(line.label,'VWAP估算(14)')
  assert.equal(line.n,14)
  // Closing prices are i+2 with weight i+1. HLC3 is close + 0.5.
  approx(values(line)[0],1015/105+1.5)
  approx(values(line)[1],1239/119+1.5)
  const data=rows(4)
  data[1].volume=data[2].volume=0
  const [zero]=chartIndicators(data,'VWAP',{periods:[2]})
  assert.deepEqual(zero.segments,[[{time:Date.parse(time(1)),value:2.5}],[{time:Date.parse(time(3)),value:5.5}]])
  const huge=rows(2)
  huge[0].volume=Number.MAX_SAFE_INTEGER
  assert.deepEqual(chartIndicators(huge,'VWAP',{periods:[2]})[0].segments,[])
})

test('all formulas restart at explicit breaks, incomplete slots, missing timestamps and invalid OHLCV',()=>{
  const data=rows(11)
  for(const kind of ['MA','EMA','BOLL','VWAP']){
    const calculate=(bars,breaks)=>chartIndicators(bars,kind,{periods:[5],breaks})
    const baseline=calculate(data.slice(0,5)),later=calculate(data.slice(6))
    function segmented(bars,breaks){
      for(const [i,line] of calculate(bars,breaks).entries()){
        assert.deepEqual(line.segments,[...baseline[i].segments,...later[i].segments],kind)
      }
    }
    segmented(data.filter((_,i)=>i!==5))
    for(const patch of [{intervalEnded:false},{volume:null},{volume:-1},{volume:1.25},{inProgress:true},
      {slotsMissing:true},{shortSessionTail:true},{unusableCloseFraction:true},{provisional:true},{formingTrade:true},
      {coverageLag:true},{baseSlotsExpected:2},{baseSlotsObserved:0},{baseSlotsElapsed:0},
      {time:'bad'},{endTime:time(7)},{open:null},{close:NaN},{low:Infinity},{high:0}]){
      segmented(data.map((r,i)=>i===5?{...r,...patch}:r))
    }
    segmented(data.map((r,i)=>i===5?null:r))
    const cut=calculate(data,new Set([Date.parse(time(5))]))
    for(const [i,line] of cut.entries()){
      assert.deepEqual(line.segments,[...baseline[i].segments,...calculate(data.slice(5))[i].segments])
    }
  }
})

test('regular and sparse IEX observations agree with existing desk SMAs, excluding short hourly tails',()=>{
  const seed=JSON.parse(readFileSync(new URL('../content/stock-iex-start.json',import.meta.url)))
  for(const symbol of ['NVDA','AAPL','RAM']){
    const periods=deskPeriods(readIex(symbol,seed[symbol]))
    for(const key of ['intraday','5Min','15Min','1Hour','4Hour']){
      const {rows}=periods[key]
      for(const line of chartIndicators(rows,'MA',{periods:[5,10,20]})){
        assert.deepEqual(line.segments,deskMeans(rows,line.n).segments,symbol+' '+key)
      }
    }
  }
})

test('all-session and five-minute IEX source counts are distinct and do not bridge sessions',()=>{
  const multi=rows(15).map(({origin,...r},i)=>({...r,feed:'sip',session:i<5?'pre':'regular'}))
  const [line]=chartIndicators(multi,'MA',{periods:[5]})
  assert.deepEqual(line.segments,sessionMeans(multi,5).segments)
  assert.deepEqual(line.segments.map(s=>s.length),[1,6])
  const week=rows(10).map((r,i)=>({...r,origin:'regular_aggregation',timeframe:'15Min',time:time(i*15),
    endTime:time(i*15+15),baseSlotsExpected:3,baseSlotsElapsed:3,baseSlotsObserved:3}))
  assert.deepEqual(chartIndicators(week,'MA',{periods:[5]})[0].segments,longMeans(week,5).segments)
  assert.equal(points(chartIndicators(week,'MA',{periods:[5]})[0]).length,6)
  const invalid=week.map(r=>({...r,session:'regular',feed:'sip'}))
  assert.deepEqual(chartIndicators(invalid,'MA',{periods:[5]})[0].segments,[])
})

test('provider day, week and month boundaries survive DST, but missing dates and unverified daily evidence reset',()=>{
  function series(frame,days){
    const data=days.map((day,i)=>({...point(i),time:day+(day<'2026-03-09'?'T05:00:00Z':'T04:00:00Z'),
      tradingDate:day,timeframe:frame,origin:'provider_bar',providerObservation:'observed_after_ny_day'}))
    const [line]=chartIndicators(data,'MA',{periods:[5]})
    assert.deepEqual(line.segments,longMeans(data,5).segments)
    assert.equal(points(line).length,days.length-4)
    assert.equal(points(chartIndicators(data.filter((_,i)=>i!==2),'MA',{periods:[5]})[0]).length,0)
    return data
  }
  const daily=series('1Day',['2026-03-04','2026-03-05','2026-03-06','2026-03-09','2026-03-10','2026-03-11'])
  daily[3].providerObservation='raw_without_per_row_end_proof'
  assert.deepEqual(chartIndicators(daily,'MA',{periods:[5]})[0].segments,[])
  series('1Day',['2026-11-23','2026-11-24','2026-11-25','2026-11-27','2026-11-30','2026-12-01'])
  series('1Week',['2026-02-23','2026-03-02','2026-03-09','2026-03-16','2026-03-23','2026-03-30'])
  series('1Month',['2025-12-01','2026-01-01','2026-02-01','2026-03-01','2026-04-01','2026-05-01'])
})

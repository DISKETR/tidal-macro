import assert from 'node:assert/strict'
import test from 'node:test'
import {stockDailyMean,stockDailyMove} from '../ui/watchDailyAverages.js'
const tz=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'})
const midnight=d=>{
  const t=[4,5].map(h=>d+'T0'+h+':00:00.000Z').find(s=>tz.format(Date.parse(s))==='00')
  assert(t,d)
  return t
}
const format=n=>new Date(n).toISOString().slice(0,10)
const seq=(start,count)=>Array.from({length:count},(_,i)=>new Date(Date.parse(start)+i*86_400_000))
const fixture=(start='2026-09-10',count=91)=>{
  const real=seq(start,count).filter(t=>t.getUTCDay()>=1&&t.getUTCDay()<=5&&
    !['2026-11-26','2026-10-06'].includes(format(+t)))
    .map((d,i)=>({time:midnight(format(+d)),open:100+i,high:103+i,low:98+i,close:101+i,volume:i}))
  const proof=Object.fromEntries(real.map((b,i)=>[b.time,midnight(format(Date.parse(b.time.slice(0,10))+86_400_000))]))
  const end=midnight(format(Date.parse(real.at(-1).time.slice(0,10))+2*86_400_000))
  return {symbol:'NVDA',range:'3M',timeframe:'1Day',sessionFilter:'provider_bar',source:'alpaca',feed:'iex',adjustment:'raw',
    coverageStatus:'provider',requestedStart:real[0].time,requestedEnd:end,asOf:end,fetchedThrough:end,isPartial:false,historyIntegrityPending:false,
    dailyObservedAfterNyDay:proof,bars:real,historyAffectedTradingDates:[],historyPendingTradingDates:[]}
}
const out=(history,measure='close',period=5,rows=history.bars)=>stockDailyMean({symbol:'NVDA',range:'3M',history,rows,measure,period})
const tail=z=>z.segments.at(-1)?.at(-1)

test('known post-day IEX bars span a DST change; exact day-observation rolling means, not calendar-length means',()=>{
  const raw=fixture();assert(raw.bars.length>=48)
  const arr=raw.bars
  assert(arr.some(x=>x.time.startsWith('2026-10-02T04:00:00')))
  assert(arr.some(x=>x.time.startsWith('2026-11-02T05:00:00')))
  assert(!arr.some(x=>x.time.startsWith('2026-11-26')||x.time.startsWith('2026-10-06')))
  const s5=out(raw),s20=out(raw,'close',20),v5=out(raw,'shares',5),v10=out(raw,'shares',10)
  assert.equal(s5.segments.length,1)
  assert.equal(s20.segments.length,1)
  assert.equal(s5.segments[0].length,arr.length-4)
  assert.equal(s20.segments[0].length,arr.length-19)
  assert.equal(s5.segments[0][0].value,103)
  assert.equal(v5.segments[0][0].value,2)
  assert.equal(v10.segments[0][0].value,4.5)
  assert.equal(+tail(s20).value.toFixed(6),+(arr.slice(-20).reduce((a,b)=>a+b.close/20,0)).toFixed(6))
  assert.equal(tail(v10).time,Date.parse(arr.at(-1).time))
  const spring=fixture('2026-01-06',92)
  assert(spring.bars.some(x=>x.time.startsWith('2026-03-06T05:00:00')))
  assert(spring.bars.some(x=>x.time.startsWith('2026-03-09T04:00:00')))
  assert(out(spring,'close',20).segments.flat().length>=20)
})

test('proof of a window cannot promote an unrefetched bar, an unfinished date, or a known affected day',()=>{
  const h=fixture(),xs=h.bars, old=xs[4], bad=xs[14], correction=xs[24],current=xs.at(-1)
  delete h.dailyObservedAfterNyDay[old.time]
  h.dailyObservedAfterNyDay[bad.time]=bad.time
  h.dailyObservedAfterNyDay[current.time]=current.time
  h.historyAffectedTradingDates=[correction.time.slice(0,10)]
  const got=out(h,'shares',5)
  for(const denied of [old,bad,correction,current]){
    const t=Date.parse(denied.time)
    assert(!got.segments.flat().some(p=>p.time===t))
  }
  for(let i=0;i<4;i++)assert(!got.segments.flat().some(p=>p.time===Date.parse(xs[25+i].time)))
  assert(got.segments.flat().some(p=>p.time===Date.parse(xs[29].time)))
})

test('scope, stale cache, replacement and provider incorrectly aligned overnight bar fail closed',()=>{
  const h=fixture()
  for(const changes of [
    {source:'finnhub'},{feed:'sip'},{symbol:'TSLA'},{range:'1M'},{adjustment:'split'},
    {coverageStatus:'cached_on_error'},{coverageStatus:'withheld'},{isPartial:true},{historyIntegrityPending:true},
    {refreshError:'provider_rate_limit'},{historyPendingTradingDates:['2026-10-01']},{historyAffectedTradingDates:undefined},{dailyObservedAfterNyDay:null},{timeframe:'1Week'},{sessionFilter:'regular'}
  ])assert.equal(out({...h,...changes}).segments.length,0,JSON.stringify(changes))
  assert.deepEqual(out(h).segments,out({...h,coverageStatus:'cached',isCached:true}).segments)
  const idx=h.bars.length-1,row=h.bars[idx],replaced=h.bars.map((x,i)=>i===idx?{...x,volume:x.volume+1}:x)
  assert.equal(tail(out(h,'close',5,replaced)).time,Date.parse(row.time))
  assert.equal(tail(out(h,'shares',5,replaced)).time,Date.parse(h.bars[idx-1].time))
  const malformed={...h,bars:h.bars.map((x,i)=>i===idx?{...x,time:new Date(Date.parse(x.time)+60_000).toISOString()}:x)}
  malformed.dailyObservedAfterNyDay[malformed.bars.at(-1).time]=h.dailyObservedAfterNyDay[row.time]
  assert.equal(tail(out(malformed)).time,Date.parse(h.bars[idx-1].time))
  const dup={...h,bars:[...h.bars,row]}
  assert.equal(out(dup).segments.length,0)
})

test('incomplete/no-share rows do not bridge the time curve, observed dates never imply consecutive trading',()=>{
  const h=fixture(),xs=h.bars
  const type={...h,bars:xs.slice(0,4)}
  assert.equal(out(type).segments.length,0)
  const i=12, noShare={...h,bars:xs.map((b,j)=>i===j?{...b,volume:null}:b)}
  assert(out(noShare).segments.flat().some(p=>p.time===Date.parse(xs[i].time)))
  assert(!out(noShare,'shares').segments.flat().some(p=>p.time===Date.parse(xs[i].time)))
  const gap={...h,bars:xs.filter((b,j)=>j<10||j>18)}
  assert.equal(out(gap).segments.length,2) // a long missing date gap never draws a join
})

test('an affected date absent from the response still separates both sample windows',()=>{
  const h=fixture(),i=8,absent=h.bars[i],actual=h.bars.filter(b=>b!==absent)
  const cut={...h,bars:actual,historyAffectedTradingDates:[absent.time.slice(0,10)]}
  delete cut.dailyObservedAfterNyDay[absent.time]
  for(const measure of ['close','shares']){
    const segments=out(cut,measure,5).segments
    assert.equal(segments[0].at(-1).time,Date.parse(h.bars[i-1].time))
    assert.equal(segments[1][0].time,Date.parse(h.bars[i+5].time))
    for(let k=1;k<5;k++)assert(!segments.flat().some(z=>z.time===Date.parse(h.bars[i+k].time)))
  }
})

test('observed-price comparisons keep exact first/last raw closes and never fall back across a recently affected endpoint',()=>{
  const h=fixture(),rows=h.bars, asOf=rows.at(-1).time.slice(0,10)+'T20:00:00.000Z'
  const active={...h,asOf,fetchedThrough:asOf}
  delete active.dailyObservedAfterNyDay[rows.at(-1).time]
  const recent=rows.at(-2)
  for(const n of [5,20,60]){
    const movement=stockDailyMove({symbol:'NVDA',range:'3M',history:active,rows,period:n})
    assert.equal(movement.period,n)
    assert.equal(movement.lastClose,recent.close)
    assert.equal(movement.firstClose,rows.at(-(n+1)).close)
    assert.equal(movement.value,(recent.close/rows.at(-(n+1)).close-1)*100)
    assert.equal(movement.ended,recent.time.slice(0,10))
  }
  const late=structuredClone(active)
  delete late.dailyObservedAfterNyDay[recent.time] // two successive unsupported endpoints
  assert.equal(stockDailyMove({symbol:'NVDA',range:'3M',history:late,rows,period:5}),null)
  const held={...active,historyAffectedTradingDates:[rows.at(-1).time.slice(0,10)]}
  assert.equal(stockDailyMove({symbol:'NVDA',range:'3M',history:held,rows,period:5}),null)
  const tiny={...active,bars:rows.slice(-10)}
  assert.equal(stockDailyMove({symbol:'NVDA',range:'3M',history:tiny,rows:tiny.bars,period:20}),null)
})

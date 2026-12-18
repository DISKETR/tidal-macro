import assert from 'node:assert/strict'
import test from 'node:test'
import {stockSma,stockVolumeSma,periodMove} from '../ui/watchSmaModel.js'
const base=Date.parse('2026-12-17T14:30:00.000Z')
const t=(i,step=60_000)=>new Date(base+i*step).toISOString()
const b=(i,step)=>({time:t(i,step),open:101+i,high:104+i,low:99+i,close:102+i,volume:i})
const bars=(n,k=60_000)=>Array.from({length:n},(_,i)=>b(i,k))
const sample=(xs=bars(24),x={})=>({symbol:'NVDA',range:'1D',timeframe:'1Min',sessionFilter:'regular',adjustment:'raw',source:'alpaca',feed:'iex',
  coverageStatus:'provider',requestedStart:t(0),requestedEnd:t(390),fetchedThrough:t(390),asOf:t(391),isPartial:false,historyIntegrityPending:false,bars:xs,...x})
const series=(h,rows=h.bars,period=5,range='1D',symbol='NVDA')=>stockSma({symbol,range,history:h,rows,period})
test('exact SMA 5 and 20 use confirmed original closed minute bars, not per-pixel grouping',()=>{
  const h=sample()
  const a=series(h),long=series(h,h.bars,20)
  assert.equal(a.segments.length,1);assert.equal(a.segments[0].length,20);assert.equal(+a.segments[0][0].value.toFixed(6),104)
  assert.equal(a.segments[0][0].time,Date.parse(t(4)))
  assert.equal(long.segments[0].length,5);assert.equal(+long.segments[0][0].value.toFixed(6),111.5)
  assert.deepEqual(series(sample(bars(19)),bars(19),20).segments,[])
  assert.equal(series(sample(bars(5))).segments[0].length,1)
})
test('missing, incomplete, duplicate, live or unconfirmed closing buckets do not enter or bridge the result',()=>{
  const raw=bars(24).filter((_,i)=>i!==8),h=sample(raw,{fetchedThrough:t(22)})
  const shown=raw.map((x,i)=>i===4?{...x,close:x.close+1}:x)
  shown[13]={...shown[13],provisional:true}
  const out=series(h,shown)
  assert.deepEqual(out.segments.map(seg=>seg.map(a=>(a.time-base)/60_000)),[[13],[19,20,21]])
  const dup=sample([...bars(5),b(4)])
  assert.deepEqual(series(dup).segments,[])
  const malformed=sample(bars(6));malformed.bars[4]={...malformed.bars[4],time:'2026-12-17T14:34:00.000010Z'}
  assert.deepEqual(series(malformed).segments,[])
  assert.deepEqual(series(sample(bars(6),{asOf:t(4)})).segments,[])
})
test('SMA leaves other symbols/periods/sources, partial and withdrawn inputs unavailable',()=>{
  const h=sample()
  for(const delta of [{symbol:'TSLA'},{feed:'sip'},{sessionFilter:'provider_bar'},{adjustment:'split'},{coverageStatus:'stale_calendar'},
    {historyIntegrityPending:true},{isPartial:true},{refreshError:'history_rate_limit'},{fetchedThrough:null},{asOf:'bad'}]){
    assert.equal(series({...h,...delta}).segments.length,0,JSON.stringify(delta))
  }
  assert.match(series(h,h.bars,20,'1M').reason,/只计算/)
})
test('five-minute IEX source bars must be consecutive in the same trading day',()=>{
  const step=300_000,first=bars(6,step),second=first.map(x=>({...x,time:new Date(Date.parse(x.time)+86_400_000).toISOString()}))
  const h=sample([...first,...second],{range:'1W',timeframe:'5Min',requestedEnd:t(3000),fetchedThrough:t(3000),asOf:t(3001)})
  const v=series(h,h.bars,5,'1W')
  assert.deepEqual(v.segments.map(g=>g.length),[2,2])
  assert.equal(v.segments[1][0].time-Date.parse(second[0].time),4*step)
  assert.deepEqual(series(h,h.bars,20,'1W').segments,[])
})

test('only shown eligible source closes make the range move; gaps are not interpolated',()=>{
 const h=sample([b(0),b(3),b(4)])
 const opts={symbol:'NVDA',range:'1D',history:h,rows:[b(0),b(3),{...b(4),provisional:true}]}
 const v=periodMove(opts)
 assert.equal(v.first,t(0));assert.equal(v.last,t(3));assert.equal(+v.value.toFixed(6),2.941176)
 assert.equal(periodMove({...opts,history:{...h,historyIntegrityPending:true}}),null)
 assert.equal(periodMove({...opts,rows:[b(3)]}),null)
 assert.equal(periodMove({...opts,range:'5Y'}),null)
})

test('volume averages use verified shares, keep zero and split on omitted or corrected volume',()=>{
  const h=sample(bars(25))
  const vol=(history=h,rows=history.bars,period=5,range='1D')=>stockVolumeSma({symbol:'NVDA',range,history,rows,period})
  const five=vol(),ten=vol(h,h.bars,10)
  assert.equal(five.segments[0][0].time,Date.parse(t(4)))
  assert.equal(five.segments[0][0].value,2) // 0,1,2,3,4; not 1,2,3,4 and missing.
  assert.equal(ten.segments[0][0].value,4.5)
  const mixed=h.bars.map((bar,i)=>i===6?{...bar,volume:null}:i===14?{...bar,volume:55}:bar)
  assert.deepEqual(vol(h,mixed).segments.map(g=>g.map(x=>(x.time-base)/60_000)),[[4,5],[11,12,13],[19,20,21,22,23,24]])
  assert.deepEqual(vol(h,mixed,10).segments.map(g=>g.length),[1])
  for(const changes of [{isPartial:true},{historyIntegrityPending:true},{refreshError:'rate_limited'},{feed:'sip'},{adjustment:'split'}]){
    assert.equal(vol({...h,...changes}).segments.length,0)
  }
  assert.equal(vol(h,h.bars,5,'1M').segments.length,0)
  const empty=sample(bars(7).map(x=>({...x,volume:null})))
  assert.equal(vol(empty).segments.length,0)
})

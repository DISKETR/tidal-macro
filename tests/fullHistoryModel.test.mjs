import test from 'node:test'
import assert from 'node:assert/strict'
import {readFullManifest,readFullQuarter,fullSeries,mergeFullHistory,fullStudies} from '../ui/stockResearch/fullHistoryModel.js'
import {candleMetrics} from '../ui/stockResearch/candleMetrics.js'

const head={version:1,symbol:'AAPL',source:'alpaca',adjustment:'raw',currency:'USD',timeframe:'5Min'}
const key='2026-10',end='2026-12-18',hash='a'.repeat(64)
const point=(offset,i=0)=>[offset,20+i,22+i,19+i,21+i,1]
function day(tradeDate=end,count=288){
  const bars=Array.from({length:count},(_,i)=>point(5*i,i))
  return {tradeDate,overnight:bars.slice(0,96),sip:bars.slice(96)}
}
function fixture(days=[day()]){
  if(days[0].tradeDate!=='2021-12-01')
    days=[{tradeDate:'2021-12-01',overnight:null,sip:[point(810)]},...days]
  const daily=days.map(({tradeDate,overnight,sip})=>{
    const bars=[...overnight??[],...sip]
    return [tradeDate,bars[0][1],Math.max(...bars.map(x=>x[2])),Math.min(...bars.map(x=>x[3])),
      bars.at(-1)[4],bars.reduce((sum,r)=>sum+r[5],0),Number(!!overnight?.length)]
  })
  const quarters=[...new Set(daily.map(([d])=>d.slice(0,5)+['01','04','07','10'][Math.floor((Number(d.slice(5,7))-1)/3)]))]
    .reverse().map(q=>[q,hash])
  return {...head,first:daily[0][0],last:daily.at(-1)[0],overnightFrom:daily.find(r=>r[6])?.[0]??null,daily,quarters}
}
const read=raw=>readFullManifest(raw.symbol,raw)
const open=(m,days,q=key)=>readFullQuarter(m,q,{...head,quarter:q,days})

test('rejects unlisted instruments, wrong fields, stale dates, corrupt daily values and quarter indexes',()=>{
  const source=fixture([day('2025-07-01'),day()])
  assert.equal(read(source),source)
  const cut={...source,daily:source.daily.slice(1),first:'2025-07-01',quarters:source.quarters.slice(0,2)}
  assert.throws(()=>read(cut))
  const ipo={...cut,symbol:'ANT',first:'2026-11-19',overnightFrom:'2026-11-19',
    daily:[['2026-11-19',10,11,9,11,2,1],source.daily.at(-1)],quarters:[[key,hash]]}
  assert.equal(read(ipo),ipo)
  assert.throws(()=>read({...ipo,first:'2026-11-20',overnightFrom:'2026-11-20',
    daily:[['2026-11-20',10,11,9,11,2,1],source.daily.at(-1)]}))
  for(const change of [{symbol:'000660.KS'},{symbol:'SPCX'},{symbol:'RAM'},{symbol:'SKHY'},{symbol:'ANT'},
    {version:2},{currency:'CNY'},{source:'other'},{adjustment:'all'},{timeframe:'1Min'},{account:null},
    {first:end},{last:'2027-12-01'},{overnightFrom:end},{quarters:[]},{quarters:source.quarters.slice().reverse()},
    {quarters:[[key,'A'.repeat(64)],...source.quarters.slice(1)]},{daily:[]},{daily:[...source.daily,...source.daily]}])
    assert.throws(()=>read({...source,...change}))
  for(const d of ['2021-11-30','2024-09-13','2025-01-09','2026-01-03','2026-07-03','2026-02-30'])
    assert.throws(()=>read(fixture([day(d),day()])))
  for(const [i,bad] of [[1,NaN],[2,1],[3,0],[4,Infinity],[5,0],[5,2.2],[5,2**53],[6,true],[7,0]]){
    const raw=fixture()
    raw.daily[0][i]=bad
    assert.throws(()=>read(raw))
  }
})

test('only admit a finished archive after the 16 minute delay including early closes',()=>{
  const now=Date.parse('2026-12-24T22:15:59Z')
  const raw=fixture([day('2026-12-24',252)])
  assert.throws(()=>readFullManifest(raw.symbol,raw,now))
  assert.equal(readFullManifest(raw.symbol,raw,now+1000),raw)
})

test('quarter dates, offsets, venues, provenance and recomputed daily OHLCV must all match',()=>{
  const days=[day('2026-11-27',252),day()]
  const m=read(fixture(days)),file=open(m,days)
  const fail=change=>assert.throws(()=>readFullQuarter(m,key,{...file,...change}))
  for(const change of [{quarter:'2026-07'},{days:[]},{days:[days[0]]},{days:days.slice().reverse()},
    {symbol:'MU'},{private:true},{days:[{...days[0],account:1},days[1]]}])fail(change)
  for(const edit of [d=>d.overnight=null,d=>d.overnight[0][0]=-5,d=>d.overnight.at(-1)[0]=480,
    d=>d.sip[0][0]=475,d=>d.sip[0][0]=481,d=>d.sip[0][0]=485,d=>d.sip.at(-1)[0]=1260,
    d=>d.overnight[0][1]++,d=>d.overnight[0][3]--,d=>d.sip.at(-1)[2]++,d=>d.sip.at(-1)[4]++,
    d=>d.sip.at(-1)[5]++,d=>d.sip[0].push(0)]){
    const changed=structuredClone(days)
    edit(changed[0])
    fail({days:changed})
  }
  assert.throws(()=>fullSeries(read(fixture(days)),file,'5Min'))
  assert.throws(()=>fullSeries(m,structuredClone(file),'5Min'))
  assert.throws(()=>fullSeries(m,file,'1Min'))
})

test('DST, early close, mixed 09:00 ET and volume on a single exchange timeline',()=>{
  const days=[day('2026-10-30'),day('2026-11-02'),day('2026-11-27',252),day()]
  const m=read(fixture(days)),file=open(m,days)
  for(const [mode,n] of Object.entries({'5Min':288,'15Min':96,'1Hour':24,'4Hour':6})){
    const {rows}=fullSeries(m,file,mode)
    assert.equal(rows.length,n*3+Math.ceil(n*21/24))
    assert.equal(rows.reduce((v,b)=>v+b.volume,0),288*3+252)
    assert.equal(rows[0].time,'2026-10-30T00:00:00.000Z')
    assert.equal(rows[n].time,'2026-11-02T01:00:00.000Z')
    assert.equal(rows.at(-n-1).endTime,'2026-11-27T22:00:00.000Z')
    assert.equal(rows.at(-n-1).shortSessionTail,mode==='4Hour')
    assert.ok(rows.every(r=>r.intervalEnded&&!r.slotsMissing&&r.previousClose===null))
  }
  const result=fullSeries(m,file,'1Hour'),mixed=result.rows[13]
  assert.deepEqual(mixed.sourceSessions,['pre','regular'])
  assert.deepEqual([mixed.volume,mixed.baseSlotsObserved,mixed.open,mixed.high,mixed.low,mixed.close],[12,12,176,189,175,188])
  assert.equal(candleMetrics(mixed,false).change,'+12.00')
  assert.equal(fullStudies(result,{kind:'SMA',5:true}).price[0].segments[0].length,4)
})

test('pre-BOATS dates never acquire fabricated night trades or minute coverage',()=>{
  const old={tradeDate:'2021-12-01',overnight:null,sip:[point(815),point(830)]}
  const m=read(fixture([old,day()])),file=open(m,[old],'2021-10')
  assert.throws(()=>open(m,[{...old,overnight:[]}],'2021-10'))
  const {rows}=fullSeries(m,file,'1Hour')
  assert.equal(rows.length,1)
  assert.deepEqual(rows[0].sourceSessions,['regular'])
  assert.equal(rows[0].time,'2021-12-01T14:00:00.000Z')
  assert.equal(rows[0].firstSourceTime,'2021-12-01T14:35:00.000Z')
  assert.equal(rows[0].slotsMissing,true)
  assert.equal(candleMetrics(rows[0],false).percent,'—')
  assert.equal(fullSeries(m,file,'5Min').rows.length,2)
})

test('daily lines and studies span closures but restart after an absent trading date',()=>{
  const days=['2026-11-25','2026-11-27','2026-11-30','2026-12-01','2026-12-02',end].map(d=>day(d))
  const data=fullSeries(read(fixture(days)),null,'1Day')
  assert.deepEqual([...data.breaks],[Date.parse('2026-11-25T01:00Z'),Date.parse(end+'T01:00Z')])
  assert.ok(data.affectedDates.includes('2026-12-03'))
  assert.ok(!data.affectedDates.includes('2026-11-26'))
  assert.equal(candleMetrics(data.rows[2],true).time,'2026-11-27')
  const {price,volume}=fullStudies(data,{kind:'EMA',EMA:[5]})
  assert.deepEqual(price[0].segments.map(x=>x.length),[1])
  assert.equal(volume[0].segments[0][0].value,288)
})

function live(tradeDate,previousDate,withdraw=false){
  const at=n=>new Date(Date.parse(tradeDate+'T01:00Z')+n*60000).toISOString()
  return {version:1,symbol:'AAPL',tradeDate,previousDate,previousClose:88,
    generatedAt:at(1456),nightStart:at(0),preStart:at(480),open:at(810),close:at(1200),end:at(1440),
    through:at(1440),reference:null,sessions:{overnight:withdraw?null:[],pre:[],regular:withdraw?null:
      [{time:at(815),open:100,high:101,low:98,close:99,volume:12}],post:[]}}
}

test('rolling revisions replace a whole date, including withdrawals, and preserve missing-day breaks',()=>{
  const days=[day('2026-12-17'),day()],m=read(fixture(days)),file=open(m,days)
  for(const mode of ['1Day','5Min','1Hour','4Hour']){
    const base=fullSeries(m,mode==='1Day'?null:file,mode)
    const rolling=live(end,'2026-12-17'),next=live('2026-12-21',end)
    const merged=mergeFullHistory(base,m,mode,[rolling,next])
    assert.equal(merged.rows.filter(r=>r.tradingDate===end).length,1)
    assert.equal(merged.rows.at(-1).volume,12)
    assert.equal(base.rows.at(-1).close,308)
    const removed=mergeFullHistory(base,m,mode,[live(end,'2026-12-17',true),next])
    assert.deepEqual(removed.affectedDates.filter(d=>d>='2026-12-17'),[end])
    assert.ok(removed.breaks.has(Date.parse(removed.rows.at(-1).time)))
    assert.ok(!removed.rows.some(r=>r.tradingDate===end))
  }
})

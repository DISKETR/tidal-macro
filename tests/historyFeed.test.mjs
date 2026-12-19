import test from 'node:test'
import assert from 'node:assert/strict'
import {longSeries,readLongHistory} from '../ui/stockResearch/longPeriods.js'

const t=n=>'2026-12-19T10:54:00.'+String(123400+n)+'Z'
const periods={'1W':'5Min','1Y':'1Day','5Y':'1Week',ALL:'1Month'}
const starts={'1W':'2026-12-12','1Y':'2025-12-18','5Y':'2021-12-18',ALL:'2016-01-01'}
const days={'1W':['2026-12-17','2026-12-18'],'1Y':['2026-11-10','2026-12-17','2026-12-18'],
  '5Y':['2026-11-09','2026-12-07'],ALL:['2026-10-01','2026-11-01']}
function make(generation,seen,symbol='AAPL'){
  const data={version:1,symbol,generatedAt:t(generation),windows:{}}
  for(const [range,timeframe] of Object.entries(periods)){
    const tradingDate=range==='1W'?'2026-12-18':null
    const end=tradingDate?'2026-12-18T21:00:00Z':'2026-12-19T10:50:00Z'
    const bars=days[range].map((d,i)=>({time:d+(tradingDate?'T14:30:00Z':d==='2026-10-01'||d==='2026-11-01'?
      'T04:00:00Z':'T05:00:00Z'),open:453.75,high:456,low:451,close:454,volume:124567+i}))
    const h=data.windows[range]={symbol,range,source:'alpaca',feed:'iex',adjustment:'raw',timeframe,
      sessionFilter:tradingDate?'regular':'provider_bar',requestedStart:starts[range]+'T05:00:00Z',
      requestedEnd:end,fetchedThrough:end,asOf:t(seen),tradingDate,coverageStatus:'provider',refreshError:null,
      isCached:false,isPartial:false,historyIntegrityPending:false,historyIntegrityAt:null,
      historyAffectedTradingDates:[],historyPendingTradingDates:[],sparse:true,postCloseReconciled:false,bars}
    if(tradingDate){
      h.regularCalendar={timeZone:'America/New_York',sessions:days[range].map(tradingDate=>({
        tradingDate,opensAt:tradingDate+'T14:30:00Z',closesAt:tradingDate+'T21:00:00Z'}))}
      h.regularBarEvidence={asOf:h.asOf,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}
    }
    if(range==='1Y')h.dailyObservedAfterNyDay=Object.fromEntries(bars.map(b=>[b.time,h.asOf]))
  }
  return data
}
function withdraw(data,keys,stamp){
  for(const key of keys)data.windows[key]=null
  if(stamp)data.withdrawnAt=Object.fromEntries(keys.map(k=>[k,stamp]))
  return data
}

let n=0
const reload=async()=>(await import('../ui/stockResearch/historyFeed.js?reload='+n++)).acceptHistory
function tab(ctx){
  const storage=new Map()
  const previous=globalThis.sessionStorage
  globalThis.sessionStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)}
  ctx.after(()=>previous===undefined?delete globalThis.sessionStorage:globalThis.sessionStorage=previous)
  return storage
}

test('four independent withdrawals survive reload, stale regeneration and same-version conflicts',async ctx=>{
  const storage=tab(ctx)
  for(const [key,mode] of Object.entries(periods)){
    storage.clear()
    const accept=await reload()
    const live=accept('AAPL',make(1,0))
    const empty=accept('AAPL',withdraw(make(2,0),[key]),live)
    assert.equal(empty.windows[key],null)
    assert.equal(longSeries(empty,mode,key).rows.length,0)
    assert.equal(accept('AAPL',make(1,0),empty),null)
    assert.equal(accept('AAPL',make(2,0),empty),null)
    assert.equal(accept('AAPL',make(3,0),empty),null)
    const after=await reload()
    const stale=after('AAPL',make(4,2))
    assert.equal(stale.windows[key],null)
    for(const k of Object.keys(periods))if(k!==key)assert.ok(stale.windows[k])
    const fresh=after('AAPL',make(5,3),stale)
    assert.ok(fresh.windows[key])
    assert.equal(longSeries(fresh,mode,key).rows.length,days[key].length)
    assert.equal(after('AAPL',empty,fresh),null)
    assert.doesNotMatch([...storage.values()].join(''),/453\.75|124567|bars|volume/)
  }
})

test('the original explicit withdrawal time survives later unrelated updates',async ctx=>{
  tab(ctx)
  const accept=await reload(),all=Object.keys(periods)
  const empty=accept('AAPL',withdraw(make(5,0),all,t(2)))
  assert.equal(accept('AAPL',make(5,4),empty),null)
  assert.equal(accept('AAPL',make(6,2),empty),null)
  assert.equal(accept('AAPL',make(6,4),empty),null)
  const fresh=accept('AAPL',make(7,3),empty)
  assert.ok(all.every(k=>fresh.windows[k]))
  const other=accept('NVDA',make(1,0,'NVDA'),empty)
  assert.equal(other.windows.ALL.symbol,'NVDA')
})

test('a stale window cannot prevent another window being withdrawn',async ctx=>{
  tab(ctx)
  const accept=await reload(),live=accept('AAPL',make(3,2))
  const mixed=withdraw(make(5,4),['1W'],t(5))
  mixed.windows['1Y']=make(1,0).windows['1Y']
  mixed.windows.ALL.fetchedThrough='2026-12-19T10:49:59Z'
  const data=accept('AAPL',mixed,live)
  assert.equal(data.windows['1W'],null)
  assert.deepEqual(data.windows['1Y'],live.windows['1Y'])
  assert.deepEqual(data.windows.ALL,live.windows.ALL)
  assert.equal(data.windows['5Y'].asOf,t(4))
  const next=await reload()
  assert.equal(next('AAPL',make(4,3)),null)
  assert.equal(next('AAPL',make(6,1)),null)
  assert.ok(next('AAPL',make(7,6)).windows['1W'])
})

test('same-clock price changes and fetchedThrough rollbacks are rejected after reload',async ctx=>{
  tab(ctx)
  const accept=await reload(),live=accept('AAPL',make(3,2))
  const bad=make(3,2)
  for(const h of Object.values(bad.windows))h.bars[0].close=455
  assert.equal(accept('AAPL',bad,live),null)
  const again=await reload()
  assert.equal(again('AAPL',bad),null)
  const same=again('AAPL',make(3,2))
  assert.equal(same.windows['1Y'].bars[0].close,454)
  const later=make(5,4)
  later.windows.ALL.fetchedThrough='2026-12-19T10:49:59Z'
  const mixed=again('AAPL',later,same)
  assert.deepEqual(mixed.windows.ALL,same.windows.ALL)
  assert.equal(mixed.windows['1Y'].asOf,t(4))
  const corrected=make(7,6)
  corrected.windows.ALL.bars[0].close=455
  assert.equal(again('AAPL',corrected,mixed).windows.ALL.bars[0].close,455)
})

test('affected dates remove retained intraday slots and their native week or month until reverified',async ctx=>{
  tab(ctx)
  const accept=await reload(),live=accept('AAPL',make(3,2))
  const update=make(5,4)
  update.windows['1W']=make(1,0).windows['1W']
  const daily=update.windows['1Y']
  daily.historyAffectedTradingDates=['2026-11-10','2026-12-18']
  daily.bars=daily.bars.slice(1,2)
  daily.dailyObservedAfterNyDay={[daily.bars[0].time]:daily.asOf}
  const data=accept('AAPL',update,live)
  for(const [key,mode] of Object.entries(periods)){
    assert.equal(data.windows[key].bars.length,1)
    assert.equal(longSeries(data,mode,key).rows.length,1)
  }
  const after=await reload()
  const stale=after('AAPL',make(6,5))
  for(const h of Object.values(stale.windows))assert.equal(h.bars.length,1)
  const clear=after('AAPL',make(8,7),stale)
  for(const key of Object.keys(periods))assert.equal(clear.windows[key].bars.length,days[key].length)
})

test('withdrawnAt is optional, exact, bounded, and invalid packets do not alter clocks',async ctx=>{
  const storage=tab(ctx)
  const accept=await reload()
  for(const stops of [null,{},['ALL'],{ALL:t(4)},{ALL:'no'},{ALL:t(2),'1Y':t(2)}]){
    const data=withdraw(make(3,1),['ALL'])
    data.withdrawnAt=stops
    assert.throws(()=>readLongHistory('AAPL',data))
    assert.throws(()=>accept('AAPL',data))
  }
  assert.equal(storage.size,0)
  assert.ok(accept('AAPL',make(1,0)))
})

test('successive empty files advance the relevant withdrawal clocks and survive reload',async ctx=>{
  tab(ctx)
  const accept=await reload(),all=Object.keys(periods)
  const live=accept('AAPL',make(1,0))
  const first=withdraw(make(3,1),all,t(2))
  first.affectedAt={'2026-12-17':t(2)}
  const second=withdraw(make(5,1),all,t(4))
  second.affectedAt={'2026-12-17':t(2),'2026-12-18':t(4)}
  const prev=accept('AAPL',first,live)
  const next=accept('AAPL',second,prev)
  assert.deepEqual(next.withdrawnAt,second.withdrawnAt)
  const reloaded=await reload()
  assert.equal(reloaded('AAPL',make(6,3)),null)
  assert.equal(reloaded('AAPL',make(7,4)),null)
  const restored=reloaded('AAPL',make(8,5))
  assert.ok(all.every(k=>restored.windows[k]))
})

test('the exact daily proof, not a newer window timestamp, releases a day across nulls and reloads',async ctx=>{
  const storage=tab(ctx)
  for(const day of ['2026-11-10','2026-12-18']){
    for(const delta of [-1,0,1]){
      storage.clear()
      const accept=await reload()
      const revoked=withdraw(make(5,0),Object.keys(periods),t(4))
      revoked.affectedAt={[day]:t(4)}
      accept('AAPL',revoked)
      const next=make(10,9),daily=next.windows['1Y'],at=day+'T05:00:00Z'
      daily.dailyObservedAfterNyDay[at]=t(4+delta)
      const after=await reload()
      const result=after('AAPL',next)
      const kept=result.windows['1Y']
      assert.equal(kept.bars.some(b=>b.time===at),delta>0)
      assert.equal(Object.hasOwn(kept.dailyObservedAfterNyDay,at),delta>0)
      assert.equal(kept.bars.length,delta>0?3:2)
      for(const key of day==='2026-11-10'?['5Y','ALL']:['1W']){
        assert.equal(result.windows[key].bars.length,delta>0?2:1)
      }
      const again=await reload()
      const replay=make(12,11)
      replay.windows['1Y'].dailyObservedAfterNyDay[at]=t(3)
      assert.equal(again('AAPL',replay).windows['1Y'].bars.some(b=>b.time===at),false)
      assert.equal(again('AAPL',make(14,13)).windows['1Y'].bars.length,3)
    }
  }
})

test('an explicit later notice for the same day supersedes the old cutoff even with one empty window',async ctx=>{
  tab(ctx)
  const accept=await reload(),day='2026-12-18',at=day+'T05:00:00Z'
  function notice(generation,stop){
    const data=withdraw(make(generation,0),['1Y'],t(stop))
    data.affectedAt={[day]:t(stop)}
    for(const h of Object.values(data.windows))if(h)h.historyAffectedTradingDates=[day]
    const week=data.windows['1W']
    week.bars.pop()
    week.regularBarEvidence.verifiedTimes.pop()
    return data
  }
  const earlier=accept('AAPL',notice(3,2))
  const latest=accept('AAPL',notice(6,5),earlier)
  assert.equal(latest.withdrawnAt['1Y'],t(5))
  const after=await reload(),packet=make(8,7)
  packet.windows['1Y'].dailyObservedAfterNyDay[at]=t(4)
  const result=after('AAPL',packet)
  assert.equal(result.windows['1W'].bars.length,1)
  assert.equal(result.windows['1Y'].bars.length,2)
  const fresh=make(10,9)
  fresh.windows['1Y'].dailyObservedAfterNyDay[at]=t(6)
  assert.equal(after('AAPL',fresh,result).windows['1Y'].bars.length,3)
})

test('a daily correction cannot regress under a newer asOf, with or without an earlier withdrawal',async ctx=>{
  const storage=tab(ctx),day='2026-12-18',time=day+'T05:00:00Z'
  const last=data=>data.windows['1Y'].bars.find(b=>b.time===time)
  function update(generation,proof,close){
    const data=make(generation,generation-1)
    last(data).close=close
    data.windows['1Y'].dailyObservedAfterNyDay[time]=t(proof)
    return data
  }
  for(const revoked of [true,false]){
    storage.clear()
    const accept=await reload()
    let previous=accept('AAPL',make(1,0))
    if(revoked){
      const empty=withdraw(make(3,1),Object.keys(periods),t(2))
      empty.affectedAt={[day]:t(2)}
      previous=accept('AAPL',empty,previous)
    }
    const corrected=accept('AAPL',update(6,5,455.25),previous)
    const delayed=accept('AAPL',update(8,4,454),corrected)
    const disputed=accept('AAPL',update(10,5,454),delayed)
    for(const data of [corrected,delayed,disputed]){
      assert.equal(last(data).close,455.25)
      assert.equal(data.windows['1Y'].dailyObservedAfterNyDay[time],t(5))
    }
    // Reload the same tab between every step. There are clocks, no old bars.
    for(const [generation,proof] of [[12,4],[14,5]]){
      const after=await reload()
      const masked=after('AAPL',update(generation,proof,454))
      assert.equal(last(masked),undefined)
      assert.equal(masked.windows['1Y'].bars.length,2)
      assert.equal(Object.hasOwn(masked.windows['1Y'].dailyObservedAfterNyDay,time),false)
      assert.equal(longSeries(masked,'1Day','1Y').rows.length,2)
    }
    const after=await reload()
    const fresh=after('AAPL',update(16,6,452.75))
    assert.equal(last(fresh).close,452.75)
    assert.equal(fresh.windows['1Y'].dailyObservedAfterNyDay[time],t(6))
    assert.doesNotMatch([...storage.values()].join(''),/455\.25|452\.75|124567|bars|volume/)
  }
})

test('unchanged-price confirmation advances the daily cutoff through a missing day and a reload',async ctx=>{
  tab(ctx)
  const accept=await reload(),time='2026-12-18T05:00:00Z'
  const initial=accept('AAPL',make(1,0))
  const confirmed=accept('AAPL',make(5,4),initial)
  const missing=make(7,6)
  missing.windows['1Y'].bars.pop()
  delete missing.windows['1Y'].dailyObservedAfterNyDay[time]
  accept('AAPL',missing,confirmed)
  const after=await reload()
  const late=make(9,8)
  late.windows['1Y'].bars.at(-1).volume++
  late.windows['1Y'].dailyObservedAfterNyDay[time]=t(3)
  assert.equal(after('AAPL',late).windows['1Y'].bars.length,2)
  const newer=make(11,10)
  newer.windows['1Y'].bars.at(-1).volume++
  newer.windows['1Y'].dailyObservedAfterNyDay[time]=t(5)
  assert.equal(after('AAPL',newer).windows['1Y'].bars.at(-1).volume,124570)
})

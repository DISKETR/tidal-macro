import assert from 'node:assert/strict'
import test from 'node:test'
import {buildWatchTimeframe} from '../ui/watchTimeframeModel.js'
import {withLivePeriod,mergeLiveQuote,streamMinute} from '../ui/watchLivePeriod.js'
import {guardedHistory} from '../ui/watchHistoryControl.js'
import {stockSma,periodMove} from '../ui/watchSmaModel.js'
import {chartDatum,marketDetail} from '../ui/watchMarketDetailModel.js'
import {mergeQuote,mergeIntraday} from '../ui/watchlist.js'
import {createQuoteHook} from '../ui/watchStream.js'
import {hookFixture} from './reactHookFixture.mjs'

// Deterministic, synthetic IEX-shaped observations. Never contact a provider.
const day='2025-11-28',opens=Date.parse(day+'T14:30:00Z')
const at=(n,ms=0)=>new Date(opens+n*60000+ms).toISOString().replace('.000Z','.000000Z')
const now=opens+212*60000
const scope={symbol:'NVDA',source:'alpaca',feed:'iex',tradingDate:day}
const bar=(n,c=100+n,v=10)=>({time:at(n),open:c-1,high:c+2,low:c-3,close:c,volume:v})
const event=(n,c,v)=>({...scope,type:'bar',session:'regular',bar:bar(n,c,v)})
const trade=(n,price,ms=5000)=>({...scope,type:'trade',currency:'USD',venueCode:'V',session:'regular',
  eventTime:at(n,ms),receivedAt:at(n,ms+100),price,open:17,high:900,low:3,volume:900000})
const history=(size=6,ext={})=>{
  const bars=Array.from({length:size},(_,i)=>bar(i))
  const end=at(size,2000)
  return {...scope,range:'1D',adjustment:'raw',timeframe:'1Min',sessionFilter:'regular',
    requestedStart:at(0),requestedEnd:end,fetchedThrough:end,asOf:end,bars,
    isPartial:false,coverageStatus:'provider',historyIntegrityPending:false,historyAffectedTradingDates:[],historyPendingTradingDates:[],
    regularCalendar:{timeZone:'America/New_York',sessions:[{tradingDate:day,opensAt:at(0),closesAt:at(210)}]},
    regularBarEvidence:{asOf:end,verifiedTimes:bars.map(x=>x.time),conflictingTimes:[]},...ext}
}
const base=(h,option='intraday')=>buildWatchTimeframe({symbol:'NVDA',range:'1D',option,history:h})
const project=(h,live=[],quote=null,option='intraday')=>withLivePeriod({history:h,result:base(h,option),live,quote,now})
const hlc=b=>[b.open,b.high,b.low,b.close,b.volume]
const fold=(...msgs)=>msgs.reduce(mergeLiveQuote,null)

test('first observed trade is only a dot, subsequent trades build observed OHLC without fabricated shares',()=>{
  const h=history(),prior=structuredClone(h)
  const q1=fold(trade(6,115)),p=project(h,[],q1)
  assert.equal(p.rows.length,7)
  const last=p.rows.at(-1)
  assert.deepEqual(hlc(last),[null,null,null,115,null])
  assert(last.formingTrade&&last.provisional&&last.inProgress&&!last.averageEligible)
  assert.equal(chartDatum(last).complete,false)
  const q=[trade(6,117,7000),trade(6,110,9000),trade(6,114,10000)].reduce(mergeLiveQuote,q1)
  const rows=project(h,[],q).rows
  assert.equal(rows.length,7)
  assert.deepEqual(hlc(rows.at(-1)),[115,117,110,114,null])
  assert.equal(rows.at(-1).provisional,false)
  assert.equal(chartDatum(rows.at(-1)).complete,true)
  assert.deepEqual(h,prior)
  const opts={rows,history:h,range:'1D',symbol:'NVDA',period:5}
  assert.equal(stockSma(opts).segments.at(-1).at(-1).time,Date.parse(at(5)))
  assert.equal(periodMove(opts).last,at(5))
  assert.deepEqual(hlc(project(h,[],q,'15Min').rows.at(-1)),[99,117,97,114,null])
})

test('trades stay ordered at microsecond precision and cannot import a cached bar or a daily volume',()=>{
  const one={...trade(6,111),eventTime:day+'T14:36:05.002002Z'}
  const old={...one,eventTime:day+'T14:36:05.002001Z',price:199}
  const q=fold(one,old,one)
  assert.equal(q.price,111)
  assert.equal(q.observedMinutes[0].multiple,false)
  const next=mergeLiveQuote(q,trade(7,113))
  assert.deepEqual(project(history(),[],next).rows.slice(-2).map(x=>x.close),[111,113])
  assert.deepEqual(hlc(project(history(),[event(6,115,30)],next).rows.at(-2)),[114,117,112,115,30])
  assert.equal(fold(one,trade(7,113),trade(8,116)).observedMinutes.length,2)
  const masked=mergeLiveQuote(q,{symbol:'NVDA',invalidateQuote:true,quoteRevision:1})
  assert(masked.invalidateQuote)
  assert.equal(project(history(),[],masked).rows.length,6)
})

test('QA-014: a fresh cache can retain the same streamed minute but cannot create or extend it',()=>{
  const h=history(),one=trade(6,115),two=trade(6,116,9000)
  const cached={...two,type:'snapshot',isCached:true,isStale:false,volume:9999}
  const q=fold(one,two),repeat=mergeLiveQuote(q,cached)
  assert.equal(repeat.isCached,true)
  assert.equal(repeat.observedMinutes,q.observedMinutes)
  assert.deepEqual(hlc(project(h,[],repeat).rows.at(-1)),[115,116,115,116,null])
  assert.deepEqual(hlc(project(h,[],fold(one,{...cached,eventTime:one.eventTime,price:115})).rows.at(-1)),[null,null,null,115,null])
  for(const option of ['intraday','15Min','1Hour','4Hour']){
    assert.deepEqual(project(h,[],mergeLiveQuote(repeat,cached),option),project(h,[],q,option))
    assert.deepEqual(project(h,[],fold(cached),option),base(h,option))
  }
  // JSON fields cannot masquerade as frontend observations.
  assert.equal(project(h,[],JSON.parse(JSON.stringify(repeat))).rows.length,6)
  const checked=project(h,[event(6,114,37)],repeat).rows.at(-1)
  assert.deepEqual(hlc(checked),[113,116,111,114,37])
  assert.equal(checked.formingTrade,false)
  const newer=mergeLiveQuote(repeat,trade(6,114,11000))
  assert.deepEqual(hlc(project(h,[],newer).rows.at(-1)),[115,116,114,114,null])
  for(const patch of [{isStale:true},{error:'unavailable'},{unavailable:true},{session:'post'},
    {tradingDate:'2025-11-27'},{symbol:'TSLA'},{quoteRevision:1,quoteIntegrity:'verified'},
    {invalidateQuote:true,quoteRevision:1},{eventTime:at(6,9001)},{eventTime:at(7)}]){
    assert.equal(project(h,[],mergeLiveQuote(q,{...cached,...patch})).rows.length,6,JSON.stringify(patch))
  }
  const canceled=mergeLiveQuote(q,{symbol:'NVDA',invalidateQuote:true,quoteRevision:1})
  assert.equal(project(h,[],mergeLiveQuote(canceled,cached)).rows.length,6)
  const later=fold(trade(7,117))
  assert.equal(mergeLiveQuote(later,cached),later)
  assert.equal(mergeLiveQuote(q,{...cached,price:198}),q)
})

test('canonical times deduplicate authoritative bars, replace provisional points, keep zero volume and preserve REST proof',()=>{
  const h=history()
  const one=event(6,107,900),replacement=event(6,110,0)
  replacement.bar.time=replacement.bar.time.replace('.000000Z','Z')
  const live=[event(5,9999),one,event(7,104,22),one,replacement]
  const q=fold(trade(6,500),trade(6,520,9000))
  const actual=project(h,live,q)
  assert.equal(actual.rows.length,8)
  assert.deepEqual(hlc(actual.rows.at(-3)),[104,107,102,105,10])
  assert.deepEqual(hlc(actual.rows.at(-2)),[109,112,107,110,0])
  assert.deepEqual(hlc(actual.rows.at(-1)),[103,106,101,104,22])
  assert.equal(actual.rows.at(-2).formingTrade,false)
  assert.equal(actual.rows.at(-2).time,at(6))
  assert.equal(actual.asOf,h.asOf)
  assert.equal(actual.fetchedThrough,h.fetchedThrough)
  for(const grain of ['15Min','1Hour','4Hour']){
    const period=project(h,live,q,grain)
    assert.equal(period.rows.length,1)
    assert.deepEqual(hlc(period.rows[0]),[99,112,97,104,82])
    assert.equal(period.rows[0].baseSlotsObserved,8)
  }
})

test('first minute with no mature REST bars, regular-boundary rollover, skipped minutes and a verified early close',()=>{
  const h=history(0)
  assert.equal(base(h).status,'empty')
  assert.deepEqual(hlc(project(h,[],trade(0,100)).rows[0]),[null,null,null,100,null])
  const cut=history(14),shift=project(cut,[event(14,150)],trade(15,164),'15Min')
  assert.equal(shift.rows.length,2)
  assert.equal(shift.rows[0].intervalEnded,true)
  assert.equal(shift.rows[0].volume,150)
  assert.equal(shift.rows[1].time,at(15))
  assert(shift.rows[1].inProgress&&shift.rows[1].provisional)
  const tail=project(history(207),[event(209,113,20),event(210,999)],trade(210,999),'4Hour').rows.at(-1)
  assert.equal(tail.endTime,at(210))
  assert(tail.shortSessionTail&&tail.intervalEnded&&tail.slotsMissing)
  assert.equal(tail.close,113)
  assert.equal(tail.baseSlotsObserved,208)
  assert.equal(tail.volume,2090)
})

test('reject malformed, future, out-of-session, stale, cross-symbol, unsupported and non-IEX observations',()=>{
  const h=history()
  for(const patch of [{symbol:'TSLA'},{session:'pre'},{session:'post'},{source:'other'},{feed:'sip'},{isMock:true},{tradingDate:'2025-11-27'}]){
    assert.equal(project(h,[{...event(6),...patch}],{...trade(6,130),...patch}).rows.length,6)
  }
  for(const patch of [{isCached:true},{isStale:true},{tradeUpdate:'incorrect'},{price:0},{price:NaN},{type:'snapshot'},{venueCode:'P'},
    {currency:'EUR'},{receivedAt:at(6)},{receivedAt:at(9)},{eventTime:'not a date'}]){
    assert.equal(project(h,[],{...trade(6,130),...patch}).rows.length,6)
  }
  for(const patch of [{volume:-1},{volume:0.5},{volume:1e18},{low:300},{close:NaN},{high:1},{open:0},
    {time:at(6,1)},{time:at(224)},{time:at(-1)},{provisional:true}]){
    assert.equal(project(h,[{...event(6),bar:{...bar(6),...patch}}]).rows.length,6)
  }
  assert.equal(streamMinute(event(6),'NVDA',Date.parse(at(7))-1),null)
  assert.equal(streamMinute(event(6),'NVDA',Date.parse(at(7))),Date.parse(at(6)))
  assert.equal(withLivePeriod({history:h,result:base(h),live:[event(6)],quote:trade(6,112),now:Date.parse(at(6))}).rows.length,6)
})

test('calendar proof, post-close reconciliation, unresolved conflicts and cancellations keep their original boundaries',()=>{
  const h=history()
  const conflict=history(6,{regularBarEvidence:{...h.regularBarEvidence,verifiedTimes:h.regularBarEvidence.verifiedTimes.slice(1),conflictingTimes:[at(0)]}})
  const pending=guardedHistory(h,{[day]:at(30)})
  for(const bad of [pending,history(6,{regularCalendar:null}),history(6,{coverageStatus:'stale_calendar'}),
    history(6,{historyAffectedTradingDates:[day]}),history(6,{regularBarEvidence:null}),history(6,{isPartial:true})]){
    const result=base(bad)
    assert.equal(withLivePeriod({history:bad,result,live:[event(6)],quote:trade(6,112),now}),result)
  }
  assert.equal(project(conflict,[event(6)],trade(6,130),'15Min').rows.length,0)
  assert.equal(project(history(6,{postCloseReconciled:true}),[event(6)],trade(6,130)).status,'unavailable')
})

test('mock socket resubscribes and restores history on gaps, reset, upstream reconnect and tab resume',async t=>{
  const React=hookFixture(),app=React.instance()
  React.useRef=initial=>React.useState(()=>({current:initial}))[0]
  React.useCallback=f=>f
  const useQuotes=createQuoteHook(React)
  t.after(()=>app.dispose())
  const doc=Object.assign(new EventTarget(),{hidden:false})
  for(const [name,value] of Object.entries({window:new EventTarget(),document:doc,navigator:{onLine:true}})){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true})
    t.after(()=>{if(previous)Object.defineProperty(globalThis,name,previous);else delete globalThis[name]})
  }
  const opened=[],subscriptions=[],reads=[]
  const client={quotes:async ids=>{reads.push(ids);return {items:[]}},stream(){
    const sock={readyState:1,send(json){subscriptions.push(JSON.parse(json))},close(){this.readyState=3},
      push(seq,msg){this.onmessage({data:JSON.stringify({epoch:'a',seq,...msg})})}}
    opened.push(sock)
    return sock
  }}
  const render=()=>{
    const result=app.render(()=>useQuotes(client,['NVDA'],0))
    app.commit()
    return result
  }
  render();const socket=opened[0];socket.onopen()
  socket.push(1,{type:'status',stream:'live'})
  socket.push(2,{type:'ack',active:['NVDA']})
  assert.deepEqual(render().active,['NVDA'])
  socket.push(3,trade(6,105))
  socket.push(4,trade(6,110,8000))
  socket.push(4,trade(6,999,9000))
  assert.deepEqual(hlc(project(history(),[],render().rows.NVDA).rows.at(-1)),[105,110,105,110,null])
  socket.push(6,event(6,118))
  assert.equal(render().recovery,1)
  assert.equal(subscriptions.length,2)
  socket.push(7,event(6,119))
  socket.push(8,{...event(6,502),feed:'sip'})
  socket.push(9,{...event(6,513),symbol:'TSLA'})
  assert.equal(render().bars.NVDA.length,1)
  assert.equal(render().bars.NVDA[0].bar.close,119)
  socket.push(10,{type:'history-invalidate',symbol:'NVDA',source:'alpaca',feed:'iex',sessionFilter:'regular',
    affectedTradingDate:day,historyIntegrityAt:at(7)})
  assert.deepEqual(render().bars.NVDA,[])
  assert.equal(render().historySignals.NVDA[day],at(7))
  socket.push(11,{type:'status',stream:'offline'})
  socket.push(12,{type:'status',stream:'live'})
  assert.equal(render().recovery,2)
  socket.push(13,{type:'reset'})
  assert.equal(socket.readyState,3)
  opened[1].onopen()
  socket.push(14,trade(8,999))
  assert.equal(render().rows.NVDA.price,110)
  assert.equal(render().recovery,3)
  doc.hidden=true
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(render().label,'连接已暂停')
  doc.hidden=false
  doc.dispatchEvent(new Event('visibilitychange'))
  opened[2].onopen()
  assert.equal(render().recovery,4)
  assert.deepEqual(subscriptions.map(s=>s.symbols),Array.from({length:4},()=>['NVDA']))
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(reads.length,2) // the initial request plus one coalesced recovery
})

test('last elapsed bar arriving after a slightly older REST response fills a missing slot only',()=>{
  const h=history()
  h.bars.pop()
  h.regularBarEvidence.verifiedTimes.pop()
  const live=[event(4,810),event(5,160,75)]
  const rows=project(h,live).rows
  assert.equal(rows.length,6)
  assert.equal(rows[4].close,104)
  assert.deepEqual(hlc(rows[5]),[159,162,157,160,75])
  assert(rows[5].intervalEnded&&!rows[5].inProgress)
  assert.deepEqual(hlc(project(h,live,null,'15Min').rows[0]),[99,162,97,160,125])
  assert.equal(project(h,[],trade(5,150)).rows.length,5)
  const closing=history(209,{requestedEnd:at(210),fetchedThrough:at(210),asOf:at(210)})
  closing.regularBarEvidence.asOf=at(210)
  assert.equal(project(closing,[event(209,140)]).rows.length,210)
  assert.equal(project({...closing,postCloseReconciled:true},[event(209,140)]).rows.length,209)
  h.regularBarEvidence.conflictingTimes.push(at(4))
  h.regularBarEvidence.verifiedTimes.pop()
  assert.equal(project(h,live,null,'15Min').rows.length,0)
})

test('equal clock without a new revision, wrong granularity and unknown venue cannot rewrite a valid observation',()=>{
  const q=fold(trade(6,110))
  assert.equal(mergeLiveQuote(q,trade(6,500)),q)
  for(const patch of [{venueCode:null},{adjustment:'all'},{venueCode:'Q'}]){
    assert.equal(project(history(),[],{...trade(6,888),...patch}).rows.length,6)
  }
  assert.equal(streamMinute({...event(6),timeframe:'5Min'},'NVDA',now),null)
  assert.equal(streamMinute({...event(6),bar:{...bar(6),timeframe:'1Day'}},'NVDA',now),null)
})

test('QA-001: explicit venue conflict cannot leak into the hero, session OHLC, list, or recovery',()=>{
  const good=fold(trade(6,122,11000),trade(6,123,22000))
  for(const fields of [{venueCode:'P'},{tradeExchange:'Q'},{venueCode:null},{x:null},{x:'P'}]){
    const wrong={...trade(6,999,33000),...fields}
    assert.equal(mergeQuote(null,wrong),null)
    assert.equal(mergeQuote(good,{...wrong,type:'snapshot'}),good)
    const q=mergeLiveQuote(good,wrong)
    assert.equal(marketDetail('NVDA',q).price,123)
    assert.deepEqual(hlc(project(history(),[],q).rows.at(-1)),[122,123,122,123,null])
    assert.equal(mergeIntraday(history(),[{...event(6,999),...fields}],wrong).length,6)
    assert.equal(streamMinute({...event(6,999),...fields},'NVDA',now),null)
  }
  const missing=trade(6,124,41000)
  delete missing.venueCode
  const legacy=mergeLiveQuote(good,missing)
  assert.equal(legacy.price,124)
  assert(!Object.hasOwn(legacy,'venueCode'))
  const canceled=mergeLiveQuote(legacy,{symbol:'NVDA',invalidateQuote:true,quoteRevision:1,venueCode:null})
  assert(canceled.invalidateQuote)
  const untrusted={...trade(6,999,51000),quoteRevision:2,quoteIntegrity:'verified',venueCode:'P'}
  assert.equal(mergeLiveQuote(canceled,untrusted),canceled)
})

test('QA-006: a sparse recheck preserves earlier received bars without forging REST proof or reordering OHLC',()=>{
  const h=history(30,{sparse:true}),absent=[0,4,14,16]
  h.bars=h.bars.filter((_,i)=>!absent.includes(i))
  h.regularBarEvidence.verifiedTimes=h.bars.map(b=>b.time)
  const untouched=structuredClone(h)
  const live=[event(16,18,11),event(14,121,25),event(4,222,16),event(0,77,7),event(4,222,16),event(10,999)]
  const rows=project(h,live).rows
  assert.equal(rows.length,30)
  assert.equal(rows[4].close,222)
  assert.equal(rows[10].close,110)
  assert.equal(rows[4].origin,'stream_minute')
  assert.equal(rows[4].volume,16)
  const quarters=project(h,live,null,'15Min').rows
  assert.deepEqual(hlc(quarters[0]),[76,224,74,121,168])
  assert.equal(quarters[0].firstSourceTime,at(0))
  assert.equal(quarters[0].lastSourceTime,at(14))
  assert.equal(quarters[0].baseSlotsObserved,15)
  assert.equal(quarters[0].slotsMissing,false)
  assert.equal(quarters[0].averageEligible,false)
  assert.deepEqual(hlc(quarters[1]),[114,131,15,129,151])
  assert.deepEqual(h,untouched)
  assert.equal(project(h,[],trade(4,555)).rows.length,26)
  for(const patch of [{feed:'sip'},{session:'post'},{isCached:true},{isStale:true},{isMock:true},{venueCode:'P'}]){
    assert.equal(project(h,[{...event(0,999),...patch}]).rows.length,26)
  }
  h.regularBarEvidence.verifiedTimes.shift()
  h.regularBarEvidence.conflictingTimes.push(at(1))
  assert.equal(project(h,live,null,'15Min').rows[0].time,at(15))
  assert.equal(project(guardedHistory(h,{[day]:at(29)}),live).rows.length,0)
})

test('QA-008: cached REST on a new tab cannot reintroduce a canceled quote through old stream bars',()=>{
  const h=history(10,{coverageStatus:'cached_on_error',refreshError:'provider_unavailable',isCached:true,
    historyAffectedTradingDates:[day],historyIntegrityAt:at(9,42000)})
  const replay=event(9,999),price=trade(10,999)
  const recovered=guardedHistory(h,{})
  assert.equal(recovered.displayVerifiedDays,undefined)
  const rows=mergeIntraday(recovered,[replay],price)
  assert.equal(rows.length,10)
  assert.equal(rows[9].close,109)
  assert(!rows.some(b=>b.close===999||b.high===1001))
  const prior=guardedHistory(h,{[day]:h.historyIntegrityAt})
  assert.deepEqual(mergeIntraday(prior,[replay],price),[])
  // Proof for a different calendar day never reopens the affected day.
  assert.deepEqual(mergeIntraday({...recovered,displayVerifiedDays:['2025-11-27'],displayVerifiedAsOf:at(8)},[replay],price),rows)
  const fresh=history(10,{historyAffectedTradingDates:[day],historyIntegrityAt:h.historyIntegrityAt})
  const verified=guardedHistory(fresh,{})
  assert.equal(mergeIntraday(verified,[replay,event(11,140)],null).at(-1).close,140)
  assert.equal(mergeIntraday(verified,[replay,event(11,140)],null)[9].close,109)
})

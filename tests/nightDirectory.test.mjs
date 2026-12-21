import test from 'node:test'
import assert from 'node:assert/strict'
import {STOCK_CODES} from '../ui/stockDirectory.js'
import {boardRows,initialBoard,signed} from '../ui/stockResearch/boardModel.js'
import {selectPublicQuote} from '../ui/stockResearch/publicQuote.js'
import {acceptNight,readNight,nightDay} from '../ui/stockResearch/nightDirectory.js'

const now=Date.parse('2026-12-21T05:20:00Z')
const tradeDate='2026-12-21',previousDate='2026-12-18'
const symbols=STOCK_CODES.filter(s=>s!=='000660.KS')
function packet(){
  const rows={}
  for(const symbol of symbols){
    rows[symbol]={symbol,generatedAt:'2026-12-21T05:13:54.266Z',tradeDate,previousDate,
      nightStart:'2026-12-21T01:00:00.000Z',preStart:'2026-12-21T09:00:00.000Z',
      through:'2026-12-21T04:57:00.000Z',previousClose:337.76,
      overnight:{time:'2026-12-21T04:56:00.000Z',price:336.57,open:337.95,high:338.6,low:336.57,volume:14648},
      previousPost:{time:'2026-12-19T00:59:00.000Z',price:338.625,volume:169}}
  }
  return {version:1,source:'alpaca',feed:'boats',timeframe:'1Min',rows}
}
const prior={tradeDate:previousDate,previousDate:'2026-12-17',previousClose:328.73,close:337.76,
  time:'2026-12-18T21:00:00.000Z',high:338.8,low:326.33,open:331.72,volume:146214938}
function feed(p=packet()){
  return {night:readNight(p,now),overnight:true,rows:Object.fromEntries(symbols.map(s=>[s,{...prior,symbol:s}]))}
}
test('night session belongs to the upcoming trading day even before midnight ET; check DST and weekends',()=>{
  for(const [time,day] of Object.entries({'2026-12-21T00:59Z':null,'2026-12-21T01:00Z':tradeDate,
    '2026-12-21T08:59Z':tradeDate,'2026-12-21T09:00Z':null,'2026-07-06T00:00Z':'2026-07-06',
    '2026-07-06T08:00Z':null,'2026-12-19T01:00Z':null,'2026-12-25T02:00Z':null}))
    assert.equal(nightDay(Date.parse(time)),day)
})
test('exact schema, market dates, whole minutes, volume, price and complete delay are required',()=>{
  for(const change of [p=>p.feed='sip',p=>p.source='boats',p=>p.timeframe='1Day',p=>delete p.rows.NVDA,
    (_,r)=>r.symbol='AMD',(_,r)=>r.previousDate='2026-12-17',(_,r)=>r.overnight.bid=111,
    (_,r)=>r.overnight.time=r.through,(_,r)=>r.overnight.volume=0,(_,r)=>r.overnight.low=400,
    (_,r)=>r.previousPost.time='2026-12-19T01:00:00.000Z',(_,r)=>r.previousPost.volume=0,
    (_,r)=>r.overnight.time='2026-12-21T04:52:00.100Z',(_,r)=>r.overnight.time='2026-12-21T00:59:00.000Z',
    p=>Object.values(p.rows).forEach(r=>r.through='2026-12-21T04:58:00.000Z'),
    p=>Object.values(p.rows).forEach(r=>r.nightStart='2026-12-21T00:00:00.000Z')]){
    const p=packet()
    change(p,p.rows.AAPL)
    assert.throws(()=>readNight(p,now))
  }
  for(const clock of ['2026-12-21T05:10Z','2026-12-21T09:00Z','2026-12-22T05:20Z'])
    assert.throws(()=>readNight(packet(),Date.parse(clock)))
})
test('29 board and default detail quotes use the latest night trade, never a bid/ask or the prior post',t=>{
  t.mock.method(Date,'now',()=>now)
  const daily=feed()
  const rows=boardRows(Object.fromEntries(symbols.map(s=>[s,{daily}])),initialBoard,[])
  assert.equal(rows.length,29)
  for(const {symbol,selected} of rows){
    assert.deepEqual(selected,selectPublicQuote({symbol,daily,now,data:{reference:{bid:111,ask:112}}}))
    assert.equal(selected.source,'BOATS')
    assert.equal(selected.values.price,336.57)
    assert.equal(selected.values.day,tradeDate)
    assert.equal(selected.values.change,-1.19)
    assert.equal(signed(selected.values.percent,'%'),'-0.35%')
    assert.equal(selected.values.volume,14648)
    assert.equal(selected.reference.price,338.625)
  }
})
test('missing post or previous close never replaces the trade; missing trade shows prior daily quote or no price',()=>{
  const p=packet(),r=p.rows.AAPL
  r.previousPost=r.previousClose=null
  const quote=daily=>selectPublicQuote({symbol:'AAPL',now,daily})
  const n=quote(feed(p))
  assert.equal(n.values.percent,null)
  assert.equal(n.reference.price,null)
  assert.equal(n.values.price,336.57)
  r.overnight=null
  const daily=feed(p)
  assert.equal(quote(daily).values.price,337.76)
  assert.equal(quote(daily).values.day,previousDate)
  assert.equal(quote(daily).settlement.post,null)
  assert.equal(quote(daily).reference.price,null)
  const withPost=packet()
  withPost.rows.AAPL.overnight=null
  const fallback=quote(feed(withPost))
  assert.equal(fallback.reference.label,'盘后')
  assert.equal(fallback.reference.price,338.625)
  assert.equal(fallback.settlement.post.change,0.865)
  delete daily.rows.AAPL
  assert.equal(quote(daily).values.price,null)
  assert.equal(selectPublicQuote({symbol:'AAPL',daily:feed(),now:Date.parse('2026-12-21T09:00Z')}).source,'IEX')
})
test('a withdrawn single-symbol session suppresses a replayed directory for that symbol alone',t=>{
  const storage=globalThis.sessionStorage
  t.after(()=>{if(storage)globalThis.sessionStorage=storage;else delete globalThis.sessionStorage})
  globalThis.sessionStorage={getItem:k=>k.endsWith('.AAPL')?JSON.stringify({
    [tradeDate]:{stops:{nightTrade:'2026-12-21T05:15:00.000Z'}}}):null}
  const daily=feed()
  assert.equal(selectPublicQuote({symbol:'AAPL',daily,now}).source,'SIP')
  assert.equal(selectPublicQuote({symbol:'NVDA',daily,now}).source,'BOATS')
})
test('withdrawal survives stale directories and same-generation conflicts',async()=>{
  const p=packet()
  await acceptNight(p,now)
  const q=packet()
  for(const r of Object.values(q.rows))r.generatedAt='2026-12-21T05:13:59.000Z'
  q.rows.AAPL.overnight=null
  assert.equal((await acceptNight(q,now)).rows.AAPL.overnight,null)
  await assert.rejects(acceptNight(p,now))
  q.rows.AAPL.overnight=p.rows.AAPL.overnight
  await assert.rejects(acceptNight(q,now))
})

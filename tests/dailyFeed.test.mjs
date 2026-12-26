import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {completedDay,acceptDaily,readDaily} from '../ui/stockResearch/dailyFeed.js'
import {initialBoard,boardRows,signed} from '../ui/stockResearch/boardModel.js'
import {selectPublicQuote} from '../ui/stockResearch/publicQuote.js'

const seed=JSON.parse(readFileSync(new URL('../content/stock-iex-start.json',import.meta.url)))
const now=Date.parse('2026-12-19T14:00Z')
const day='2026-12-18'
function sample(){
  return {version:1,source:'alpaca',feed:'sip',adjustment:'raw',currency:'USD',timeframe:'1Day',
    generatedAt:'2026-12-19T01:16:00.000Z',rows:Object.fromEntries(Object.keys(seed).map((symbol,i)=>
      [symbol,{symbol,tradeDate:day,previousDate:'2026-12-17',previousClose:100+i,open:105+i,
        high:112+i,low:99+i,close:110+i,volume:110000+i}]))}
}
test('SIP daily selection is identical for all 29 board and detail quotes, independent of IEX volume or trading session',t=>{
  t.mock.method(Date,'now',()=>now)
  const daily=readDaily(sample(),now)
  const input=Object.fromEntries(Object.entries(seed).map(([s,r])=>[s,{...r,daily}]))
  const rows=boardRows(input,initialBoard,[])
  assert.equal(rows.length,29)
  for(const {symbol,selected} of rows){
    const r=daily.rows[symbol],q=seed[symbol].quote
    assert.deepEqual(selected,selectPublicQuote({symbol,q,daily,now}))
    assert.equal(selected.values.price,r.close)
    assert.equal(selected.values.volume,r.volume)
    assert.equal(selected.values.change,10)
    assert.equal(selected.values.baseline,r.previousClose)
    assert.equal(selected.settlement.post,null)
    assert.equal(selected.source,'SIP')
    for(const time of ['2026-12-21T09:30Z','2026-12-21T16:00Z','2026-12-21T21:00Z'])
      assert.equal(selectPublicQuote({symbol,q,daily,now:Date.parse(time)}).source,'IEX')
  }
})
test('weekends, overnight, shortened days and DST use the latest completed market day',()=>{
  for(const [time,expected] of Object.entries({'2026-12-24T17:59Z':null,'2026-12-24T18:00Z':'2026-12-24',
    '2026-12-25T16:00Z':'2026-12-24','2026-12-28T01:00Z':'2026-12-24','2026-07-06T20:00Z':'2026-07-06',
    '2026-07-06T19:59Z':null,'2026-12-21T20:59Z':null,'2026-12-21T21:00Z':'2026-12-21'}))
    assert.equal(completedDay(Date.parse(time)),expected)
})
test('reject unverifiable metadata, bad ranges and incomplete delay',()=>{
  for(const change of [p=>p.feed='iex',p=>p.source='other',p=>p.rows.AAPL.symbol='AMD',
    p=>p.generatedAt='2026-12-18T21:15:59.999Z',p=>p.generatedAt='2026-12-21T21:16:00.000Z',
    p=>p.rows.AAPL.previousDate='2026-12-16',p=>p.rows.AAPL.high=1,p=>p.rows.AAPL.volume=0,
    p=>p.rows.AAPL.isMock=true,p=>delete p.rows.TSLA]){
    const p=sample()
    change(p)
    assert.throws(()=>readDaily(p,now))
  }
})
test('missing prior close, withdrawal and older packets never manufacture a daily change',()=>{
  const p=sample()
  p.rows.AAPL.previousClose=null
  const daily=acceptDaily(p,now)
  assert.equal(signed(selectPublicQuote({symbol:'AAPL',daily,now}).values.percent),'—')
  p.rows.AAPL=null
  assert.throws(()=>acceptDaily(p,now))
  p.generatedAt='2026-12-19T02:00:00.000Z'
  assert.equal(acceptDaily(p,now).rows.AAPL,undefined)
  assert.throws(()=>acceptDaily(sample(),now))
})

function postFixture(){
  const clock=Date.parse('2026-12-18T22:00:00Z')
  const dailyPacket=sample()
  dailyPacket.generatedAt='2026-12-18T21:58:00.000Z'
  Object.assign(dailyPacket.rows.AAPL,{previousClose:328.73,open:331.72,high:338.8,low:326.33,close:337.76})
  const daily=readDaily(dailyPacket,clock)
  const q={...seed.AAPL.quote,receivedAt:'2026-12-18T21:55:00.000Z'}
  const postRow={symbol:'AAPL',generatedAt:dailyPacket.generatedAt,tradeDate:day,previousDate:'2026-12-17',
    previousClose:328.73,close:'2026-12-18T21:00:00.000Z',end:'2026-12-19T01:00:00.000Z',
    through:'2026-12-18T21:42:00.000Z',regularClose:null,
    post:{time:'2026-12-18T21:41:00.000Z',price:338.125,open:337,high:339,low:336,volume:145}}
  return {symbol:'AAPL',daily,now:clock,q,postRow}
}
test('active post selects the newest verified trade while daily close remains the adjacent reference',t=>{
  const input=postFixture()
  t.mock.method(Date,'now',()=>input.now)
  for(const [time,source,price,baseline] of [
    ['21:24:11','SIP',338.125,328.73],['21:41:36','IEX',337.56,328.68],['21:57:59','IEX',337.56,328.68]]){
    input.q.eventTime=day+'T'+time+'.123456Z'
    input.q.receivedAt=day+'T21:59:00.000Z'
    const selected=selectPublicQuote(input)
    assert.deepEqual(boardRows({AAPL:{quote:input.q,daily:input.daily,postRow:input.postRow}},initialBoard,[])
      .find(r=>r.symbol==='AAPL').selected,selected)
    assert.equal(selected.session,'post')
    assert.equal(selected.source,source)
    assert.equal(selected.values.price,price)
    assert.equal(selected.values.baseline,baseline)
    assert.equal(selected.settlement,undefined)
    assert.deepEqual(selected.reference,{label:'收盘',source:'SIP',price:337.76,time:'2026-12-18T21:00:00.000Z',daily:true})
  }
})
test('closed day keeps the SIP daily price and adjacent post move; unavailable post remains blank',()=>{
  const input=postFixture()
  const closed=selectPublicQuote({...input,now})
  assert.equal(closed.values.price,337.76)
  assert.equal(closed.values.change,9.03)
  assert.equal(closed.reference.label,'盘后')
  assert.equal(closed.reference.price,338.125)
  assert.equal(closed.settlement.post.change,0.365)
  for(const change of [r=>r.post=null,r=>r.post.volume=0,r=>r.post.time=r.through,r=>r.tradeDate='2026-12-17']){
    const i=postFixture()
    i.q.isCached=true
    change(i.postRow)
    const selected=selectPublicQuote(i)
    assert.equal(selected.session,'regular')
    assert.equal(selected.values.price,337.76)
    assert.equal(selected.reference.price,null)
    assert.equal(selected.settlement.post,null)
  }
})
test('withdrawals, future or stale IEX events cannot displace verified SIP daily and post data',()=>{
  const i=postFixture()
  const {post,regularClose,...meta}=i.postRow
  const data={...meta,version:1,generatedAt:'2026-12-18T21:59:00.000Z',through:'2026-12-18T21:43:00.000Z',
    reference:null,open:'2026-12-18T14:30:00.000Z',nightStart:'2026-12-18T01:00:00.000Z',
    preStart:'2026-12-18T09:00:00.000Z',sessions:{overnight:[],pre:[],regular:[],post:null}}
  assert.equal(selectPublicQuote({...i,data}).source,'IEX')
  for(const invalid of [{isStale:true},{eventTime:'2026-12-18T22:30:00.000Z'},
    {eventTime:'2026-12-18T20:59:00.000Z'},{isMock:true},{tradingDate:'2026-12-17'}]){
    const q={...i.q,...invalid}
    assert.equal(selectPublicQuote({...i,q,data}).values.price,337.76)
    assert.equal(selectPublicQuote({...i,q}).values.price,338.125)
  }
})

test('a recycled directory with a newer file timestamp cannot erase the current validated SIP rows',async()=>{
  const {acceptDaily}=await import('../ui/stockResearch/dailyFeed.js?recycled-day')
  const first=sample()
  acceptDaily(first,now)
  const stale=sample()
  stale.generatedAt='2026-12-19T08:30:00.000Z'
  Object.assign(stale.rows.NVDA,{tradeDate:'2026-12-17',previousDate:'2026-12-16'})
  assert.throws(()=>acceptDaily(stale,now))
  assert.equal(acceptDaily(first,now).rows.NVDA.close,first.rows.NVDA.close)
  const corrected=sample()
  corrected.generatedAt='2026-12-19T08:20:00.000Z'
  corrected.rows.NVDA=null
  assert.equal(acceptDaily(corrected,now).rows.NVDA,undefined)
  assert.throws(()=>acceptDaily(first,now))
})

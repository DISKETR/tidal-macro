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

import assert from 'node:assert/strict'
import test from 'node:test'
import {marketDetail,marketStamp,chartDatum,findChartMoment,chartReadout,chartIndexAt,chartMoment,chartAmount} from '../ui/watchMarketDetailModel.js'
const q={symbol:'NVDA',source:'alpaca',feed:'iex',currency:'USD',eventTime:'2026-12-17T16:05:00.000000Z',tradingDate:'2026-12-17',
 price:102,previousClose:100,baselineDate:'2026-12-16',volume:150000,open:99,high:104,low:98}
test('USD quote, dated same-source close comparison and daily volume require validated evidence',()=>{
 const v=marketDetail('NVDA',q);assert.equal(v.price,102);assert.equal(v.change,2);assert.equal(v.percent,2);assert.equal(v.volume,150000)
 for(const patch of [{symbol:'TSLA'},{isMock:true},{feed:'sip'},{currency:'USDT'},{eventTime:'2026-12-18T16:05:00Z'},{tradingDate:'2026-10-07'},{invalidateQuote:true}]){
  const x=marketDetail('NVDA',{...q,...patch}); assert.equal(x.price,null);assert.equal(x.baseline??null,null)
 }
 assert.equal(marketDetail('NVDA',{...q,baselineDate:q.tradingDate}).change,null)
 assert.equal(marketDetail('NVDA',{...q,volume:-4}).volume,null)
 assert.match(marketDetail('NVDA',{...q,isCached:true}).status,/缓存/);assert.match(marketDetail('NVDA',{...q,unavailable:true}).status,/最后已知/)
 assert.match(marketStamp(q.eventTime),/2026\/12\/17.*11:05:00 美东/)
})
test('crosshair data never fabricates OHLCV, preserves exact low and uses a stable original timestamp',()=>{
 const first={time:'2026-12-17T15:00:00Z',open:101,high:104,low:99.123456789,close:102,volume:17000}
 const next={time:'2026-12-17T15:05:00Z',close:102.01,volume:0}
 const repaired={...first,close:103}
 const when=chartMoment(first.time)
 assert.equal(findChartMoment([first,next],when),first)
 assert.equal(findChartMoment([repaired,next],when),repaired)
 assert.equal(findChartMoment([next],when),null)
 assert.equal(chartDatum(first).low,99.123456789)
 assert.equal(chartDatum(next).volume,0)
 assert.equal(chartDatum({...next,provisional:true}).volume,null)
 assert.equal(chartDatum({...first,provisional:true}).open,null)
 assert.equal(chartDatum({...first,high:95}).high,null)
 assert.equal(chartAmount(first.low),'99.123456789')
 assert.equal(chartIndexAt([0,4,10],5),1);assert.equal(chartIndexAt([0,4,10],99),2);assert.equal(chartIndexAt([],6),-1)
})

test('when a selected time is withdrawn, remaining chart rows never become the selected data',()=>{
 const day='2026-12-17T15:', first={time:day+'01:00Z',close:99},middle={time:day+'02:00Z',close:100},last={time:day+'03:00Z',close:101}
 const anchor=chartMoment(middle.time)
 assert.deepEqual(chartReadout([first,last],anchor),{wanted:anchor,selected:null,missing:true})
 assert.deepEqual(chartReadout([],anchor),{wanted:anchor,selected:null,missing:true})
 assert.equal(chartReadout([first,last],anchor,chartMoment(last.time)).selected,last)
 assert.equal(chartReadout([first,middle,last],anchor).selected,middle)
 assert.equal(chartReadout([first,middle,last],anchor,null,true).selected,null)
 assert.equal(chartReadout([first,last],null).missing,false)
})

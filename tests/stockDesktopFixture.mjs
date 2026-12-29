// Shared in-memory overnight series for offline stock checks.
import {readFileSync} from 'node:fs'

export function sample(){
  const seed=JSON.parse(readFileSync('content/stock-iex-start.json'))
  const rows=f=>Object.fromEntries(Object.keys(seed).map(symbol=>[symbol,f(symbol)]))
  const generatedAt='2026-12-21T05:13:54.266Z',previousDate='2026-12-18'
  const daily={version:1,source:'alpaca',feed:'sip',adjustment:'raw',currency:'USD',timeframe:'1Day',generatedAt,
    rows:rows(symbol=>({symbol,tradeDate:previousDate,previousDate:'2026-12-17',open:135,high:139,
      low:130,close:138,volume:112200,previousClose:130}))}
  const period={generatedAt,tradeDate:'2026-12-21',previousDate,previousClose:138,
    nightStart:'2026-12-21T01:00:00.000Z',preStart:'2026-12-21T09:00:00.000Z',through:'2026-12-21T04:57:00.000Z'}
  const bars=Array.from({length:96},(_,i)=>({time:new Date(Date.parse(period.through)-(96-i)*60000).toISOString(),
    open:138,low:136,high:139,close:137,volume:100+i}))
  const {time,open,low,high,close:price}=bars.at(-1)
  const night={version:1,source:'alpaca',feed:'boats',timeframe:'1Min',rows:rows(symbol=>({symbol,...period,
    overnight:symbol==='NVDA'?{time,open,low,high,price,volume:14160}:null,
    previousPost:{price:138,time:'2026-12-19T00:59:00.000Z',volume:169}}))}
  const sessions={version:1,symbol:'NVDA',...period,reference:null,open:'2026-12-21T14:30:00.000Z',
    close:'2026-12-21T21:00:00.000Z',end:'2026-12-22T01:00:00.000Z',
    sessions:{overnight:bars,pre:[],regular:[],post:[]}}
  return {'public-iex-v1-NVDA':seed.NVDA,'public-sessions-v1-daily':daily,
    'public-sessions-v1-night':night,'public-sessions-v1-NVDA':sessions}
}

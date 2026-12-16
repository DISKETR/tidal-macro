import market from '../public/store/market.json' with {type:'json'}
import archive from '../content/sector-closes.json' with {type:'json'}
import {stocks} from '../ui/market.js'

// Read-only regression fixture. Public mac-snapshots 9731034e701d0369933f224d697ea2f5fa15f8c8
// supplied the 12/15 closes, 12/16 quotes, cache flags and timestamps. Use
// the existing reviewed archive for the earlier sector history, not new quotes.
export const closes={
  mu:[743.26000977,1,10,'+0.49%'],sndk:[82.25,0,10,'-4.58%'],
  soxx:[128.3999939,1,12,'-0.74%'],qqq:[626.5300293,1,10,'-0.83%'],
  nvda:[119.22000122,0,12,'-3.56%'],tech:[152,0,12,'-0.78%'],
  mstr:[56.75999832,1,12,'-3.88%'],ibit:[25.67000008,1,11,'-2.40%']
}
export const batch='2026-12-16T02:56:02Z'
export const clock=Date.parse(batch)+1000
export function sample(cached=true) {
  const series=structuredClone(market.series)
  for (const [key,[last,second,received]] of Object.entries(closes)) {
    const symbol=stocks[key]
    const prices=archive.assets[symbol].closes
    series[key]={...series.qqq,name:symbol,source:'Yahoo Finance · '+symbol,
      url:'https://finance.yahoo.com/quote/'+symbol+'/',cached,
      asOf:'2026-12-15T21:00:0'+second+'Z',retrievedAt:'2026-12-16T00:54:'+received+'Z',
      points:[...archive.dates.map((d,i)=>[d,prices[i]]),['2026-12-15',last]]}
  }
  for (const [key,asOf,retrievedAt,points] of [
    ['btc','2026-12-16T02:40:57Z','2026-12-16T02:41:04Z',[[12,47602.0625],[13,47585.7734375],[14,45696.640625],[15,44259.23046875],[16,44776.6484375]]],
    ['nasdaq','2026-12-15T22:15:59Z','2026-12-16T02:41:04Z',[[14,23308.75],[15,23106.42773438]]],
    ['gold','2026-12-16T02:31:04Z','2026-12-16T02:41:07Z',[[14,3689.60009766],[15,3717.30004883],[16,3696.89990234]]],
    ['usd','2026-12-16T02:31:03Z','2026-12-16T02:41:05Z',[[14,105.91999817],[15,105.80699921],[16,105.95700073]]]
  ]) {
    const s=series[key]
    Object.assign(s,{asOf,retrievedAt,points:[...s.points.filter(([d])=>d<='2026-12-11'),
      ...points.map(([n,v])=>['2026-12-'+n,v])]})
  }
  return {asOf:batch,series,errors:{}}
}

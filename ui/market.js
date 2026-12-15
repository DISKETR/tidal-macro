export const stocks={mu:'MU',sndk:'SNDK',soxx:'SOXX',qqq:'QQQ',nvda:'NVDA',tech:'XLK',mstr:'MSTR',ibit:'IBIT'}

// Cache identifiers in feeds/market.py do not always match series IDs.
// A failed request can still return parsed raw data without series.cached.
const outputs = {
  us:['usd'], okxoi:['oi'], okxf:['funding'], okxl:['lsr'],
  etfnew:['etf','ibitFlow','fbtcFlow'], h41:['walcl','tga'], h6:['m2'],
  fedrrp:['rrp'], fedrate:['fed','fedlow','effr'], globalm2b:['globalm2'], ms2:['mstrbtc'],
  liq3:['liquidations','longliq','shortliq','spotvol','futurevol','totaloi'],
  ddpcm:['mvrv','addresses','btcSupply','exchange'],
  ddpcm2:['inflow','outflow','issuance','transactions','fees'],
}
const inputs = {curve:['us10y','us2y'], liquidity:['walcl','tga','rrp'], netflow:['inflow','outflow']}

// Annotate the in-memory view only. A normal TTL hit has no error and an
// earlier retrievedAt is not, on its own, evidence of a failed refresh.
export function readMarketSeries({series,errors,asOf}) {
  const result={...series}
  for (const [feed,error] of Object.entries(errors || {})) {
    if (!error) continue
    const annual=/^(treas|real)(\d{4})$/.exec(feed)
    if (annual) {
      const keys=annual[1]==='treas' ? ['us10y','us2y','curve'] : ['real']
      for (const key of keys) {
        const s=result[key]
        if (s) result[key]={...s,failedYears:[...(s.failedYears || []),annual[2]]}
      }
      continue
    }
    for (const key of Object.hasOwn(outputs,feed) ? outputs[feed] : [feed]) {
      if (Object.hasOwn(result,key)) result[key]={...result[key],cached:true}
    }
  }
  for (const [key,dependencies] of Object.entries(inputs)) {
    if (result[key] && dependencies.some(id=>result[id]?.cached)) {
      result[key]={...result[key],cached:true}
    }
  }
  // Bound historical queries by the container timestamp as well as each feed.
  for (const key of ['btc','vix','nasdaq',...Object.keys(stocks)]) {
    if (result[key]) result[key]={...result[key],snapshotAt:asOf}
  }
  return result
}

export function cachedAt(series,date) {
  return Boolean(series?.cached || (typeof date==='string' && series?.failedYears?.includes(date.slice(0,4))))
}

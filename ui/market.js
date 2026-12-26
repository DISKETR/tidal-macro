import {comparisonDeclaredUnit,comparisonIssues} from './compareReadiness.js'

export const stocks={mu:'MU',sndk:'SNDK',soxx:'SOXX',qqq:'QQQ',nvda:'NVDA',tech:'XLK',mstr:'MSTR',ibit:'IBIT'}

// The board's existing configurable cards and search fallbacks stay small.
// These additional daily closes are optional, including on older snapshots.
const extraStocks='AAPL SPCX GOOG INTC COHR TSM SKHY NOK AMZN PLTR AMD ASTS CRCL ORCL SOXL RAM SMCI FRVO TEM TSLA MRVL AVGO META CRWV ANT'
export const sectorStocks=Object.freeze({...stocks,
  ...Object.fromEntries(extraStocks.split(' ').map(symbol=>[symbol.toLowerCase(),symbol]))})
// Keep in step with feeds/market.py. Only regular SNDK shares qualify.
const listedFrom={sndk:'2025-02-24',ibit:'2024-01-11',spcx:'2026-06-12',ram:'2026-06-24',
  ant:'2026-11-19',crcl:'2025-06-05',crwv:'2025-03-28',frvo:'2026-05-13',skhy:'2026-07-10',tem:'2024-06-14'}
export const stockListedOn=(key,date)=>!Object.hasOwn(listedFrom,key) || date>=listedFrom[key]

// Stable identities published by feeds/market.py (sources, outputs and
// derived series), not the subset that happened to arrive in one batch.
// Register new feed outputs here for links that must work even before their
// first arrival. tests/navigation.test.mjs checks both published inventories.
// Names are presentation only: no unit, source, observation or value is inferred.
const publishedNames=Object.freeze({
  // Cash, funding and money supply.
  globalm2:'全球 M2 估算', walcl:'美联储总资产', tga:'财政部一般账户 TGA',
  m2:'美国 M2（季调）', rrp:'隔夜逆回购 ON RRP', fed:'联邦基金利率目标上限',
  fedlow:'联邦基金利率目标下限', effr:'有效联邦基金利率', zqg27:'2027 年 2 月联邦基金期货',
  liquidity:'美联储净流动性估算',
  // Digital asset spot, derivatives, flows and network.
  btc:'比特币', eth:'以太坊', fear:'恐惧与贪婪指数',
  stable:'美元稳定币流通量', etf:'美国现货 BTC ETF 净流量', ibitFlow:'IBIT 净流量',
  etfTftc:'美国现货 BTC ETF 净流量（TFTC 对照）',
  fbtcFlow:'FBTC 净流量', mstrbtc:'Strategy 持币', dvol:'BTC 隐含波动率 DVOL',
  oi:'BTC 合约持仓量', lsr:'BTC 多空账户比', funding:'BTC 永续资金费率',
  liquidations:'BTC 24h 爆仓', longliq:'BTC 多头爆仓', shortliq:'BTC 空头爆仓',
  spotvol:'BTC 24h 现货成交额', futurevol:'BTC 24h 合约成交额', totaloi:'BTC 跨所持仓量',
  mvrv:'BTC MVRV', addresses:'BTC 活跃地址', btcSupply:'比特币供应量',
  exchange:'交易所 BTC 余额', issuance:'新发行 BTC', transactions:'链上交易笔数',
  fees:'链上手续费', inflow:'交易所流入', outflow:'交易所流出',
  netflow:'交易所净流入',
  // Scheduled official economic releases.
  pce:'个人消费支出价格指数（季调）', corepce:'核心个人消费支出价格指数（季调）',
  gdp:'实际 GDP（季调年率）',
  cpi:'CPI 同比', corecpi:'核心 CPI 同比', ppi:'最终需求 PPI 同比',
  unemployment:'美国失业率', jobs:'非农新增就业', jolts:'职位空缺',
  claims:'初请失业金人数（季调）', retail:'零售及餐饮销售额（季调）',
  // Traditional daily market prices and official yields.
  nasdaq:'纳斯达克综合', spx:'标普 500', dow:'道琼斯工业',
  vix:'VIX', usd:'美元指数 DXY', usdjpy:'美元兑日元',
  usdcny:'美元兑人民币', gold:'黄金期货', silver:'白银期货',
  oil:'WTI 原油期货', brent:'布伦特期货', copper:'铜期货',
  us2y:'美国2年期国债收益率', us10y:'美国10年期国债收益率', real:'美国10年期实际收益率',
  curve:'美债 10Y − 2Y 利差',
})

export function marketSeriesName(id) {
  if (Object.hasOwn(sectorStocks,id)) return sectorStocks[id]
  return Object.hasOwn(publishedNames,id) ? publishedNames[id] : ''
}

const fedLiquidityIds=['liquidity','walcl','rrp','tga','m2','globalm2']

// Keep the original observations and order. A malformed window must not
// become a chart with invented dates or numbers.
function fedWindow(item,periods) {
  const points=Array.isArray(item?.points) ? item.points.slice(-periods) : []
  return points.every(row=>{
    if (!Array.isArray(row) || typeof row[0]!=='string' ||
        !/^\d{4}-\d\d-\d\d$/.test(row[0]) || !Number.isFinite(row[1])) return false
    const day=Date.parse(row[0])
    return Number.isFinite(day) && new Date(day).toISOString().slice(0,10)===row[0]
  }) ? points : []
}

export function fedRatePoints(item,periods) {
  if (item?.unit!=='%' || comparisonIssues({rate:item},['rate']).metadata.length) return []
  return fedWindow(item,periods)
}

export function fedLiquidityState(market,saved) {
  const explicit=fedLiquidityIds.includes(saved)
  const id=explicit ? saved : 'liquidity'
  const options=fedLiquidityIds.map(key=>{
    const item=Object.hasOwn(market,key) ? market[key] : undefined
    const name=typeof item?.name==='string' && item.name.trim() ? item.name : marketSeriesName(key)
    const points=fedWindow(item,90)
    const status=!points.length ? 'missing' : comparisonIssues({[key]:item},[key]).metadata.length ? 'metadata' : 'ready'
    return {id:key,item,name,points,status}
  })
  const active=options.find(row=>row.id===id)
  const unit=comparisonDeclaredUnit(active.item)
  const notice=active.status==='ready' ? '' :
    active.name+' · '+(active.status==='metadata' ? '口径待核实。' : (explicit ? '本批缺测。' : '默认指标本批缺测。'))+
    (unit ? '快照标注单位：'+unit+'。' : '')+
    (explicit ? '已保留原选择，可改选其他指标。' : '可改选其他指标；不会自动替换。')
  return {...active,options,notice}
}

export function isKnownMarketSeries(id,series,observed) {
  if (typeof id!=='string' || !/^[a-z][A-Za-z0-9_-]{0,47}$/.test(id) ||
      id==='prototype' || Object.hasOwn(Object.prototype,id)) return false
  if (marketSeriesName(id) || observed?.has(id)) return true
  // A newer publisher may send a real, not-yet-registered series. Its own
  // labeled observations can establish its identity for this running document.
  const item=series && Object.hasOwn(series,id) && series[id]
  const row=Array.isArray(item?.points) && item.points.at(-1)
  return !!(typeof item?.name==='string' && item.name.trim() &&
    typeof item.frequency==='string' && item.frequency.trim() &&
    typeof item.source==='string' && item.source.trim() && Array.isArray(row) &&
    typeof row[0]==='string' && /^\d{4}-\d{2}-\d{2}$/.test(row[0]) && Number.isFinite(row[1]))
}

export function rememberMarketSeries(known,series) {
  for (const id of Object.keys(series))
    if (!marketSeriesName(id) && isKnownMarketSeries(id,series)) known.add(id)
}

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
  // Bound each feed by the timestamp of its containing snapshot.
  for (const key of Object.keys(result)) {
    if (result[key]) result[key]={...result[key],snapshotAt:asOf}
  }
  return result
}

export function cachedAt(series,date) {
  return Boolean(series?.cached || (typeof date==='string' && series?.failedYears?.includes(date.slice(0,4))))
}

import {calendarGroup,normalizeSearchTerm as normalize,parseCalendarQuery} from './calendarSearch.js'
export {parseCalendarQuery} from './calendarSearch.js'
import {newsMatch} from './newsMatch.js'
import {stocks} from './market.js'
import {stockNames} from './sectors.js'

const aliases={
  btc:['比特币','bitcoin','xbt'],
  eth:['以太坊','ethereum'],
  nasdaq:['纳指','纳斯达克','纳指综合','纳斯达克综合指数','nasdaq composite','ixic'],
  qqq:['纳指','纳斯达克','纳指100','纳指 100','纳斯达克100','纳斯达克 100','nasdaq 100'],
  gold:['黄金','gold','gc'],
  cpi:['通胀','通货膨胀','消费者物价指数','消费者价格指数'],
  corecpi:['通胀','通货膨胀','核心通胀','核心消费者物价指数','核心消费者价格指数'],
  pce:['通胀','通货膨胀','个人消费支出价格指数'],
  corepce:['通胀','通货膨胀','核心通胀','核心个人消费支出价格指数'],
  ppi:['通胀','通货膨胀','生产者价格指数'],
  jobs:['非农','nfp','非农就业'],
  usd:['美元指数','dxy'],
  mu:['美光','micron','micron technology'],
  sndk:['闪迪','sandisk'],
}
const quotes={
  btc:['BTC-USD','USD 现货日线'],
  eth:['ETH-USD','USD 现货日线'],
  nasdaq:['^IXIC','综合指数'],
  qqq:['QQQ','ETF'],
}
const labels={nav:'导航',asset:'行情',atlas:'指标',story:'新闻'}
const order={nav:0,asset:1,atlas:2,story:3}
const exactCode=value=>normalize(value).replace(/^\^/,'')

function yahooCode(href) {
  try {
    const url=new URL(href)
    if (url.hostname!=='finance.yahoo.com') return ''
    const match=url.pathname.match(/^\/quote\/([^/]+)/)
    return match ? decodeURIComponent(match[1]) : ''
  } catch {return ''}
}

// Keep asset IDs, exchange symbols and aliases separate from displayed names.
// A word shared by an ETF and an index must not make their identities equal.
export function searchIdentity(page,id,item) {
  if (page!=='atlas' && page!=='asset') return ''
  const fixed=Object.hasOwn(quotes,id) ? quotes[id] : null
  if (fixed) return page==='atlas' && id!=='nasdaq' ? fixed[0] : fixed.join(' · ')
  const symbol=Object.hasOwn(stocks,id) ? stocks[id] : page==='asset' ? yahooCode(item?.url) : ''
  return symbol
}

function entry(kind,page,id,name,fields=[],item) {
  const market=kind==='asset' || kind==='atlas'
  const equivalents=market && Object.hasOwn(aliases,id) ? aliases[id] : []
  const identity=searchIdentity(page,id,item)
  const codes=market ? [id,identity.split(' · ')[0]].filter(Boolean).map(exactCode) : []
  return {kind,page,id,name,identity,label:labels[kind],codes,
    display:normalize(name),aliases:equivalents.map(normalize),
    text:[name,id,identity,...equivalents,...fields].map(normalize).join(' ')}
}

// Match complete rate queries only. A bare tenor also occurs in the curve
// name, and the two ten-year series share the same maturity.
const treasuryIds=new Set(['us2y','us10y','real','curve'])
function treasuryTarget(term) {
  const key=term.replaceAll(' ','').replace(/[两二]/g,'2').replace(/十/g,'10')
    .replace(/年期?/g,'y').replace(/[−–—减]/g,'-')
  if (/^(?:美债|美国国债)?(?:期限利差|利差|2y10y|10y-2y(?:美债)?(?:期限)?(?:利差)?)$/.test(key)) return 'curve'
  if (/^(?:美国|美债)?10y(?:美债|国债)?(?:实际收益率|实际利率|tips)$/.test(key)) return 'real'
  const nominal=key.match(/^(?:美国|美债|美国国债)?(2y|10y)(?:名义)?(?:美债|国债)?(?:名义)?(?:收益率|利率)?$/)
  return nominal && 'us'+nominal[1]
}

function score(item,term) {
  if (!term) return 9
  if ((item.kind==='asset' || item.kind==='atlas') && treasuryIds.has(item.id)) {
    const target=treasuryTarget(term)
    if (target) return item.id===target ? 0 : Infinity
  }
  const code=exactCode(term)
  if (code && item.kind==='asset' && item.codes.includes(code)) return 0
  if (item.display===term) return 1
  if (item.aliases.includes(term)) return item.id==='nasdaq' && ['纳指','纳斯达克'].includes(term) ? 2 : 3
  if (code && item.codes.includes(code)) return 3
  if (item.kind==='story') {
    if (newsMatch(item.display,term,true)) return 4
    if (newsMatch(item.text,term)) return 5
    if (term.includes(' ') && term.split(' ').every(word=>newsMatch(item.text,word))) return 6
    return Infinity
  }
  if (item.display.startsWith(term)) return 4
  if (item.text.includes(term)) return 5
  if (term.includes(' ') && term.split(' ').every(word=>item.text.includes(word))) return 6
  return Infinity
}

export function localIndicatorMatch(item,query) {
  const term=normalize(query)
  return !term || Number.isFinite(score(entry('atlas','atlas',item.id,item.name,[item.group,item.source],item),term))
}

export function filterMarketRows(series,query) {
  const rows=Object.entries(series)
  const term=normalize(query)
  if (!term) return rows
  return rows.filter(([id,item])=>Number.isFinite(score(entry('asset','asset',id,item.name,[item.source],item),term)))
}

function assetResults(series,term) {
  const records=new Map(Object.entries(series).filter(([,item])=>item?.name)
    .map(([id,item])=>[id,{...entry('asset','asset',id,item.name,[item.source],item),
      missing:Object.hasOwn(stocks,id) && !item.points?.length}]))
  // A finite universe of explicitly supported IDs remains navigable if a
  // snapshot omits a series. These are catalog entries, not synthetic feeds,
  // and the source inventory still lists only observed series.
  if (term) for (const [id,symbol] of Object.entries(stocks)) {
    if (records.has(id)) continue
    const known=entry('asset','asset',id,stockNames[id] || symbol)
    if (Number.isFinite(score(known,term))) records.set(id,{...known,missing:true})
  }
  return records.values()
}

export function searchGroups({links,series,indicators,stories,headlineTerms,calendar,now},query) {
  const term=normalize(query)
  const navigation=links.map(([page,name])=>entry('nav',page,'',name,[page]))
  if (term && links.some(([page])=>page==='replay')) {
    navigation.push(entry('nav','replay','similar','历史相似行情',['相似案例','相似走势']))
    if ('相对强弱'.includes(term)) {
      navigation.push({...entry('nav','replay','similar','相对强弱'),identity:'历史相似行情',mode:'relative'})
    }
  }
  const candidates=[
    ...navigation,
    ...assetResults(series,term),
    ...indicators.map(item=>entry('atlas','atlas',item.id,item.name,[item.group,item.source],item)),
    ...stories.map(item=>entry('story','story',item.url,item.title,[item.raw,item.source,headlineTerms(item)])),
  ]
  const groups=Object.keys(labels).map(kind=>{
    const matches=candidates.filter(item=>item.kind===kind)
      .map(item=>({...item,rank:score(item,term)})).filter(item=>Number.isFinite(item.rank))
      .sort((a,b)=>a.rank-b.rank)
    return {label:labels[kind],kind,matches}
  }).filter(group=>group.matches.length)
  // Grouping keeps ancillary research visible, but the best exact result
  // still owns the first slot, independently of catalog iteration order.
  groups.sort((a,b)=>a.matches[0].rank-b.matches[0].rank || order[a.kind]-order[b.kind])
  if (!calendar?.length || !term) return groups
  const parsed=parseCalendarQuery(term), scheduled=calendarGroup(calendar,parsed,now)
  if (scheduled) {
    // Preserve old rankings, including an exact news title. Only a complete
    // date takes precedence over an exact match from an existing category.
    const index=parsed.kind==='date' ? 0 : groups.findIndex(g=>g.kind==='story' && g.matches[0].rank>1)
    groups.splice(index<0?groups.length:index,0,scheduled)
  }
  return groups
}

export function searchLimit(groups,limit) {
  return groups.map(group=>{
    const matches=group.matches.slice(0,limit)
    limit=Math.max(0,limit-matches.length)
    return {...group,matches}
  }).filter(group=>group.matches.length)
}

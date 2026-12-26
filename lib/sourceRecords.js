// This describes the existing public feed contracts, not new providers or a
// new calculation. Public documentation and current API values are never a
// substitute for the frozen observations of an issued report.
const okxDocs='https://www.okx.com/docs-v5/en/#'
const okxApi='https://www.okx.com/api/v5/'
const cmApi='https://community-api.coinmetrics.io/v4/'
export const formerOkx='https://www.okx.com/markets/trading-data'
export const cmDocs='https://docs.coinmetrics.io/asset-metrics'
export const fedMirror='https://www.flash-filling.com/fedwatch'
export const fedOfficial='https://www.cmegroup.com/markets/interest-rates/cme-fedwatch-tool'
export const oiDocs=okxDocs+'trading-statistics-rest-api-get-contracts-open-interest-and-volume'
export const lsrDocs=okxDocs+'trading-statistics-rest-api-get-long-short-ratio'
export const fundingDocs=okxDocs+'public-data-rest-api-get-funding-rate-history'

const okx = {
  oi:{url:oiDocs, title:'OKX · BTC 合约未平仓额口径',
    endpoint:okxApi+'rubik/stat/contracts/open-interest-volume?ccy=BTC&period=1D',
    unit:'十亿美元', feed:'okxoi',
    note:'OKX 单一交易所，BTC 交割合约与永续合约合计，不含期权或现货。读取 ccy=BTC、period=1D 的 oi（美元）÷ 10 亿，按源端时间戳转换为 UTC 观测日。最新点可处于未完结的 UTC 日。美元名义价值也会随币价变动。'},
  lsr:{url:lsrDocs, title:'OKX · BTC 多空账户比口径',
    endpoint:okxApi+'rubik/stat/contracts/long-short-account-ratio?ccy=BTC&period=1D',
    unit:'倍', feed:'okxl',
    note:'OKX BTC 交割与永续合约，持净多账户数 / 持净空账户数。不等于多空金额比。'},
  funding:{url:fundingDocs, title:'OKX · BTC-USDT 永续资金费率口径',
    endpoint:okxApi+'public/funding-rate-history?instId=BTC-USDT-SWAP&limit=100',
    unit:'%', feed:'okxf',
    note:'仅 BTC-USDT 永续，按 UTC 日保留最后一个结算窗口的历史费率，原值 × 100。realizedRate 为实收费率；缺失时旧采集可回退到预测字段 fundingRate。快照未逐点保留字段标识，不能确认每个历史值都是实收。不等于交割合约或全市场。'},
}
const cm = {
  mvrv:['CapMVRVCur','倍','日终流通量的美元市值 ÷ 实现市值，后者按各币上次移动时的价格估算。'],
  addresses:['AdrActCnt','个','该 UTC 日参与账本变动的发起和接收地址去重计数，不等于人数。'],
  btcSupply:['SplyCur','BTC','日终账本上已发行且可见的 BTC 总量，不等于可交易筹码。'],
  exchange:['SplyExNtv','BTC','已识别交易所冷热钱包持有 BTC 的合计。地址重标可造成历史修订。'],
  issuance:['IssTotNtv','BTC','该 UTC 日新发行的 BTC 总量，不包含交易手续费。'],
  transactions:['TxCnt','笔','该 UTC 日用户发起的链上交易笔数，不等于实际发生的转账笔数。'],
  fees:['FeeTotNtv','BTC','该 UTC 日交易者支付的全部手续费，不含新发行 BTC。'],
  inflow:['FlowInExNtv','BTC','该 UTC 日转入已识别交易所的 BTC，不含交易所之间的流转。'],
  outflow:['FlowOutExNtv','BTC','该 UTC 日从已识别交易所转出的 BTC，不含交易所之间的流转。'],
  netflow:['FlowInExNtv,FlowOutExNtv','BTC','同一 UTC 日 FlowInExNtv（流入）− FlowOutExNtv（流出）；缺一项就不能重算。地址重标可更改历史，转账不等于成交。'],
}
const cmLabel=key=>key==='netflow'?'计算':cm[key][0]
const cmReference=key=>cmApi+'reference-data/asset-metrics?metrics='+encodeURIComponent(cm[key][0])
const cmObservation=(key,day)=>cmApi+'timeseries/asset-metrics?assets=btc&metrics='+encodeURIComponent(cm[key][0])+
  '&frequency=1d&start_time='+day+'&end_time='+day

export function dayValue(x) {
  return typeof x==='string' && /^\d{4}-\d\d-\d\d$/.test(x) && Number.isFinite(Date.parse(x)) &&
    new Date(x).toISOString().slice(0,10)===x
}
export function sourceStamp(x) {
  return typeof x==='string' && dayValue(x.slice(0,10)) &&
    /^\d{4}-\d\d-\d\dT[0-2]\d:[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(x)
    && Number(x.slice(11,13))<24 ? Date.parse(x) : NaN
}
const finite=v=>Number.isFinite(v) && !Object.is(v,-0)
const timed=(d,t)=>Number.isFinite(sourceStamp(d)) && sourceStamp(d)<=t
const point=p=>Array.isArray(p) && p.length===2 && dayValue(p[0]) && finite(p[1])
const shape=(obj,keys)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).length===keys.length && keys.every(key=>Object.hasOwn(obj,key))
export function safeSource(value) {
  if (typeof value!=='string' || !/^https?:\/\/[^\s<>\\]+$/i.test(value)) return ''
  try {const u=new URL(value);return u.hostname && !u.username && !u.password ? u.href : ''}
  catch{return ''}
}
export const sourceHost=url=>{const href=safeSource(url);return href?new URL(href).hostname.replace(/^www\./,''):''}
export function sourceCategory(url,context='market') {
  const href=safeSource(url)
  if (!href) return '来源地址缺失'
  const path=new URL(href).pathname.toLowerCase(), host=sourceHost(href)
  if (path.endsWith('.ics')) return '日历订阅 · .ics'
  if (context==='feed' || /\.(rss|xml)$|\/rss\//.test(path)) return '原始 RSS / XML'
  if (host==='docs.coinmetrics.io') return '指标文档 · 可能需登录'
  if (host==='community-api.coinmetrics.io' || host==='okx.com' && path.startsWith('/api/')) return '公开接口 · JSON'
  if (path.endsWith('.pdf')) return '原始文件 · PDF'
  if (context==='news') return '事件原文'
  if (context==='calendar') return '官方日程'
  if (/(?:^|\.)(?:bls|dol|bea|federalreserve|sec)\.gov$/.test(host) &&
      /releases|news\.release|newsroom|\/news\//.test(path)) return '官方公告'
  if (context==='directory') return '服务商 / 机构入口'
  if (host==='coinglass.com' || host==='deribit.com') return '服务商数据页 · 非本期存档'
  if (host==='okx.com' && path.startsWith('/docs-')) return '官方接口文档'
  return '外部来源 · 非本期存档'
}

// Gate on both the collector's exact provenance and units, not merely on
// the provider or a similarly named instrument.
function matchesSeries(key,s) {
  return Boolean(s?.url && (Object.hasOwn(okx,key)
    ? s.source==='OKX' && s.url===formerOkx && s.unit===okx[key].unit && s.frequency===(key==='funding'?'按结算':'日度')
    : Object.hasOwn(cm,key) && s.source==='Coin Metrics · '+cmLabel(key) &&
      s.url===cmDocs && s.unit===cm[key][1] && s.frequency==='日度'))
}
const lastPoint=s=>Array.isArray(s?.points)?s.points.at(-1):undefined
function uniqueDayPoint(series,day) {
  if (!Array.isArray(series?.points)) return null
  const rows=series.points.filter(p=>Array.isArray(p) && p[0]===day)
  return rows.length===1 && point(rows[0]) ? rows[0] : null
}

export function netflowInputs(series,p,now=Date.now()) {
  if (!point(p)) return null
  const {netflow,inflow,outflow}=series || {}
  if (!matchesSeries('netflow',netflow) || uniqueDayPoint(netflow,p[0])?.[1]!==p[1] ||
      !matchesSeries('inflow',inflow) || !matchesSeries('outflow',outflow)) return null
  const a=uniqueDayPoint(inflow,p[0])?.[1], b=uniqueDayPoint(outflow,p[0])?.[1]
  const derivedAt=sourceStamp(netflow.retrievedAt)
  // The in-memory market view annotates the actual parent batch. A raw
  // collector series has no annotation; frozenSource checks the parent there.
  if (Object.hasOwn(netflow,'snapshotAt')) {
    const batch=sourceStamp(netflow.snapshotAt)
    if (!usableBatch(batch,now) || !(derivedAt<=batch)) return null
  }
  if (!timed(inflow.retrievedAt,derivedAt) || !timed(outflow.retrievedAt,derivedAt) ||
      Math.min(sourceStamp(inflow.retrievedAt),sourceStamp(outflow.retrievedAt))<Date.parse(p[0])) return null
  return finite(a) && finite(b) && a>=0 && b>=0 && flowCheck(p[1],a,b).withinTolerance ?
    {inflow:a,outflow:b,inflowAt:inflow.retrievedAt,outflowAt:outflow.retrievedAt,
      cached:Boolean(inflow.cached || outflow.cached)} : null
}

// The producer rounds each input independently to eight decimals and the
// existing tolerance is 3 satoshis. Use the decimal representation of each
// decoded number, without further rounding even when a stored value has
// more places. Writer, archive reader and displayed residual agree.
const satoshiPlaces=8
function flowDecimal(value) {
  const [digits,power='0']=String(Math.abs(value)).split('e')
  const [whole,fraction='']=digits.split('.')
  const raw=BigInt(whole+fraction)
  return {coefficient:value<0?-raw:raw,places:fraction.length-Number(power)}
}
function flowCheck(net,inflow,outflow) {
  const parts=[net,inflow,outflow].map(flowDecimal)
  const places=Math.max(satoshiPlaces,...parts.map(part=>part.places))
  const [stored,a,b]=parts.map(part=>part.coefficient*10n**BigInt(places-part.places))
  const recomputed=a-b, gap=recomputed-stored
  const tolerance=3n*10n**BigInt(places-satoshiPlaces)
  return {places,recomputed,gap,withinTolerance:gap>=-tolerance && gap<=tolerance}
}
function flowText(value,places) {
  const scale=10n**BigInt(places)
  const abs=value<0n?-value:value
  const fractional=String(abs%scale).padStart(places,'0').replace(/0+$/,'')
  return (value<0n?'-':'')+String(abs/scale)+(fractional?'.'+fractional:'')
}
export function netflowReconciliation(net,inflow,outflow) {
  const {places,recomputed,gap,withinTolerance}=flowCheck(net,inflow,outflow)
  return '同日原值：FlowInExNtv '+inflow+' BTC；FlowOutExNtv '+outflow+
    ' BTC。快照原存净额 '+net+' BTC；按已公布小数重算 '+flowText(recomputed,places)+
    ' BTC；重算减原存 '+(gap>0n?'+':'')+flowText(gap,places)+' BTC。'+
    (gap===0n?'':withinTolerance?'差额在核验容差内，可能来自舍入。':'差额超出核验容差，不作为有效对账。')
}

export function marketSource(key,s) {
  if (!matchesSeries(key,s)) return null
  const p=lastPoint(s)
  if (Object.hasOwn(okx,key)) {
    const {url,title,endpoint,unit,note}=okx[key]
    return {url,title,note,unit,raw:point(p)?p:null,alternatives:[
      {url:endpoint,label:'公开接口 · JSON（非本期存档）'}]}
  }
  const [code,unit,note]=cm[key], url=cmReference(key)
  return {url,title:'Coin Metrics · '+code.replace(',',' / ')+' 指标定义 · JSON',
    note,unit,raw:point(p)?p:null,code,alternatives:[
      {url:cmDocs,label:'指标文档 · 可能需登录'},
      ...(point(p) ? [{url:cmObservation(key,p[0]),label:'同日公开观测 · JSON（可能有修订）'}] : [])
    ]}
}

function fedRates(w) {
  return ['cut','hold','hike'].every(k=>finite(w[k]) && w[k]>=0 && w[k]<=100) &&
    Math.abs(w.cut+w.hold+w.hike-100)<=0.1000000001
}
export function fedDistribution(w) {
  return dayValue(w?.date) && dayValue(w?.meeting) && w.meeting>w.date && fedRates(w)
}

const common=['kind','asOf','retrievedAt','cached']
const sources={
  oi:{url:oiDocs,name:'OKX · BTC 合约未平仓额口径',section:3},
  netflow:{url:cmReference('netflow'),name:'Coin Metrics · FlowInExNtv / FlowOutExNtv 指标定义',section:3},
  fedwatch:{url:fedMirror,name:'CME FedWatch 经 Flash-Filling 同步',section:2},
}

function validProof(p,issued) {
  if (!p || typeof p.cached!=='boolean' || !timed(p.retrievedAt,issued)) return false
  const at=sourceStamp(p.retrievedAt)
  if (p.kind==='oi') {
    return shape(p,[...common,'points']) && timed(p.asOf,at) && Array.isArray(p.points) && p.points.length===2 &&
      p.points.every(x=>point(x) && x[1]>=0) && p.points[0][1]>0 &&
      p.points[0][0]<p.points[1][0] && new Date(p.asOf).toISOString().slice(0,10)===p.points[1][0]
  }
  if (p.kind==='netflow') {
    return shape(p,[...common,'net','inflow','outflow','inflowAt','outflowAt']) && dayValue(p.asOf) &&
      Date.parse(p.asOf)<=at && timed(p.inflowAt,at) && timed(p.outflowAt,at) &&
      Math.min(sourceStamp(p.inflowAt),sourceStamp(p.outflowAt))>=Date.parse(p.asOf) &&
      [p.inflow,p.outflow,p.net].every(finite) && p.inflow>=0 && p.outflow>=0 &&
      flowCheck(p.net,p.inflow,p.outflow).withinTolerance
  }
  if (p.kind==='fedwatch') {
    return shape(p,[...common,'date','meeting','cut','hold','hike']) && timed(p.asOf,at) &&
      fedDistribution(p) && Date.parse(p.date)<=sourceStamp(p.asOf)
  }
  return false
}
// The collector records both a batch timestamp and per-source clocks. A
// signed issue may freeze a source only if the acquisition/derivation was
// already included in that batch, which itself must precede issuance.
const usableBatch=(batch,issued)=>Number.isFinite(batch) && Number.isFinite(issued) && batch<=issued
export function validSourceProof(link,issued,section,batch) {
  const p=link?.proof
  const spec=typeof p?.kind==='string' && Object.hasOwn(sources,p.kind) && sources[p.kind]
  return Boolean(spec && section===spec.section && link.name===spec.name && link.url===spec.url &&
    usableBatch(batch,issued) && validProof(p,batch))
}

export function frozenSource(key,input,issued) {
  const batch=sourceStamp(input?.asOf)
  if (!Object.hasOwn(sources,key) || !usableBatch(batch,issued)) return null
  const spec=sources[key], s=input.series?.[key]
  let proof
  if (key==='fedwatch') {
    const w=input.fedwatch
    if (w?.source!==spec.name || w?.url!==fedMirror) return null
    const {date,meeting,cut,hold,hike,asOf,retrievedAt}=w
    proof={kind:key,date,meeting,cut,hold,hike,asOf,retrievedAt,cached:Boolean(w.cached || input.errors?.fwpage)}
  } else {
    if (!matchesSeries(key,s)) return null
    const {asOf,retrievedAt}=s
    proof={kind:key,asOf,retrievedAt,cached:Boolean(s.cached || input.errors?.[key==='oi'?'okxoi':'ddpcm2'])}
    if (key==='oi') proof.points=Array.isArray(s.points)?s.points.slice(-2):undefined
    else {
      const p=lastPoint(s)
      if (!point(p) || p[0]!==asOf) return null
      const basis=netflowInputs(input.series,p,issued)
      if (!basis) return null
      Object.assign(proof,{...basis,net:p[1],cached:proof.cached || basis.cached})
    }
  }
  const link={name:spec.name,url:spec.url,proof}
  return validSourceProof(link,issued,spec.section,batch)?link:null
}

// The feed's intervals are 25-bp ranges with their lower edge recorded.
// Keep all validated buckets, but never fabricate them from the three
// published aggregates or borrow buckets from another meeting.
function rateBuckets(dist,base,summary,history=false) {
  if (!Array.isArray(dist) || !dist.length || !Number.isSafeInteger(base) || !Number.isSafeInteger(base+25)) return null
  if (history && (dist.length>64 || Object.is(base,-0))) return null
  const seen=history?null:new Set()
  const totals={cut:0,hold:0,hike:0}
  let previous=-Infinity
  for (const row of dist) {
    if (!Array.isArray(row) || row.length!==2) return null
    const [bp,p]=row
    if (!Number.isSafeInteger(bp) || !Number.isSafeInteger(bp+25) || (bp%25-base%25)%25 ||
        !finite(p) || p<0 || p>100) return null
    if (history ? bp<=previous || Object.is(bp,-0) : seen.has(bp)) return null
    previous=bp
    seen?.add(bp)
    totals[bp<base?'cut':bp===base?'hold':'hike']+=p
  }
  return Math.abs(totals.cut+totals.hold+totals.hike-100)<=.1000000001 &&
    Object.keys(totals).every(k=>Math.abs(totals[k]-summary[k])<=.00500001) ?
    dist.map(row=>[...row]) : null
}

const tradeDay=date=>dayValue(date) && !date.startsWith('0000') && ![0,6].includes(new Date(date).getUTCDay())

// A malformed extension must neither erase the current snapshot nor leave
// behind a partial series that changes which day counts as the fifth prior.
function watchHistory(history,date,allowed) {
  if (!Array.isArray(history) || !history.length || history.length>30 || !tradeDay(date)) return null
  const rows=[]
  let previous=''
  for (const row of history) {
    if (!shape(row,['date','base','meetings']) || !tradeDay(row.date) ||
        row.date<=previous || row.date>=date || !Array.isArray(row.meetings) ||
        !row.meetings.length || row.meetings.length>16) return null
    const meetings=[]
    let last=''
    for (const m of row.meetings) {
      // Allowed dates have already passed the later, current trade date.
      if (!shape(m,['meeting','cut','hold','hike','dist']) || !allowed.has(m.meeting) ||
          m.meeting<=last || !fedRates(m)) return null
      const dist=rateBuckets(m.dist,row.base,m,true)
      if (!dist) return null
      meetings.push({...m,dist})
      last=m.meeting
    }
    rows.push({date:row.date,base:row.base,meetings})
    previous=row.date
  }
  return rows
}

// The current FedWatch screen and the issuing script use the same source
// clock contract. Never prefer a conflicting duplicate in the meeting menu
// over the verified top-level snapshot.
export function snapshotWatch(snapshot,now) {
  const frozen=frozenSource('fedwatch',snapshot,now)
  if (!frozen) return null
  const {meeting,date,cached,cut,hold,hike,asOf,retrievedAt}=frozen.proof
  const {dist,base,meetings:rawMeetings,frequency,delay}=snapshot.fedwatch
  const record=(summary,levels)=>{
    const buckets=rateBuckets(levels,base,{date,...summary})
    return buckets ? {...summary,dist:buckets} : summary
  }
  const visited=new Set([meeting])
  const meetings=[record({meeting,cut,hold,hike},dist)]
  for (const m of Array.isArray(rawMeetings)?rawMeetings:[]) {
    if (!fedDistribution({...m,date}) || visited.has(m.meeting)) continue
    visited.add(m.meeting)
    meetings.push(record({meeting:m.meeting,cut:m.cut,hold:m.hold,hike:m.hike},m.dist))
  }
  const hasBase=Number.isSafeInteger(base) && Number.isSafeInteger(base+25)
  const history=hasBase && !Object.is(base,-0) && watchHistory(snapshot.fedwatch.history,date,visited)
  return {date,...meetings[0],...(hasBase?{base}:{}),cached,meetings,
    source:frozen.name,url:frozen.url,asOf,retrievedAt,
    ...(typeof frequency==='string'?{frequency}:{}),...(typeof delay==='string'?{delay}:{}),
    ...(history?{history}:{})}
}

// Keep old references byte-for-byte. Only the presentation adds a route to
// verify the definition without mistaking today's endpoint for the old input.
export function sourceIsoUTC(value) {
  const time=sourceStamp(value)
  if (!Number.isFinite(time)) return ''
  // Offset changes integral minutes, not the stored fractional precision.
  const frac=value.match(/(\.\d+)?(?:Z|[+-]\d\d:\d\d)$/)?.[1] || ''
  return new Date(time).toISOString().replace(/\.\d{3}Z$/,frac+'Z')
}

export function legacyReportReference(link,index,row,report) {
  const {name,url}=link
  const kind=index===3 && ((name==='OKX' && url===formerOkx) || url===oiDocs) && /OKX 未平仓额/.test(row.body) ? 'oi' :
    index===3 && ((name==='Coin Metrics · 计算' && url===cmDocs) || url===sources.netflow.url) ? 'netflow' :
    index===2 && name===sources.fedwatch.name && url===fedMirror ? 'fedwatch' : ''
  if (!kind) return index===6 && name==='OKX 合约数据' && url===formerOkx ? {
    main:{url:oiDocs,label:'OKX · BTC 合约未平仓额口径'},
    details:['本项是教学参考，不是本期或案例日的观测。'],
    extra:[{url,label:'签发原链接 · 交易数据页，可能不可用'}]
  } : null
  const time=sourceIsoUTC(report.asOf)
  const base=time?'行情批次（UTC）：'+time+'。':'行情批次未收录有效时刻。'
  const archived=Object.hasOwn(link,'proof')?
    '本期的来源凭据未通过核验，不引用其数值。':
    '本期未单列固化该来源的输入与采集时刻。请以本期原文为准，不能用外站当前数据还原。'
  if (kind==='oi') return {
    main:{url:oiDocs,label:okx.oi.title},
    details:[base+archived,okx.oi.note],
    extra:[{url:okx.oi.endpoint,label:'BTC 合约 OI · 公开日度 JSON（非本期存档）'},
      ...(url===formerOkx?[{url,label:'签发原链接 · 交易数据页，可能不可用'}]:[])]
  }
  if (kind==='netflow') return {
    main:{url:cmReference(kind),label:sources.netflow.name+' · JSON'},
    details:[base+archived,cm.netflow[2]],
    extra:[{url:cmDocs,label:url===cmDocs?'签发原链接 · 指标文档，可能需登录':'指标文档 · 可能需登录'}]
  }
  return {
    main:{url:fedOfficial,label:'CME FedWatch · 官方当前窗口'},
    details:[base+archived,
      '官方入口仅核当前定价或口径，不能复现本站当时同步的概率。第三方同步源可能超时或受限，不影响查看本期原文。'],
    extra:[{url:fedMirror,label:'Flash-Filling · 第三方同步来源（非本期存档）'}]
  }
}

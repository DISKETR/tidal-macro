import {pct} from '../lib/research.ts'
import {stamp} from './closed.js'
import {day,dayTime,researchDate,utcDate,validDay,weekday} from './freshness.js'
import {cachedAt,marketSeriesName} from './market.js'
import {observation} from './observation.js'

export const globalGroups={
  rates:{title:'美债与利率',ids:['us2y','us10y','real','curve']},
  fx:{title:'美元与外汇',ids:['usd','usdjpy','usdcny']},
  metals:{title:'金属',ids:['gold','silver','copper']},
  energy:{title:'原油',ids:['oil','brent']},
}

const treasury='https://home.treasury.gov/'
const rateSession='美国交易日约美东 15:30 取样，财政部按交易日发布曲线。'
const rateNote='收益率用百分数表示，变动 0.01 个百分点等于 1 bp。'
const globex='CME Globex 常规时段为美东周日 18:00 至周五 17:00，周一至周四 17:00–18:00 暂停。节假日另行安排。'
const ounce='按每金衡盎司的美元价格报价。'

function rate(symbol,note=rateNote) {
  return {symbol,unit:'%',digits:2,note,session:rateSession,
    sessionUrl:treasury+'policy-issues/financing-the-government/interest-rate-statistics'}
}
function future(symbol,unit,digits,note,path) {
  return {symbol,ticker:symbol,unit,digits,note,session:globex,
    sessionUrl:'https://www.cmegroup.com/markets/'+path+'/specs'}
}
const contracts={
  us2y:rate('2Y'),us10y:rate('10Y'),
  real:rate('10Y TIPS','按美国通胀保值国债（TIPS）曲线读取实际收益率。'+rateNote),
  curve:{...rate('10Y−2Y','同日 10 年减 2 年名义收益率，负值表示倒挂。利差和变动均为基点。'),unit:'bp',digits:0},
  usd:{symbol:'DXY',ticker:'DX-Y.NYB',unit:'点',digits:3,
    note:'指数上升表示美元相对六种货币组成的篮子走强。',
    session:'ICE 按即期汇率盘中计算指数，常规时段覆盖美东周日晚间至周五，具体发布时间以 ICE 为准。',
    sessionUrl:'https://developer.ice.com/fixed-income-data-services/catalog/ice-data-indices-currency-indices'},
  usdjpy:{symbol:'USD/JPY',ticker:'JPY=X',unit:'JPY',digits:3,
    note:'1 美元可兑换的日元数。上升表示美元对日元走强。',
    session:'外汇市场工作日跨亚洲、欧洲、美洲时段近 24 小时交易，场外报价没有统一收盘时刻。',
    sessionUrl:'https://www.boj.or.jp/about/education/oshiete/intl/g16.htm'},
  usdcny:{symbol:'USD/CNY',ticker:'CNY=X',unit:'CNY',digits:4,
    note:'1 美元可兑换的人民币元数。上升表示美元对人民币走强。此处采用 CNY 汇率，区别于离岸 CNH 和中间价。',
    session:'境内银行间人民币外汇常规时段为北京时间交易日 09:30 至次日 03:00。供应商日线日期可能不同。',
    sessionUrl:'https://www.chinamoney.com.cn/chinese/rdgz/20221230/2526857.html'},
  gold:future('GC=F','USD/盎司',2,ounce,'metals/precious/gold'),
  silver:future('SI=F','USD/盎司',3,ounce,'metals/precious/silver'),
  copper:future('HG=F','USD/磅',4,'按每磅铜的美元价格报价。','metals/base/copper'),
  oil:future('CL=F','USD/桶',2,'NYMEX 西得克萨斯轻质原油期货，每桶以美元报价。','energy/crude-oil/light-sweet-crude'),
  brent:future('BZ=F','USD/桶',2,'NYMEX 布伦特原油金融结算期货，每桶以美元报价。','energy/crude-oil/brent-crude-oil-last-day'),
}

// The source link is part of the feed identity. Only expose known links,
// including when the incoming item is missing or mislabeled.
export function globalInfo(id) {
  if (typeof id!=='string' || !Object.hasOwn(contracts,id)) return null
  const group=Object.keys(globalGroups).find(key=>globalGroups[key].ids.includes(id))
  const {ticker,...details}=contracts[id]
  const source=ticker ? 'Yahoo Finance · '+ticker : id==='curve' ? '美国财政部 · 计算' : '美国财政部'
  const url=ticker ? 'https://finance.yahoo.com/quote/'+ticker+'/'
    : treasury+'resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_'+(id==='real'?'real_':'')+'yield_curve'
  return {id,group,name:marketSeriesName(id),...details,source,url,frequency:ticker?'日线':'交易日'}
}

function matches(info,item) {
  return ['name','unit','frequency','source','url'].every(key=>item[key]===info[key]) &&
    (info.id==='curve' ? item.derived===true : !item.derived) &&
    (!item.failedYears || Array.isArray(item.failedYears) || typeof item.failedYears==='string') &&
    typeof item.delay==='string' && item.delay.trim()
}

const spreadIssue='缺少同日收益率或利差不符'
// Keep the published spread only when both nominal yields on that exact
// date reproduce it. Neither the curve nor a missing leg is synthesized.
function verifiedSpread(inputs,date,value) {
  const [short,long]=inputs.map(entry=>entry.values.get(date))
  return Math.abs((long-short)*100-value)<1e-8
}

function read(series,id,now,days,inputs=[]) {
  const info=globalInfo(id)
  const item=series?.[id]
  const row={...info,asOf:'',retrievedAt:'',snapshotAt:'',delay:'',date:null,value:null,
    points:[],breaks:[],issue:'',warning:'',provisional:false}
  const values=new Map(),previous=new Map()
  const cached=date=>cachedAt(item,date) || inputs.some(entry=>entry.cached(date))
  const entry={row,values,previous,cached,blocked:''}
  if (!item || !matches(info,item) || !Array.isArray(item.points)) {
    row.issue=!item ? '快照暂缺' : '来源、单位或口径待核实'
    entry.blocked=row.issue
    return entry
  }
  const record=observation(id,item,now)
  const rate=info.group==='rates'
  const time=stamp(item.asOf),collected=stamp(item.retrievedAt)
  const sourceDay=Number.isFinite(time) ? utcDate(time) : item.asOf
  const date=validDay(record.date) ? record.date : null
  row.date=date
  row.delay=item.delay
  row.asOf=validDay(sourceDay) ? item.asOf : ''
  row.retrievedAt=Number.isFinite(collected) ? item.retrievedAt : ''
  row.snapshotAt=Number.isFinite(stamp(item.snapshotAt)) ? item.snapshotAt : ''
  row.issue=record.issue
  if (!row.issue && rate && (item.asOf!==date || !weekday(date) || date>researchDate(collected)))
    row.issue='日终观测时点待核实'
  if (!row.issue && inputs.some(e=>!e.values.has(date))) row.issue=spreadIssue
  const mixedBatch=inputs.some(e=>e.row.snapshotAt!==row.snapshotAt || stamp(e.row.retrievedAt)>collected)
  if (!row.issue && mixedBatch) row.issue='利差与两端采集时点不符'

  // observation() validates publication order, excludes duplicates and
  // bounds history by its own source clock. Preserve raw adjacency so that
  // dropping an invalid row never turns a more distant value into a prior.
  const accepted=new Set(mixedBatch ? [] : record.points)
  const last=item.points.at(-1)
  const start=Number.isFinite(collected) ? Math.min(dayTime(sourceDay),dayTime(utcDate(collected)))-days*day : NaN
  let prior=null
  for (const point of item.points) {
    const d=point?.[0],v=point?.[1]
    if (!accepted.has(point) || point.length!==2 || (point===last && row.issue) ||
        !Number.isSafeInteger(Math.round(v*1e8)) || Math.round(v*1e8)/1e8!==v ||
        (rate ? !weekday(d) : v<=0) || (inputs.length && !verifiedSpread(inputs,d,v))) {
      prior=null
      continue
    }
    values.set(d,v)
    if (prior) previous.set(d,prior)
    if (dayTime(d)>=start) {
      if (!prior && row.points.length) row.breaks.push(d)
      row.points.push(point)
    }
    prior=d
  }
  if (!row.issue && !values.has(date))
    row.issue=inputs.length ? spreadIssue : '读数待核实'
  if (!row.issue) row.value=values.get(date)
  row.provisional=!rate && !row.issue
  const stale=rate ? date<researchDate(now) : now-time>=day
  entry.blocked=row.issue || (cached(date) ? '沿用缓存' : record.expired ? '采集已过期'
    : record.dateOnly ? '源端时刻未收录' : stale ? '较早观测'
    : inputs.some(e=>e.blocked) ? '名义收益率时效待核实' : '')
  const warnings=[]
  if (!row.issue && entry.blocked) warnings.push(entry.blocked)
  if (!row.issue && !cached(date) && row.points.some(([d])=>cached(d))) warnings.push('区间含缓存')
  if (row.provisional) warnings.push('最新日线未确认收盘')
  if (!row.issue && row.breaks.length) warnings.push('历史有缺测')
  row.warning=warnings.join(' · ')
  return entry
}

// The legacy viewer and comparison page can request dates outside the
// desk window. Check every original row, including both legs of each
// spread. Expiry and fallback caches affect freshness, not provenance.
export function globalSeriesCheck(series,id,now=Date.now()) {
  if (!globalInfo(id)) return null
  if (!Number.isFinite(now) || !Number.isFinite(new Date(now).valueOf()))
    return {issue:'时点待核实',points:[]}
  const inputs=id==='curve' ? ['us2y','us10y'].map(key=>read(series,key,now,Infinity)) : []
  const {row}=read(series,id,now,Infinity,inputs)
  const {points}=row
  const issue=row.issue || (points.length===series[id].points.length ? ''
    : id==='curve' ? spreadIssue : '存在无效或重复的历史观测')
  return {issue,points}
}

export function globalSeriesIssue(series,id,now) {
  return globalSeriesCheck(series,id,now)?.issue || ''
}

function movement(entry,from,to) {
  const {row,blocked,values,cached}=entry
  if (row.issue) return {issue:row.issue}
  if (!from || !to || from>=to) return {issue:blocked || '缺少两次有效观测'}
  const issues=[]
  for (const d of [from,to]) {
    if (!values.has(d)) issues.push(d+' 缺测')
    else if (cached(d)) issues.push(d+' 沿用缓存')
  }
  if (issues.length) return {issue:issues.join(' · ')}
  if (blocked) return {issue:blocked}
  const base=values.get(from),value=values.get(to)
  const rate=row.group==='rates'
  const delta=+((value-base)*(row.unit==='%'?100:1)).toFixed(8)
  const relative=rate ? null : pct(base,value)
  if (!Number.isFinite(delta) || (!rate && !Number.isFinite(relative))) return {issue:'变动无法计算'}
  return {result:{from,to,base,value,delta,unit:rate?'bp':row.unit,pct:relative}}
}

// Pass the annotated output of readMarketSeries. A pin changes only the
// comparison end, never the quote's original date or adjacent change.
export function globalMarket(series,id,days=90,now=Date.now(),pin='') {
  const info=globalInfo(id)
  if (!info || !Number.isFinite(now) || !Number.isFinite(new Date(now).valueOf())) return null
  if (![7,30,90,365,1095,1825].includes(days)) days=90
  const {group}=info
  const entries=[]
  for (const key of globalGroups[group].ids) {
    const inputs=key==='curve' ? entries.slice(0,2) : []
    entries.push(read(series,key,now,days,inputs))
  }
  const selected=entries.find(e=>e.row.id===id)
  const active=selected.row
  const from=active.points[0]?.[0] ?? null
  const picked=pin && active.points.find(([d])=>d===pin)
  const pinned=picked ? {date:pin,value:picked[1],
    change:movement(selected,selected.previous.get(pin),pin).result ?? null} : null
  const to=pin ? pinned?.date ?? null : active.date
  const basis=movement(selected,from,to)
  const rows=entries.map(entry=>{
    const {row,previous}=entry
    const change=movement(entry,previous.get(row.date),row.date)
    const comparison=basis.issue ? basis : !row.issue && row.snapshotAt!==active.snapshotAt
      ? {issue:'快照批次不同'} : movement(entry,from,to)
    row.change=change.result ?? null
    row.changeIssue=change.issue || ''
    row.comparison=comparison.result ?? null
    row.comparisonIssue=comparison.issue || ''
    return row
  })
  return {group,days,active,rows,from,to,pinned}
}

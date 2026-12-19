import {officialStockURL,stockDirectoryRecord,stockIssuerMarketLinks} from '../stockDirectory.js'

const DAY=86_400_000
const limit=200
const labels=Object.freeze({fact:'事实',inference:'推断',unverified:'待验证'})
const metrics=Object.freeze({
  revenue:['营业收入',false],
  netIncome:['净利润',false],
  operatingIncome:['营业利润',false],
  dilutedEps:['稀释每股收益',true],
})
const currencies=new Set(['USD','KRW','TWD','JPY','EUR','GBP','CNY','HKD'])
const empty=Object.freeze({sample:false,overview:null,financial:Object.freeze([]),news:Object.freeze([])})
const plain=x=>x!==null&&typeof x==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(x))
const str=(x,max)=>typeof x==='string'&&x===x.trim()&&x.length>0&&x.length<=max&&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(x)
const day=x=>{
  if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return null
  const ms=Date.parse(x+'T00:00:00Z')
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===x?ms:null
}
const instant=x=>{
  if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x))return null
  const ms=Date.parse(x),iso=x.replace(/Z$/,x.includes('.')?'Z':'.000Z')
  return Number.isFinite(ms)&&new Date(ms).toISOString()===iso?ms:null
}
const exactSubject=(x,row)=>plain(x)&&x.symbol===row.symbol&&x.issuer===row.name&&
  x.market===row.market&&x.securityType===row.type
function url(raw,allowExample=false){
  if(!str(raw,320)||/[\s\\]/u.test(raw)||/%(?:00|0a|0d|2f|5c|25|3f|23)/i.test(raw))return null
  try{
    const u=new URL(raw)
    return u.protocol==='https:'&&u.hostname.includes('.')&&!u.port&&!u.username&&!u.password&&
      !u.search&&!u.hash&&u.href===raw&&/\.[a-z]{2,63}$/.test(u.hostname)&&
      !/(?:^|\.)(localhost|local|localdomain|internal|intranet|lan|onion|invalid|test|home\.arpa)$/.test(u.hostname)&&
      (allowExample||!u.hostname.endsWith('.example'))&&
      u.hostname.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)&&!x.startsWith('xn--'))?
      u:null
  }catch{return null}
}
function allowedOrigins(list,allowExample){
  const out=new Set()
  if(!Array.isArray(list)||list.length>25)return out
  for(const s of list){
    const u=typeof s==='string'&&url(s+'/',allowExample)
    if(u&&u.origin===s)out.add(s)
  }
  return out
}
function scope(row){
  const canonical=stockDirectoryRecord(row?.symbol)
  return canonical?.name&&canonical.name===row.name&&canonical.market===row.market&&canonical.type===row.type?canonical:null
}
function officialLink(raw,row){
  return raw===row.url&&officialStockURL(raw)&&url(raw)?raw:null
}
const newsItems=x=>{
  if(!plain(x)||!Array.isArray(x.items))return []
  return x.items.slice(0,limit)
}
const list=x=>Array.isArray(x)?x.slice(0,limit):[]
const order=(a,b)=>b.ms-a.ms||(a.url<b.url?-1:a.url>b.url?1:0)
const isChinese=x=>/\p{Script=Han}/u.test(x)
function evidence(item,clock,age,onlyFact=false){
  if(!plain(item)||typeof item.evidence!=='string'||!Object.hasOwn(labels,item.evidence)||onlyFact&&item.evidence!=='fact')return null
  const ms=instant(item.iso)
  return ms!==null&&ms<=clock?{ms,iso:item.iso,evidence:item.evidence,label:labels[item.evidence],stale:clock-ms>age}:null
}
// Duplicate identities are not inferred from ticker substrings or similar company names.
// Exact repeated observations collapse. A contradictory duplicate is not evidence.
function noConflicts(items,key,content){
  const seen=new Map(), conflicted=new Set()
  for(const row of items){
    const id=key(row),fingerprint=content(row)
    if(!seen.has(id))seen.set(id,{row,fingerprint})
    else if(seen.get(id).fingerprint!==fingerprint)conflicted.add(id)
  }
  return [...seen.entries()].filter(([id])=>!conflicted.has(id)).map(([,v])=>v.row)
}
function companyOverview(item,row,clock){
  if(!plain(item)||!exactSubject(item.subject,row)||!str(item.text,360)||!isChinese(item.text)||!str(item.source,80))return null
  const ref=officialLink(item.url,row), ev=evidence(item,clock,365*DAY,true)
  return ref&&ev?{text:item.text,source:item.source,url:ref,...ev}:null
}
function financialRow(item,row,clock){
  if(!plain(item)||!exactSubject(item.subject,row)||typeof item.metric!=='string'||!Object.hasOwn(metrics,item.metric)||
    typeof item.currency!=='string'||!currencies.has(item.currency)||!str(item.source,80)||typeof item.value!=='string'||
    !/^-?(?:0|[1-9]\d{0,15})(?:\.\d{1,8})?$/.test(item.value)||!plain(item.period))return null
  const {from,through,kind}=item.period,a=day(from),b=day(through)
  if(a===null||b===null||a>b||!['quarter','fiscal-year'].includes(kind)||
    b-a>(kind==='quarter'?120:370)*DAY)return null
  const ref=officialLink(item.url,row),ev=evidence(item,clock,400*DAY,true)
  if(!ref||!ev||b>ev.ms)return null
  const [name,perShare]=metrics[item.metric]
  return {name,metric:item.metric,value:item.value,unit:item.currency+(perShare?'／股':'（金额）'),
    from,through,kind,periodLabel:kind==='quarter'?'财季':'财年',source:item.source,url:ref,...ev}
}
function attachNews(snapshot,row,clock,origins,allowExample){
  const exact=noConflicts(newsItems(snapshot).filter(item=>plain(item)&&exactSubject(item.subject,row)).flatMap(item=>{
    if(!str(item.title,160)||!isChinese(item.title)||!str(item.source,80))return []
    const link=url(item.url,allowExample),ev=evidence(item,clock,30*DAY)
    return link&&origins.has(link.origin)&&ev?[{title:item.title,source:item.source,url:link.href,...ev}]:[]
  }),r=>r.url,r=>JSON.stringify([r.title,r.source,r.ms,r.evidence]))
  return noConflicts(exact.sort(order),r=>JSON.stringify([r.source,r.title.normalize('NFKC'),r.iso.slice(0,10)]),
    // An alternate permalink for the exact same title and source is not a second article.
    r=>r.evidence).slice(0,6)
}

/**
 * Pure adapter for content already checked and authorized by the local caller.
 * A Published news snapshot may supply items with its usual title/source/url/iso fields,
 * but each display item additionally needs the caller's explicit subject + evidence.
 * No URL, title, or time supplies identity or verification by itself. No network/storage.
 */
export function deriveStockResearch(row,input){
  const canonical=scope(row)
  if(!canonical||!plain(input)||typeof input.sample!=='boolean'||!Number.isSafeInteger(input.asOf)||
    input.asOf<0||input.asOf>4_102_444_800_000)return empty
  const overview=companyOverview(input.overview,canonical,input.asOf)
  const financial=noConflicts(list(input.financial).flatMap(x=>{
    const f=financialRow(x,canonical,input.asOf);return f?[f]:[]
  }),x=>JSON.stringify([x.metric,x.from,x.through,x.kind]),
  x=>JSON.stringify([x.value,x.unit,x.url,x.source,x.ms])).sort((a,b)=>b.through.localeCompare(a.through)||order(a,b)).slice(0,8)
  return {sample:input.sample,overview,financial,news:attachNews(input.news,canonical,input.asOf,allowedOrigins(input.newsOrigins,input.sample),input.sample)}
}

export function officialOverviewLabel(row){
  const canonical=scope(row), ref=canonical&&officialLink(canonical.url,canonical)
  // A date in an SEC filing filename may be a reporting period, not its
  // publication time. Do not present it as a source update date.
  const source=ref?new URL(ref).hostname:null
  const kind=source==='www.sec.gov'?'美国 SEC 公开披露':
    source&&stockIssuerMarketLinks(canonical.symbol).length?'发行人公开资料（仅韩国普通股）':
    source?'发行人或基金管理人公开资料':null
  return {kind}
}

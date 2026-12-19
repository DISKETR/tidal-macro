// Only lossless display images and public provenance reach Pages. No feed or private client.
import {STOCK_CODES} from '../stockDirectory.js'
export const intervals=Object.freeze([['1m','1 分'],['15m','15 分'],['1h','1 小时'],['4h','4 小时']])
const symbolSet=new Set(STOCK_CODES.filter(s=>s!=='000660.KS'))
const dayNY=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const timeNY=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'})
const tick=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/
const safeTime=t=>typeof t==='string'&&tick.test(t)&&Number.isFinite(Date.parse(t))&&new Date(t).toISOString().slice(0,19)===t.slice(0,19)
const isObject=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
const image=x=>typeof x==='string'&&x.length<85000&&x.length%4===0&&/^UklGR[A-Za-z0-9+/]{20,}={0,2}$/.test(x)
const fields=(x,allowed)=>isObject(x)&&Object.keys(x).every(k=>allowed.includes(k))
export function parseStockArchive(raw,now=Date.now()){
  if(!fields(raw,['version','panels','date','retrieved','open','end'])||raw.version!==1||!isObject(raw.panels)||
    !/^\d{4}-\d\d-\d\d$/.test(raw.date)||!safeTime(raw.retrieved)||!Number.isFinite(now)||Date.parse(raw.retrieved)>now+120000||
    raw.open!=='09:30:00'||!['13:00:00','16:00:00'].includes(raw.end))return null
  const parts=new Map()
  for(const [symbol,row] of Object.entries(raw.panels)){
    if(!symbolSet.has(symbol)||!fields(row,['tag','type','stamp','volume','images']))continue
    const pics={}
    for(const [id] of intervals)if(isObject(row.images)&&image(row.images[id]))pics[id]=row.images[id]
    const quote=image(row.tag)&&safeTime(row.stamp)&&dayNY.format(new Date(row.stamp))===raw.date&&
      Date.parse(row.stamp)<=Date.parse(raw.retrieved)-900000&&['extended','centerClose'].includes(row.type)
    if(!quote&&!Object.keys(pics).length)continue
    const time=quote?timeNY.format(new Date(row.stamp)):null
    parts.set(symbol,Object.freeze({images:Object.freeze(pics),tag:quote?row.tag:null,
      stamp:quote?row.stamp:null,time,kind:quote?(row.type==='extended'?'盘后成交':'交易中心收盘'):null,
      volume:Object.keys(pics).length&&image(row.volume)?row.volume:null}))
  }
  if(!parts.size)return null
  const retrieved=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date(raw.retrieved))
  return Object.freeze({date:raw.date,retrieved,open:raw.open.slice(0,5),end:raw.end.slice(0,5),
    find:symbol=>parts.get(symbol)||null,priced:[...parts.values()].filter(t=>t.tag).length})
}

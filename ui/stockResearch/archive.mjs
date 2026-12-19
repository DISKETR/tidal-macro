// The public dashboard can display a checked picture of a session. Only the Mac contacts Alpaca.
import {STOCK_CODES} from '../stockDirectory.js'
export const intervals=Object.freeze([['1m','1 分'],['15m','15 分'],['1h','1 小时'],['4h','4 小时']])
const symbolSet=new Set(STOCK_CODES.filter(s=>s!=='000660.KS'))
const dayNY=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const timeNY=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'})
const local=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'})
const tick=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/
const safeTime=t=>typeof t==='string'&&tick.test(t)&&Number.isFinite(Date.parse(t))&&new Date(t).toISOString().slice(0,19)===t.slice(0,19)
const isObject=x=>!!x&&typeof x==='object'&&!Array.isArray(x)
const fields=(x,allowed)=>isObject(x)&&Object.keys(x).every(k=>allowed.includes(k))
const categories=Object.freeze({regular:'盘中成交',regularLast:'常规成交',extended:'盘后成交',centerClose:'交易中心收盘'})
function image(s){
  if(typeof s!=='string'||s.length>85000||s.length<40||s.length%4||!/^UklGR[A-Za-z0-9+/]+={0,2}$/.test(s))return false
  try{
    const head=atob(s.slice(0,32))
    const u=i=>head.charCodeAt(i)+256*head.charCodeAt(i+1)+65536*head.charCodeAt(i+2)+16777216*head.charCodeAt(i+3)
    const size=s.length*3/4-(s.endsWith('==')?2:s.endsWith('=')?1:0)
    return head.slice(0,4)==='RIFF'&&head.slice(8,21).startsWith('WEBPVP8L')&&head.charCodeAt(20)===47&&
      u(4)+8===size&&u(16)+u(16)%2+20===size
  }catch{return false}
}
export function parseStockArchive(raw,now=Date.now()){
  if(!fields(raw,['version','panels','date','retrieved','open','end','through'])||![1,2].includes(raw.version)||!isObject(raw.panels)||
    typeof raw.date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(raw.date)||!safeTime(raw.retrieved)||!Number.isFinite(now)||Date.parse(raw.retrieved)>now+120000||
    raw.open!=='09:30:00'||!['13:00:00','16:00:00'].includes(raw.end))return null
  const through=raw.version===1?raw.end:raw.through
  if(typeof through!=='string'||!/^\d\d:[0-5]\d:00$/.test(through)||through<=raw.open||through>raw.end)return null
  const sourceMs=Date.parse(raw.retrieved),cutoff=sourceMs-900000
  const stop=sourceMs-905000,stopDate=dayNY.format(new Date(stop))
  if(raw.date>stopDate||(raw.date===stopDate&&through>timeNY.format(new Date(stop))))return null
  const parts=new Map()
  for(const [symbol,row] of Object.entries(raw.panels)){
    if(!symbolSet.has(symbol)||!fields(row,['tag','type','stamp','volume','images']))continue
    const pics={}
    for(const [id] of intervals)if(isObject(row.images)&&image(row.images[id]))pics[id]=row.images[id]
    const valid=image(row.tag)&&safeTime(row.stamp)&&dayNY.format(new Date(row.stamp))===raw.date&&
      Date.parse(row.stamp)<=cutoff&&typeof row.type==='string'&&Object.hasOwn(categories,row.type)
    const time=valid?timeNY.format(new Date(row.stamp)):null
    const regular=valid&&time>=raw.open&&time<raw.end
    const quote=valid&&(row.type==='regular'?regular&&cutoff-Date.parse(row.stamp)<120000:
      through===raw.end&&(row.type==='regularLast'?regular:time>=raw.end))
    if(!quote&&!Object.keys(pics).length)continue
    parts.set(symbol,Object.freeze({images:Object.freeze(pics),tag:quote?row.tag:null,
      stamp:quote?row.stamp:null,time:quote?time:null,kind:quote?categories[row.type]:null,
      volume:Object.keys(pics).length&&image(row.volume)?row.volume:null}))
  }
  if(!parts.size)return null
  return Object.freeze({date:raw.date,retrieved:local.format(new Date(raw.retrieved)),sourceMs,open:raw.open.slice(0,5),end:raw.end.slice(0,5),
    through:through.slice(0,5),complete:through===raw.end,synced:raw.version===2,
    find:symbol=>parts.get(symbol)||null,priced:[...parts.values()].filter(t=>t.tag).length})
}

// Consume only the market object accepted by the existing snapshot reader.
// An older snapshot, malformed payload or a cloud-only refresh cannot move stock time backwards.
export function createStockFrames(original){
  let current=parseStockArchive(original)
  const listeners=new Set()
  return {
    get:()=>current,
    subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)},
    accept(frame,now=Date.now()){
      if(!frame||frame.version!==2||!safeTime(frame.retrieved))return false
      const nextTime=Date.parse(frame.retrieved)
      if(current&&(nextTime<current.sourceMs||nextTime===current.sourceMs&&current.synced))return false
      const next=parseStockArchive(frame,now)
      if(!next||current&&(next.date<current.date||next.date===current.date&&next.through<current.through))return false
      current=next
      for(const notify of listeners)notify()
      return true
    },
  }
}

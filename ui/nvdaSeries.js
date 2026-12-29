import {newYork} from './freshness.js'
import {tradingCalendar,nextListedDay} from './stockResearch/usTradingDates.js'

const endpoint='https://disketr.github.io/nvda/data/daily.csv'
const header='date,open,high,low,close,volume,sox,ixic,event,source'
const limit=64*1024
let verified=[],sequence=0,accepted=0

function latestClose(now) {
  if (!Number.isSafeInteger(now) || now<0 || now>=Date.UTC(10000,0)) return
  const {date,minutes}=newYork(now)
  const {from,to,dates,short}=tradingCalendar
  if (date<from || date>to) return
  return dates.filter(d=>d<date || (d===date && minutes>=(short.includes(d)?780:960))).at(-1)
}

function price(text) {
  if (!/^(0|[1-9]\d{0,9})\.\d{2}$/.test(text)) throw Error()
  const value=Number(text)
  if (value<0.01 || value>1e9) throw Error()
  return value
}

// The publisher emits unquoted fixed-point prices, including both indices
// on each session. The two reserved columns must be empty.
function parse(text,end) {
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/)
  if (lines.at(-1)==='') lines.pop()
  if (lines.shift()!==header || lines.length<200 || lines.length>260) throw Error()
  let previous
  return lines.map(line=>{
    const fields=line.split(',')
    const [date,o,h,l,c,v,s,i,event,source]=fields
    if (fields.length!==10 || event || source || date>end ||
        !(previous?nextListedDay(previous,date):tradingCalendar.dates.includes(date))) throw Error()
    const [open,high,low,close,sox,ixic]=[o,h,l,c,s,i].map(price)
    const volume=Number(v)
    if (low>Math.min(open,close) || high<Math.max(open,close) ||
        !/^[1-9]\d{0,15}$/.test(v) || !Number.isSafeInteger(volume)) throw Error()
    previous=date
    return {date,open,high,low,close,volume,sox,ixic}
  })
}

async function download(signal) {
  const response=await fetch(endpoint,{signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'})
  if (response.status!==200 || response.redirected || (response.url && response.url!==endpoint) ||
      response.headers.has('content-range') || Number(response.headers.get('content-length'))>limit) throw Error()
  const reader=response.body.getReader()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let text='',size=0
  for (;;) {
    const {done,value}=await reader.read()
    if (done) return text+decoder.decode()
    size+=value.byteLength
    if (size>limit || signal.aborted) throw Error()
    text+=decoder.decode(value,{stream:true})
  }
}

async function request(signal) {
  const controller=new AbortController()
  const cancel=()=>controller.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  const timer=setTimeout(cancel,6000)
  try {
    const interrupted=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Error()),{once:true}))
    return await Promise.race([download(controller.signal),interrupted])
  } catch {
    const timeout=controller.signal.aborted && !signal?.aborted
    controller.abort()
    if (!timeout) throw Error()
    return null
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort',cancel)
  }
}

const empty=issue=>({rows:[],stale:true,issue})
const result=(issue='')=>({rows:verified.map(row=>({...row})),stale:!!issue,issue})

export async function loadNvdaSeries({signal,now=Date.now()}={}) {
  const end=latestClose(now)
  if (!end) return empty('查看时间超出可核交易日历。')
  const id=++sequence
  try {
    if (signal?.aborted) throw Error()
    let text=await request(signal)
    if (text===null && !signal?.aborted) text=await request(signal)
    if (signal?.aborted || text===null) throw Error()
    const rows=parse(text,end)
    const last=rows.at(-1).date
    if (id<accepted || last<verified.at(-1)?.date) throw Error()
    verified=rows
    accepted=id
    return result(last<end?'日线仅至 '+last+'，尚缺 '+end+' 收盘。':'')
  } catch {
    if (signal?.aborted) return empty('日线加载已取消。')
    if (verified.length && verified.at(-1).date<=end)
      return result('日线更新未通过，沿用本次会话已核实数据至 '+verified.at(-1).date+'。')
    return empty('日线暂不可用或未通过核验，请稍后重试。')
  }
}

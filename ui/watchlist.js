import {mergeSessionEvidence} from './watchSessionModel.js'
import {eventRelation,eventWindow} from './watchEventOrder.js'
import {mergeCloseIntegrity} from './watchCloseIntegrity.js'
export const symbolOK = s => typeof s==='string' && /^[A-Z][A-Z0-9]{0,8}(?:[.-][A-Z0-9]{1,3})?$/.test(s)
export const validList = x => Number.isSafeInteger(x?.version) && x.version>=0 &&
  Array.isArray(x.symbols) && x.symbols.length<=100 && x.symbols.every(symbolOK) && new Set(x.symbols).size===x.symbols.length
export const privateMode = () => ['http:','https:'].includes(globalThis.location?.protocol) &&
  !/(^|\.)github\.io$/i.test(globalThis.location?.hostname||'') &&
  !!globalThis.document?.head?.querySelector?.('meta[name="tidal-watchlist-mode"][content="private-v1"]')
export const num = v => Number.isFinite(v)
export const money = n => num(n)?n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4}):'—'
export function move(xs,from,to) {
  if (!Number.isInteger(from)||!Number.isInteger(to)||Math.min(from,to)<0||Math.max(from,to)>=xs.length) return xs
  const copy=xs.slice();copy.splice(to,0,...copy.splice(from,1));return copy
}
export const safeNews = value => {
  try {const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null}catch{return null}
}
export function mergeQuote(previous,next){
  if(!next||!symbolOK(next.symbol)||next.isMock===true)return previous
  return mergeSessionEvidence(mergeCloseIntegrity(mergeTrade(previous,next),previous,next),previous,next)
}
function mergeTrade(previous, next) {
  if (!next || !symbolOK(next.symbol) || next.isMock===true) return previous
  // A provider cancellation outranks event timestamps. A verified replacement
  // can legitimately be older than the cancelled latest trade.
  const priorRev=Number.isSafeInteger(previous?.quoteRevision)?previous.quoteRevision:0
  const rev=next.quoteRevision===undefined?0:next.quoteRevision
  if(!Number.isSafeInteger(rev)||rev<0||rev<priorRev)return previous
  const prior=previous?.symbol===next.symbol?previous:null
  const meta=prior?{name:prior.name,exchange:prior.exchange,currency:prior.currency}:{}
  const floor=Number.isSafeInteger(prior?.invalidatedThrough)?prior.invalidatedThrough:-1
  const mask=f=>({...meta,symbol:next.symbol,quoteRevision:rev,invalidatedThrough:f,invalidateQuote:f>=0,unavailable:true,isStale:true})
  if(next.invalidateQuote===true){
    if(!rev)return previous
    if(rev===priorRev&&(floor>=rev || (prior?.quoteIntegrity==='verified'&&num(prior.price))))return previous
    return mask(rev)
  }
  const priced=num(next.price)&&next.price>0&&Number.isFinite(Date.parse(next.eventTime))
  if(rev>0){
    const vetted=priced&&next.quoteIntegrity==='verified'&&next.source==='alpaca'&&next.feed==='iex'&&next.currency==='USD'
    if(rev<=floor)return previous
    if(!vetted||next.error){
      if(!prior||rev>priorRev)return mask(floor)
      return next.error&&!prior.invalidateQuote?{...prior,unavailable:true,isStale:true}:prior
    }
  }
  if(!priced)return next.error?{...prior,symbol:next.symbol,unavailable:true,isStale:true}:prior
  const same=prior && rev===priorRev && prior.source===next.source && prior.feed===next.feed
  const nextWindow=eventWindow(next), priorWindow=same?eventWindow(prior):null
  const relation=same?eventRelation(nextWindow,priorWindow):null
  const corrected=relation===0&&nextWindow?.marker?.sameExecutionCorrected===true&&
    nextWindow.start===priorWindow.start&&nextWindow.end===priorWindow.end&&
    priorWindow.marker?.sameExecutionCorrected!==true
  if(same && (relation===-1 || relation===0&&num(prior.price)&&prior.price!==next.price&&!corrected ||
      relation===null && Date.parse(prior.eventTime)>Date.parse(next.eventTime)))return prior
  // A first premarket trade may lack today's OHLCV and validated baseline.
  // Never copy those fields from the previous New York trading date.
  const day=q=>q.tradingDate || nyDate.format(Date.parse(q.eventTime))
  const sameDay=same && day(previous)===day(next)
  const stable=same?{name:previous.name,exchange:previous.exchange,currency:previous.currency}:{}
  const q={...(sameDay?previous:{...meta,...stable}),...next,error:next.error??null,isCached:!!next.isCached,
    unavailable:!!next.error,isStale:!!(next.isStale||next.error)}
  // A same-price overlapping packet can update ordinary metadata, but must
  // not erase a finer known clock or lend an old marker to a new execution.
  const keepClock=relation===0&&priorWindow?.marker&&(!nextWindow?.marker||
    nextWindow.start<priorWindow.start||nextWindow.end>priorWindow.end||
    (priorWindow.marker.sameExecutionCorrected===true&&nextWindow.marker.sameExecutionCorrected!==true))
  const marker=keepClock?priorWindow.marker:nextWindow?.marker
  if(keepClock)q.eventTime=prior.eventTime
  if(marker)q.eventOrder=marker
  else delete q.eventOrder
  q.change=num(q.previousClose)&&q.previousClose>0 ? q.price-q.previousClose : null
  q.changePercent=q.change==null ? null : q.change/q.previousClose*100
  return q
}
export const ranges=['1D','1W','1M','3M','6M','YTD','1Y','5Y','ALL']
export const rangeNames=['1日','1周','1月','3月','6月','今年','1年','5年','全部']
export const sessionName=s=>({regular:'常规时段',pre:'盘前',premarket:'盘前',post:'盘后',afterhours:'盘后',closed:'休市',unknown:'时段待核'})[s]||'时段待核'
export function timeLabel(value) {
  const t=Date.parse(value);if (!Number.isFinite(t)) return '时间暂缺'
  return new Intl.DateTimeFormat('zh-CN',{timeZone:'America/New_York',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(t)+' 美东'
}
export function normalBars(xs) {
  if (!Array.isArray(xs)) return []
  const slots=new Map()
  for (const b of xs) if (Number.isFinite(Date.parse(b?.time)) && num(b.close) && b.close>0) slots.set(Date.parse(b.time),b)
  return [...slots].sort(([a],[b])=>a-b).map(([,b])=>b)
}
export class ResponseError extends Error {
  constructor(status,body){super('行情服务请求失败');this.status=status;this.body=body}
}
export function createClient(){
  if (!privateMode()) throw Error('仅限私有同源服务')
  async function call(route,signal,options={}){
    const res=await fetch('/api/v1/'+route,{...options,signal,cache:'no-store',credentials:'same-origin',redirect:'error',headers:{Accept:'application/json',...(options.method?{'Content-Type':'application/json'}:{})}})
    const body=await res.json().catch(()=>null)
    if(!res.ok || !body) throw new ResponseError(res.status,body)
    return body
  }
  return {
    list:s=>call('watchlist',s),
    put:(v,s)=>call('watchlist',s,{method:'PUT',body:JSON.stringify(v)}),
    search:(q,s)=>call('search?q='+encodeURIComponent(q),s),
    quotes:(xs,s)=>call('quotes?symbols='+encodeURIComponent(xs.join(',')),s),
    detail:(id,kind,range,s)=>{
      if(!symbolOK(id)||!['bars','news','profile'].includes(kind)) throw Error('参数无效')
      return call('stocks/'+id+'/'+kind+(kind==='bars'?'?range='+range:''),s)
    },
    stream:()=>new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/ws/v1/quotes')
  }
}
export function errorLabel(e){
  return ({401:'未通过私有服务身份验证',403:'当前没有访问权限',409:'另一台设备已更新列表',429:'请求过于频繁',503:'行情服务暂不可用'})[e?.status]||'未能连接私有服务'
}

// A transport ACK can arrive while the upstream feed is offline. Only status
// identifies the live feed; ACK describes this socket's confirmed/pending set.
export function streamStatus(old,m,allowed){
  if(m.type==='status'){
    const labels={idle:'等待观看',connecting:'行情源连接中',live:'行情源已连接',offline:'行情源离线'}
    if(!Object.hasOwn(labels,m.stream))return old
    return {...old,upstream:m.stream,label:labels[m.stream],active:m.stream==='live'?old.active:[]}
  }
  if(m.type==='ack'){
    const list=Array.isArray(m.active)?m.active.filter(s=>allowed.has(s)):[]
    return {...old,active:old.upstream==='live'?list:[],
      label:old.upstream==='offline'?'行情源离线':old.upstream==='live'?'行情源已连接':old.upstream==='connecting'?'行情源连接中':'等待行情源确认'}
  }
  return old
}
const nyDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
export function mergeIntraday(history,live,quote){
  if(quote?.invalidateQuote||history?.displayUnverifiedCalendarWindow)return []
  if(history?.historyIntegrityPending===true)return history.displayMaskedDays&&!history.displayMaskAll?normalBars(history.bars):[]
  const base=normalBars(history?.bars)
  if(history?.coverageStatus==='stale_calendar')return base // never overlay today's stream onto a different cached session
  if(!history || history.range!=='1D')return base
  // A completed post-close verification is authoritative for its own day.
  // Keep accepting next-day regular observations, not superseded bars/trades.
  const fixed=history.postCloseReconciled===true?(history.tradingDate||(base.length?nyDate.format(Date.parse(base.at(-1).time)):'')||null):null
  const verified=history.displayVerifiedDays||[],asOf=Date.parse(history.displayVerifiedAsOf)
  const rows=live.filter(m=>(!fixed||m.tradingDate>fixed)&&(!verified.includes(m.tradingDate)||Date.parse(m.bar?.time)>=asOf)).filter(m=>m.session==='regular' && m.feed===history.feed && m.source===history.source && /^\d{4}-\d{2}-\d{2}$/.test(m.tradingDate||'') && num(m.bar?.close)&&Number.isFinite(Date.parse(m.bar?.time))&&nyDate.format(Date.parse(m.bar.time))===m.tradingDate)
  const day=(base.length?nyDate.format(Date.parse(base.at(-1).time)):'')
  const recentQ=(!fixed||quote?.tradingDate>fixed)&&(!verified.includes(quote?.tradingDate)||Date.parse(quote?.eventTime)>asOf)&&quote?.feed===history.feed&&quote?.source===history.source&&quote?.session==='regular'&&!quote?.isStale&&!quote?.unavailable&&num(quote?.price)&&Number.isFinite(Date.parse(quote?.eventTime))&&nyDate.format(Date.parse(quote.eventTime))===quote?.tradingDate?quote:null
  const latest=[day,...rows.map(x=>x.tradingDate),recentQ?.tradingDate||''].sort().at(-1)
  const map=new Map()
  const bucket=t=>Math.floor(Date.parse(t)/60000)*60000
  for(const b of base) if(nyDate.format(Date.parse(b.time))===latest)map.set(bucket(b.time),b)
  for(const m of rows)if(m.tradingDate===latest)map.set(bucket(m.bar.time),m.bar)
  if(recentQ?.tradingDate===latest && !map.has(bucket(recentQ.eventTime))){
    const t=bucket(recentQ.eventTime)
    // Do not synthesize OHLCV from a last trade, or count it twice when
    // the finalized bar arrives.
    map.set(t,{time:new Date(t).toISOString(),close:recentQ.price,provisional:true,volume:null})
  }
  return [...map].sort(([a],[b])=>a-b).map(([,b])=>b)
}

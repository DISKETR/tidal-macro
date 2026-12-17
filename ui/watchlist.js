export const symbolOK = s => typeof s==='string' && /^[A-Z][A-Z0-9.-]{0,14}$/.test(s)
export const validList = x => Number.isSafeInteger(x?.version) && x.version>=0 &&
  Array.isArray(x.symbols) && x.symbols.length<=500 && x.symbols.every(symbolOK) && new Set(x.symbols).size===x.symbols.length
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
export function mergeQuote(previous, next) {
  if (!next || !symbolOK(next.symbol) || next.isMock===true) return previous
  if (next.error) return {...previous,symbol:next.symbol,isStale:true,unavailable:true}

  if (!num(next.price)||next.price<=0||!Number.isFinite(Date.parse(next.eventTime))) return previous
  const same=previous && previous.symbol===next.symbol && previous.source===next.source && previous.feed===next.feed
  if (same && Date.parse(previous.eventTime)>Date.parse(next.eventTime)) return previous
  const q={...(same?previous:{}),...next,unavailable:false}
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

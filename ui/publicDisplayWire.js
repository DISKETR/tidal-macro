import {stockDirectoryRecord} from './stockDirectory.js'

export const BRIDGE_PATH='/tidal-macro/stocks-frame.html'
export function bridgeProps(config){
  if(config.protocol!=='parent-v2')return {src:BRIDGE_PATH}
  if(!config.bridge64)throw Error('Missing compiled display frame')
  const bytes=Uint8Array.from(atob(config.bridge64),c=>c.charCodeAt(0))
  return {srcDoc:new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
}
export function readyForParent(event,origin,frame){
  const v=event?.data
  return !!origin&&!!frame&&event?.origin===origin&&event?.source===frame&&
    validKeys(v,['kind','version'])&&v.kind==='tidal-display-hello'&&v.version===2
}
export const CHART_PERIODS=Object.freeze([['1m','分时'],['15m','15分'],['1h','1小时'],['4h','4小时']].map(Object.freeze))
const DAILY_PERIOD=Object.freeze(['1d','1天（日K）'])
export const displayPeriods=config=>config?.fixture===true&&config.dailyFixture===true?[...CHART_PERIODS,DAILY_PERIOD]:CHART_PERIODS
export const CHECK_MS=10_000
export const WATCHDOG_MS=7_500
export const OLD_AFTER_MS=30_000
const KNOWN_PERIODS=new Set(CHART_PERIODS.map(([p])=>p))
const PHASES=new Set(['ready','partial','empty','stale','unavailable'])
export const showablePhase=phase=>phase==='ready'||phase==='partial'
const POSSIBLE_OUTCOMES=new Set([...PHASES,'no-signal','unauthorized'])
export const directoryShowablePhase=phase=>showablePhase(phase)||phase==='empty'
const validKeys=(obj,keys)=>obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).length===keys.length&&keys.every(key=>Object.hasOwn(obj,key))
export const supportedSymbol=symbol=>symbol!=='000660.KS'&&!!stockDirectoryRecord(symbol)
export const validTuple=(symbol,period,window,config)=>supportedSymbol(symbol)&&
  (KNOWN_PERIODS.has(period)||period==='1d'&&config?.fixture===true&&config.dailyFixture===true)&&Number.isSafeInteger(window)&&window>=0&&window<=2
export function displayPath(config,symbol,period,window) {
  if(!config?.origin||!validTuple(symbol,period,window,config))return null
  return (config.fixture&&config.protocol!=='parent-v2'?'/fixture':'')+'/public/display/alpaca/'+symbol+'/'+period+'/'+window
}
export const directorySymbol=symbol=>typeof symbol==='string'&&!!stockDirectoryRecord(symbol)
export const directoryPath=config=>!config?.origin?null:
  config.protocol==='parent-v2'&&config.directory===true?'/public/display/alpaca/directory':
  config.fixture===true&&config.directoryFixture===true?'/fixture/public/display/alpaca/directory':null
export function directoryPhase(event,origin,source){
  if(!event||!origin||!source||event.origin!==origin||event.source!==source)return null
  const v=event.data
  return validKeys(v,['kind','version','status'])&&v.kind==='tidal-public-stock-directory'&&v.version===1&&(PHASES.has(v.status)||v.status==='unauthorized')?v.status:null
}
export function directoryIntent(event,origin,source){
  if(!event||!origin||!source||event.origin!==origin||event.source!==source)return null
  const v=event.data
  return validKeys(v,['kind','version','symbol'])&&v.kind==='tidal-public-stock-directory-intent'&&
    v.version===1&&directorySymbol(v.symbol)?v.symbol:null
}
export function directoryMasked(event,origin,source){
  if(!event||!origin||!source||event.origin!==origin||event.source!==source)return false
  const v=event.data
  return validKeys(v,['kind','version'])&&v.kind==='tidal-public-stock-directory-masked'&&v.version===1
}
const sameTuple=(one,two)=>one.symbol===two.symbol&&one.period===two.period&&one.window===two.window
export function childPhase(event,expectedOrigin,frame,tuple,config){
  if(!event||!expectedOrigin||!frame||event.origin!==expectedOrigin||event.source!==frame)return null
  const val=event.data
  return validKeys(val,['kind','version','status','symbol','period','window'])&&val.kind==='tidal-public-display'&&
    val.version===1&&PHASES.has(val.status)&&validTuple(val.symbol,val.period,val.window,config)&&sameTuple(val,tuple)?val.status:null
}
const INTERACTIONS=new Set(['holding','parked','current'])
export function childInteraction(event,expectedOrigin,frame,tuple,config){
  if(!event||!expectedOrigin||!frame||!tuple||event.origin!==expectedOrigin||event.source!==frame)return null
  const v=event.data
  return validKeys(v,['kind','version','state','symbol','period','window'])&&v.kind==='tidal-public-interaction'&&
    v.version===1&&INTERACTIONS.has(v.state)&&validTuple(v.symbol,v.period,v.window,config)&&sameTuple(v,tuple)?v.state:null
}
const CONTROL='tidal-pages-bridge-v1'
const ticketOK=n=>Number.isSafeInteger(n)&&n>0
export const command=(op,ticket,tuple)=>op==='prepare'?
  {kind:CONTROL,op,ticket,symbol:tuple.symbol,period:tuple.period,window:tuple.window}:
  {kind:CONTROL,op,ticket}
export function readCommand(val,config){
  if(!val||val.kind!==CONTROL||!ticketOK(val.ticket))return null
  if(val.op==='prepare-directory'||val.op==='mask-directory')return directoryPath(config)&&validKeys(val,['kind','op','ticket'])?val:null
  if(val.op==='focus-directory')return directoryPath(config)&&validKeys(val,['kind','op','ticket','symbol'])&&directorySymbol(val.symbol)?val:null
  if(val.op==='prepare')return validKeys(val,['kind','op','ticket','symbol','period','window'])&&
    validTuple(val.symbol,val.period,val.window,config)?val:null
  return validKeys(val,['kind','op','ticket'])&&['cancel','clear'].includes(val.op)?val:null
}
export const notice=(op,ticket=0,phase)=>phase?{kind:CONTROL,op,ticket,phase}:{kind:CONTROL,op,ticket}
export const directoryFocus=(ticket,symbol)=>({kind:CONTROL,op:'focus-directory',ticket,symbol})
export const directoryOpenNotice=(ticket,symbol)=>({kind:CONTROL,op:'directory-open',ticket,symbol})
export const interactionNotice=(ticket,state)=>({kind:CONTROL,op:'interaction',ticket,state})
export function readNotice(event,origin,source){
  if(!event||event.origin!==origin||event.source!==source||!source)return null
  const v=event.data
  if(!v||v.kind!==CONTROL)return null
  if(v.op==='hello')return validKeys(v,['kind','op','ticket'])&&v.ticket===0?v:null
  if(v.op==='directory-masked')return validKeys(v,['kind','op','ticket'])&&ticketOK(v.ticket)?v:null
  if(v.op==='directory-open')return validKeys(v,['kind','op','ticket','symbol'])&&ticketOK(v.ticket)&&directorySymbol(v.symbol)?v:null
  if(v.op==='interaction')return validKeys(v,['kind','op','ticket','state'])&&ticketOK(v.ticket)&&INTERACTIONS.has(v.state)?v:null
  if(v.op==='rendered')return validKeys(v,['kind','op','ticket','phase'])&&ticketOK(v.ticket)&&POSSIBLE_OUTCOMES.has(v.phase)?v:null
  return null
}
export function panDirection(dx,dy) {
  if(!Number.isFinite(dx)||!Number.isFinite(dy)||Math.abs(dx)<42||Math.abs(dx)<Math.abs(dy)*1.35)return 0
  return dx>0?1:-1
}
export function publicRefreshEligible({opened,active,visible,intersects,online,isLatest,paused,dragging,failed,ready}={}){
  return !!(opened&&active&&visible&&intersects&&online&&isLatest&&!paused&&!dragging&&!failed&&ready)
}

// Explicit changes may release an old hover on WebKit. Never interrupt a new
// gesture or a refresh while the user is interacting with the active chart.
export function chartMayCommit(gate,request,focused,tuple){
  if(gate!=='holding')return true
  return request?.how==='manual'&&focused===true&&!!tuple&&!!request.control&&
    (tuple.period!==request.tuple.period||tuple.window!==request.tuple.window)
}

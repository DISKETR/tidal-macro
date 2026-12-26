import points from './cpiPoints.json' with {type:'json'}
import {marketWindow,priorFacts} from './cpi.js'
import {pct} from '../lib/research.ts'

export const durations=[5,60,240]
const minute=60000
export const utc=ms=>new Date(ms).toISOString().slice(0,16)+'Z'
const aligned=e=>priorFacts(e)?.aligned && points[e.id]?.iso===e.iso
const positive=v=>Number.isFinite(v) && v>0
const archive='https://data.binance.vision/data/'
const paths={eur:'spot/daily/klines/EURUSDT/1m/EURUSDT-1m-',qqq:'futures/um/daily/klines/QQQUSDT/1m/QQQUSDT-1m-',
  oi:'futures/um/daily/metrics/BTCUSDT/BTCUSDT-metrics-'}

// Prices use the close of [cutoff-1m, cutoff). OI is a snapshot stamped
// exactly AT the boundary. It cannot be treated as a pre-release position.
export function observed(event,record,n,now,revealed) {
  if (revealed!==true || !aligned(event) || !durations.includes(n) || !Number.isFinite(now) ||
      now<Date.parse(event.iso) || record?.iso!==event.iso) return null
  const at=Date.parse(event.iso)
  const times=[at-n*minute,at,at+n*minute]
  const {from,base,to}=marketWindow(event,record,n,now,true)
  const result={times,btc:[from,base,to]}
  for (const [id,path] of Object.entries(paths)) {
    const series=points[event.id][id]
    if (!series || !/^[a-f0-9]{64}$/.test(series.sha)) continue
    result[id]=[-n,0,n].map((offset,i)=>{
      const value=series.points[offset]
      if (!positive(value) || now<times[i]) return
      const stamp=utc(times[i]-(id==='oi'?0:minute))
      return {value,stamp,sha:series.sha,url:archive+path+stamp.slice(0,10)+'.zip'}
    })
  }
  return result
}

export const kinds={
  policy:{name:'政策预期 · ZQ',unit:'报价点',code:'ZQ-YYYY-MM',hint:'同一合约月的联邦基金期货。100 减报价为该月隐含平均有效利率，不能直接换算成一次会议的概率。'},
  yield2:{name:'美国 2 年期收益率',unit:'%',code:'US2Y',hint:'同一只基准券的到期收益率，填相同 CUSIP。禁止把债券价格、期货或日线收益率当成分钟读数。'},
  dxy:{name:'美元指数',unit:'点',code:'DXY',hint:'ICE 美元指数盘中读数，不接受美元期货拼接。'},
  nq:{name:'纳指代理 · NQ',unit:'点',code:'NQ-YYYY-MM',hint:'同到期月的 E-mini Nasdaq-100 期货。不能替代纳斯达克综合指数。'},
  forced:{name:'BTCUSDT 多头强平',unit:'USDT',code:'BTCUSDT-PERP',hint:'同一场所永续合约的强平卖出成交额。两段逐分钟全覆盖，确无成交才填 0。快照抽样、委托额和持仓量不适用。'}
}
function intervals(event,n,kind) {
  const at=Date.parse(event.iso)
  const flow=kind==='forced'
  const offsets=flow?Array.from({length:2*n},(_,i)=>i-n+1):[-n,0,n]
  return offsets.map(offset=>({start:utc(at+(offset-1)*minute),end:utc(at+offset*minute)}))
}
export function template(event,n,kind) {
  if (!aligned(event) || !durations.includes(n) || !Object.hasOwn(kinds,kind)) return null
  return {event:event.id,iso:event.iso,minutes:n,kind,instrument:kinds[kind].code,unit:kinds[kind].unit,
    venue:'',source:'',method:kind==='forced'?'full-minute-sum':'minute-close',
    rows:intervals(event,n,kind).map(range=>({...range,value:null,knownAt:''}))}
}

const exact=(item,shape)=>item && typeof item==='object' && !Array.isArray(item) &&
  Object.keys(item).length===Object.keys(shape).length && Object.keys(shape).every(k=>Object.hasOwn(item,k))
function sourceOK(url) {
  if (typeof url!=='string' || !/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}\/[^\s?#\\]+$/.test(url) || url.length>500) return false
  try { return new URL(url).href===url } catch { return false }
}
function matchesInstrument(kind,code,at) {
  if (typeof code!=='string') return false
  if (kind==='yield2') return /^912[A-Z0-9]{5}\d$/.test(code)
  if (kind!=='policy' && kind!=='nq') return code===kinds[kind].code
  if (!(kind==='policy'?/^ZQ-\d{4}-(0[1-9]|1[0-2])$/:/^NQ-\d{4}-(03|06|09|12)$/).test(code)) return false
  const month=code.slice(3)
  return month>=at.slice(0,7) && Number(month.slice(0,4))<=Number(at.slice(0,4))+5
}

// This is an untrusted, local comparison. Never feed it to the scored
// path, to history.state, or to the canonical market archive.
export function parseStudy(text,event,now,revealed) {
  const fail=reason=>{throw new Error(reason)}
  if (revealed!==true || !aligned(event) || !Number.isFinite(now) || now<Date.parse(event.iso)) fail('请先揭晓对应的 CPI 案例。')
  if (typeof text!=='string' || text.length>100000) fail('仅接受不超过十万字符的 JSON。')
  let data
  try { data=JSON.parse(text) } catch { fail('JSON 格式错误。') }
  const kind=data?.kind,n=data?.minutes
  if (typeof kind!=='string' || !Object.hasOwn(kinds,kind) || !durations.includes(n)) fail('指标或窗口不支持。')
  const model=template(event,n,kind)
  if (!exact(data,model) || ['event','iso','method','unit'].some(key=>data[key]!==model[key]) ||
    !matchesInstrument(kind,data.instrument,event.iso)) fail('案例、合约、单位或方法与模板不符。')
  if (typeof data.venue!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{1,49}$/.test(data.venue) ||
      !sourceOK(data.source)) fail('请填写场所和可复核的公开 HTTPS 路径，不含参数或凭据。')
  if (!Array.isArray(data.rows) || data.rows.length!==model.rows.length) fail('端点或逐分钟覆盖不完整。')
  for (const [i,r] of data.rows.entries()) {
    const range=model.rows[i]
    if (!exact(r,range) || r.start!==range.start || r.end!==range.end) fail('第 '+(i+1)+' 行分钟未对齐或顺序错误。')
    const known=Date.parse(r.knownAt)
    if (typeof r.knownAt!=='string' || !Number.isFinite(known) ||
      new Date(known).toISOString().replace('.000Z','Z')!==r.knownAt || known<Date.parse(r.end) || known>now)
      fail('第 '+(i+1)+' 行首次可知须用 UTC 秒，不能早于分钟结束或晚于当前。')
    const v=r.value
    if (!Number.isFinite(v) || (kind==='forced'?v<0 || v>1e15:kind==='yield2'?v< -10 || v>100:
      kind==='policy'?v<50 || v>110:v<=0 || v>1e7)) fail('第 '+(i+1)+' 行数值缺失或越界。')
  }
  return data
}

export function changes(kind,values) {
  const delta=(a,b)=>kind==='policy'?(a-b)*100:kind==='yield2'?(b-a)*100:pct(a,b)
  const [a,b,c]=values
  return [delta(a,b),delta(b,c)]
}

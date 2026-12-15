import evidence from '../content/cpi-evidence.json' with {type:'json'}
import {bj, cpiProfiles} from '../lib/events.ts'
import {fmt, pct, signed} from '../lib/research.ts'

export const windows = {5:'5 分钟',60:'1 小时',240:'4 小时',1440:'24 小时',10080:'7 天'}
// Fixed widths of the archived bins, in minutes. Missing rows must not
// change the inferred width or move the cutoff of a pre-release bar.
export const barMinutes={5:1,60:5,240:15,1440:120,10080:504}
const minute = 60000
const price = n => Number.isFinite(n) && n>0
const percent = s => /^[+−-]?\d+(\.\d+)?%$/.test(s) ? Number.parseFloat(s.replace('−','-')) : NaN
const difference = (a,b) => Math.round((percent(a)-percent(b))*100)/100
export const isCpiCase = event => event?.topic==='cpi' && Object.hasOwn(cpiProfiles,event.id)

export function priorFacts(event,now=Date.parse(event?.iso)) {
  if (!isCpiCase(event)) return null
  const profile=cpiProfiles[event.id]
  const aligned=event.iso===profile.iso
  const surveyed=aligned && profile.surveyUrl?.startsWith('https://') && event.forecastUrl===profile.surveyUrl &&
    profile.date<event.iso.slice(0,10) && Date.parse(profile.date)+86400000<=now && Number.isFinite(percent(event.forecast))
  return {profile,aligned,forecast:surveyed ? event.forecast : null}
}

export function releaseFacts(event,now) {
  const known=priorFacts(event)
  if (!known?.aligned || !(Date.parse(event.iso)<=now)) return null
  const [year,month,day]=event.iso.slice(0,10).split('-')
  if (event.source!=='BLS' || event.url!=='https://www.bls.gov/news.release/archives/cpi_'+month+day+year+'.htm' ||
      !Number.isFinite(percent(event.result))) return null
  return {result:event.result,priorChange:difference(event.result,known.profile.prior),
    surprise:difference(event.result,known.forecast)}
}

// Each point is a minute OPEN timestamp and its closing price. Require a
// verified spot archive, a matching event and the exact minute before the
// requested endpoint. Never interpolate or borrow from the daily dashboard.
function quote(event, symbol, offset, now, manifest) {
  const entry=manifest?.cases?.[event.id]
  const pair=entry?.[symbol]?.[offset]
  const end=Date.parse(event.iso)+offset*minute
  if (!priorFacts(event)?.aligned || entry?.iso!==event.iso || !Array.isArray(pair) ||
      !(end<=now) || !price(pair[1]) || pair[0]!==new Date(end-minute).toISOString().slice(0,16)+'Z') return
  const [stamp,value]=pair
  const archive=sourceArchive(symbol,stamp,manifest)
  if (archive) return {value,stamp,...archive}
}

function sourceArchive(symbol,stamp,manifest) {
  for (const [period,length] of [['monthly',7],['daily',10]]) {
    const file=symbol+'-1m-'+stamp.slice(0,length)
    const sha=manifest?.archives?.[file]
    if (!/^[a-f0-9]{64}$/.test(sha)) continue
    const url='https://data.binance.vision/data/spot/'+period+'/klines/'+symbol+'/1m/'+file+'.zip'
    return {url,sha}
  }
}

export function marketWindow(event, record, minutes, now, revealed, manifest=evidence) {
  if (!Number.isInteger(minutes) || !Object.hasOwn(windows,minutes) || record?.iso!==event.iso) return {}
  const mark=record.marks?.[minutes]
  if (!mark) return {}
  const cpi=isCpiCase(event)
  const spot=(offset,value)=>{
    if (!price(value) || !(Date.parse(event.iso)+offset*minute<=now)) return
    if (!cpi) return {value}
    const point=quote(event,'BTCUSDT',offset,now,manifest)
    return point?.value===value ? point : undefined
  }
  const base=spot(0,mark.base)
  const from=spot(-minutes,mark.from)
  if (!revealed) return {base,from}
  const to=spot(minutes,mark.to)
  const ethBase=cpi && quote(event,'ETHUSDT',0,now,manifest)
  const ethTo=cpi && quote(event,'ETHUSDT',minutes,now,manifest)
  return {base,from,to,ethBase,ethTo}
}

export function chartRows(event,record,minutes,now,revealed,manifest=evidence) {
  const rows=record?.marks?.[minutes]?.candles
  const anchor=Date.parse(event.iso)
  const width=barMinutes[minutes]
  if (record?.iso!==event.iso || !Array.isArray(rows) || !Number.isFinite(anchor) || !Number.isFinite(now) ||
      !Number.isInteger(minutes) || !Object.hasOwn(barMinutes,minutes)) return []
  const cpi=isCpiCase(event)
  if (cpi && (!priorFacts(event).aligned || manifest?.cases?.[event.id]?.iso!==event.iso)) return []
  const limit=Math.min(now,revealed ? anchor+minutes*minute : anchor)
  // A pre-event bar must END by the anchor. Filtering only its start can
  // leak trades when a bin straddles the announcement.
  return rows.filter(row=>{
    if (!Array.isArray(row) || row.length!==5) return false
    const [offset,open,close,low,high]=row
    const start=anchor+offset*minute, end=start+width*minute
    if (!Number.isInteger(offset) || offset%width!==0 || offset < -20*width || end>limit ||
        !row.slice(1).every(price) || low>Math.min(open,close) || high<Math.max(open,close)) return false
    // A bin is shorter than a day but can span two UTC archives.
    return !cpi || [start,end-minute].every(t=>sourceArchive('BTCUSDT',new Date(t).toISOString(),manifest))
  })
}

const gaps = [
  ['政策利率预期','缺少同一到期合约的利率期货盘中报价。','核对公布前后指向同一会议的合约隐含利率。'],
  ['美债 2 年期收益率','美国财政部日线不能定位公布前后。','需要带时刻的同期两年期收益率。'],
  ['美元指数','缺少同一窗口的美元指数盘中读数。','核对同源报价，排除其他央行消息。'],
  ['纳斯达克综合指数','美东 08:30 公布，常规交易 09:30 开始，没有公布前的现货基准。','不能用期货或前日收盘替代。'],
]
export const missing='数据不足'
export function verdict(expected,observed) {
  if (!Number.isFinite(observed)) return missing
  if (observed===0) return '待确认'
  return Math.sign(observed)===expected ? '符合' : '背离'
}
export const quoteText = point => point ? fmt(point.value)+' USDT · '+bj(point.stamp)+' 分钟收盘' : '未收录'

export function pathFor(lower) {
  const sign=lower ? -1 : 1
  return ['整体 CPI',...gaps.map(([name])=>name),'BTC/USDT'].map((name,i)=>{
    const direction=i<4 ? sign : -sign
    const expect=i===0 ? (lower?'低于预期':'高于预期') : (direction>0?'上行':'下行')
    return {name,expect,direction}
  })
}

export function cpiAudit(event,record,minutes,now,lower=false,manifest=evidence) {
  if (!isCpiCase(event) || !Number.isInteger(minutes) || !Object.hasOwn(windows,minutes)) return null
  const {forecast,profile}=priorFacts(event,now)
  const release=releaseFacts(event,now)
  const {base,to,ethBase,ethTo}=marketWindow(event,record,minutes,now,true,manifest)
  const move=pct(base?.value,to?.value)
  const control=pct(ethBase?.value,ethTo?.value)
  const span=profile.iso===event.iso ? bj(event.iso)+' 至 '+bj(Date.parse(event.iso)+minutes*minute) : '事件时点待核实'
  const cards=pathFor(lower).map((step,i)=>{
    if (i===0) return {...step,status:verdict(step.direction,release?.surprise),
      before:forecast || '预期未核实', after:release?.result || '结果未核实',
      span:profile.date+' 预期快照 → '+(profile.iso===event.iso ? bj(event.iso)+' 公布' : '公布时点待核实'),
      detail:!Number.isFinite(release?.surprise) ? '缺少可比的预期或发布依据，跳过预期差判断。'
        : '较前值 '+signed(release.priorChange,1,' 个百分点')+'，较预期 '+signed(release.surprise,1,' 个百分点')+'。',
      links:[forecast && [profile.survey,event.forecastUrl],release && ['BLS 公布原文',event.url]].filter(Boolean)}
    if (i===5) return {...step,status:verdict(step.direction,move),span,
      before:quoteText(base),after:quoteText(to),
      detail:Number.isFinite(move) ? '窗口收益 '+signed(move)+'。只描述该交易对的变化。'
        : '缺少已结束、时点和来源均可核验的完整分钟窗口。',
      links:archiveLinks([base,to])}
    const [,reason,need]=gaps[i-1]
    return {...step,status:missing,before:'无可比基准',after:'无同窗观测',span,
      detail:reason+need, links:i===2 ? [['财政部日线口径 · 非窗口证据','https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve']]
        : i===4 ? [['Nasdaq 交易时段','https://www.nasdaq.com/market-activity/stock-market-holiday-schedule']] : []}
  })
  const first=cards.find(card=>card.status==='背离')
  const summary=first ? '首个可核实的背离出现在'+first.name+'，请重新检查这一假设及后续环节。'
    : cards[0].status==='待确认' ? '公布值与预期相同，方向假设没有得到确认。'
    : cards[0].status===missing ? '缺少起点依据，无法确认假设。' : '公布值支持起点假设，中间四个环节仍缺少证据。'
  return {cards,summary,control:Number.isFinite(control) ? {base:ethBase,to:ethTo,move:control,
    links:archiveLinks([ethBase,ethTo])} : null}
}

function archiveLinks(points) {
  const urls=[...new Set(points.map(p=>p?.url).filter(Boolean))]
  return urls.map((url,i)=>['Binance 分钟档案'+(urls.length>1?' '+(i+1):'')+' · ZIP',url])
}

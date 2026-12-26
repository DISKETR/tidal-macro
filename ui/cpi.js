import {withWeekEvidence} from './cpiWeek.js'
import rawEvidence from '../content/cpi-evidence.json' with {type:'json'}
import {bj, cpiProfiles} from '../lib/events.ts'
import {newYork} from './freshness.js'
import {cpiSignals,hypotheses,hypothesis} from './replayTraining.js'
import {fmt, pct, signed} from '../lib/research.ts'

const evidence=withWeekEvidence(rawEvidence)
export const windows = {5:'5 分钟',60:'1 小时',240:'4 小时',1440:'24 小时',10080:'7 天'}
// Fixed widths of the archived bins, in minutes. Missing rows must not
// change the inferred width or move the cutoff of a pre-release bar.
export const barMinutes={5:1,60:5,240:15,1440:120,10080:504}
const minute = 60000
const minuteOpen = end => new Date(end-minute).toISOString().slice(0,16)+'Z'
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
  if (!(priorFacts(event)?.aligned || (event.id==='dec26' && event.topic==='fed')) || entry?.iso!==event.iso || !Array.isArray(pair) ||
      !(end<=now) || !price(pair[1]) || pair[0]!==minuteOpen(end)) return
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
    if (!cpi && !(event.id==='dec26' && minutes===10080)) return {value}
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

// Source-method links are not observations. No snapshot, proxy, daily close,
// or futures roll is allowed to turn an absent intermediate step into a score.
const gaps = [
  {
    name:'政策利率预期', absent:'未收录同合约报价',
    detail:'需同一到期月的联邦基金期货（ZQ）。100 减报价是合约月隐含的平均有效联邦基金利率，不是单次会议的加息概率。',
    links:[['CME · ZQ 合约口径','https://www.cmegroup.com/markets/interest-rates/stirs/30-day-federal-fund/overview']],
  },
  {
    name:'美债 2 年期收益率', absent:'未收录同口径分钟收益率',
    detail:'需同源、同口径的两年期收益率。财政部曲线依据交易日美东约 15:30 的报价估算，不能替代盘中读数；单只现券成交也不等于固定期限收益率。',
    links:[['财政部 · 日线口径','https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics/treasury-yield-curve-methodology'],
      ['FINRA · 现券成交范围','https://www.finra.org/rules-guidance/notices/24-06']],
  },
  {
    name:'美元指数', absent:'未收录同源分钟指数',
    detail:'需要同一来源的 ICE 美元指数（DXY）盘中读数。不用美元指数期货、其他美元指数或日线替代。',
    links:[['ICE · DXY 编制口径','https://developer.ice.com/fixed-income-data-services/catalog/ice-data-indices-currency-indices']],
  },
  {
    name:'纳斯达克综合指数', cash:true, absent:'未收录该分钟指数',
    detail:'纳斯达克综合指数（COMP）按常规时段自美东 09:30:01 起发布。公布前没有现货基准，不能用前收盘、ETF 或期货补齐。',
    links:[['Nasdaq · COMP 发布时段（PDF）','https://indexes.nasdaq.com/docs/methodology_COMP.pdf#page=3']],
  },
]

// Only the named CPI cases use this schedule. The 60-minute window ends at
// 09:30 ET: the 09:29 minute cannot contain the first COMP print. A later
// endpoint, e.g. 12:29 ET, is unobserved, not evidence of a market closure.
function absentPoint(gap,end,now,before) {
  if (!Number.isFinite(end) || !Number.isFinite(now)) return '时点待核实'
  if (now<end) return before ? '尚未公布' : '窗口未结束'
  if (!gap.cash) return gap.absent
  const {minutes}=newYork(end-minute)
  const time=[Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,'0')).join(':')
  const reason=minutes<9*60+30 ? '现货未开市' : gap.absent
  return '美东 '+time+' · '+reason
}
export const missing='数据不足'
export function verdict(expected,observed) {
  if (!Number.isFinite(observed)) return missing
  if (expected===null) return '仅观察'
  if (observed===0 && expected!==0) return '待确认'
  return Math.sign(observed)===expected ? '符合' : '背离'
}
export const quoteText = point => point ? fmt(point.value)+' USDT · '+bj(point.stamp)+' 分钟收盘' : '未收录'

// Keep the archive's original boolean API for older unit callers. Views
// use explicit strings or null: null means no prediction, not higher CPI.
const directionOf=choice=>choice===true ? 'lower' : choice===false ? 'higher' : hypothesis(choice)
export function pathFor(choice) {
  const known=directionOf(choice)
  const sign=known==='higher' ? 1 : known==='lower' ? -1 : known==='same' ? 0 : null
  return ['整体 CPI',...cpiSignals].map((name,i)=>{
    const direction=i===0 || sign===null ? sign : sign===0 ? null : i<4 ? sign : -sign
    const expect=i===0 ? (known ? hypotheses[known] : '未选预判') : direction===null
      ? (known==='same'?'不预设方向':'待选预判') : direction>0?'上行':'下行'
    return {name,expect,direction}
  })
}

export function cpiAudit(event,record,minutes,now,choice=false,manifest=evidence) {
  if (!isCpiCase(event) || !Number.isInteger(minutes) || !Object.hasOwn(windows,minutes)) return null
  const {forecast,profile}=priorFacts(event,now)
  const release=releaseFacts(event,now)
  const {base,to,ethBase,ethTo}=marketWindow(event,record,minutes,now,true,manifest)
  const move=pct(base?.value,to?.value)
  const control=pct(ethBase?.value,ethTo?.value)
  const anchor=profile.iso===event.iso ? Date.parse(event.iso) : NaN
  const end=anchor+minutes*minute
  const span=Number.isFinite(anchor) ? bj(anchor)+' 至 '+bj(end) : '事件时点待核实'
  const aligned=Number.isFinite(anchor) && Number.isFinite(now)
  const target=aligned && now>=anchor ? [minuteOpen(anchor),minuteOpen(end)] : null
  const cards=pathFor(choice).map((step,i)=>{
    if (i===0) return {...step,status:verdict(step.direction,release?.surprise),
      before:forecast || '预期未核实', after:release?.result || '结果未核实',
      span:profile.date+' 预期快照 → '+(profile.iso===event.iso ? bj(event.iso)+' 公布' : '公布时点待核实'),
      detail:!Number.isFinite(release?.surprise) ? '缺少可比的预期或发布依据，跳过预期差判断。'
        : '较前值 '+signed(release.priorChange,1,' 个百分点')+'，较预期 '+signed(release.surprise,1,' 个百分点')+'。',
      links:[forecast && [profile.survey,event.forecastUrl],release && ['BLS 公布原文',event.url]].filter(Boolean)}
    if (i===5) return {...step,status:verdict(step.direction,move),span,
      before:quoteText(base),after:now<end ? '窗口未结束' : quoteText(to),
      detail:Number.isFinite(move) ? '窗口收益 '+signed(move)+'。只描述该交易对的变化。'
        : now<end ? '窗口未结束，暂不计算收益。' : '缺少时点和来源均可核验的完整分钟窗口。',
      links:archiveLinks([base,to])}
    const gap=gaps[i-1]
    return {...step,status:missing,span,before:absentPoint(gap,anchor,now,true),
      after:absentPoint(gap,end,now,false),links:gap.links,
      detail:!aligned ? '公布时点待核实，暂不判断窗口。' : now<anchor ? '尚未公布，暂不判断窗口。' : gap.detail}
  })
  const first=cards.find(card=>card.status==='背离')
  const known=directionOf(choice)
  const summary=!known ? '仅查看事实与观测，未提交盲测，不核对方向。'
    : first ? '首个可核实的背离出现在'+first.name+'，请重新检查这一假设及后续环节。'
    : cards[0].status==='待确认' ? '公布值与预期相同，方向假设没有得到确认。'
    : cards[0].status===missing ? '缺少起点依据，无法确认假设。'
    : known==='same' ? '公布值与预期相同；不据此预判其他资产方向。'
    : '公布值支持起点假设，中间四个环节仍缺少证据。'
  return {cards,summary,target,control:Number.isFinite(control) ? {base:ethBase,to:ethTo,move:control,
    links:archiveLinks([ethBase,ethTo])} : null}
}

function archiveLinks(points) {
  const urls=[...new Set(points.map(p=>p?.url).filter(Boolean))]
  return urls.map((url,i)=>['Binance 分钟档案'+(urls.length>1?' '+(i+1):'')+' · ZIP',url])
}

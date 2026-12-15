import {diff, pct, signed, fmt} from '../lib/research.ts'
import {cachedAt} from './market.js'
import {freshness, day, previousWeekday, validDay, weekday, utcDate} from './freshness.js'

function consecutive(start,end,session) {
  return validDay(start) && validDay(end) && (session
    ? weekday(end) && previousWeekday(end)===start
    : Date.parse(end)-Date.parse(start)===day)
}

function sameSpan(a,b) {
  return a?.points.length>=2 && b?.points.length>=2 &&
    [-1,-2].every(i => a.points.at(i)[0]===b.points.at(i)[0] &&
      Number.isFinite(a.points.at(i)[1]) && Number.isFinite(b.points.at(i)[1]))
}

export function riskContext(series, now) {
  const {nasdaq, vix, real}=series
  const pending={summary:'风险偏好待确认',check:'指数与波动率的观测区间不同，暂不合并解读。'}
  if (!sameSpan(nasdaq,vix)) return pending
  if (!['nasdaq','vix'].every(key=>freshness(key,series[key],now).usable) ||
      !consecutive(nasdaq.points.at(-2)[0],nasdaq.points.at(-1)[0],true) ||
      !Number.isFinite(diff(nasdaq)) || !Number.isFinite(diff(vix))) {
    return {...pending,check:'观测缺失、沿用缓存或时段不完整，先核对来源和日期。'}
  }
  const down=diff(nasdaq)<0 && diff(vix)>0
  const up=diff(nasdaq)>0 && diff(vix)<0
  if (!down && !up) return {...pending,check:'股指与波动率未给出一致方向，需对照后续交易日。'}
  const summary=down ? '股指回落，波动率走高' : '股指走高，波动率回落'
  if (!sameSpan(nasdaq,real) || !freshness('real',real,now).usable) {
    return {summary,check:'实际利率缺少同期可比读数，资金成本的影响待核实。'}
  }
  const move=real.points.at(-1)[1]-real.points.at(-2)[1]
  const check=down && move<0 ? '实际利率同期回落，单靠利率上升难以解释股指下跌。'
    : up && move>0 ? '实际利率同期上行，股指上涨还需从利率以外寻找线索。'
    : move===0 ? '实际利率没有变化，需核对其他因素。'
    : '利率变化与估值假设方向一致，仍需核对盈利与需求。'
  return {summary,check}
}

export function nextEvent(events, now) {
  return events.filter(e=>e.score>=4 && Date.parse(e.iso)>now)
    .sort((a,b)=>Date.parse(a.iso)-Date.parse(b.iso))[0]
}

const rules = [
  {keys:['us10y','nasdaq'], title:'10 年期美债收益率与纳指同跌', directions:[-1,-1], session:true,
    detail:'核对 VIX 和增长数据。国债与股票收盘时刻不同，不能直接推断因果。'},
  {keys:['btc','usd'], title:'美元指数与 BTC 同跌', directions:[-1,-1],
    detail:'美元走弱未伴随 BTC 走强。核对纳指与现货成交，美元交易时段和 UTC 日线边界不同。'},
  {keys:['btc','oi'], title:'BTC 上涨，OKX 名义持仓额下降', directions:[1,-1],
    detail:'核对合约张数和空头强平。OKX 日界可能与 BTC 不同，美元持仓额也受币价影响，无法单凭该值确认空头回补。'}
]

// Each candidate must be an actual adjacent interval in BOTH series, including
// in the denominator. No forward fill, no holiday bridging, no partial UTC day.
function observe(rule, series, now) {
  const {keys,title,directions,session,detail}=rule
  const [a,b]=keys.map(key=>series[key])
  const idle=reason=>({keys,title,reason})
  if (!keys.every(key=>freshness(key,series[key],now).usable)) return idle('行情缺失、过期、缓存或时点待核实')
  const oi=keys[1]==='oi'
  if (oi && (b.source!=='OKX' || b.unit!=='十亿美元' || b.frequency!=='日度'))
    return idle('持仓来源、频率或单位待核实')
  if (session && a.unit!=='%') return idle('收益率单位待核实')
  // OKX may revise the latest bucket even after UTC midnight. Use only the
  // preceding day, with a fresh successor, and cut BTC back to the same date.
  const end=session ? a.points.at(-1)[0] : oi ? utcDate(Date.parse(b.points.at(-1)[0])-day) : utcDate(now-day)
  if (!session && (a.points.at(-1)[0]<=end || b.points.at(-1)[0]<=end))
    return idle('尚无下一日观测，无法排除未收盘读数')
  const cutoff=Date.parse(end)-90*day
  const recent=s=>s.points.filter(([date])=>date<=end && Date.parse(date)>=cutoff)
  const left=recent(a),right=recent(b)
  if (left.at(-1)?.[0]!==end || right.at(-1)?.[0]!==end) return idle('最近可比日期缺测')
  const positions=new Map(right.map(([date],i)=>[date,i]))
  let valid=0,matches=0,streak=0,latest
  for(let i=1;i<left.length;i++){
    const [date,x]=left[i], [start,priorX]=left[i-1], j=positions.get(date)
    if (!j || right[j-1][0]!==start || !consecutive(start,date,session) ||
        (keys[1]==='usd' && !(weekday(start) && weekday(date))) ||
        [a,b].some(s=>cachedAt(s,start) || cachedAt(s,date)) ||
        ![x,priorX,right[j][1],right[j-1][1]].every(Number.isFinite)) {
      streak=0
      continue
    }
    const moves=[session ? (x-priorX)*100 : pct(priorX,x),pct(right[j-1][1],right[j][1])]
    if (!moves.every(Number.isFinite)) {streak=0;continue}
    valid++
    const hit=moves.every((move,k)=>Math.sign(move)===directions[k])
    if (hit) {matches++;streak++} else streak=0
    if (date===end) latest={moves,start,hit}
  }
  if (!latest) return idle('起止日不齐或存在交易间隔')
  return {...rule,...latest,end,valid,matches,streak,detail}
}

export const observations = (series,now) => rules.map(rule=>observe(rule,series,now))

export function cpiSteps(event, mark) {
  const percent = s => /^[+−-]?\d+(\.\d+)?%$/.test(s) ? Number.parseFloat(s.replace('−','-')) : NaN
  const surprise = percent(event.result) - percent(event.forecast)
  if (event.topic!=='cpi' || !(surprise > 0)) return []
  const move = pct(mark.base,mark.to)
  return [
    ['CPI 高于预期','符合',event.forecast+' → '+event.result+'（'+signed(surprise,1,' 个百分点')+'）'],
    ['降息预期下降','数据不足','缺少同期利率期货快照'],
    ['两年期美债收益率上行','数据不足','只有日线，无法定位公布前后'],
    ['美元走强','数据不足','缺少对齐的盘中美元报价'],
    ['纳指承压','数据不足','缺少同窗盘中行情，需先确认交易时段'],
    ['BTC 承压',!Number.isFinite(move) ? '数据不足' : move<0 ? '符合' : move>0 ? '背离' : '待确认',
     Number.isFinite(move) ? fmt(mark.base)+' → '+fmt(mark.to)+' USDT（'+signed(move)+'）' : '缺少完整窗口']
  ]
}

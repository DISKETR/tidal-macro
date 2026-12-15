import {diff, common, pct, signed, fmt} from '../lib/research.ts'

const day = 86400000
const sameSpan = (a,b) => a?.points.length >= 2 && b?.points.length >= 2 &&
  [-1,-2].every(i => a.points.at(i)[0] === b.points.at(i)[0])

export function riskContext(series) {
  const {nasdaq, vix} = series
  if (!sameSpan(nasdaq,vix)) return '观测区间不同，方向待确认'
  if (diff(nasdaq) < 0 && diff(vix) > 0) return '股指回落，波动率走高'
  if (diff(nasdaq) > 0 && diff(vix) < 0) return '股指走高，波动率回落'
  return '股指与波动率未给出一致方向'
}

// Only compare consecutive observations with the same start AND end day.
// Neither align an open session with a later close nor bridge missing dates.
export function divergence(series, now) {
  const a = series.us10y, b = series.nasdaq
  if (!sameSpan(a,b) || a.cached || b.cached) return
  const end = a.points.at(-1)[0]
  const age = now - Date.parse(end)
  if (!(age >= day && age < 4*day) || !(diff(a)<0 && diff(b)<0)) return
  const {dates,values} = common([a,b],90)
  const previous = s => new Map(s.points.map(([date],i) => [date, s.points[i-1]?.[0]]))
  const left = previous(a), right = previous(b)
  let matches=0, valid=0, streak=0
  for (let i=1; i<dates.length; i++) {
    const date=dates[i]
    if (left.get(date)!==dates[i-1] || right.get(date)!==dates[i-1]) {
      streak=0
      continue
    }
    valid++
    if (values.every(row=>row[i]<row[i-1])) {
      matches++
      streak++
    } else streak=0
  }
  if (streak) return {end,valid,matches,streak}
}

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

import {nvdaCloseHistory} from './nvdaClose.js'
import {validDay} from './freshness.js'
import {tradingCalendar} from './stockResearch/usTradingDates.js'

function outcomes(rows,i,side,stop,observed) {
  const base=rows[i].close
  const direction=side==='偏多'?1:side==='偏空'?-1:0
  const horizons=[]
  let breach=null
  for (let n=1;n<=5;n++) {
    const bar=rows[i+n]
    if (bar && direction && !breach && (bar.close-stop)*direction<0) breach=bar.date
    if (n===2 || n===4) continue
    if (!bar) {
      const verdict=i+n<observed?'缺数据':'未到期'
      horizons.push({n,date:null,ret:null,verdict,breach:null})
      continue
    }
    const ret=100*(bar.close-base)/base
    const verdict=!direction?'不判定':ret===0?'持平':ret*direction>0?'同向':'反向'
    horizons.push({n,date:bar.date,ret,verdict,breach})
  }
  return horizons
}

export function nvdaJournal(rows,date) {
  const entries=[]
  if (!Array.isArray(rows) || !validDay(date)) return {asOf:'',entries}
  const visible=[]
  for (const row of rows) {
    if (!row || row.date>date) break
    visible.push(row)
    if (row.date===date) break
  }
  const history=nvdaCloseHistory(visible)
  // A damaged prefix cannot stand in for later trading days. Distinguish
  // checkpoints lost to that gap from those beyond the source's last date.
  let observed=history.length
  if (history.length && history.length<visible.length) {
    const dates=tradingCalendar.dates
    const span=dates.indexOf(visible.at(-1).date)-dates.indexOf(visible[0].date)+1
    observed=Math.max(observed,span)
  }
  visible.length=history.length
  for (let i=20;i<history.length;i++) {
    if (!history[i]) continue
    const {verdict:side,regime,stop,reason,condition,invalid}=history[i]
    const {date,close}=visible[i]
    entries.push({date,close,side,regime,stop,reason,condition,invalid,horizons:outcomes(visible,i,side,stop,observed)})
  }
  return {asOf:visible.at(-1)?.date??'',entries}
}

import {bj} from '../lib/events.ts'
import {readableReportShape} from '../lib/reportShape.js'
import {reportSourceClock} from '../ui/reportClock.js'

export class ReportWriteHold extends Error {
  constructor(code,message,mayVerifyPrior=false) {
    super(message)
    this.code=code
    this.mayVerifyPrior=mayVerifyPrior
  }
}

const reportIssueShape=/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)(?![\s\S])/
const issueClock=value=>typeof value==='string' && reportIssueShape.test(value)
  ? reportSourceClock(value) : undefined

// Milliseconds are parsed after normalizing the representation. Compare every
// remaining fractional digit; do not turn later-but-in-the-same-ms into equal.
function later(a,b) {
  if (a.millis!==b.millis) return a.millis>b.millis
  const x=a.fraction.slice(3,6).padEnd(3,'0'), y=b.fraction.slice(3,6).padEnd(3,'0')
  // An issue clock has at most six digits; a source cutoff may have more.
  return x!==y ? x>y : /[1-9]/.test(a.fraction.slice(6))
}

export function checkReportWrite(archive,{issued,marketAt,newsAt}) {
  const now=issueClock(issued)
  if (!now) throw new ReportWriteHold('REPORT_HOLD_ISSUE','无法核实本次日报签发时刻')
  if (!archive || !Array.isArray(archive.reports) || Object.keys(archive).some(k=>k!=='reports'))
    throw new ReportWriteHold('REPORT_HOLD_HISTORY','已有日报目录的结构或版本不明，须核对原始存档')
  const days=new Set()
  for (const [i,row] of archive.reports.entries()) {
    const clock=issueClock(row?.created)
    const market=reportSourceClock(row?.asOf), news=reportSourceClock(row?.newsAsOf)
    if (!clock || later(clock,now) || !readableReportShape(row) ||
        bj(clock.millis).slice(0,10)!==row.day || days.has(row.day) ||
        !market || !news || later(market,clock) || later(news,clock))
      throw new ReportWriteHold('REPORT_HOLD_HISTORY','已有日报第 '+(i+1)+' 条的日期、时序或结构不一致，须核对原始存档')
    days.add(row.day)
  }
  const blocked=[]
  let validCutoffs=true
  for (const [label,value] of [['行情',marketAt],['消息',newsAt]]) {
    const cutoff=reportSourceClock(value)
    if (!cutoff) {
      validCutoffs=false
      blocked.push(label+'截止时刻缺失或不合法')
    } else if (later(cutoff,now)) blocked.push(label+'截止时刻晚于本次签发')
  }
  if (blocked.length) {
    // The publisher has no authoritative predecessor reader yet. A local
    // report, restored cache, or a single Pages edge marker is not enough to
    // carry an edition forward as the latest verified publication.
    throw new ReportWriteHold('REPORT_HOLD_CUTOFF',blocked.join('；')+'；当前没有已核实的线上上一版可原样沿用',validCutoffs && archive.reports.length>0)
  }
}

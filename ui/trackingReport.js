import {bjTime} from './freshness.js'
import {readRoute} from './state.js'
import {openTrackingSeed} from './trackingSource.js'
import {evidenceMetrics} from './trackingEvidence.js'

// Carry the public reading prompt on the successful visit only. Never send
// an edited draft, personal ID or headline through the URL or history.
export function startReportJudgment(go,{day,created,hash,title,signal,counterexample,metric},key) {
  const [page,focus]=readRoute(location.hash)
  if (page!=='report' || (focus && focus!==day) || !/^tracking:report:\d+$/.test(key)) return
  const name=evidenceMetrics.find(item=>item.id===metric)?.label
  const report=Object.freeze({day,created,hash,title})
  openTrackingSeed(go,{
    report,metric,signal,counterexample,
    topic:title.length>80 ? title.slice(0,78).replace(/[\uD800-\uDBFF]$/,'')+'…' : title,
    benchmark:name ? name+' · 对比记录判断时与复查到期后的可核实读数' : '',
    evidence:day+' 日报 · '+bjTime(created)+' 生成\n'+title,
    notice:'来自 '+day+' 日报。请写下自己的判断，修订信号与反例。基准取自现在，不回填到日报当日。'
  },key)
}

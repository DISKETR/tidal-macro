import {dailyEditions,revisionHours,revisionLimit,validReport} from '../lib/reportArchive.js'
import {bjTime} from './freshness.js'
import {evidenceHref,issueRecord,validIssue,validMetric} from './evidence.js'
import {version} from './version.js'

const clock=r=>bjTime(r.created).slice(11)
const short=r=>issueRecord(r).hash.slice(0,8)
const reading=m=>m.value+(m.unit==='%'?'':' '+m.unit)+'（'+m.date+'）'

// Compare archived values and their observation dates only where both
// instruments and units are verifiable. A new publication is not a new trade.
export function compareIssues(older,newer) {
  const changes=[],unverified=[]
  const keys=new Set([...older.metrics,...newer.metrics].map(m=>m.key))
  for (const key of keys) {
    const a=older.metrics.find(m=>m.key===key),b=newer.metrics.find(m=>m.key===key)
    if (!validMetric(older,a) || !validMetric(newer,b)) unverified.push(a?.name || b?.name || '未知标的')
    else if (a.value!==b.value || a.date!==b.date) changes.push(a.name+'：'+reading(a)+' → '+reading(b))
  }
  const sections=older.sections.flatMap((s,i)=>
    version('section',s)===version('section',newer.sections[i]) ? [] : [s.title])
  const body=({created,asOf,newsAsOf,...content})=>version('archive-content',content)
  return {changes,unverified,sections,sameBody:body(older)===body(newer)}
}

export function createEditions(React) {
  function Differences({older,newer}) {
    const {changes,unverified,sections,sameBody}=React.useMemo(()=>compareIssues(older,newer),[older,newer])
    return <details>
      <summary>对照当日最新版 · {changes.length} 项读数或观测日变化</summary>
      <p>{clock(older)} · {short(older)} → {clock(newer)} · {short(newer)}（北京时间）</p>
      <p>行情批次：{bjTime(older.asOf)} → {bjTime(newer.asOf)}</p>
      <p>消息截至：{bjTime(older.newsAsOf)} → {bjTime(newer.newsAsOf)}</p>
      {sameBody && <p>仅签发或批次时间有变，行情快照、正文、图表和引用相同。</p>}
      {changes.map((line,i)=><p key={i}>{line}</p>)}
      {!!unverified.length && <p>缺少可比凭据：{unverified.join('、')}</p>}
      {!sameBody && <p>{sections.length?'正文或引用有变化：'+sections.join('、'):'七节正文和引用相同，其他字段有变。'}</p>}
      <p>仅比较这两份留存稿，不代表期间全部修订，未对比外站当前内容。</p>
    </details>
  }

  return function Editions({raw,issue,latest,revisions,selection,pinned,day,go,recovered}) {
    const editions=React.useMemo(()=>dailyEditions(latest,revisions).filter(validIssue),[latest,revisions])
    const options=React.useMemo(()=>{
      const times=editions.map(clock)
      return editions.map((r,i)=>{
        const time=times[i]
        return '固定 '+time+(times.indexOf(time)!==times.lastIndexOf(time)?' · '+short(r):'')
      })
    },[editions])
    function switchTo(event) {
      const choice=event.target.value
      if (choice==='latest') return go('report')
      if (choice==='day') return go('report',raw.day)
      const chosen=issueRecord(editions[Number(choice)])
      if (chosen) location.hash=evidenceHref('report',raw.day,selection,chosen)
    }
    const current=raw===latest
    return <div className="rp-versions">
      <label>同日版本
        <select aria-label="同日版本" onChange={switchTo} value={pinned?editions.indexOf(raw):(day?'day':'latest')}>
          <option value="latest">最新日报 · 跟随日期</option>
          <option value="day">当日最新版 · 跟随修订</option>
          {options.map((label,i)=><option key={i} value={i}>{label}</option>)}
        </select>
      </label>
      <span role="status">{pinned?'固定版本':'跟随更新'} · {clock(raw)} 北京时间 · {issue.hash.slice(0,8)}
        {recovered.includes(raw) && ' · 已恢复原稿'}
        {!current && ' · 当日已更新至 '+clock(latest)}</span>
      <small>日终版保留。普通中间稿滚动保留 {revisionHours} 小时，最多 {revisionLimit} 份；两份恢复稿另存。长期复核请导出 Markdown。</small>
      {!current && validReport(latest) && validReport(raw) && <Differences older={raw} newer={latest}/>}
    </div>
  }
}

import {archivedDays} from '../lib/reportArchive.js'
import {reportReference,sourceCategory} from '../lib/sourceRecords.js'
import {createEditions} from './reportEditions.jsx'
import {downloadReport} from './reportMarkdown.js'
import {reportText} from './reportText.js'
import {bj} from '../lib/events.ts'
import {fmt} from '../lib/research.ts'
import {bjTime,validDay} from './freshness.js'
import {stamp} from './closed.js'
import {archiveFailure,decodeReportRelease,hasPin,evidenceHref,linkedMetric,linkedRelease,readReportPublication,reportLinks,reportRelease,selectArchive,sourceUrl,validMetric} from './evidence.js'
import {rememberLink,useReturnFocus} from './evidenceView.jsx'
import {revealFocus} from './focus.js'
import {visitIdentity} from './visit.js'

const number=index=>String(index+1).padStart(2,'0')
const text=value=>typeof value==='string'?value:''
const list=value=>Array.isArray(value)?value.filter(x=>x && typeof x==='object'):[]

// Validate pins against the complete stored issue before read-time
// headline corrections or removal of unsupported source links.
function readIssue(r) {
  return {...r,mode:text(r.mode),note:text(r.note),theme:text(r.theme),lead:text(r.lead),
    metrics:list(r.metrics).map(m=>({...m,name:text(m.name),unit:text(m.unit),value:text(m.value),
      move:text(m.move),url:sourceUrl(m.url)})),
    sections:r.sections.map(s=>({...s,rows:list(s?.rows).map(row=>({...row,
      title:text(row.title),body:text(row.body),check:text(row.check),
      links:list(row.links).filter(link=>text(link.name) && sourceUrl(link.url))
    }))}))
  }
}

function chartAvailable(report) {
  const chart=report.chart
  const btc=report.metrics.find(m=>m.key==='btc')
  return validMetric(report,btc) && Array.isArray(chart) && chart.length>=2 &&
    chart.every((p,i)=>Array.isArray(p) && validDay(p[0]) && Number.isFinite(p[1]) && p[1]>0 &&
      (!i || p[0]>chart[i-1][0])) && chart.at(-1)[0]===btc.date && fmt(chart.at(-1)[1])===btc.value
}

export function createReport(api,{Evidence,ArchiveEvidence}) {
  const {React,events,replay,reportUrl,reportVersionUrl,embeddedReports,ReportChart,
    ReportIcon,CalendarIcon,DownIcon,DownloadIcon}=api
  const Editions=createEditions(React)
  let lastArchive,confirmedArchive,clock
  const shown=notice=>lastArchive ? {...lastArchive,notice,provisional:!!clock?.tentative} :
    notice?{reports:archivedDays(embeddedReports),notice}:{loading:true,reports:[]}

  function useReports() {
    const online=/^https?:$/.test(location.protocol)
    const [state,set]=React.useState(()=>online ? shown() :
      {reports:archivedDays(embeddedReports),notice:'本地内嵌存档'})
    React.useEffect(()=>{
      if (!online) return
      let active=true, busy=false,controller
      async function refresh() {
        if (busy) return
        busy=true
        controller=new AbortController()
        const timer=setTimeout(()=>controller.abort(),12000)
        let received=false
        try {
          const options={cache:'no-store',redirect:'error',signal:controller.signal}
          let release,serverDate
          if (reportVersionUrl) {
            const marker=await fetch(reportVersionUrl,options)
            if (!marker.ok) throw Error()
            received=true
            serverDate=marker.headers.get('Date')
            release=reportRelease(await marker.json(),serverDate)
            if (!active) return
            if (controller.signal.aborted) throw Error()
            received=false
          }
          const response=await fetch(reportUrl,options)
          if (!response.ok) throw Error()
          received=true
          const {data,built}=await decodeReportRelease(await response.arrayBuffer(),release)
          if (!active) return
          if (controller.signal.aborted) throw Error()
          const next=readReportPublication(data,lastArchive,confirmedArchive,clock,{built,serverDate})
          lastArchive=next.archive
          clock=next.clock
          if (next.attested) confirmedArchive=lastArchive
          set(shown())
        } catch {
          const invalid=received && !controller.signal.aborted
          if (active) set(shown(lastArchive
            ? invalid?'在线存档校验失败，保留上次读取的存档':'在线存档刷新失败，保留上次读取的存档'
            : invalid?'在线存档校验失败，仅显示内嵌存档':'在线存档读取失败，仅显示内嵌存档'))
        } finally { clearTimeout(timer); busy=false }
      }
      refresh()
      const interval=setInterval(refresh,300000)
      return ()=>{active=false;controller?.abort();clearInterval(interval)}
    },[online])
    return state
  }

  function Quotes({report,quotes,linkProps}) {
    return <div className="rp-quotes">
      {report.metrics.map((m,i)=>{
        const linked=quotes.has(m.key)
        const Tag=linked ? 'a':'div'
        return <Tag key={i} {...(linked ? linkProps(m,'quote-'+i) : {})}>
          <span>{m.name || '名称未收录'}{linked && ' ↗'}</span>
          <strong>{m.value || '未收录'}</strong>
          <div><b className={m.move.startsWith('-')?'loss':'gain'}>{m.move}</b>
            <small>{validDay(m.date) ? m.date : '日期未收录'}</small></div>
          {!linked && <small>{m.source && m.source+' · '}缺少可回溯依据</small>}
        </Tag>
      })}
    </div>
  }

  function References({report,row,index,id,linkProps,origin,selection,now}) {
    if (!row.links.length) return null
    return <div className="rp-links">
      {row.links.map((link,i)=>{
        const metric=linkedMetric(report,row,link)
        const release=linkedRelease(report,row,link,events,now)
        const provenance=reportReference(link,index,row,report)
        const trigger=id+'-'+i
        if (metric) return <a key={i} {...linkProps(metric,trigger)}>
          本期 · {metric.name} · {metric.date} ↗</a>
        if (provenance) return <div className="rp-source" key={i}>
          <a href={provenance.main.url} target="_blank" rel="noreferrer">{provenance.main.label} ↗</a>
          <details>
            <summary>本期出处与口径</summary>
            {provenance.details.map((line,i)=><p key={i}>{line}</p>)}
            {provenance.extra.map(({url,label})=><a href={url} key={url} target="_blank" rel="noreferrer">{label} ↗</a>)}
          </details>
        </div>
        const category=sourceCategory(link.url,row.kind==='日程'?'calendar':
          link.name==='消息原文'?'news':'market')
        return <React.Fragment key={i}>
          <a href={link.url} target="_blank" rel="noreferrer">
            {!release && ['推断','事实'].includes(row.kind) && '来源页 · '}{link.name} · {category} ↗</a>
          {release && Object.hasOwn(replay,release.id) &&
            <a id={trigger} data-evidence="" href={evidenceHref('replay',release.id,selection)}
              onClick={e=>rememberLink(e,origin)}>独立复盘 · {release.title} · {bj(release.iso)} 北京时间 ↗</a>}
        </React.Fragment>
      })}
    </div>
  }

  function Contents({report,selection,now,origin,issue,quotes}) {
    const entry=visitIdentity()
    const [selected,setSelected]=React.useState(null)
    const section=/^ref-(\d+)-/.exec(history.state?.evidenceLink)?.[1]
    const current=selected?.entry===entry ? selected.index : Number(section || 0)
    const linkProps=(metric,id)=>({
      href:evidenceHref('report',report.day,selection,quotes.get(metric.key)),
      id,'data-evidence':'',onClick:event=>rememberLink(event,origin),
    })
    function jump(index) {
      setSelected({entry,index})
      const heading=document.querySelector('#rp-block-'+index+' h3')
      heading.focus({preventScroll:true})
      heading.scrollIntoView({block:'start',behavior:'instant'})
    }
    return <>
      <header className="rp-hero">
        <div>
          <div className="rp-time"><b>{report.mode}</b>　{bjTime(report.created)} 北京时间</div>
          <h2>{report.theme}</h2>
          <p><b>推断</b>　{report.lead}</p>
        </div>
        {chartAvailable(report) && <ReportChart r={report}/>}
        <div className="rp-asof">行情批次 {bjTime(report.asOf)}　消息截至 {bjTime(report.newsAsOf)}　{report.note}
          {issue && <a className="textlink" href={origin}>本期链接 · {report.day} ↗</a>}
        </div>
      </header>
      <div className="rp-layout">
        <nav aria-label="日报目录">{report.sections.map((s,i)=>
          <button key={i} aria-current={current===i?'location':undefined} onClick={()=>jump(i)}>
            <span>{number(i)}</span>{s.title}</button>)}</nav>
        <div className="rp-content">{report.sections.map((section,i)=>
          <section id={'rp-block-'+i} key={i}>
            <h3 tabIndex={-1}><span>{number(i)}</span>{section.title}</h3>
            <div className="rp-hint">{section.hint}</div>
            {i===0 && <>
              <p className="rp-guide">点选行情核对本期存档。外部来源页可能已更新，未存档的读数无法回溯。
                分析和情景是待验证的假设，行情同向不代表因果。</p>
              {report.metrics.length ? <Quotes {...{report,quotes,linkProps}}/> :
                <p>本期未保存逐项行情。</p>}
            </>}
            {section.rows.map((row,j)=><article key={j} className="rp-entry">
              <h4><span data-kind={row.kind}>{row.kind}</span>{row.title}</h4>
              <p>{row.body}</p>
              {row.check && <p className="rp-check">{row.check}</p>}
              <References {...{report,row,linkProps,origin,selection,now}} index={i} id={'ref-'+i+'-'+j}/>
            </article>)}
          </section>)}</div>
      </div>
    </>
  }

  return function Report({selection,query,focus:day,go,now}) {
    const {loading,reports,notice,provisional,retained,revisions:ordinary=[],recovered=[]}=useReports()
    const revisions=React.useMemo(()=>[...ordinary,...recovered],[ordinary,recovered])
    const pinned=hasPin(query)
    const selected=React.useMemo(()=>selectArchive(reports,day,query,revisions),[reports,day,query,revisions])
    const raw=selected.report
    const original=React.useMemo(()=>raw && readIssue(raw),[raw])
    const {report,corrections}=React.useMemo(()=>original ? reportText(original) : {},[original])
    const {issue,quotes}=React.useMemo(()=>reportLinks(raw),[raw])
    const metric=selected.metric && report.metrics.find(m=>m.key===selected.metric.key)
    const origin=report && evidenceHref('report',report.day,selection,issue)
    useReturnFocus(React,!metric && origin)
    if (loading) return <p role="status">正在读取日报存档…</p>
    const canExport=report && !metric && [report.created,report.asOf,report.newsAsOf].every(t=>Number.isFinite(stamp(t)))
    const download=()=>downloadReport(original,selection,{issue,quotes})
    return <div className="daily-report" onFocus={e=>{
      if (!e.target.closest('.evidence')) revealFocus(e.target,e.target.closest('.rp-layout nav'))
    }}>
      <div className="rp-tools">
        <span><ReportIcon size={18}/>市场研究日报</span>
        <label><CalendarIcon size={15}/>
          <select aria-label="历史日报" value={report?.day || ''} onChange={e=>go('report',e.target.value)}>
            {!report && <option value="" disabled>选择现有日报</option>}
            {reports.map((r,i)=><option key={i} value={r.day}>{r.day}</option>)}
          </select><DownIcon size={14}/>
        </label>
        {canExport && <button type="button" onClick={download}><DownloadIcon size={15}/>导出 Markdown</button>}
      </div>
      {retained && <p className="rp-notice" role="status">本轮未能生成新日报，{provisional?'沿用现有存档。':'沿用已核验的存档。'}
        最近签发：{bjTime(reports[0]?.created)} 北京时间。其他行情可能已更新。</p>}
      {notice && <p className="rp-notice" role="status">{notice}</p>}
      {provisional && <p className="rp-notice" role="status">存档文件已核对，发布时间尚无服务器时间佐证。</p>}
      {issue && !metric && <Editions latest={reports.find(r=>r.day===raw.day)} pinned={pinned}
        {...{raw,issue,day,go,selection,revisions,recovered}}/>}
      {!!corrections?.length && !metric && <p className="rp-notice">
        重点消息中有 {corrections.length} 条旧分类或推演已按当期标题勘误。原稿及其凭据未改，原文见导出附录。</p>}
      {!report ? <Evidence title="这条日报存档不可用" back={evidenceHref('report','',selection)} label="查看现有日报">
        <p role="status">{validDay(day) && day+' 期'}{archiveFailure(reports,day,query,revisions,provisional)}可重新选择日期查看现存版本。</p>
      </Evidence> : metric ? <ArchiveEvidence report={report} metric={metric} back={origin}/> :
        <Contents key={pinned?'pinned:'+issue.hash:'latest:'+report.day} {...{report,selection,now,origin,issue,quotes}}/>}
    </div>
  }
}

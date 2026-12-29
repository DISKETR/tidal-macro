import {reviewArchive} from '../lib/news.js'
import {legacyReportReference,sourceCategory,sourceIsoUTC} from '../lib/sourceRecords.js'
import {bj} from '../lib/events.ts'
import {fmt} from '../lib/research.ts'
import {bjTime,validDay} from './freshness.js'
import {stamp} from './closed.js'
import {evidenceHref,hasPin,linkedMetric,linkedRelease,reportLinks,sourceUrl,validMetric} from './evidence.js'
import {rememberLink,useReturnFocus} from './evidenceView.jsx'
import {revealFocus} from './focus.js'
import {visitIdentity} from './visit.js'
import {downloadOriginalReport,hasUnadmittedReportProof,originalReportMarkdown,reportDownloadScope,retainedEditionNote} from './reportMarkdown.js'
import {signedReadingDirection} from './signedInk.js'
import {createRateNotice,createReportViewState,readPublishedReport} from './refresh.js'
import {createReportSelection,historicalChoices,issuePin,reportSourceUrl} from './reportFixedArchive.js'
import {reportCarryNotice} from './reportCarry.js'
import {createReportLab,sampleDates} from './reportLab.jsx'
import {reportReading} from './reportReading.js'
import {startReportJudgment} from './trackingReport.js'

// Keep the tab sequence in reading order when the desktop actions move above the report.
const toolbarWidth='(min-width: 1261px)'

const readingEdition='阅读版，可能含展示勘误'
const archiveIdentityNote='仅标识原始存档，不校验本导出文件。'
const number=index=>String(index+1).padStart(2,'0')
const text=value=>typeof value==='string'?value:''
const list=value=>Array.isArray(value)?value.filter(x=>x && typeof x==='object'):[]

// Older archives have narrative and links but no way to retrieve the original
// market feed. Use only their own headlines for legacy read/export corrections.
function readReports(archive) {
  return list(archive).filter(r=>validDay(r.day) && r.sections?.length===7 && Array.isArray(r.sections))
    .sort((a,b)=>b.day.localeCompare(a.day))
}

// Validate pins against the complete stored issue before read-time
// headline corrections or removal of unsupported source links.
function readIssue(r) {
  return reviewArchive({...r,theme:text(r.theme),lead:text(r.lead),
    metrics:list(r.metrics).map(m=>({...m,name:text(m.name),unit:text(m.unit),value:text(m.value),
      move:text(m.move),url:sourceUrl(m.url)})),
    sections:r.sections.map(s=>({...s,rows:list(s?.rows).map(row=>({...row,
      title:text(row.title),body:text(row.body),check:text(row.check),
      links:list(row.links).filter(link=>text(link.name) && sourceUrl(link.url))
    }))}))
  },[])
}

function chartAvailable(report) {
  const chart=report.chart
  const btc=report.metrics.find(m=>m.key==='btc')
  return validMetric(report,btc) && Array.isArray(chart) && chart.length>=2 &&
    chart.every((p,i)=>Array.isArray(p) && validDay(p[0]) && Number.isFinite(p[1]) && p[1]>0 &&
      (!i || p[0]>chart[i-1][0])) && chart.at(-1)[0]===btc.date && fmt(chart.at(-1)[1])===btc.value
}

export function createReport(api,{Evidence,ArchiveEvidence}) {
  const {React,events,replay,reportUrl,reportVersionUrl,readStore,embeddedReports,ReportChart,exportReport,
    ReportIcon,CalendarIcon,DownIcon,DownloadIcon}=api

  const ReportLab=createReportLab(React)
  const RateNotice=readStore && createRateNotice(React,readStore)
  const memory=createReportViewState(()=>readReports(embeddedReports))
  const resolveReport=createReportSelection()
  const view=()=>({...memory.view(),fromLastRead:memory.failed && !!memory.archive})
  function useReports() {
    const online=/^https?:$/.test(location.protocol)
    const [state,set]=React.useState(()=>online ? view() :
      {reports:readReports(embeddedReports),notice:'本地内嵌存档'})
    React.useEffect(()=>{
      if (!online) return
      let active=true,busy=false,controller
      async function refresh() {
        if (busy || !active) return
        busy=true
        controller=new AbortController()
        const timer=setTimeout(()=>controller.abort(),12000)
        try {
          const {archive,release,publication}=await readPublishedReport({read:readStore,url:reportUrl,versionUrl:reportVersionUrl,
            signal:controller.signal,active:()=>active,previousRelease:memory.archive?.release,
            publicationClock:memory.publicationClock})
          if (!active || controller.signal.aborted) return
          const reports=readReports(archive.reports)
          if (archive.reports.length!==reports.length) throw Object.assign(Error('Unreadable daily reports'),{inconsistent:true})
          const notice=reportVersionUrl && !release?'旧版发布未提供日报文件摘要，仅按现有日期索引读取。':
            release && !publication?.paired?'日报文件摘要已核对，本次文件发布时间尚缺成对服务器时刻佐证。':
            memory.failed?'在线存档已恢复读取。':''
          const source=release?{kind:'verified-file',hash:release.reportHash,built:release.built,paired:publication?.paired===true}:
            {kind:reportVersionUrl?'legacy':'unbound'}
          memory.accept({reports,release,source,received:new Date().toISOString()},notice,publication)
          set(view())
        } catch(error) {
          if (!active) return
          const prior=memory.archive
          const reason=error?.missingReceipt?'尚未取得可核对的日报发布凭据。':
            error?.unsupportedReportIndex?'当前日期阅读版不支持此多版目录。':
            !controller.signal.aborted && error?.unverifiedCarry?'日报沿用凭据未通过核对，':
            !controller.signal.aborted && error?.inconsistent?'在线存档校验失败，':
            prior?'在线存档刷新失败，':'在线存档读取失败，'
          const retained=prior?'保留上次读取的存档。上次读取：'+bjTime(prior.received)+' 北京时间。':'仅显示内嵌存档。'
          const message=(error?.retryAt?'在线存档刷新失败，':reason)+retained+
            (error?.clockConflict?'服务器时间记录不一致，暂不能确认替换版本。':'')
          memory.reject(error?.retryAt?{retryAt:error.retryAt,text:message}:message)
          set(view())
        } finally {clearTimeout(timer);busy=false}
      }
      refresh()
      const interval=setInterval(refresh,300000)
      globalThis.window?.addEventListener('tidal:read-report',refresh)
      return ()=>{
        active=false
        controller?.abort()
        clearInterval(interval)
        globalThis.window?.removeEventListener('tidal:read-report',refresh)
      }
    },[online])
    return state
  }

  function Quotes({report,quotes,linkProps}) {
    return <div className="rp-quotes">
      {report.metrics.map((m,i)=>{
        const linked=quotes.has(m.key)
        const Tag=linked ? 'a':'div'
        const direction=signedReadingDirection(m.move)
        return <Tag key={i} {...(linked ? linkProps(m,'quote-'+i) : {})}>
          <span>{m.name || '名称未收录'}{linked && ' ↗'}</span>
          <strong>{m.value || '未收录'}</strong>
          <div><b className={direction==='up'?'gain':direction==='down'?'loss':undefined}>{m.move}</b>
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
        const provenance=legacyReportReference(link,index,row,report)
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
        const category=sourceCategory(link.url,row.kind==='日程'?'calendar':link.name==='消息原文'?'news':'market')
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

  function Reading({report,title,reading,id,index,go,issue,quotes}) {
    const {metric,signal,counterexample}=reading
    const {day,created}=report
    const quote=quotes.has(metric) && report.metrics.find(m=>m.key===metric)
    const anchor='tracking:report:'+index
    return <div className="rp-reading">
      <p><b>观察</b>{signal}</p>
      <p><b>反例</b>{counterexample}</p>
      <footer>
        {/* Editorial comparisons are not signed in-text citations. */}
        {quote ? <span>
          导读对照 · 本期存档 {quote.date} · {quote.name} {quote.value} {quote.unit!=='%' && quote.unit}
        </span> : <span>本期缺少可核对的对应行情</span>}
        {issue && <button type="button" data-return={anchor} aria-describedby={id+'-title'}
          onClick={()=>startReportJudgment(go,{day,created,hash:issue.hash,title,metric,signal,counterexample},anchor)}>
          记录判断</button>}
      </footer>
    </div>
  }

  function Contents({report,selection,now,origin,issue,quotes,fixed,retained,downloadHint,go,children}) {
    const entry=visitIdentity()
    const [selected,setSelected]=React.useState(null)
    const section=/^ref-(\d+)-/.exec(history.state?.evidenceLink)?.[1]
    const current=selected?.entry===entry ? selected.index : Number(section || 0)
    const content=React.useRef(null)
    React.useLayoutEffect(()=>{
      const root=content.current
      if (!root) return
      const sections=[...root.children]
      const bar=root.closest('main')?.querySelector('header.top')
      let frame,focused,position
      function locate() {
        frame=null
        // Respect an explicit jump or a restored citation until the reader
        // scrolls away. A short final section may not reach the top at all.
        const offset=window.scrollY
        if (focused && root.contains(focused) && document.activeElement===focused &&
            (position===undefined || position===offset)) {
          position=offset
          const index=sections.indexOf(focused.closest('section'))
          if (index>=0) return select(index)
        }
        focused=null
        const edge=(bar?.getBoundingClientRect().bottom || 0)+64
        const bottom=offset>0 && offset+window.innerHeight>=document.documentElement.scrollHeight-2
        const index=bottom ? sections.length-1 : sections.findLastIndex(s=>s.getBoundingClientRect().top<=edge)
        select(Math.max(0,index))
      }
      function select(index) {
        setSelected(previous=>previous?.entry===entry && previous.index===index ? previous : {entry,index})
      }
      function queue() {
        if (frame==null) frame=requestAnimationFrame(locate)
      }
      function focus(event) {
        focused=event.target
        position=undefined
        queue()
      }
      root.addEventListener('focusin',focus)
      window.addEventListener('scroll',queue,{passive:true})
      window.addEventListener('resize',queue)
      const observer=window.ResizeObserver && new ResizeObserver(queue)
      observer?.observe(root.closest('.daily-report') || root)
      queue()
      return ()=>{
        root.removeEventListener('focusin',focus)
        window.removeEventListener('scroll',queue)
        window.removeEventListener('resize',queue)
        observer?.disconnect()
        if (frame!=null) cancelAnimationFrame(frame)
      }
    },[entry,report])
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
    const [wide,setWide]=React.useState(()=>globalThis.matchMedia?.(toolbarWidth).matches ?? false)
    React.useLayoutEffect(()=>{
      const media=globalThis.matchMedia?.(toolbarWidth)
      if (!media) return
      const update=()=>setWide(media.matches)
      update()
      media.addEventListener('change',update)
      return ()=>media.removeEventListener('change',update)
    },[])
    const actions=<React.Fragment key="actions">{children}</React.Fragment>
    const hero=<header key="edition" className="rp-hero" data-btc-move={signedReadingDirection(report.metrics.find(m=>m.key==='btc')?.move)}>
        <div>
          <div className="rp-time"><b>{report.mode}</b>　{bjTime(report.created)} 北京时间
            <span id="report-reading-edition">　当前为{readingEdition}</span>
            {issue && <small>　{fixed?'正在查看固定签发版。':'按日期查看目录中现有版本。'}</small>}
          </div>
          <h2>{report.theme}</h2>
          <p><b>推断</b>　{report.lead}</p>
        </div>
        {chartAvailable(report) && <ReportChart r={report}/>}
        <div className="rp-asof">行情批次 {bjTime(report.asOf)}　消息截至 {bjTime(report.newsAsOf)}　{report.note}
          {issue && <div className="rp-edition">
            <a className="textlink" href={origin} aria-describedby="report-link-scope">本期链接 · {report.day} ↗</a>
            <details>
              <summary>签发与下载说明</summary>
              <p className="rp-hint" id="report-link-scope">
            签发时间（UTC）：{sourceIsoUTC(issue.issued)}。链接只指向这一版；旧版若不在现有目录，不能用新版替代。
            {retained?'目前仅列出已核实的保留版，不代表完整历史。':'日期索引每天仅保留当前一版，普通固定链接更新后可能失效。'}
            {downloadHint}
              </p>
            </details>
          </div>}
          {!issue && <p className="rp-hint">{downloadHint}</p>}
        </div>
      </header>
    return <>
      {wide ? [actions,hero] : [hero,actions]}
      <div className="rp-layout">
        <nav aria-label="日报目录">{report.sections.map((s,i)=>
          <button key={i} aria-current={current===i?'location':undefined} onClick={()=>jump(i)}>
            <span>{number(i)}</span>{s.title}</button>)}</nav>
        <div className="rp-content" ref={content}>{report.sections.map((section,i)=>
          <section id={'rp-block-'+i} key={i}>
            <h3 tabIndex={-1}><span>{number(i)}</span>{section.title}</h3>
            <div className="rp-hint">{section.hint}</div>
            {i===0 && <>
              <p className="rp-guide">点选行情核对本期存档。外部来源页可能已更新，未存档的读数无法回溯。
                分析和情景是待验证的假设，行情同向不代表因果。</p>
              {report.metrics.length ? <Quotes {...{report,quotes,linkProps}}/> :
                <p>本期未保存逐项行情。</p>}
            </>}
            {section.title==='重点消息' && section.rows.some(row=>row.kind==='报道') &&
              <p className="rp-guide">阅读辅助 · 补充译题、观察和反例由编辑与规则提供，不写入签发稿。行情取自本期存档，可能早于消息，不能证明因果。</p>}
            {section.rows.map((row,j)=>{
              const reading=section.title==='重点消息' && reportReading(row)
              const title=reading?.translation || row.title
              const id='ref-'+i+'-'+j
              return <article key={j} className="rp-entry">
                <h4 id={id+'-title'}><span data-kind={row.kind}>{row.kind}</span>{title}</h4>
                {reading?.translation && <p className="rp-original">补充译题 · 英文原题　<span lang="en">{row.title}</span></p>}
                {reading?.untranslated && <p className="rp-original">暂无完整译题{reading.guide && ' · 读题提示　'+reading.guide}</p>}
                <p>{row.body}</p>
                {row.check && <p className="rp-check">{row.check}</p>}
                <References {...{report,row,linkProps,origin,selection,now,id}} index={i}/>
                {reading && <Reading {...{report,title,reading,id,go,issue,quotes}} index={j}/>}
              </article>
            })}
          </section>)}</div>
      </div>
    </>
  }

  return function Report({selection,query,focus:day,go,now}) {
    const {loading,reports,notice,source,fromLastRead,release,carryRetained}=useReports()
    const marked=React.useMemo(()=>sampleDates(reports),[reports])
    const fixed=hasPin(query)
    const selected=React.useMemo(()=>resolveReport(reports,day,query,loading),[reports,day,query,loading])
    const retained=selected.retained
    const raw=selected.report
    const report=React.useMemo(()=>raw && readIssue(raw),[raw])
    const {issue,quotes}=React.useMemo(()=>reportLinks(raw),[raw])
    const metric=selected.metric && report.metrics.find(m=>m.key===selected.metric.key)
    const origin=report && evidenceHref('report',report.day,selection,issue)
    useReturnFocus(React,!metric && origin)
    if (loading) return <p role="status">正在读取日报存档…</p>
    const shownDay=report?.day || day
    const hasCurrentDay=reports.some(r=>r.day===shownDay)
    const choices=!metric?historicalChoices(shownDay):[]
    const currentDayHref=!metric && fixed && hasCurrentDay && evidenceHref('report',shownDay,selection)
    const canExport=report && !metric && [report.created,report.asOf,report.newsAsOf].every(t=>Number.isFinite(stamp(t)))
    const unadmitted=hasUnadmittedReportProof(raw)
    const canDownloadOriginal=canExport && issue && sourceIsoUTC(issue.issued) && !unadmitted
    const coverage={source:source || {kind:'embedded'},retained,fromLastRead}
    // A fixed edition recovered from the separately verified static originals
    // did not come from the current file, even when it has the same issue day.
    const carry=retained?undefined:reportCarryNotice(release?.reportCarry,raw,{retained:carryRetained})
    const downloadScope=reportDownloadScope(coverage)
    const downloadHint=canDownloadOriginal?downloadScope.hint:!canExport?'关键时间缺失，暂不能导出。':
      unadmitted?'本期含未核实附加凭据，仅提供阅读版。':'签发标识无法核对，仅提供阅读版。'
    const download=()=>exportReport({...report,
      note:(report.note || '')+' '+readingEdition+'。行情数字取自本期存档。来源页可能已更新，外链不保证重现当时读数。'+
        (issue?' 原始存档标识：'+issue.hash+'。'+archiveIdentityNote:'')+' '+downloadScope.note+
        (carry?' '+[carry.title+'。',carry.explanation,carry.edition,carry.proof].join(' '):'')})
    return <div className="daily-report" onFocus={e=>{
      if (!e.target.closest('.evidence')) revealFocus(e.target,e.target.closest('.rp-layout nav'))
    }}>
      <div className="rp-tools">
        <span><ReportIcon size={18}/>市场研究日报</span>
        <label className="lab-date"><CalendarIcon size={15}/>
          <select aria-label="历史日报" value={report && hasCurrentDay?report.day:''} onChange={e=>go('report',e.target.value)}>
            {(!report || !hasCurrentDay) && <option value="" disabled>
              {retained?retained.day+'（保留版）':'选择现有日报'}</option>}
            {reports.map((r,i)=><option key={i} value={r.day}>{r.day}{marked.has(r.day)?' · AI 样例':''}</option>)}
          </select><DownIcon size={14}/>
        </label>
      </div>
      {notice && <p className="rp-notice" role="status" data-warning={fromLastRead || !source?.paired}>{typeof notice==='string'?notice:<RateNotice {...{notice}}/>}</p>}
      {carry && <aside className="rp-notice" role="status" data-report-carry={carryRetained?'retained':'verified'}>
        <strong>{carry.title}</strong><p>{carry.explanation}</p><p>{carry.edition}</p><p>{carry.proof}</p>
      </aside>}
      {retained && <p className="rp-notice" data-report-retained={retained.hash}>{retainedEditionNote}{' '}
        <a className="textlink" href={reportSourceUrl(retained)} target="_blank" rel="noreferrer">原发布记录 ↗</a></p>}
      {(choices.length>0 || currentDayHref) && <div className="rp-notice" aria-label="同日版本">
        {choices.length>0 && <>本日已核实保留版（不代表全天）：
          {choices.map(entry=><React.Fragment key={entry.hash}>{' '}
            <a className="textlink" href={evidenceHref('report',entry.day,selection,issuePin(entry))}
              aria-current={fixed && issue?.hash===entry.hash?'true':undefined}>
              <time dateTime={entry.issued}>{bjTime(entry.issued)} 北京时间</time></a>
          </React.Fragment>)}</>}
        {currentDayHref && <>{' '}<a className="textlink" href={currentDayHref}>查看该日日报当前版 ↗</a></>}
      </div>}
      {!report ? <Evidence title="这条日报存档不可用" back={evidenceHref('report','',selection)} label="查看现有日报">
        <p role="status">{validDay(day) && day+' 期'}未找到匹配的存档内容。{fixed
          ?'当前日期索引及已核实保留版中均没有与此链接完全匹配的原稿。不能据此判断原版已删除或过期，也不会以其他版本替代。'
          :'当前没有可读取的这期日报。'}可重新选择日期查看现存版本。</p>
      </Evidence> : metric ? <ArchiveEvidence report={report} metric={metric} back={origin}/> :
        <Contents key={report.day} {...{report,selection,now,origin,issue,quotes,fixed,retained,downloadHint,go}}>
          {issue && !canDownloadOriginal && <p className="rp-notice" data-warning="true">{downloadHint}</p>}
          {canExport && <div className="rp-tools rp-downloads" role="group" aria-label="下载日报">
            <button type="button" aria-describedby="report-reading-edition" onClick={download}><DownloadIcon size={15}/>导出 Markdown</button>
            {canDownloadOriginal && <button type="button" aria-describedby="report-link-scope"
              onClick={()=>downloadOriginalReport(originalReportMarkdown(raw,issue,origin,{...coverage,carry}))}><DownloadIcon size={15}/>{downloadScope.label}</button>}
          </div>}
          <ReportLab key={issue?.hash || raw.day} raw={raw} hasSamples={marked.size>0}/>
        </Contents>}
    </div>
  }
}

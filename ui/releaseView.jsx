import {bj} from '../lib/events.ts'
import {signed} from '../lib/research.ts'
import {calendarSource,scheduleDetail} from './eventContext.js'
import {sourceUrl} from './evidence.js'
import {revealFocus} from './focus.js'
import {historicalReleases,releaseCalendar,releaseIdentity,releaseStudy} from './releaseStudy.js'
import {signedReadingClass} from './signedInk.js'
import {releaseSeed,startTracking} from './trackingSource.js'
import {backToCalendarRow,visitIdentity} from './visit.js'

// One BEA announcement can cover several measures, several vintages and
// several surveys. Preserve the date and the source for each distinct value.
function citations(measures) {
  const records=new Map()
  for (const row of measures) {
    for (const key of ['prior','forecast','actual','revised','later']) {
      const item=row[key]
      if (!item || !sourceUrl(item.url)) continue
      if (!records.has(item.url)) records.set(item.url,{...item,kinds:new Set(),labels:new Set()})
      const citation=records.get(item.url)
      citation.kinds.add({prior:'前值',forecast:'预期',actual:'实际',revised:'修订',later:'后续版本'}[key])
      citation.labels.add(row.label)
    }
  }
  return [...records.values()]
}

function movement(value,unit) {
  return Number.isFinite(value) ? signed(value,2,unit==='bp'?' bp':'%') : '缺测'
}

export function createReleaseView({React,events,ReleaseNews}) {
  // Keep free text and disclosure state out of the URL, history and storage.
  // Only Back/Forward to the same attempt in this document can recover them.
  const attempts=new Map()

  function Jump({go,page,id,anchor,children,...attrs}) {
    return <button className="textlink" data-return={anchor} {...attrs}
      onClick={()=>go(page,id,undefined,anchor)}>{children} ↗</button>
  }

  function LeadReading({study}) {
    const main=study.topic==='pce'?'coreMom':'realGdp'
    const reading=study.measures.find(item=>item.key===main)
    if (!reading) return null
    const {label,actual,forecast,surprise}=reading
    const published=study.phase==='published'
    return <div className="releaseLead" data-release-lead={main}>
      <b>{label}</b>
      {published && <span>实际 <strong>{actual?.value || '未收录'}</strong></span>}
      <span>预期 <strong>{forecast?.value || '未收录'}</strong></span>
      {published && <span>预期差 <strong>{surprise || '不适用'}</strong></span>}
      {!published && forecast && <small>{forecast.date} · {forecast.source}</small>}
    </div>
  }

  function Measurements({study}) {
    const {measures,phase,topic}=study
    const blind=phase==='blind', pending=phase==='pending'
    const sources=citations(measures)
    return <section className="panel releaseReadings">
      <h2>发布数据与修订</h2>
      <p className="desc">预期差按同口径实际值减公布前共识计算。{topic==='pce'
        ?'前值取上月首发。实际消费支出按公告保留一位小数，显示为零也可能含小幅变化。'
        :'同季再估与上一版比较，初值与前季比较。'}</p>
      {measures.some(row=>row.forecast) && <small>周报只标发布日期，未提供精确采样时刻。预期采用当时的共识栏。</small>}
      {study.note && <p className="desc" data-release-context="">{study.note}
        {topic==='pce' && <a className="textlink" href="https://economics.td.com/domains/economics.td.com/documents/reports/bottom-line/USBottomLine_20261218.pdf#page=4"
          target="_blank" rel="noreferrer">核对 TD 12 月 18 日共识栏 ↗</a>}</p>}
      <div className="releaseMeasures">
        {measures.map(row=><article key={row.key} data-release-measure={row.key}>
          <h3>{row.label}</h3>
          <dl>
            <div><dt>前值{row.prior?.period && ' · '+row.prior.period}</dt><dd>{row.prior?.value || '未收录'}</dd></div>
            <div><dt>预期{row.forecast?.date && ' · '+row.forecast.date}</dt><dd>{row.forecast?.value || '未收录'}</dd></div>
            {!blind && <>
              <div><dt>实际</dt><dd>{pending ? '未公布' : row.actual?.value || '未收录'}</dd></div>
              <div><dt>预期差</dt><dd>{!row.forecast ? '不适用' : pending ? '未公布' : row.surprise || '无法计算'}</dd></div>
            </>}
          </dl>
          {!blind && <small>{topic==='pce'?'本次回列上月值':'本次修订'}　{pending?'未公布':row.revised
            ? row.revised.value+(row.revision?'（修订 '+row.revision+'）':'')
            : topic==='gdp' && study.version==='初值' ? '初值不适用' : '未收录'}</small>}
          {!blind && !pending && <small data-release-later="">本期后续版本　{row.later
            ? row.later.value+'（'+row.later.date+'）':'未收录'}</small>}
        </article>)}
      </div>
      <div className="releaseSources">
        {sources.map(item=><a key={item.url} className="textlink" href={item.url} target="_blank" rel="noreferrer">
          {[...item.kinds].join('、')}{item.labels.size<measures.length && '（'+[...item.labels].join('、')+'）'}
          {' · '}{item.date} · {item.source} ↗</a>)}
        {!sources.length && <small>暂无可核实的读数来源。</small>}
      </div>
    </section>
  }

  function Reactions({review,missing}) {
    if (!review?.from || !review.through) return <section className="panel">
      <h2>{missing?'计划日对照':'市场反应'}</h2><p role="status">缺少可核实的日线窗口。{review?.note}</p>
    </section>
    const {from,date,through,rows,note}=review
    const label=missing?'计划日':'发布日'
    return <section className="panel releaseMarket">
      <h2>{missing?'计划日对照 · 正式读数未收录':'市场反应 · 日线对照'}</h2>
      <p>以 {from} 为共同基准，分别看{label} {date} 和下一交易日 {through} 的累计变化。</p>
      <p className="desc">{note}</p>
      <table>
        <thead><tr><th scope="col">市场</th><th scope="col">{label}</th><th scope="col">次日累计</th><th scope="col">是否持续</th></tr></thead>
        {rows.map(row=>{
          const move=movement(row.move,row.unit), follow=movement(row.follow,row.unit)
          const url=sourceUrl(row.url)
          const gap=Number.isFinite(row.move) && Number.isFinite(row.follow) ? null : row.status
          return <tbody key={row.key} data-release-market={row.key}>
            <tr>
              <th scope="row">{url ? <a className="textlink" href={url} target="_blank" rel="noreferrer"
                aria-label={row.label+' · '+row.source+' ↗'}>{row.label}</a> : row.label}</th>
              <td className={signedReadingClass(move)}>{move}</td>
              <td className={signedReadingClass(follow)}>{follow}</td>
              <td>{row.persistence || '待核实'}</td>
            </tr>
            {gap && <tr><td colSpan={4} className="releaseGap">{gap}</td></tr>}
          </tbody>
        })}
      </table>
    </section>
  }

  function Study({event,calendar,session,...props}) {
    const {mode,now,go,m,loading,batchState}=props
    const replay=mode==='replay'
    const [attempt,setAttempt]=React.useState(()=>attempts.get(session) || {note:'',opened:false})
    const study=releaseStudy(event,{now,calendar,market:m,revealed:!replay || attempt.opened})
    const heading=React.useRef(null)
    React.useLayoutEffect(()=>{
      // Native traversal and the router own focus when coming back to a link.
      if (heading.current && !history.state?.tidalSpot && document.activeElement===document.body &&
          !document.querySelector('dialog[open]')) heading.current.focus({preventScroll:true})
    },[])
    if (!study) return <Missing {...{loading,go}}/>
    const {id,phase,topic,peers}=study
    const pending=phase==='pending', blind=phase==='blind'
    const visible=!pending && !blind
    const schedule=calendarSource(pending ? {...event,url:'https://www.bea.gov/news/schedule'} : event,now)
    const fromRow=history.state?.tidalFrom?.calendar
    const previous=historicalReleases.filter(e=>e.topic===topic &&
      Date.parse(e.iso)<Date.parse(event.iso) && Date.parse(e.iso)<=now)
      .sort((a,b)=>Date.parse(b.iso)-Date.parse(a.iso))[0]
    function change(patch) {
      const next={...attempt,...patch}
      attempts.set(session,next)
      if (attempts.size>32) attempts.delete(attempts.keys().next().value)
      setAttempt(next)
    }
    return <div className="releaseStudy" data-release-mode={mode} data-release-id={id} data-release-phase={phase}
      onFocus={e=>revealFocus(e.target)}>
      <section className="panel releaseSummary">
        <div className="releaseTop">
          <strong role="status">{replay?'盲复盘':'本次传导'} · {study.status}</strong>
          <button className="textlink" data-release-calendar="" data-return={'release-calendar:'+id}
            onClick={()=>backToCalendarRow() || go('calendar',id,undefined,'release-calendar:'+id)}>
            {fromRow?'返回日历':'查看日历'} ↗</button>
          {mode==='graph' && <button type="button" className="textlink" data-tracking-source="release"
            data-return="tracking:release" onClick={()=>startTracking(go,releaseSeed(event,batchState))}>记录判断</button>}
        </div>
        <h2 data-page-title="" tabIndex={-1} ref={heading}>{study.title}</h2>
        <div className="releaseMeta">
          <time dateTime={study.iso}>{bj(study.iso)} 北京时间</time>
          <span>{study.source} · 统计期 {study.period} · {study.version}</span>
        </div>
        <LeadReading study={study}/>
        {batchState==='local' && <small>本地快照，尚未确认最新排期和读数。</small>}
        <dl className="releaseLogic">
          <div data-study-focus=""><dt>关注点</dt><dd>{study.focus}</dd></div>
          <div data-study-evidence=""><dt>依据</dt><dd>{study.evidence}</dd></div>
          <div data-study-counter=""><dt>反证</dt><dd>{study.counter}</dd></div>
        </dl>
        {peers.length>0 && <div className="releasePeers">
          <p>同刻发布，共用观察窗口，无法拆分各项对市场的影响。</p>
          {peers.map(peer=><Jump key={peer.id} {...{go}} page={mode} id={'release:'+peer.id}
            anchor={'release-peer:'+peer.id} data-release-peer={peer.id}>{peer.title}</Jump>)}
        </div>}
        {study.concurrent.length>0 && <div className="releaseSources" data-release-concurrent="">
          <small>同刻还有以下公告，日线无法归因到单项。</small>
          {study.concurrent.map(({title,url})=><a key={url} className="textlink" href={url} target="_blank" rel="noreferrer">{title} ↗</a>)}
        </div>}
        {pending && <p className="desc">尚未到计划发布时间，暂无本次市场反应。公布后再核对各市场日线。</p>}
        <div className="releaseLinks">
          {schedule && schedule.href.startsWith('https://www.bea.gov/news/schedule') &&
            <a className="textlink" href={schedule.href} target="_blank" rel="noreferrer">{schedule.label} ↗</a>}
          {!replay && !pending && <Jump {...{go}} page="replay" id={'release:'+id} anchor={'release-review:'+id}
            data-release-replay="">本次盲复盘</Jump>}
          {replay && <Jump {...{go}} page="graph" id={'release:'+id} anchor={'release-open:'+id}
            data-release-open="">{blind?'查看本次发布与反应（将揭晓）':'查看本次传导'}</Jump>}
          {previous && <Jump {...{go}} page="replay" id={'release:'+previous.id}
            anchor={'release-previous:'+previous.id} data-release-previous={previous.id}>
            {topic.toUpperCase()} 历史盲复盘 · {bj(previous.iso).slice(0,10)}</Jump>}
        </div>
        {replay && !pending && <div className="releaseAttempt">
          <label>我的判断
            <textarea data-release-note="" value={attempt.note} readOnly={visible} rows={2} maxLength={1000}
              placeholder={visible?'揭晓前未填写':'记录预期与理由，哪些现象会推翻判断？'}
              onChange={e=>change({note:e.target.value})}/>
          </label>
          <small>仅本页签本次访问，刷新后清除。{visible?'对照公布值、日线和反证复核。':'可跳过，查看不计分。'}</small>
          <button className="primary" data-release-reveal="" aria-expanded={visible}
            onClick={()=>change({opened:!visible})}>{visible?'隐藏结果，重新判断':'揭晓数据与市场反应'}</button>
        </div>}
        {visible && <ReleaseNews {...props} {...{event,study,calendar}}/>}
      </section>
      {visible && <Reactions review={study.review} missing={phase==='missing'}/>}
      <Measurements study={study}/>
      <section className="panel releaseScenarios">
        <h2>通用情景</h2>
        <p className="desc">以下假设含当前市场读数，仅供对照。</p>
        <div className="releaseLinks">
          {scheduleDetail(event).related.map(([scene,label])=><Jump key={scene} {...{go}} page="graph"
            id={scene} anchor={'release-scene:'+scene} data-release-scene={scene}>{label}</Jump>)}
        </div>
      </section>
    </div>
  }

  function Missing({loading,go}) {
    return <section className="panel" data-unavailable-release="">
      <h2 data-page-title="" tabIndex={-1}>{loading?'正在读取日历…':'未找到可核实的发布'}</h2>
      {!loading && <p>请核对事件编号、统计期与发布时点。</p>}
      <button className="textlink" onClick={()=>go('calendar')}>查看日历 ↗</button>
    </section>
  }

  return function ReleaseView(props) {
    const calendar=[...events,...releaseCalendar(props.calendar)]
    const event=calendar.find(row=>row.id===props.focus.slice(8))
    const identity=releaseIdentity(event)
    if (!identity) return <Missing {...props}/>
    const session=JSON.stringify([visitIdentity(),props.mode,identity.id,identity.iso,identity.period,identity.version])
    return <Study {...props} key={session} {...{event,calendar,session}}/>
  }
}

import {bj} from '../lib/events.ts'
import {isCpiCase,priorFacts,releaseFacts} from './cpi.js'
import {calendarSource,cpiLabel,scheduleDetail,scheduleOrder} from './eventContext.js'
import {sourceUrl} from './evidence.js'
import {rememberLink} from './evidenceView.jsx'
import {revealFocus} from './focus.js'
import {calendarValues,readRoute} from './state.js'
import {createPractice} from './practice.jsx'
import {reviewedBls} from './calendarSearch.js'
import {releaseIdentity} from './releaseStudy.js'
import {calendarRowAnchor,mayRestore,restoringCalendarRow,saveVisit,useEntryField,visitIdentity,watchRestore} from './visit.js'

// Coverage describes the whole calendar, independently of the active tab and score filter.
export function calendarCoverage(input) {
  return calendarStatus(input).detail
}

function calendarStatus({calendarData,calendar,events,now,batchState,loading}) {
  if (loading || batchState==='pending') return {summary:'正在读取日历…',detail:'正在读取日历…'}
  const scheduled=calendarData?.items ?? calendar ?? []
  function sources(rows,future=false) {
    return new Set(rows.filter(e=>future ? Date.parse(e.iso)>now : Number.isFinite(Date.parse(e.iso)))
      .map(e=>typeof e.source==='string' && e.source.trim()).filter(Boolean))
  }
  const automatic=scheduled.filter(row=>!reviewedBls(row))
  const reviewed=scheduled.find(row=>reviewedBls(row) && Date.parse(row.iso)>now)
  const covered=sources(automatic), upcoming=sources(automatic,true), manual=sources(events,true)
  const stale=Object.entries(calendarData?.sources ?? {}).filter(([,value])=>value?.ok===false).map(([name])=>name)
  const parts=batchState==='local' ? ['本地日历快照，未确认最新排期'] : []
  const alerts=batchState==='local'?['本地快照，排期待确认']:[]
  if (upcoming.size) parts.push('自动日历未来排期涵盖 '+[...upcoming].join('、'))
  else parts.push('暂无自动收录的未来排期')
  const historical=[...covered].filter(name=>!upcoming.has(name))
  if (!upcoming.size) alerts.push('无自动未来排期')
  else if (historical.length) alerts.push(historical.join('、')+' 仅历史')
  if (stale.length) alerts.push(stale.join('、')+' 未更新')
  if (reviewed) alerts.push(reviewedBls(reviewed))
  if (historical.length) parts.push(historical.join('、')+' 的自动日程仅有历史记录')
  if (stale.length) parts.push(stale.join('、')+' 在该快照中未更新')
  if (reviewed) parts.push(reviewedBls(reviewed)+'，本批自动排期未更新')
  if (reviewed || upcoming.has('BLS')) {
    const bls=scheduled.filter(row=>row.source==='BLS' && Date.parse(row.iso)>now)
    const topics={jobs:'非农',cpi:'CPI',ppi:'PPI',jolts:'JOLTS'}
    const missing=Object.keys(topics).filter(key=>!bls.some(row=>row.topic===key))
    if (missing.length) alerts.push('BLS 未收录 '+missing.map(k=>topics[k]).join('、'))
    const last=bls.map(row=>bj(row.iso).slice(0,10)).sort().at(-1)
    parts.push('BLS 已收录的最晚日期为 '+last+(missing.length?'，未来未收录 '+missing.map(k=>topics[k]).join('、'):''))
  } else {
    alerts.push(manual.has('BLS')?'BLS 仅手工精选':'未收录 BLS 未来排期')
    if (manual.has('BLS')) parts.push('BLS 未来排期仅收录手工精选事件，可能不完整')
    else parts.push('当前未收录 BLS 未来排期')
  }
  const otherManual=[...manual].filter(name=>name!=='BLS' || upcoming.has('BLS'))
  if (otherManual.length) parts.push('另有手工收录的未来事件（'+otherManual.join('、')+'）')
  return {warning:alerts.length>0,summary:alerts.length?alerts.join(' · '):'排期空档仍可能有公告',
    detail:parts.join('。')+'。排期空档仅表示未收录，仍可能有公告。'}
}

export function createCalendar(api) {
  const {React,events,replay,Countdown,CalendarIcon,calendarRows=rows=>rows}=api
  const Practice=createPractice(api)
  function ReleaseActions({event,go,future,official}) {
    const action=(page,label)=>{
      const key=calendarRowAnchor(event.id,page)
      return <button className="textlink" data-return={key}
        data-release-open={page==='graph'?'':undefined} data-release-replay={page==='replay'?'':undefined}
        aria-label={event.title+' · '+label}
        onClick={()=>go(page,'release:'+event.id,undefined,key)}>{label} ↗</button>
    }
    return <div className="wrap releaseActions">
      {action('graph',future?'本次传导与依据':'查看本次发布与反应')}
      {!future && action('replay','盲复盘')}
      {future && <small>实际　未公布</small>}
      {future && official && official.href.startsWith('https://www.bea.gov/news/schedule') &&
        <a className="textlink" href={official.href} target="_blank" rel="noreferrer">{official.label} ↗</a>}
    </div>
  }
  function ScheduleDetail({event,go,future}) {
    const {scope,related,release}=scheduleDetail(event)
    return <section className="scheduleDetail" aria-label={event.title+' · 日程详情'}>
      <h3>{event.title}</h3>
      <small>{bj(event.iso)} 北京时间 · {event.source} {future?'计划发布，尚未公布':'计划时间已过，结果以原文为准'}</small>
      <p>{scope}</p>
      {!future && release && <a className="textlink" href={release} target="_blank" rel="noreferrer">
        {event.source} 公告正文 ↗</a>}
      {related.length>0 && <div className="wrap">
        <small>相关情景 · 仅供对照，并非本次结果</small>
        {related.map(([topic,label])=><button key={topic} className="textlink"
          onClick={()=>go('graph',topic)}>{label} ↗</button>)}
      </div>}
    </section>
  }

  function Calendar({now,go,calendar,calendarData,batchState,loading,compact,focus=''}) {
    const reading=loading || batchState==='pending'
    const coverage=!compact && calendarStatus({calendarData,calendar,events,now,batchState,loading})
    const items=[...events,...calendarRows(calendar)].filter(e=>Number.isFinite(Date.parse(e.iso)))
    const target=!compact && focus && items.find(e=>e.id===focus)
    const entry=visitIdentity(), hash=location.hash
    const [stored,save]=useEntryField(React,'calendarView',null)
    const view=!compact && stored?.focus===focus ? stored : {focus}
    const {minScore=0,disclosed='',closed=false}=view
    const targetFuture=target ? Date.parse(target.iso)>now : true
    const future=view.future ?? targetFuture
    const rows=items.filter(event=>event.score>=minScore && (Date.parse(event.iso)>now)===future)
      .sort((a,b)=>scheduleOrder(a,b,future))
    const filtered=target && !rows.includes(target)
    const current=React.useRef(null)
    const pending=React.useRef(null)
    const update=patch=>save({...view,...patch})
    function clearLocate() {
      pending.current?.guard.stop()
      pending.current=null
    }
    function requestLocate(explicit=false) {
      clearLocate()
      const guard=watchRestore(document,{routeHeading:!explicit,formInput:true})
      if (explicit) guard.target=document.activeElement
      pending.current={entry,hash,focus,guard}
    }
    React.useLayoutEffect(()=>{
      if (!compact && focus && !restoringCalendarRow()) requestLocate()
      return clearLocate
    },[entry,focus,compact])
    // The feed may arrive after this history entry, including an equal URL.
    // A reader's next action wins; a refresh does not create a new request.
    React.useLayoutEffect(()=>{
      const request=pending.current
      if (!request) return
      const {guard}=request
      if (request.entry!==entry || entry!==visitIdentity() || request.hash!==hash ||
          hash!==location.hash || request.focus!==focus || guard.interacted) {clearLocate();return}
      const heading=current.current
      if (!heading) return
      if (mayRestore(guard,heading)) {
        guard.target=heading
        heading.focus({preventScroll:true})
        if (document.activeElement===heading && !guard.interacted)
          heading.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
      }
      clearLocate()
    },[entry,hash,focus,!!target,filtered])
    return <>
      <section className="panel agenda" data-calendar-full={compact?undefined:""} onFocus={e=>revealFocus(e.target)}>
        <div className="head row">
          <h2><CalendarIcon/>{compact ? '重要日历' : '事件时间表'}</h2>
          {compact ? <button className="textlink" onClick={()=>go('calendar')}>全部 ↗</button>
            : <div className="seg">
              <button onClick={()=>update({disclosed:'',future:true})} aria-pressed={future}>即将公布</button>
              <button onClick={()=>update({future:false})} aria-pressed={!future}>历史回放</button>
            </div>}
        </div>
        {!compact && <div className="agendaTools">
          <small>北京时间</small>
          <select aria-label="重要程度" value={minScore} onChange={event=>update({minScore:+event.target.value})}>
            {[0,3,4,5].map(score=><option key={score} value={score}>{score ? score+' 星及以上' : '全部等级'}</option>)}
          </select>
          <details data-calendar-practice="">
            <summary>预期差练习</summary>
            <Practice go={go}/>
          </details>
        </div>}
        {coverage && <details className="calendarScope">
          <summary><span role="status" data-warning={coverage.warning}>{coverage.summary}</span> <b>排期与口径</b></summary>
          <div className="coverage-note" data-calendar-coverage="" role="status">
            {coverage.detail}
            <a className="textlink" href="https://www.bls.gov/schedule/" target="_blank" rel="noreferrer">核对 BLS 官方日程 ↗</a>
            <p>未公布指尚未到计划时间，未收录指缺少记录。没有可比预期时，预期差不适用。BEA 日程按美东发布年份归类，不是统计年份。</p>
          </div>
        </details>}
        {!compact && !reading && focus && !target && <p role="status">当前日历未收录指定事件，请核对日程或稍后同步。</p>}
        {filtered && <p role="status">当前筛选隐藏了「{target.title}」。
          <button className="textlink" onClick={()=>{
            requestLocate(true)
            update({future:targetFuture,minScore:0,closed:false})
          }}>恢复并定位</button></p>}
        {rows.slice(0,compact ? 3 : rows.length).map((event,index)=>{
          const date=bj(event.iso)
          const year=date.slice(0,4)
          const yearBreak=index===0 || bj(rows[index-1].iso).slice(0,4)!==year
          const hasReplay=Object.hasOwn(replay,event.id) && replay[event.id].iso===event.iso && !future
          const selected=target===event
          const expanded=selected && !hasReplay && !closed
          function open(trigger,slot) {
            if (entry!==visitIdentity()) return
            const anchor=compact ? undefined : calendarRowAnchor(event.id,slot)
            if (hasReplay) return go('replay',event.id,undefined,anchor)
            if (selected) return update({closed:!closed})
            if (compact) rememberLink(trigger,undefined,{preserveScroll:true})
            go('calendar',event.id,undefined,anchor)
            // Carry the list filter only after this event's new entry exists;
            // never overwrite the old or an interrupted destination visit.
            if (!compact) {
              const arrived=visitIdentity(), [page,id]=readRoute(location.hash)
              if (arrived && arrived!==entry && page==='calendar' && id===event.id)
                saveVisit({calendarView:{focus:event.id,minScore}})
            }
          }
          const official=calendarSource(future && releaseIdentity(event)
            ? {...event,url:'https://www.bea.gov/news/schedule'} : event,now,hasReplay)
          const {forecast,result,delta}=calendarValues(event,now)
          const cpi=isCpiCase(event)
          const visible=!cpi || (!future && disclosed===event.id)
          const prior=cpi && priorFacts(event,now)
          const release=cpi && visible && releaseFacts(event,now)
          return <React.Fragment key={event.id}>
            {!compact && yearBreak && <h3 className="year">{year} 年</h3>}
            <article aria-current={selected?'true':undefined} data-event={event.id}>
              <div className="row">
                <time className="agendaDate" dateTime={event.iso}>{date.slice(0,10)}<small>{date.slice(11)}</small></time>
                <button className="wide" ref={selected ? current : null}
                  id={compact?'important-'+event.id:undefined} data-evidence={compact?'':undefined}
                  data-return={compact ? undefined : calendarRowAnchor(event.id,'wide')}
                  aria-expanded={!compact && !hasReplay ? expanded : undefined} onClick={e=>open(e,'wide')}>
                  <b>{event.title}</b>
                  <small className="stars">{'★'.repeat(event.score)}<span>{reviewedBls(event) || event.source}</span></small>
                </button>
                <button className="num" onClick={e=>open(e,'num')}
                  data-return={compact ? undefined : calendarRowAnchor(event.id,'num')}
                  id={compact?'timing-'+event.id:undefined} data-evidence={compact?'':undefined}
                  aria-label={future ? event.title+' · '+(expanded?'收起日程详情':'查看日程详情') : undefined}
                  aria-expanded={!compact && !hasReplay ? expanded : undefined}>
                  {future ? <><span role="timer" aria-live="off"><Countdown iso={event.iso} initial={now}/></span>
                    <small>{expanded?'收起':'详情'}{compact?' ↗':''}</small></>
                    : hasReplay ? '行情复盘 ↗' : expanded?'收起详情':'查看详情'}
                </button>
              </div>
              {!compact && <>
                <p>{cpi ? cpiLabel(event) : event.before}</p>
                {releaseIdentity(event) ? <ReleaseActions {...{event,go,future,official}}/> : <div className="wrap">
                  <small className="agendaEstimate">预期　{cpi ? prior.forecast || '未核实' : forecast}</small>
                  {cpi && !future && <button className="textlink" aria-expanded={visible}
                    onClick={()=>update({disclosed:visible?'':event.id})}>{visible?'隐藏公布值':'揭晓公布值'}</button>}
                  {visible && <>
                    <small className="agendaResult">实际　{future ? '未公布' : cpi ? release?.result || '未核实' : result}</small>
                    <small className="agendaDelta">预期差　{future ? (forecast==='未收录' || !forecast ? '不适用' : '未公布') : !cpi || Number.isFinite(release?.surprise) ? delta : '未核实'}</small>
                  </>}
                  {cpi && future && <small className="agendaResult">实际　未公布</small>}
                  <div className="wrap agendaLinks">
                    {visible && (!cpi || release) && (official ?
                      <a className="textlink" href={official.href} target="_blank" rel="noreferrer">
                        {official.label} ↗</a> : <small>来源链接待核实</small>)}
                    {sourceUrl(event.forecastUrl) && (!cpi || prior.forecast) && <a className="textlink" href={event.forecastUrl} target="_blank" rel="noreferrer">预期来源 ↗</a>}
                    {hasReplay && cpi && <button className="textlink"
                      onClick={()=>go('graph','cpi:'+event.id)}>传导图 ↗</button>}
                  </div>
                </div>}
                {expanded && <ScheduleDetail {...{event,go,future}}/>}
              </>}
            </article>
          </React.Fragment>
        })}
        {!rows.length && !reading && <p>{minScore ? '当前重要程度筛选下暂无匹配事件。' : future ? '当前日历未收录未来事件。' : '当前日历未收录历史事件。'}</p>}
      </section>
    </>
  }
  return props=><>
    <Calendar key={props.focus} {...props}/>
  </>
}

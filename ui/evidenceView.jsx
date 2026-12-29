import {change,fmt,last,signed} from '../lib/research.ts'
import {bjTime,freshness,validDay} from './freshness.js'
import {expiredCollection} from './homeReading.js'
import {stamp} from './closed.js'
import {snapshotHistory} from './snapshotHistory.js'
import {createSnapshotHistory} from './snapshotHistory.jsx'
import {homeKeys,evidenceHref,hasPin,matchesRecord,provisionalQuote,snapshotRecord} from './evidence.js'
import {backTo,focusTrigger,saveVisit,useRestoreGuard,visitIdentity} from './visit.js'
import {revealFocus} from './focus.js'
import {observation} from './observation.js'
import {createObservationView} from './observationView.jsx'
import {isKnownMarketSeries,marketSeriesName} from './market.js'
import {globalInfo,globalSeriesCheck} from './globalMarkets.js'

export function openAtTop(event) {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  window.scrollTo(0,0)
  return true
}

// Pin the source edition before following a citation. Store the instance, not
// just its metric: the same VIX may occur in several sections of one issue.
export function rememberLink(event,origin,{preserveScroll=false}={}) {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const link=event.currentTarget
  const saved=saveVisit({tidalSpot:null,evidenceLink:link.id,evidenceTop:link.getBoundingClientRect().top},origin)
  if (!origin) {
    // Router-driven buttons reset the destination, not the source position
    // that the browser should restore on Back.
    if (!preserveScroll) window.scrollTo(0,0)
    return
  }
  if (!saved) return
  event.preventDefault()
  const entry=visitIdentity(), start=location.hash, target=link.hash
  if (!target || start===target) return
  try {location.hash=target} catch {return}
  // A native fragment can be active before it has an entry stamp.
  if (location.hash!==target || visitIdentity()===entry) return
  saveVisit({tidalFrom:{page:'report',origin,entry}})
  window.scrollTo(0,0)
}

// A withdrawn pin can still identify a reading location, never evidence.
function homeEvidenceReturnId(key,params) {
  const fields=['observed','snapshot','hash']
  const date=params.get('observed'), snapshot=stamp(params.get('snapshot'))
  if (!['us2y','real','usd','vix','nasdaq','spx','etf','gold','oil'].includes(key) ||
      !fields.every(field=>params.getAll(field).length===1) ||
      [...params.keys()].some(field=>{
        const lower=field.toLowerCase()
        return lower==='issued' || lower==='metric' || (fields.includes(lower) && lower!==field)
      }) ||
      !validDay(date) || !Number.isFinite(snapshot) || Date.parse(date)>snapshot ||
      !/^[a-f0-9]{64}$/.test(params.get('hash'))) return
  return 'brief-'+key
}

// Explicit return links also work on direct entry without a previous page.
let pendingReturn
export function useReturnFocus(React,ready,revision,context) {
  const hash=location.hash, entry=visitIdentity()
  const candidate=pendingReturn
  const pending=candidate?.hash===hash && candidate.source!==entry &&
    (!candidate.destination || candidate.destination===entry) ? candidate : null
  const id=pending?.id ?? history.state?.evidenceLink
  const guard=useRestoreGuard(React,id ? entry+' '+id : null)
  React.useLayoutEffect(()=>{
    if (!id || hash!==location.hash || entry!==visitIdentity() || !guard.current) return
    if (pending && !pending.destination) pending.destination=entry
    const state=guard.current
    if (state.interacted) {
      if (pending && pendingReturn===pending) pendingReturn=null
      return
    }
    if (!ready) return
    const original=document.getElementById(id)
    const link=Boolean(original?.hasAttribute('data-evidence'))
    const target=link ? original : document.getElementById('unavailable-'+id)
    if (!target || (!link && target.getAttribute('data-evidence-fallback')!==id)) return
    const previous=state.evidenceRestored
    if (previous?.node===target && previous.link===link) return
    // Link ↔ missing keeps the same focus whenever possible. Only an
    // untouched return that fell back to BODY can reacquire a lost target.
    const kept=previous && document.activeElement===target
    if (!kept) {
      if (previous && (document.activeElement!==document.body ||
          (previous.node!==target && previous.node.isConnected))) return
      if (!focusTrigger(target,pending ? undefined : history.state?.evidenceTop,state)) return
    }
    state.evidenceRestored={node:target,link}
    if (link && pending && pendingReturn===pending) pendingReturn=null
  },[ready,hash,id,entry,revision,context,pending])
}

export function createEvidence({React,OriginalAsset,MarketLink}) {
  const SnapshotHistory=createSnapshotHistory(React)
  const {Reading}=createObservationView(React)
  function Evidence({title,children,back,label,returnId,chart=false}) {
    const heading=React.useRef(null)
    React.useLayoutEffect(()=>{
      // Let the router restore the exact inspection link on a desk return.
      const desk=chart && heading.current.parentElement.querySelector('.snapshotDesk a')
      if (desk && desk.dataset.return===history.state?.tidalSpot?.key) return
      heading.current.focus({preventScroll:true})
      heading.current.scrollIntoView({block:'start',behavior:'instant'})
    },[title])
    return <section className={chart ? "panel evidence snapshotEvidence" : "panel evidence"} onFocus={e=>revealFocus(e.target)}>
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      {children}
      <a className="textlink" href={back} onClick={e=>{
        if (!openAtTop(e) || !returnId) return
        if (history.state?.tidalFrom?.origin===back && backTo('report')) e.preventDefault()
        else pendingReturn={hash:back,id:returnId,source:visitIdentity()}
      }}>← {label}</a>
    </section>
  }

  function Origin({item}) {
    return <>
      <dt>来源</dt><dd>{item.source} · {item.frequency}</dd>
      <dt>源端时刻</dt><dd>{validDay(item.asOf) ? '只记录观测日，具体时刻未收录' : bjTime(item.asOf)}</dd>
    </>
  }
  function Provider({item}) {
    return <>
      {item.delay && <p className="desc">{item.delay}</p>}
      <a className="textlink" href={item.url} target="_blank" rel="noreferrer">来源页（内容可能已更新） ↗</a>
    </>
  }
  function ArchiveEvidence({report,metric,back}) {
    return <Evidence title={metric.name+' · 日报存档'} back={back}
      returnId={'quote-'+report.metrics.indexOf(metric)} label={'返回 '+report.day+' 日报'}>
      <p>{report.day} 期 · {report.mode} · 以下时刻均为北京时间</p>
      <dl>
        <dt>观测日</dt><dd>{metric.date}</dd>
        <dt>存档读数</dt><dd><strong>{metric.value} {metric.unit==='%'?'':metric.unit}</strong></dd>
        <dt>存档变动</dt><dd>{metric.move && metric.move!=='—' ? metric.move+' · 相对前一观测' : '未收录'}</dd>
        <Origin item={metric}/>
        <dt>行情批次</dt><dd>{bjTime(report.asOf)}</dd>
        <dt>日报生成</dt><dd>{bjTime(report.created)}</dd>
      </dl>
      <p>沿用日报保存的数字。行情批次标记在采集开始时，不能据此认定当时已经收盘或拿到这些读数。
        原始逐笔行情和前值采集时刻未存档。</p>
      <Provider item={metric}/>
    </Evidence>
  }
  function Asset(props) {
    const {m,focus:key,now,query,selection}=props
    const params=new URLSearchParams(query)
    const item=Object.hasOwn(m,key) && m[key]
    const pinned=hasPin(query), registered=marketSeriesName(key)
    const recognized=!pinned && isKnownMarketSeries(key,m)
    // A newly published custom series qualifies only after this exact
    // unpinned visit rendered trusted identity metadata, never from the URL.
    const entry=pinned || registered ? null : visitIdentity()
    const prior=React.useRef(null)
    React.useLayoutEffect(()=>{
      if (entry && recognized) prior.current={entry,key,label:item.name}
      else if (prior.current?.entry!==entry || prior.current?.key!==key) prior.current=null
    },[entry,key,recognized,item?.name])
    const sameDynamic=entry && prior.current?.entry===entry && prior.current?.key===key
    const back=evidenceHref('home','',selection)
    if (!pinned && homeKeys.includes(key) && params.getAll('history').length===1 && params.get('history')==='verified') {
      const history=snapshotHistory(m,key,now)
      const through=history.points.at(-1)?.[0]
      return <Evidence chart title={through ? item.name+' · 已核实历史' : '历史观测暂缺'}
        back={back} returnId={'brief-history-'+key} label="返回首页研判">
        {through ? <>
          <p>仅展示截至 {through} 的已核实历史，不代表最新行情。</p>
          <SnapshotHistory key={key} go={props.go} selection={selection} id={key} item={item} history={history}/>
          <dl>
            <dt>来源</dt><dd>{item.source} · {item.frequency}</dd>
            <dt>行情批次</dt><dd>{bjTime(item.snapshotAt)}（北京时间）</dd>
          </dl>
          {key==='vix' && <p>历史来自 Yahoo Finance，不能代替 Cboe 官方收盘记录。</p>}
          <Provider item={item}/>
        </> : <p role="status">本批暂无可核对的历史数据，请稍后回首页查看。</p>}
      </Evidence>
    }
    if (recognized || sameDynamic) {
      // The legacy export contains the raw series, including dates outside
      // the selected window. Validate that complete series before exposing it.
      const present=recognized && Array.isArray(item?.points) && item.points.length
      const check=present ? globalSeriesCheck(m,key,now) : null
      const unavailable=!present || !!check?.issue
      const record=unavailable ? null : observation(key,item,now)
      const history=check?.points ?? record?.points ?? []
      const missing=unavailable ? {label:registered || (recognized && item?.name) || prior.current?.label || key,
        reason:check?.issue ? check.issue+'，暂停展示与导出完整序列。'+
          (history.length ? '仅展示截至 '+history.at(-1)[0]+' 的已核实观测（'+globalInfo(key).unit+'）。' : '') :
          (item ? '本批未收录此标的的有效观测' : '本批未收录此标的')+'，暂无可核对的读数或变化。'} : null
      // Keep the original detail and its local reader mounted through a
      // data gap. The inactive branch must not substitute e.btc or offer
      // data-dependent links, values, units, or export for an absent row.
      const reading=record && <Reading record={record} item={item}/>
      return <OriginalAsset {...props} key={key} missing={missing} historyPoints={history}
        reading={reading && MarketLink ? <>{reading}<MarketLink id={key} go={props.go} selection={selection}/></> : reading}/>
    }
    const record=snapshotRecord(key,item,now)
    if (!matchesRecord(query,record)) {
      const date=params.get('observed')
      return <Evidence title="这条快照依据不可用" back={back} returnId={homeEvidenceReturnId(key,params)} label="返回首页研判">
        <p role="status">{validDay(date) && '请求的观测日为 '+date+'。'}未找到匹配的观测内容。快照仍在加载、缺少版本标识或原始读数已修订时，请回首页核对。</p>
      </Evidence>
    }
    const status=freshness(key,item,now)
    const flow=key==='etf'
    const expired=expiredCollection(item,now)
    const snapshot=provisionalQuote(key)
    const reading=n=>fmt(last(item,n),flow?1:2)+' '+item.unit
    return <Evidence chart title={item.name+' · 首页快照'} back={back} returnId={'brief-'+key} label="返回首页研判">
      <p>{snapshot?'快照参考，未确认收盘':flow?'日终净额':'日线观测'} · {status.label}
        {expired && ' · 采集已过期'} · 以下时刻均为北京时间</p>
      <SnapshotHistory key={key} go={props.go} selection={selection} id={key} item={item} history={snapshotHistory(m,key,now,record.observed)}/>
      <dl>
        <dt>{flow?'已披露交易日':'观测日'}</dt><dd>{record.observed}</dd>
        <dt>{flow?'日终净流量':'本期读数'}</dt><dd><strong>{flow?signed(last(item),1,' '+item.unit):reading(0)}</strong></dd>
        {!flow && <>
          <dt>前一观测</dt><dd>{item.points.at(-2)[0]} · {reading(1)}</dd>
          <dt>{expired || !status.usable?'历史变动':'相邻变动'}</dt><dd>{change(item)}{item.unit==='%' && '（基点）'}</dd>
        </>}
        <Origin item={item}/>
        <dt>采集标记</dt><dd>{bjTime(item.retrievedAt)}</dd>
        <dt>行情批次</dt><dd>{bjTime(record.snapshot)}</dd>
      </dl>
      <p>{flow?'披露日期可能晚于交易日，不能据此推断盘中流向。':'按相邻观测计算，展示值经过舍入。不同市场收盘时刻可能不同。'}</p>
      {key==='vix' && <p>VIX 为 Yahoo Finance 收盘时点快照，不能代替 Cboe 官方收盘记录。</p>}
      <Provider item={item}/>
      <a className="textlink" href={evidenceHref('asset',key,selection)} onClick={openAtTop}>查看当前行情与完整序列 ↗</a>
    </Evidence>
  }
  return {Evidence,ArchiveEvidence,Asset}
}

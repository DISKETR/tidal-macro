import {overviewLead} from './overviewLead.js'
import {evidenceHref,headlineKeys,homeKeys,matchesInstrument,sourceUrl} from './evidence.js'
import {expiredCollection,homeReading} from './homeReading.js'
import {snapshotHistory} from './snapshotHistory.js'
import {observation} from './observation.js'
import {marketSource} from '../lib/sourceRecords.js'
import {rememberLink,useReturnFocus} from './evidenceView.jsx'
import {focusForExplicitScroll,revealFocus} from './focus.js'
import {ranges} from './state.js'
import {factorReturnAnchor} from './visit.js'
import {bj} from '../lib/events.ts'
import {fmt, last, signed, names} from '../lib/research.ts'
import {createDashboard} from './dashboardView.jsx'
import {createHomeChart} from './homeChart.jsx'
import {createGoldView} from './goldView.jsx'
import {freshness,bjTime,validDay} from './freshness.js'
import {createConditions} from './conditionCards.jsx'
import {reviewedBls} from './calendarSearch.js'
import {calendarSource} from './eventContext.js'
import {observations, riskContext, upcomingEventGroups} from './insights.js'
import {signedReadingClass} from './signedInk.js'

const navLabels={assessment:'研判',compare:'联动图',dashboard:'看板',conditions:'观察',agenda:'本页日程 ↓',feed:'快讯'}
const homeSections=title=>[
  ['nextEvent',title],['assessment','今日市场研判'],['compare','多资产联动'],
  ['dashboard','我的看板'],['conditions','宏观与市场观察'],['feed','全球财经快讯'],
  ['agenda','重要日历'],['homeFed','利率预期'],['etfPanel','现货 ETF 资金流'],
  ['homeDerivatives','合约与清算'],['logic','核心驱动与反证'],['graph','事件传导图']
]

const labels={nasdaq:'纳指综合',spx:'标普 500',vix:'VIX 波动率',us2y:'2Y 美债',us10y:'10Y 美债',real:'10Y 实际利率',
  oi:'OKX 名义持仓额',etf:'BTC ETF 净流量',usd:'美元 DXY',btc:'BTC',gold:'黄金期货',oil:'WTI 原油期货'}
const keyName = key => labels[key] || names[key] || key
const factorAnalysisAnchor='home:factor-analysis'
const evidenceKeys = [...homeKeys,'us10y','btc','eth','oi','longliq','fear','liquidity','m2','cpi']

// A pinch-zoomed visual viewport can stay panned even after a layout scroll.
// Only the explicit home shortcut owns this synchronous native alignment.
function revealZoomedHomeAnchor(focused,returning=false) {
  const viewport=window.visualViewport
  if (!Number.isFinite(viewport?.scale) || viewport.scale<=1) return
  const {offsetLeft,offsetTop,width,height}=viewport
  if (![offsetLeft,offsetTop,width,height].every(Number.isFinite) || width<=0 || height<=0) return
  const target=returning ? focused : focused.querySelector('.head h2')
  if (!target) return
  const {left,right,top,bottom}=target.getBoundingClientRect()
  if (!(right>left && bottom>top)) return
  const header=target.closest('main')?.querySelector('header.top')
  const clearTop=Math.max(offsetTop,header?.getBoundingClientRect().bottom ?? 0)
  const oversized=right-left>width
  // At 4× a whole box may not fit. Prefer the CTA's label before its arrow,
  // or the heading's title after its decorative leading icon.
  const needLeft=oversized && !returning ? right-width : left
  const needRight=oversized && returning ? left+width : right
  const visibleX=needLeft>=offsetLeft-1 && needRight<=offsetLeft+width+1
  const visibleY=top>=clearTop && bottom<=offsetTop+height
  if (visibleX && visibleY) return
  target.scrollIntoView({
    block:visibleY?'nearest':returning && bottom>height?'end':'center',
    inline:visibleX || !oversized?'nearest':returning?'start':'end',
    behavior:'instant',
  })
}

export function createHome({React, events, Sparkline, BitcoinIcon, LogicIcon, CalendarIcon, LiveSpot, GlobalGroups,
  Comparison, Calendar, News, FedWatch, FlowIcon, DerivativesIcon, Stats, Scenario}) {
  const HomeChart=createHomeChart({React})
  const GoldPair=createGoldView(React)
  const Conditions=createConditions(React)
  const Dashboard=createDashboard({React,Sparkline,BitcoinIcon})

  // Only a fresh document opened on a comparison URL can request initial
  // focus. The app also keeps this same query on Back, range changes and
  // many internal routes; a query by itself is NOT a scroll command.
  let landing=globalThis.location?.hash
  const start=new URLSearchParams(landing?.split('?')[1])
  const navigation=globalThis.performance?.getEntriesByType?.('navigation')[0]
  if (!landing?.startsWith('#home?') || !ranges.has(+start.get('days')) ||
      !start.get('assets') || (navigation ? navigation.type!=='navigate' : performance.navigation?.type!==0)) {
    landing=null
  }
  function focusComparison(root,manual=false) {
    const plot=root?.querySelector('.compare')
    if (!plot) return false
    plot.focus({preventScroll:true})
    plot.scrollIntoView({block:'start',behavior:'instant'})
    if (manual && document.activeElement===plot) revealZoomedHomeAnchor(plot)
    return true
  }
  function useChartLanding(ready,selection) {
    const root=React.useRef(null)
    React.useLayoutEffect(()=>{
      if (!landing || ready) return
      const cancel=()=>{landing=null}
      const events=['pointerdown','touchstart','wheel','keydown','focusin','hashchange','popstate','pagehide']
      events.forEach(type=>window.addEventListener(type,cancel,true))
      return ()=>events.forEach(type=>window.removeEventListener(type,cancel,true))
    },[ready])
    React.useLayoutEffect(()=>()=>{landing=null},[])
    React.useLayoutEffect(()=>{
      if (!ready || !landing) return
      const hash=landing
      landing=null
      if (hash!==location.hash || history.state?.evidenceLink || window.scrollY || document.hidden ||
          document.activeElement!==document.body || !start.get('assets').split(',').some(id=>selection.assets.includes(id))) return
      focusComparison(root.current)
    },[ready])
    return root
  }

  function Provenance({m,now}) {
    return <details className="provenance">
      <summary>查看数据来源、观测期与采集时间</summary>
      <p className="desc">时刻均为北京时间。没有时刻的日期只标记观测期。周度和月度数据按统计期列示，
        ETF 按交易日列示，日终披露无法确认时标为待核实。重新采集不代表有新数据。来源刷新失败或快照标明沿用旧值时，相关观测标记为缓存并跳过判断。</p>
      <p className="desc">日线变动按各自前一次观测计算，收益率之差用基点（bp）表示。美元指数与黄金、原油期货采用快照，日线仍可能变化。
        美股指数和 VIX 须确认收盘时点后才列示点位。采集超过 48 小时暂停比较。ETF 按已披露交易日列示日终净额，不能推断盘中流向。缺测不代表零。</p>
      <div className="sourceLedger">
        {evidenceKeys.map(key=>{
          const s=m[key]
          if (!s) return null
          const status=freshness(key,s,now)
          const source=marketSource(key,s)
          return <div key={key} data-series={key}>
            <div>
              <b>{s.name}</b>
              {s.source && sourceUrl(s.url) && (!homeKeys.includes(key) || matchesInstrument(key,s))
                ? <a className="textlink" href={source?.url || s.url} rel="noreferrer" target="_blank">{source?.title || s.source} ↗</a>
                : <small>{s.source || '来源未收录'} · 暂无可靠链接</small>}
            </div>
            <div>
              <span>{status.period} · {status.label}</span>
              <small>{s.frequency} · {s.delay}</small>
            </div>
            <div>
              {s.asOf?.includes('T') && <small>源端时刻　{bjTime(s.asOf)}</small>}
              <small>{s.derived ? '计算' : '采集'}时刻　{bjTime(s.retrievedAt)}</small>
            </div>
          </div>
        })}
      </div>
      <p className="desc">美股和美债按纽约工作日 17 时切换比较日。纳指和标普通常按纽约 16:00 核对报价，已核实的提前收盘日使用当日门槛；VIX 不套股票日历的提前收盘，常规时点为 16:15。ETF 日终依据另排除 2024–2028 年已核实的整日休市，采集须达到交易日纽约 17:00。其他市场未接入完整假日日历。
        周度超过 14 天、月度超过两个统计月会提示复核。BTC 和 ETH 日线快照超过 45 分钟标记延迟，
        满 24 小时标记过期。上述阈值用于筛查，具体发布时间以各来源为准。</p>
    </details>
  }

  function HomeLoading() {
    return <section className="panel conditions" aria-labelledby="conditionHeading">
      <div className="head row"><h2 id="conditionHeading">宏观与市场观察</h2></div>
      <p role="status"><strong>正在加载最新数据</strong></p>
      <p className="desc">正在核对快照。若读取失败或超时，将显示本地快照并标明数据时效。</p>
    </section>
  }

  // Only a verified, comparable change can give a historical line direction ink.
  function Preview({history,ink}) {
    const points=history.points.slice(-20)
    if (points.length<2 || history.cached) return null
    const values=points.map(row=>row[1])
    const low=Math.min(...values),span=Math.max(...values)-low
    const path=points.map(([date,value],i)=>{
      const move=!i || history.breaks.has(date)
      const y=span ? 19-17*(value-low)/span : 10
      return (move?'M':'L')+(i*58/(points.length-1)).toFixed(1)+' '+y.toFixed(1)
    }).join('')
    return <svg className="factHistory" data-ink={ink} preserveAspectRatio="none" viewBox="0 0 58 21" aria-hidden="true">
      <title>{points[0][0]} 至 {points.at(-1)[0]} 历史走势</title>
      <path d={path} stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" fill="none"/>
    </svg>
  }

  function Fact({id,m,now,reading,selection,sharedExpiry}) {
    const {record,status,kind,missing,label,from,delta}=reading
    const s=m[id]
    const history=React.useMemo(()=>headlineKeys.includes(id) && (record || id==='vix')
      ? snapshotHistory(m,id,now,record?.observed) : null,[m,id,now,reading.usable,record?.observed])
    const flow=id==='etf'
    const value=record && last(s)
    const amount=flow ? signed(value,1,'') : fmt(value)+(s?.unit==='%'?'%':'')
    const basis=from && (from.slice(0,4)===status.date.slice(0,4) ? from.slice(5) : from)
    const unit=id==='gold' ? '美元/盎司' : id==='oil' ? '美元/桶' : ''
    const past=id==='vix' && !record && history?.points.length>=2
    const body=<>
      <span className="readingName">
        <span>{flow && record?'BTC ETF 日终净额':keyName(id)}{record && <span aria-hidden="true"> ↗</span>}</span>
        {record && !flow && <small>{kind}</small>}
      </span>
      <span className="readout">
        <strong className={flow && record?signedReadingClass(amount):undefined}>
          {record ? amount : '—'}
          {record && unit && <span> {unit}</span>}
        </strong>
        {record && (flow || reading.usable) &&
          <span className={flow?'flowUnit':signedReadingClass(delta)}>{flow?'百万美元':delta}</span>}
        {record && history && <Preview history={history} ink={reading.usable ? signedReadingClass(delta) : undefined}/>}
        {past && <small className="attention">{label.includes('盘中读数')?'盘中读数 · 待核实':label}</small>}
      </span>
      <small className="factDate">
        {!missing && validDay(status.date) && <span>{flow && (record ? '已披露交易日 ' : '待核实日期 ')}
          <time dateTime={status.date}>{status.date}</time></span>}
        {basis && <span>较 <time dateTime={from}>{basis}</time></span>}
        {label && !past && !sharedExpiry && <span className={label==='日终披露'?'':'attention'}>{label}</span>}
      </small>
    </>
    // Keeping the same node also keeps focus when a refresh withdraws the
    // evidence. Without href this is a readable card, not a tab-stop or link.
    const evidenceId='brief-'+id
    const card=<a className="observation" data-series={id} id={record ? evidenceId : 'unavailable-'+evidenceId}
      tabIndex={record ? 0 : -1} role={record ? undefined : 'group'}
      aria-describedby={sharedExpiry?'headline-expiry':undefined}
      aria-label={record ? undefined : keyName(id)+' · '+label}
      data-evidence={record ? '' : undefined} data-evidence-fallback={record ? undefined : evidenceId}
      href={record ? evidenceHref('asset',id,selection,record) : undefined}
      onClick={record ? e=>rememberLink(e) : undefined}>{body}</a>
    if (id!=='vix') return card
    return <div className="historyFact">
      {card}
      {past && <a id="brief-history-vix" className="factLink" data-evidence=""
        aria-label="查看历史 · VIX 波动率" href={evidenceHref('asset',id,selection,{history:'verified'})}
        onClick={e=>rememberLink(e)}>查看历史 ↗</a>}
    </div>
  }

  function schedule(now,calendar) {
    const slots=[]
    let count=0
    for (const {at,items} of upcomingEventGroups([...events,...calendar],now)) {
      const rows=items.map(event=>({event,source:calendarSource(event,now)}))
      const first=rows[0]
      const shared=first.source && first.event.source && rows.every(row=>
        row.event.source===first.event.source && row.source?.href===first.source.href) ? first : null
      // Preserve seconds when separate announcements fall within one displayed minute.
      const when=bj(at,at%60000!==0)+(at%1000 ? new Date(at).toISOString().slice(19,23) : '')
      slots.push({at,rows,when,shared})
      count+=rows.length
      if (count>=3) break // Never move the tail of a simultaneous group into another slot.
    }
    const lead=slots[0]
    const today=lead && lead.when.slice(0,10)===bj(now).slice(0,10)
    const title=!lead?'重要日程':today?'今日重要日程':lead.rows.length>1?'下一时段重要日程':'下一项重要日程'
    return {slots,title}
  }

  function Event({slots,title,go,calendarData,batchState}) {
    const link=event=>({
      id:'schedule-'+event.id, 'data-evidence':'',
      onClick:trigger=>{rememberLink(trigger,undefined,{preserveScroll:true});go('calendar',event.id)}
    })
    const [lead,...following]=slots
    const cautions=new Set()
    if (batchState==='local') cautions.add('本地快照，排期待确认')
    for (const {rows} of slots) {
      for (const {event} of rows) {
        const stale=calendarData?.sources?.[event.source]?.ok===false
        const label=reviewedBls(event,stale)
        if (label || stale) cautions.add(label || event.source+' 未更新')
      }
    }
    const [expanded,setExpanded]=React.useState(()=>following.some(slot=>
      slot.rows.some(({event})=>'schedule-'+event.id===globalThis.history?.state?.evidenceLink)))
    // A shared institution alone does not guarantee a shared calendar URL.
    // Keep simultaneous groups and mixed sources attributed individually.
    const commonSchedule=following.length>0 && lead.shared && slots.every(({rows,shared})=>
      rows.length===1 && shared?.event.source===lead.shared.event.source &&
      shared.source.href===lead.shared.source.href && shared.source.label===lead.shared.source.label)
    const sourceLink=(row,individual=false,count=0)=>{
      if (!row?.source) return null
      const {event,source}=row
      const label=event.source==='BEA' || !event.source ? source.label : event.source+' 排期'
      return <a href={source.href} className="textlink" target="_blank" rel="noreferrer"
        id={count?'schedule-source':undefined}
        aria-label={individual ? event.title+' · '+label : undefined}>{label}{count?' · '+count+' 项':''} ↗</a>
    }
    const group=(slot,featured)=>{
      const {at,rows,when,shared}=slot
      const multi=rows.length>1
      const stampId='schedule-time-'+at
      return <div className="scheduleGroup" key={at}>
        {multi && <div className="row slotHead">
          <small id={stampId}>{when} 北京时间 · 同时公布 {rows.length} 项</small>
          {!featured && sourceLink(shared)}
        </div>}
        {rows.map((row,i)=>{
          const e=row.event
          const monthly=featured && !multi && /^(.+?\d{4} 年 \d{1,2} 月)(\S.*)$/.exec(e.title)
          const ownSource=!shared || (!featured && !multi && !commonSchedule)
          const description=multi?stampId:commonSchedule?'schedule-source':undefined
          return <div className="scheduleRow" key={e.id}>
            {featured && !multi ? <button className="eventLink" {...link(e)} aria-describedby={description}>
              <span className="scheduleStamp">{when.slice(0,10)} <time dateTime={e.iso}>{when.slice(11)}</time></span>
              <small>北京时间 · 未公布</small>
              <b>{monthly?<>{monthly[1]}<span>{monthly[2]} ↗</span></>:e.title+' ↗'}</b>
            </button> : <button className={featured?'eventLink slotButton':multi?'slotButton':undefined}
              {...link(e)} aria-describedby={description}>
              {/* Keep the first button's machine-readable time; its visible caption belongs to the group. */}
              {multi && i===0 && <time dateTime={e.iso} hidden/>}
              {!multi && <time dateTime={e.iso}>{when}</time>}
              {commonSchedule && slot===following[0] && <small>后续日程 · 北京时间</small>}
              {featured ? <b>{e.title} ↗</b> : <span>{e.title}</span>}
              {multi && <small>未公布</small>}
            </button>}
            {ownSource && sourceLink(row,true)}
          </div>
        })}
        {featured && !multi && rows[0].event.before && <p>{rows[0].event.before}</p>}
      </div>
    }
    return <section className="panel nextEvent">
      <div className="row head">
        <h2><CalendarIcon/>{title}</h2>
        {sourceLink(lead?.shared,false,commonSchedule?slots.length:0)}
      </div>
      {lead ? <>
        {group(lead,true)}
        {[...cautions].map(note=><small className="scheduleSource" key={note}>{note}</small>)}
        {following.length>0 && <>
          <button type="button" className="scheduleToggle textlink" aria-controls="home-following"
            aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}>
            {expanded?'收起':'展开'}后续日程 · {following.length} 个时段 {expanded?'↑':'↓'}
          </button>
          <div id="home-following" className="following">
            {!commonSchedule && <small>后续重要日程 · 北京时间</small>}
            {following.map(slot=>group(slot,false))}
          </div>
        </>}
      </> : <button className="textlink" onClick={()=>go('calendar')}>暂无已收录日程 · 查看日历 ↗</button>}
    </section>
  }

  function Brief(props) {
    const {m,now,calendar,go,selection,loading}=props
    useReturnFocus(React,!loading,m,calendar)
    const root=useChartLanding(!loading,selection)
    const jumpButton=React.useRef(null)
    const [manualChart,setManualChart]=React.useState(false)
    const visitChart=()=>{
      if (focusComparison(root.current,true)) setManualChart(true)
    }
    const visitSection=e=>{
      const key=e.currentTarget.value
      if (key==='compare') return visitChart()
      const main=root.current?.closest('main')
      const section=main?.querySelector('.'+key)
      if (!section) return
      const target=section.querySelector('h2') || section
      if (!target.hasAttribute('tabindex')) target.tabIndex=-1
      focusForExplicitScroll(target)
      const bar=main.querySelector('header.top')?.getBoundingClientRect().bottom || 0
      window.scrollBy({top:section.getBoundingClientRect().top-Math.max(0,bar)-8,behavior:'instant'})
    }
    const backToBrief=()=>{
      // A wide resize can hide the narrow trigger while reading the chart.
      const trigger=manualChart && jumpButton.current?.getClientRects().length ? jumpButton.current : null
      if (trigger) focusForExplicitScroll(trigger)
      else root.current?.focus({preventScroll:true})
      window.scrollTo({top:0,behavior:'instant'})
      // Do not queue another reveal or reassert layout y=0 after native pan.
      if (trigger && document.activeElement===trigger) revealZoomedHomeAnchor(trigger,true)
      if (manualChart) setManualChart(false)
    }
    // Use the same verified snapshot for the headline, link and assessment.
    const readings=Object.fromEntries(loading ? [] : homeKeys.map(key=>[key,homeReading(key,m[key],now)]))
    const batch=Object.values(m).find(s=>s?.snapshotAt)?.snapshotAt
    const asOf=bjTime(batch)
    const verified=['nasdaq','vix','real'].filter(key=>readings[key]?.usable)
    const {summary,check}=riskContext(Object.fromEntries(verified.map(key=>[key,m[key]])),now)
    const dates=new Set(homeKeys.flatMap(key=>readings[key]?.record ? [readings[key].record.observed] : []))
    const stockCheck=[readings.nasdaq,readings.vix]
    const reason=stockCheck.some(r=>!r || r.missing) ? '纳指或 VIX 缺测，暂不合并解读。'
      : stockCheck.some(r=>!r.record) ? '纳指与 VIX 尚无可比的收盘读数。'
      : stockCheck.some(r=>!r.usable) ? '纳指或 VIX 未更新，暂不合并解读。' : check
    const agenda=!loading && schedule(now,calendar)
    const lead=!loading && overviewLead(m,now)
    const historical=!loading && !lead && headlineKeys.every(key=>expiredCollection(m[key],now))
    // A cached, missing or otherwise qualified reading keeps its own warning.
    const sharedExpiry=historical && headlineKeys.every(key=>readings[key].record && readings[key].label==='采集已过期')
    const fact=id=><Fact key={id} id={id} m={m} now={now} reading={readings[id]} selection={selection}
      sharedExpiry={sharedExpiry && headlineKeys.includes(id)}/>
    const rateChange=readings.real?.delta
    return <div className={loading?'deskPending':'brief'} onFocus={e=>revealFocus(e.target)}
      ref={root} tabIndex={-1} role="region" aria-label="行情与今日研判">
      <div className="globalHome">
        {!loading && <nav className="overviewNav" aria-label="总览分区">
          {Object.entries(navLabels).map(([key,name])=><button key={key} type="button" value={key}
            onClick={visitSection}>{name}</button>)}
        </nav>}
        {loading ? <HomeLoading/> : <div className="deskStampRow">
          <small className="deskStamp">快照采集 · {asOf} 北京时间</small>
          <button type="button" className="homeChartJump" aria-label="跳到联动图" ref={jumpButton} onClick={visitChart}>
            <span><span className="homeJumpPrefix">跳到</span>联动图</span> <span aria-hidden="true">↓</span>
          </button>
          <label className="homeSectionJump">
            <select aria-label="总览分区跳转" value="" onChange={visitSection}>
              <option value="" disabled>目录</option>
              {homeSections(agenda.title).map(([key,name])=><option key={key} value={key}>{name}</option>)}
            </select>
            <span aria-hidden="true">▾</span>
          </label>
        </div>}
        {!loading && <div className="overviewHeading">
          <h2>关键变化</h2>
          <button className="textlink boardMarkets" data-return="home:markets"
            onClick={()=>go('asset','desk-us10y',{through:null,chartFrom:null,chartTo:null,deskDay:null},'home:markets')}>
            全球市场 · 品种对照 ↗</button>
        </div>}
      </div>
      {!loading && <section className="panel assessment" data-curve={lead ? "true" : undefined}>
        <div className="head row">
          <h2><LogicIcon/>{historical?'市场研判':'今日市场研判'}</h2>
          <small id={sharedExpiry?'headline-expiry':undefined}>
            {sharedExpiry?headlineKeys.length+' 项指标采集已过期':historical?'历史数据仅供回看':bj(now).slice(0,10)+' 北京时间'}
            {dates.size>1 && ' · 跨日参考'}
          </small>
          <button type="button" className="textlink homeTracking" data-return="home:tracking"
            onClick={()=>go('asset','tracking',undefined,'home:tracking')}>研究跟踪 <span aria-hidden="true">↗</span></button>
        </div>
        <h3>{lead ? <>
          {lead.title}
          <small className="curveValues">
            <time dateTime={lead.to}>{lead.to}</time>
            <span>10Y {last(m.us10y)}% − 2Y {last(m.us2y)}% = <strong>{lead.current} bp</strong></span>
          </small>
        </> : summary}</h3>
        {lead && <a className="textlink" id="brief-curve" data-evidence="" href={lead.href}
          onClick={e=>rememberLink(e)}>查看利差走势 ↗</a>}
        <details>
          <summary>依据与反证</summary>
          {lead && <p>10 年期与 2 年期美债名义收益率之差，{lead.from} 为 {lead.prior} bp，{lead.to} 为 {lead.current} bp。
            短端利率变化也会改变利差，单凭利差不能判断增长前景。</p>}
          <p>{lead && summary+'。'}{reason}</p>
          <small>{rateChange && rateChange!=='—' ?
            '10Y 实际利率较前次观测 '+rateChange+'。' : '日线变化以上次观测为基准。'}
            ETF 为日终净额，不代表盘中流向。</small>
        </details>
      </section>}
      {!loading && <div className="marketStrip">
        <div className="facts coreFacts" role="group" aria-label="利率、美元、波动率与美股指数">
          {headlineKeys.map(fact)}
        </div>
      </div>}
      {!loading && <div className="deskLead">
        <div className="deskAside">
          <Event {...agenda} go={go} calendarData={props.calendarData} batchState={props.batchState}/>
          {lead ? <section className="panel overviewCheck">
            <h2>交叉核对</h2>
            <h3>{summary}</h3>
            <p>{reason}</p>
            <small><span>小图展示历史观测。</span>采集时间不同于观测日期，待核实或较早的读数不参与当期研判。</small>
          </section> : <section className="panel overviewTiming">
            <h2>行情快照</h2>
            <small className={historical?'attention':undefined}>
              {props.batchState==='pending'?'正在核对':historical?'仅供回看':props.batchState==='local'?'本地保留':'定时采集'}
            </small>
            <dl>
              <div><dt>批次 · 北京时间</dt><dd>{asOf}</dd></div>
              <div><dt>指标观测日</dt><dd>{dates.size===1?[...dates][0]:dates.size?'各指标日期不同':'暂无有效观测'}</dd></div>
            </dl>
            <p>现货独立更新，以报价时间为准。</p>
          </section>}
        </div>
        <Comparison {...props} homeDrilldowns backToBrief={backToBrief} briefReturnLabel={manualChart?'返回顶部 ↑':undefined}/>
      </div>}
      <div className="overviewAux">
        <div className="spotGroup"><LiveSpot go={go} m={m}/></div>
        {!loading && <div className="facts flowFact" role="group" aria-label="BTC ETF 日终净额">
          {fact('etf')}
        </div>}
      </div>
      {!loading && <>
        <div className="facts commodityFacts" role="group" aria-label="黄金和原油期货">
          {fact('gold')}{fact('oil')}
          <div className="commodityLinks">
            <button type="button" className="textlink" data-return="home:commodities"
              disabled={!['usd','gold','oil'].every(key=>readings[key].record)}
              onClick={()=>go('cross','',{assets:['usd','gold','oil'],days:30,hidden:[],through:null,lag:0},'home:commodities')}>
              黄金、原油与美元联动 ↗</button>
            <div className="overviewShortcuts"><small>按品种对照</small><GlobalGroups go={go} selection={selection}/></div>
          </div>
        </div>
        <div className="briefSources">
          <Provenance m={m} now={now}/>
          <small>点指标查快照与历史。小图为最近至多 20 次观测，过期读数不标涨跌。</small>
          <a className="textlink" id="brief-archive" data-evidence="" onClick={e=>rememberLink(e)}
            href={evidenceHref('report','',selection)}>另查日报存档 ↗</a>
        </div>
      </>}
    </div>
  }

  function Signals({m,go,now,goldWindow:pair}) {
    const checks=React.useMemo(()=>observations(m,now),[m,now])
    const alerts=checks.filter(rule=>rule.hit)
    return <div className="signals" onFocus={e=>revealFocus(e.target)}>
      <h3>背离观察 · {alerts.length+(pair.hit?1:0)} 项触发</h3>
      {alerts.length>0 && <div className="signalAlerts">{alerts.map(({keys,start,end,title,detail,matches,valid,streak,moves,session})=>
        <div className="divergence" key={title}>
          <h3>{title}</h3>
          <small>{start} → {end} · 连续 {streak} 期</small>
          <p>{keyName(keys[0])} {signed(moves[0],2,session?' bp':'%')}，{keyName(keys[1])} {signed(moves[1])}。
            近 90 日共 {valid} 个可比区间，触发 {matches} 次（含本期）。</p>
          <small>{detail}</small>
          <button className="textlink" onClick={()=>go('cross','',{assets:keys,days:90,through:end,hidden:[],lag:0})}>
            查看同期比较图 ↗</button>
        </div>)}</div>}
      <details>
        <summary>查看日线筛选规则与未触发原因</summary>
        {checks.map(rule=><div className="signalState" key={rule.title}>
          <span>{rule.title}</span>
          <small>{rule.reason || (rule.end+' · '+(rule.hit?'已触发':'未达到条件'))}</small>
        </div>)}
        <p className="desc">仅统计起止日都相同的相邻观测。美债和纳指要求连续工作日，跨市场含 BTC 的比较要求连续自然日，
          并排除当前 UTC 日。美元指数和 OKX 持仓额均须有下一日观测。OKX 最新一期数值仍可能变化，取前一期与 BTC 对齐。不同市场的日线边界可能不同。</p>
      </details>
      <GoldPair pair={pair}/>
    </div>
  }

  function Factors({m,go,now,goldWindow}) {
    const rate=observation('us10y',m.us10y,now)
    const vix=homeReading('vix',m.vix,now)
    const etf=homeReading('etf',m.etf,now)
    const rows=[
      ['宏观利率','10Y 美债',rate.usable ? rate.delta : '暂停比较','us10y',rate.label],
      ['风险偏好','VIX',vix.record ? fmt(last(m.vix)) : '待核实','vix',vix.label],
      ['机构资金','ETF 净流量',etf.record ? signed(last(m.etf),1,'M') : '待核实','etf',etf.label],
      ['市场情绪','恐惧与贪婪',fmt(last(m.fear),0)+' / 100','fear']
    ]
    return <section className="panel logic">
      <div className="head row"><h2><LogicIcon/>核心驱动与反证</h2></div>
      <div className="factorRows">{rows.map(([group,label,value,key,warning])=>{
        const status=freshness(key,m[key],now)
        const anchor=m[key] && factorReturnAnchor(key)
        return <button key={key} className="factor" disabled={!m[key]} data-return={anchor || undefined}
          onClick={()=>go('asset',key,undefined,anchor,true)}>
          <span>{group}</span><small>{label}</small>
          <b className={signedReadingClass(value)}>{value}</b>
          <small>{status.period} · {warning || status.label}</small>
        </button>
      })}</div>
      <Signals m={m} go={go} now={now} goldWindow={goldWindow}/>
      <button className="textlink" data-return={factorAnalysisAnchor} aria-label="查看五维归因与反证 ↗ · 比特币详细分析"
        onClick={()=>go('btc',undefined,undefined,factorAnalysisAnchor)}>查看五维归因与反证 ↗</button>
    </section>
  }

  function Flow({m,now,go}) {
    const s=m.etf
    const points=s?.points?.slice(-30) || []
    const reading=homeReading('etf',s,now)
    const value=reading.record ? last(s) : null
    const status=freshness('etf',s,now)
    const recent=points.slice(-5)
    const complete=recent.length===5 && recent.every(row=>Number.isFinite(row[1]))
    const amount=signed(value,1,' M')
    return <section className="panel etfPanel">
      <div className="row head">
        <h2><FlowIcon/>现货 ETF 资金流</h2>
        {s && <button className="textlink" data-return="home:etf-detail" onClick={()=>go('asset','etf',undefined,'home:etf-detail')}>明细 ↗</button>}
      </div>
      {!Number.isFinite(value) ? <p>{reading.label}，暂无日终净额，缺测不代表零。</p> : <>
        <div className="row">
          <strong className={['big',signedReadingClass(amount)].filter(Boolean).join(' ')}>{amount}</strong>
          <small>{status.period} · {status.label} · 百万美元</small>
        </div>
        <HomeChart dates={points.map(row=>row[0])} values={[points.map(row=>row[1])]}
          labels={['ETF 日净流量']} kind="flow" h={152}/>
        <small>{complete ? '近 5 个观测日合计　'+signed(recent.reduce((sum,row)=>sum+row[1],0),1,' 百万美元')
          : '近 5 个观测日数据不足'}</small>
      </>}
    </section>
  }

  return function Home(props) {
    const {loading,m,now,go,watch}=props
    return <>
      <Brief {...props}/>
      {!loading && <>
        <Dashboard m={m} go={go} now={now}/>
        <Conditions m={m} now={now}/>
        <div className="dash homeOverview">
          <News {...props} compact/>
          <div className="stackCol">
            <Calendar calendar={props.calendar} now={now} go={go} compact/>
            <section className="panel homeFed" aria-label="利率预期"><FedWatch watch={watch}/></section>
          </div>
          <div className="homePair">
            <Flow m={m} go={go} now={now}/>
            <section className="panel homeDerivatives">
              <div className="head row">
                <h2><DerivativesIcon/>合约与清算</h2>
                <button className="textlink" data-return="home:risk-analysis" onClick={()=>go('btc',undefined,undefined,'home:risk-analysis')}>更多 ↗</button>
              </div>
              <Stats m={m} go={go} ids={['oi','funding','longliq','shortliq']}/>
              <p className="desc">清算额为 24 小时快照，不能用来推断未来清算价格。</p>
            </section>
          </div>
          <Factors {...props}/>
        </div>
        <Scenario m={m} go={go} compact homeExpandReturn="home:compact-graph"/>
      </>}
    </>
  }
}

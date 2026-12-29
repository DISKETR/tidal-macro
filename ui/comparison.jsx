import {createAnnotations} from './chartAnnotations.jsx'
import {returnLabel} from './chartAnnotations.js'
import {createSectors} from './sectorView.jsx'
import {backTo} from './visit.js'
import {comparisonInputs,comparisonNote} from './observation.js'
import {globalInfo,globalSeriesCheck} from './globalMarkets.js'
import {createObservationView} from './observationView.jsx'
import {detailAxes} from './chartWindow.js'
import {createHomeChart} from './homeChart.jsx'
import {createChartSeriesFocus} from './chartSeriesFocus.jsx'
import {closelySpacedYears,historyYearMarks,numericTick} from './historyAxes.js'
import {correlationText,isolatedRollingPoints,rollingCorrelationAxes,rollingExtent} from './rollingCorrelation.js'
import {revealFocus,updateWithLocalFocus} from './focus.js'
import {isKnownMarketSeries} from './market.js'
import {comparisonIssues,comparisonIssueText,comparisonDeclaredUnit,pausedPair} from './compareReadiness.js'
import {calendarDependencyNote,chartRebaseNote,dateIndexText,dateSpan,lowFrequencySubset,mainRecovery,plotValues,plotWindow} from './chartContext.js'
import {common, pct, signed, names, palette} from '../lib/research.ts'
import {ranges, windows, visibleAssets, paired, rangeSuggestion, metricMode, removeAsset} from './state.js'

const modeText=(mode,unit)=>{
  if (mode==='ret') return '相邻收益率（%）'
  if (mode==='diff') return unit==='%' ? '一阶差分，取相邻差值（百分点）' : '相邻差值'+(unit?'（'+unit+'）':'')
  return '当期净流量'+(unit?'（'+unit+'）':'')
}

// Validate the original batch, including both legs of a spread, before
// applying a saved cutoff. The chart, daily reader and correlations must
// agree even when a discarded point is in the middle of a locked window.
function checkedInputs(market,keys,now,through) {
  const {series,records}=comparisonInputs(market,keys,now,through)
  for (const key of keys) {
    const checked=globalSeriesCheck(market,key,now)
    if (!checked?.issue) continue
    const {points,issue}=checked
    const {name,unit,source,frequency}=globalInfo(key)
    series[key]={name,unit,source,frequency,points:through ? points.filter(([day])=>day<=through) : points}
    records[key]={...records[key],name,points,seriesIssue:issue,usable:false,label:issue,delta:'—'}
  }
  return {series,records}
}

function checkedNote(records,keys,dates) {
  const notes=[comparisonNote(records,keys,dates)]
  for (const key of keys) {
    const r=records[key]
    if (r.seriesIssue && r.seriesIssue!==r.issue)
      notes.push(r.name+' '+r.seriesIssue+(r.points.length?'，已剔除异常观测':''))
  }
  return notes.filter(Boolean).join(' · ')
}

export function createComparison({React, Chart, ChartDialog, Source, CompareIcon, events}) {
  const {useAnnotations,EventList}=createAnnotations(React)
  const HomeChart=createHomeChart({React,events})
  const {useSeriesFocus,SeriesFocus}=createChartSeriesFocus(React)
  const {Provenance}=createObservationView(React)
  function Correlation({series, records, pair, name, state, update, mainDates}) {
    const {days, pairDays, window, lag}=state
    const hold=comparisonIssueText(comparisonIssues(series,pair),name,'当前配对')
    const result=React.useMemo(()=>hold ? pausedPair : paired(series,pair,state),
      [series,pair.join(),days,pairDays,window,lag,hold])
    const {count,value,dates,rolling,spans,rollingDates}=result
    const rollingCount=rollingDates.length
    const years=rollingCount>1 ? historyYearMarks(dates) : []
    const extent=rollingCount>1 ? rollingExtent(rolling) : null
    const note=checkedNote(records,pair,dates)
    const small=count<20
    const rollingControl=React.useRef(null)
    function recover(trigger,patch,moveFromRetained=false) {
      updateWithLocalFocus(trigger,()=>update(patch),()=>rollingControl.current,{moveFromRetained})
    }
    const differing=dates.join()!==mainDates.join()
    const {suggestion,shorter}=React.useMemo(()=>{
      if (hold || rollingCount) return {}
      return {
        suggestion:rangeSuggestion(series,pair,state),
        shorter:windows.filter(n=>n<window && n<=count).findLast(n=>
          paired(series,pair,{...state,window:n}).rollingDates.length>0)
      }
    },[series,pair.join(),days,pairDays,window,lag,count,rollingCount,hold])
    const compareRange=pairDays || days
    return <section className="panel correlation">
      <div className="row head">
        <h2>相关性 · {name(pair[0])} / {name(pair[1])}</h2>
        <span className={'coefficient' + (small ? ' limited' : '')}>
          全段 r = {correlationText(value)} · 有效配对 {count} 组
          {hold ? ' · 暂停，口径待核实' : count < 3 ? ' · 数据不足' : !Number.isFinite(value) ? ' · 序列无变动，无法计算'
            : small ? ' · 小样本，结果易波动' : ' · 仅作区间描述'}
        </span>
      </div>
      {note && <p className="trustNote">{note}</p>}
      <div className="pairCoverage">
        <span>前两条可见序列独立配对 · 向前 {compareRange} 个自然日 · {
          hold ? '共同观测日待核实' : dates.length+' 个共同观测日'}
          {dates.length>0 && '（'+dates[0]+(dates.length>1 ? ' 至 '+dates.at(-1) : '')+'）'}</span>
        {spans.length>0 && <span>实际用到：{spans.map(([start,end],i)=>name(pair[i])+' '+start+' 至 '+end).join('；')}</span>}
        {!hold && differing && <small>配对与主图的日期或样本不同，结果不能当作主图全资产的相关性。</small>}
        {pairDays && <button className="textlink" onClick={e=>recover(e.currentTarget,{pairDays:null})}>配对改回主图区间</button>}
      </div>
      {hold ? <p className="desc" role="status">{hold}。暂停相关性计算。</p> :
        <p className="desc">{pair.map((key,i)=>name(key)+'用'+modeText(result.modes[i],series[key].unit)).join('，')}。
          r 无单位；少于 20 组标为小样本，达到 20 组也不代表关系稳定。</p>}
      <div className="wrap rollControls">
        <label>滚动窗口 <select ref={rollingControl} aria-label="滚动窗口" value={window} onChange={e=>update({window:+e.target.value})}>
          {windows.map(n=><option value={n} key={n}>{n} 期</option>)}
        </select></label>
        <label>{name(pair[1])} 领先 <input type="range" min="-10" max="10" value={lag}
          aria-valuetext={lag===0?'不偏移':name(pair[1])+(lag>0?'领先 ':'滞后 ')+Math.abs(lag)+' 期'}
          onChange={e=>update({lag:+e.target.value})}/> {lag} 期</label>
        <small>{rollingCount} 个有效滚动值
          {rollingCount>0 && ' · '+rollingDates[0]+(rollingCount>1 ? ' 至 '+rollingDates.at(-1) : '')}
          {' · 每窗 '+window+' 组'}</small>
      </div>
      {!hold && (!rollingCount ? <div className="rollNotice">
        {count<window ? '滚动窗口需要 '+window+' 组，当前仅 '+count+' 组。'
          : '窗口内缺少变动，无法计算滚动系数。'}全段系数不使用滚动窗口。
        <div className="wrap">
          {suggestion && <button className="textlink" onClick={e=>recover(e.currentTarget,{pairDays:suggestion.days},true)}>
            仅配对扩至{suggestion.name}（{suggestion.count} 组）</button>}
          {shorter && <button className="textlink" onClick={e=>recover(e.currentTarget,{window:shorter},true)}>配对改用 {shorter} 期窗口</button>}
          {!suggestion && !shorter && <small>现有区间和窗口没有可用的滚动值。</small>}
        </div>
      </div> : rollingCount>1 ? (extent ? <div className="historyChart rollingPlot">
        <p className="chartUnitNote">纵轴随当前滚动值缩放，范围不超过 −1 至 +1。
          {extent.flat ? '有效窗口的系数相同，轴留白不代表波动。' : '悬停或触碰图表可查看原值。'}</p>
        <Chart dates={dates} labels={['滚动相关系数']} values={[rolling]}
          axes={(x,y)=>rollingCorrelationAxes(x,y,extent)} formatValue={numericTick}
          isolatedPointIndices={isolatedRollingPoints(rolling)} h={170}/>
        {years.length>0 && <div className="historyYearAxis" data-dense={closelySpacedYears(years,dates.length)}>
          <span aria-hidden="true">横轴观测年份：</span>
          <ol aria-label="滚动图横轴观测年份" role="list">{years.map(({year})=><li key={year}>{year}</li>)}</ol>
        </div>}
      </div> : <p className="rollNotice" role="status">滚动系数超出可绘制的理论范围，待核实。</p>)
        : <p>仅一个有效窗口，r = {correlationText(rolling.find(Number.isFinite))}，无法形成趋势。</p>)}
      <small>正数代表第二项先发生，负数相反。每期为一个共同观测间隔，跨休市日可能包含多天。
        观测日和首次披露时刻可能不同，相关性不能证明因果或预测收益。</small>
    </section>
  }

  // The cursor reads the same plotted rows, not a second calendar join or
  // a recalculation from the chosen day. Re-anchor to a date on refresh.
  function DailyReader({data,mixed}) {
    const {dates,values,labels,colors}=data
    const [chosen,setChosen]=React.useState(null)
    const selected=chosen===null ? -1 : dates.indexOf(chosen)
    const index=selected<0 ? dates.length-1 : selected
    const date=dates[index]
    return <details className="dailyReader">
      <summary>逐日读数</summary>
      <div className="readerLine">
        <time dateTime={date}>{date}</time>
        <small>{index+1} / {dates.length} 期</small>
        <input type="range" min="0" max={dates.length-1} value={index} aria-label="选择图表观测日"
          aria-valuetext={dateIndexText(date,index,dates.length)} onChange={e=>setChosen(dates[+e.target.value])}/>
      </div>
      <div className="readerData" aria-live="polite" aria-atomic="true">
        {labels.map((label,i)=><div key={i}>
          <span><i style={{background:colors[i]}}/>{label}</span>
          <b>{signed(values[i][index],mixed?3:4,mixed?'σ':'%')}</b>
        </div>)}
      </div>
      <small>{mixed?'标准分按整个区间计算。':'累计涨跌以 '+dates[0]+' 为基准。'}拖动或用方向键逐日查看，不改变图表区间。</small>
    </details>
  }

  function Regular({m:market, now, full, go, selection:state, update, backToBrief, briefReturnLabel, query, homeDrilldowns=false}) {
    const similarReturn=homeDrilldowns ? 'home:comparison-similar' : undefined
    const correlationReturn=homeDrilldowns ? 'home:comparison-correlation' : undefined
    const [marks, setMarks] = React.useState(!!full)
    const [detail,setDetail]=React.useState(null)
    const activePeriod=React.useRef(null)
    const wasOpen=React.useRef(false)
    const {assets,hidden,days,through,chartFrom,chartTo}=state
    const locked=!!chartFrom && !!chartTo
    const {series,records}=React.useMemo(()=>checkedInputs(market,assets,now,through),
      [market,assets.join(),now,through])
    const visible = visibleAssets(state)
    const name = key => names[key] || series[key].name
    const basketIssues=comparisonIssues(series,assets)
    const issues=locked ? basketIssues : comparisonIssues(series,visible)
    const hold=comparisonIssueText(issues,name,locked?'锁定资产组':'当前选择')
    const completeBasket=!basketIssues.missing.length && !basketIssues.metadata.length
    const {dates,values,lockMissing}=React.useMemo(()=>hold ? {dates:[],values:[],lockMissing:locked}
      : plotWindow(series,assets,visible,state),[series,assets.join(),visible.join(),days,chartFrom,chartTo,hold,locked])
    const all=React.useMemo(()=>hidden.length
      ? (completeBasket ? common(assets.map(k=>series[k]),days).dates : []) : dates,
      [series,assets.join(),days,hidden.length,dates,completeBasket])
    const originalSpan=locked ? [chartFrom,chartTo] : dateSpan(all)
    const changed=!locked && hidden.length>0 && !!originalSpan && dates.length>=2 && dates.join()!==all.join()
    const note=checkedNote(records,visible,dates)
    const calendarNote=calendarDependencyNote(records,hidden,dates,locked,name)
    const mixed = !hold && !lockMissing && visible.some(key => metricMode(key,series[key]) !== 'ret')
    const chart=React.useMemo(()=>plotValues(values,mixed),[values,mixed])
    const shortage=dates.length<2 && !locked && !hold
    const suggestion=React.useMemo(()=>shortage && mainRecovery(series,visible,days,ranges),
      [series,visible.join(),days,shortage])
    const low=shortage ? lowFrequencySubset(series,visible,days) : []
    // A background refresh may have removed the original dialog trigger.
    React.useLayoutEffect(()=>{
      if (wasOpen.current && !detail && dates.length<2) activePeriod.current?.focus()
      wasOpen.current=!!detail
    },[detail,dates.length])
    const choose = keys => update({assets:keys, hidden:[], through:null})
    const presets=full ? ['nasdaq','gold','usd','real','globalm2','etf','liquidity']
      .filter(key=>series[key]?.points.length)
      .map(key=>({keys:['btc',key],label:'BTC / '+name(key)})) : []
    if (full && ['qqq','nvda','tech'].every(key=>series[key]?.points.length))
      presets.push({keys:['qqq','nvda','tech','btc'],label:'QQQ / NVDA / XLK / BTC'})
    const preset=presets.find(choice=>choice.keys.join()===visible.join())
    const annotations=useAnnotations(full && marks && events,dates)
    const pair = visible.slice(0,2)
    const plotted={values:chart,dates,seriesKeys:visible,labels:visible.map(name),colors:visible.map(k=>palette[assets.indexOf(k)])}
    const drawing=!hold && dates.length>=2
    const trace=useSeriesFocus(visible,plotted.colors,drawing)
    const painted=new Map(visible.map((key,i)=>[key,trace.paint[i]]))
    const PlotChart=full ? Chart : HomeChart
    const legend=React.useRef(null)
    React.useLayoutEffect(()=>{
      const node=legend.current
      if (!node || full || !drawing || !globalThis.ResizeObserver) return
      // A multi-row legend stays in the document flow. Observe wrapping,
      // not scroll, so changing assets, fonts or zoom cannot hide the plot.
      const size=new ResizeObserver(()=>{
        const first=node.querySelector('button')
        node.toggleAttribute('data-single-row',!!first && node.clientHeight<=first.offsetHeight+1)
      })
      size.observe(node)
      return ()=>{
        size.disconnect()
        node.removeAttribute('data-single-row')
      }
    },[full,drawing])
    function recoverMain(trigger,patch,moveFromRetained=false) {
      updateWithLocalFocus(trigger,()=>update(patch),()=>activePeriod.current,{moveFromRetained})
    }
    function remove(key,index) {
      const next=removeAsset(state,key)
      update(next)
      // Removing the paired asset can remount this route. Focus the next
      // removal control, or the picker when only one asset remains.
      requestAnimationFrame(()=>{
        const buttons=document.querySelectorAll('.compare .removeSeries')
        const target=buttons[Math.min(index,buttons.length-1)] || document.querySelector('.compare .selectAdd select')
        target?.focus()
      })
    }
    return <>
      <section className="panel compare" ref={annotations.container} data-full={full||undefined} tabIndex={-1} aria-label="多资产联动图表" onFocus={e=>revealFocus(e.target)}>
        <div className="row head">
          <h2><CompareIcon/>多资产联动</h2>
          {full && globalThis.history?.state?.tidalFrom?.sectorContext && <button type="button" className="textlink"
            onClick={()=>backTo('cross')}>← 返回行业对照</button>}
          {backToBrief && (query || briefReturnLabel) && <button type="button" className="textlink backToBrief" onClick={backToBrief}>
            {briefReturnLabel || '回到研判 ↑'}
          </button>}
          {dates.length>=2 && <button className="expandChart" aria-haspopup="dialog" onClick={e=>{
            e.currentTarget.focus({preventScroll:true})
            setDetail({...plotted,mixed,events:full && marks && events,raw:values,note:[note,calendarNote].filter(Boolean).join(' · '),batch:records[visible[0]].snapshotAt})
          }}>放大图表</button>}
          <div className="seg">
            {[...ranges].map(([n,label]) => (full || n <= 365 || days === n) &&
              <button key={n} ref={days===n ? activePeriod : null} aria-pressed={days===n} onClick={()=>update({days:n})}>{label}</button>)}
          </div>
        </div>
        <div className="chartBasis">
          <span>{days} 个自然日窗口 · {issues.metadata.length && !issues.missing.length
            ? '共同观测日待核实' : dates.length+' 个共同观测日'}</span>
          <span>{hold || lockMissing ? '图表口径待核实' : mixed ? '区间标准分（σ）' : '区间累计涨跌幅'}
            {dates.length>1 && <> · {dates[0]} 至 {dates.at(-1)} · {mixed?'全段标准化':'首日为基准'}</>}</span>
        </div>
        {note && <p className="trustNote">{note}</p>}
        {calendarNote && <p className="trustNote" data-calendar-dependency="locked">{calendarNote}</p>}
        {mixed && <p className="chartUnitNote">不同口径用标准分同图：（原值 − 各自区间均值）÷ 各自标准差。σ 不是涨跌幅；全段相同记 0。</p>}
        {originalSpan && <div className="chartLock">
          {locked ? <small>已锁定 {chartFrom} 至 {chartTo} · {lockMissing
            ? '原资产组共同日待核实' : '仍按原资产组共同日，显隐不改日期'}</small>
            : changed ? <small>已按可见资产重算：{chartRebaseNote(all,dates,mixed)}。不是报价更新。</small>
            : null}
          <button className="textlink" data-locked={locked} onClick={e=>locked
            ? recoverMain(e.currentTarget,{chartFrom:null,chartTo:null})
            : update({chartFrom:originalSpan[0],chartTo:originalSpan[1]})}>
            {locked?'解除窗口锁定':'锁定原窗口'}</button>
        </div>}
        {through && <div className="wrap cutoff">
          <small>比较截止日 {through} · 只使用当日及以前的观测</small>
          <button className="textlink" onClick={()=>update({through:null})}>恢复最新</button>
        </div>}
        {presets.length>0 && <>
          <div className="wrap pills chartPresets">
            {presets.map(choice=><button key={choice.keys.join()} onClick={()=>choose(choice.keys)}
              aria-pressed={choice===preset}>{choice.label}</button>)}
          </div>
          <label className="chartPresetSelect">
            <span>{preset?.label || '自选组合'}</span>
            <select aria-label="更换组合" value="" onChange={e=>choose(presets[+e.target.value].keys)}>
              <option value="" disabled>更换组合</option>
              {presets.map(({keys,label},i)=><option key={keys.join()} value={i}>{label}</option>)}
            </select>
          </label>
        </>}
        <div className="compareFrame">
          <div className="wrap legend" ref={legend}>
            {assets.map((key,index)=>{
              const active = !hidden.includes(key)
              const row=values[visible.indexOf(key)]
              const swatch=trace.enabled&&drawing&&active&&(!trace.active||trace.active===key)
              return <span key={key} className="inline">
                <button aria-pressed={active} disabled={active && visible.length===1}
                  data-trace-emphasis={trace.active===key||undefined}
                  onClick={()=>update({hidden: active ? [...hidden,key] : hidden.filter(k=>k!==key)})}>
                  <i data-trace-swatch={swatch||undefined} style={{background:swatch?painted.get(key):palette[index]}}/>{name(key)}
                  {!series[key]?.points?.length && <small>缺少有效读数</small>}
                  {!mixed && active && dates.length>1 && <em style={{color:palette[index]}}>
                    {returnLabel(pct(row[0],row.at(-1)),1)}</em>}
                </button>
                {full && assets.length > 1 && <button className="removeSeries" aria-label={'移除'+name(key)}
                  onClick={()=>remove(key,index)}>×</button>}
              </span>
            })}
            {full && assets.length < 6 && <label className="selectAdd">＋ 添加指标
              <select aria-label="添加联动指标" value="" onChange={e=>update({assets:[...assets,e.target.value]})}>
                <option value="" disabled>添加指标</option>
                {Object.entries(series).filter(([key,s])=>!assets.includes(key) && s?.points?.length>1 && isKnownMarketSeries(key,market))
                  .map(([key,s])=><option key={key} value={key}>{globalInfo(key)?.name || s.name}</option>)}
              </select>
            </label>}
          </div>
          <SeriesFocus controller={trace} keys={visible} labels={plotted.labels}/>
          {drawing ? <PlotChart {...plotted} legendRef={full?undefined:legend} colors={trace.paint} kind={mixed?'sigma':'percent'} unit={mixed ? 'σ' : '%'} h={full ? 320 : 'clamp(208px,21vw,312px)'} marks={annotations.lines}
            axes={(x,y)=>detailAxes(x,y,mixed)} formatValue={v=>signed(v,mixed?3:4,mixed?'σ':'%')}/> :
            <div className="empty mainEmpty">
              {hold ? <span role="status">{hold}，暂停主图。{locked
                ? '已保留原资产与区间。' : '不会替换资产。'}</span>
                : lockMissing ? <span role="status">锁定端点缺少共同读数，暂停计算。可解除锁定。</span>
                : '共同观测点不足：主图至少需要 2 个共同日。只有 '+dates.length+' 个，不补齐休市日或未披露数据。'}
              {shortage && <div className="wrap">
                {suggestion && <button className="textlink" onClick={e=>recoverMain(e.currentTarget,{days:suggestion.days},true)}>
                  主图扩至{suggestion.name}（{suggestion.count} 个共同日）</button>}
                {low.length>0 && <button className="textlink" onClick={e=>recoverMain(e.currentTarget,{assets:assets.filter(k=>!low.includes(k)),
                  hidden:hidden.filter(k=>!low.includes(k))},true)}>移除低频项：{low.map(name).join('、')}</button>}
                {!suggestion && !low.length && <small>更长区间仍不足。可换资产组合。</small>}
              </div>}
            </div>}
        </div>
        {detail && <ChartDialog data={detail} close={()=>setDetail(null)}/>}
        <div className="compareTools">
          <div className="row foot matchLinks">
            <button className="textlink" data-return={similarReturn}
              onClick={()=>go('replay','similar',{matchDate:through},similarReturn)}>历史相似行情 ↗</button>
            <button className="textlink" data-return="sectors"
              onClick={()=>go('cross','sectors',{basis:'snapshot',sectorDays:!full&&!query?30:days},'sectors')}>美股行业对照 ↗</button>
            {full ? <label><input type="checkbox" checked={marks} onChange={()=>setMarks(!marks)}/> 事件标记</label>
              : <button className="textlink" data-return={correlationReturn}
                onClick={()=>go('cross',undefined,undefined,correlationReturn)}>相关性分析 ↗</button>}
          </div>
          <EventList rows={annotations.rows}/>
          <div className="compareDetails">
            {dates.length>1 && <DailyReader data={plotted} mixed={mixed}/>}
            <details className="quoteAudit">
              <summary>数据来源与频率</summary>
              <small>普通联动按共同观测日截取，未必是收盘；行业快照只用收盘序列。下列为各源末次标记，不代表图中每一点的采集时刻。</small>
              {(locked ? assets : visible).map(key=>{
                const unverified=records[key].seriesIssue && !records[key].points.length
                const unit=!unverified && !series[key]?.points?.length && comparisonDeclaredUnit(market[key])
                return <div key={key}>
                  {locked && hidden.includes(key) && <small>未绘制 · 仅约束锁定日历</small>}
                  {unverified ? <small>{name(key)} · {records[key].seriesIssue}</small> : <Provenance record={records[key]}/>}
                  {unit && <small>快照标注单位：{unit} · 暂无有效读数，不参与计算</small>}
                  {!unverified && market[key] && <Source m={market} id={key}/>}
                </div>
              })}
            </details>
          </div>
        </div>
      </section>
      {full && (pair.length===2 ? <Correlation pair={pair} series={series} records={records} mainDates={dates} name={name} state={state} update={update}/>
        : <p className="notice">至少显示两个指标才能计算相关性。</p>)}
    </>
  }
  const Sectors=createSectors({React,Chart})
  return function Comparison(props) {
    if (props.full && props.focus==='sectors') return <Sectors {...props}/>
    return <Regular {...props}/>
  }
}

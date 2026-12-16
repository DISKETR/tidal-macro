import {createSectors} from './sectorView.jsx'
import {comparisonInputs,comparisonNote} from './observation.js'
import {createObservationView} from './observationView.jsx'
import {detailAxes} from './chartWindow.js'
import {createHomeChart} from './homeChart.jsx'
import {revealFocus} from './focus.js'
import {comparisonIssues,comparisonIssueText,comparisonDeclaredUnit,pausedPair} from './compareReadiness.js'
import {isKnownMarketSeries} from './market.js'
import {common, pct, fmt, signed, names, palette} from '../lib/research.ts'
import {ranges, windows, visibleAssets, paired, rangeSuggestion, metricMode, removeAsset} from './state.js'

const modes = {level:'当期净流量', diff:'一阶差分', ret:'收益率'}
const standardize = (values) => {
  const mean = values.reduce((sum,v) => sum + v,0) / values.length
  const sd = Math.sqrt(values.reduce((sum,v) => sum + (v-mean)**2,0) / values.length)
  return values.map(v => sd ? +((v-mean)/sd).toFixed(3) : 0)
}

export function createComparison({React, Chart, ChartDialog, Source, CompareIcon, events}) {
  const HomeChart=createHomeChart({React,events})
  const {Provenance}=createObservationView(React)
  function Correlation({series, records, pair, name, state, update}) {
    const {window, lag} = state
    const hold=comparisonIssueText(comparisonIssues(series,pair),name,'当前配对')
    const result = React.useMemo(() => hold ? pausedPair : paired(series, pair, state),
      [series, pair.join(), state.days, window, lag, hold])
    const {count, value, dates, rolling} = result
    const note=comparisonNote(records,pair,dates)
    const points = rolling.filter(Number.isFinite)
    const small = count < 20
    const suggestion = React.useMemo(() => !hold && count < window && rangeSuggestion(series, pair, state),
      [series, pair.join(), state.days, window, lag, count, hold])
    const shorter = windows.filter(n => n <= count).at(-1)
    return <section className="panel correlation">
      <div className="row head">
        <h2>相关性 · {name(pair[0])} / {name(pair[1])}</h2>
        <span className={'coefficient' + (small ? ' limited' : '')}>
          全段 r = {fmt(value,3)} · 有效配对 {count} 组
          {hold ? ' · 暂停，口径待核实' : count < 3 ? ' · 数据不足' : !Number.isFinite(value) ? ' · 序列无变动，无法计算'
            : small ? ' · 小样本，结果易波动' : ' · 仅作区间描述'}
        </span>
      </div>
      {note && <p className="trustNote">{note}</p>}
      {hold ? <p className="desc" role="status">{hold}。暂停相关性计算。</p> :
        <p className="desc">仅比较前两条可见序列，独立按这两项的共同观测日配对。
        {pair.map((key,i) => name(key) + '用' + modes[result.modes[i]]).join('，')}。
        {dates.length > 0 && <>观测区间 {dates[0]} 至 {dates.at(-1)}。</>}
        少于 20 组标为小样本，达到 20 组也不代表关系稳定。</p>}
      <div className="wrap rollControls">
        <label>滚动窗口 <select aria-label="滚动窗口" value={window} onChange={e=>update({window:+e.target.value})}>
          {windows.map(n=><option value={n} key={n}>{n} 期</option>)}
        </select></label>
        <label>{name(pair[1])} 领先 <input type="range" min="-10" max="10" value={lag}
          onChange={e=>update({lag:+e.target.value})}/> {lag} 期</label>
        <small>{points.length} 个有效滚动值</small>
      </div>
      {!hold && (count < window ? <div className="rollNotice">
        滚动窗口需要 {window} 组，当前仅 {count} 组。全段系数不使用滚动窗口。
        <div className="wrap">
          {suggestion ? <button className="textlink" onClick={()=>update({days:suggestion.days})}>
            扩至{suggestion.name}（{suggestion.count} 组）</button> : <small>现有更长区间也无法计算该窗口。</small>}
          {shorter && <button className="textlink" onClick={()=>update({window:shorter})}>改用 {shorter} 期窗口</button>}
        </div>
      </div> : points.length > 1 ? <Chart dates={dates} labels={['滚动相关系数']} values={[rolling]} h={170}/>
        : <p>{points.length ? '仅一个有效窗口，r = ' + fmt(points[0],3) + '，无法形成趋势。'
          : '窗口内缺少变动，无法计算滚动系数。'}</p>)}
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
        <input type="range" min="0" max={dates.length-1} value={index} aria-label="选择图表观测日"
          aria-valuetext={date} onChange={e=>setChosen(dates[+e.target.value])}/>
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

  function Regular({m:market, now, full, go, selection:state, update, backToBrief, query}) {
    const [marks, setMarks] = React.useState(!!full)
    const [detail,setDetail]=React.useState(null)
    const activePeriod=React.useRef(null)
    const wasOpen=React.useRef(false)
    const {assets, hidden, days, through} = state
    const {series,records}=React.useMemo(()=>comparisonInputs(market,assets,now,through),
      [market,assets.join(),now,through])
    const visible = visibleAssets(state)
    const name = key => names[key] || series[key].name
    const issues=comparisonIssues(series,visible)
    const hold=comparisonIssueText(issues,name,'当前选择')
    const {dates, values} = React.useMemo(() => hold ? {dates:[],values:[]} : common(visible.map(k=>series[k]), days),
      [series,days,visible.join(),hold])
    const note=comparisonNote(records,visible,dates)
    const mixed = !hold && visible.some(key => metricMode(key,series[key]) !== 'ret')
    const chart = values.map(row => mixed ? standardize(row) : row.map(v => +pct(row[0],v).toFixed(4)))
    // A background refresh may have removed the original dialog trigger.
    React.useLayoutEffect(()=>{
      if (wasOpen.current && !detail && dates.length<2) activePeriod.current?.focus()
      wasOpen.current=!!detail
    },[detail,dates.length])
    const choose = keys => update({assets:keys, hidden:[], through:null})
    const pair = visible.slice(0,2)
    const plotted={values:chart,dates,labels:visible.map(name),colors:visible.map(k=>palette[assets.indexOf(k)])}
    const PlotChart=full ? Chart : HomeChart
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
      <section className="panel compare" tabIndex={-1} aria-label="多资产联动图表" onFocus={e=>revealFocus(e.target)}>
        <div className="row head">
          <h2><CompareIcon/>多资产联动</h2>
          {backToBrief && query && <button className="textlink backToBrief" onClick={backToBrief}>回到研判 ↑</button>}
          {dates.length>=2 && <button className="expandChart" aria-haspopup="dialog" onClick={e=>{
            e.currentTarget.focus({preventScroll:true})
            setDetail({...plotted,mixed,marks,raw:values,note,batch:records[visible[0]].snapshotAt})
          }}>放大图表</button>}
          <div className="seg">
            {[...ranges].map(([n,label]) => (full || n <= 365 || days === n) &&
              <button key={n} ref={days===n ? activePeriod : null} aria-pressed={days===n} onClick={()=>update({days:n})}>{label}</button>)}
          </div>
        </div>
        <div className="chartBasis">
          <span>{hold ? '图表口径待核实' : mixed ? '区间标准分（σ）' : '区间累计涨跌幅'} · {
            issues.metadata.length && !issues.missing.length ? '共同观测日待核实' : dates.length+' 个共同观测日'}</span>
          {dates.length>1 && <span>{dates[0]} 至 {dates.at(-1)} · {mixed?'全段标准化':'首日为基准'}</span>}
        </div>
        {note && <p className="trustNote">{note}</p>}
        {through && <div className="wrap cutoff">
          <small>比较截止日 {through} · 只使用当日及以前的观测</small>
          <button className="textlink" onClick={()=>update({through:null})}>恢复最新</button>
        </div>}
        {full && <div className="wrap pills">
          {['nasdaq','gold','usd','real','globalm2','etf','liquidity'].filter(key=>series[key]?.points.length).map(key=>
            <button key={key} onClick={()=>choose(['btc',key])} aria-pressed={visible.join() === 'btc,'+key}>
              BTC / {name(key)}</button>)}
          {['qqq','nvda','tech'].every(key=>series[key]?.points.length) &&
            <button onClick={()=>choose(['qqq','nvda','tech','btc'])} aria-pressed={visible.join()==='qqq,nvda,tech,btc'}>
              QQQ / NVDA / XLK / BTC</button>}
        </div>}
        <div className="wrap legend">
          {assets.map((key,index)=>{
            const active = !hidden.includes(key)
            return <span key={key} className="inline">
              <button aria-pressed={active} disabled={active && visible.length===1}
                onClick={()=>update({hidden: active ? [...hidden,key] : hidden.filter(k=>k!==key)})}>
                <i style={{background:palette[index]}}/>{name(key)}
                {!mixed && active && dates.length>1 && <em style={{color:palette[index]}}>
                  {signed(chart[visible.indexOf(key)].at(-1),1)}</em>}
              </button>
              {full && assets.length > 1 && <button className="removeSeries" aria-label={'移除'+name(key)}
                onClick={()=>remove(key,index)}>×</button>}
            </span>
          })}
          {full && assets.length < 6 && <label className="selectAdd">＋ 添加指标
            <select aria-label="添加联动指标" value="" onChange={e=>update({assets:[...assets,e.target.value]})}>
              <option value="" disabled>添加指标</option>
              {Object.entries(series).filter(([key,s])=>!assets.includes(key) && s?.points?.length>1 && isKnownMarketSeries(key,market))
                .map(([key,s])=><option key={key} value={key}>{s.name}</option>)}
            </select>
          </label>}
        </div>
        {hold ? <div className="empty"><span role="status">{hold}。暂停主图；不会替换资产。</span></div> :
          <PlotChart {...plotted} kind={mixed?'sigma':'percent'} unit={mixed ? 'σ' : '%'} h={full ? 320 : 'clamp(208px,21vw,312px)'} marks={marks}
            axes={(x,y)=>detailAxes(x,y,mixed)} formatValue={v=>signed(v,mixed?3:4,mixed?'σ':'%')}/>}
        {detail && <ChartDialog data={detail} close={()=>setDetail(null)}/>}
        <div className="row foot matchLinks">
          <button className="textlink" onClick={()=>go('replay','similar',{matchDate:through})}>历史相似行情 ↗</button>
          <button className="textlink" data-return="sectors"
            onClick={()=>go('cross','sectors',undefined,'sectors')}>美股行业对照 ↗</button>
          {full ? <label><input type="checkbox" checked={marks} onChange={()=>setMarks(!marks)}/> 事件标记</label>
            : <button className="textlink" onClick={()=>go('cross')}>相关性分析 ↗</button>}
        </div>
        {dates.length>1 && <DailyReader data={plotted} mixed={mixed}/>}
        <details className="quoteAudit">
          <summary>数据来源与频率</summary>
          <small>普通联动按共同观测日截取，未必是收盘；行业快照只用收盘序列。下列为各源末次标记，不代表图中每一点的采集时刻。</small>
          {visible.map(key=>{
            const unit=!series[key]?.points?.length && comparisonDeclaredUnit(market[key])
            return <div key={key}>
              <Provenance record={records[key]}/>
              {unit && <small>快照标注单位：{unit} · 暂无有效读数，不参与计算</small>}
              {market[key] && <Source m={market} id={key}/>}
            </div>
          })}
        </details>
      </section>
      {full && (pair.length===2 ? <Correlation pair={pair} series={series} records={records} name={name} state={state} update={update}/>
        : <p className="notice">至少显示两个指标才能计算相关性。</p>)}
    </>
  }
  const Sectors=createSectors({React,Chart})
  return function Comparison(props) {
    if (props.full && props.focus==='sectors') return <Sectors {...props}/>
    return <Regular {...props}/>
  }
}

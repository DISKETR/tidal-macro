import {availablePeriods,closelySpacedYears,historyAxes,historyYearMarks,numericTick} from './historyAxes.js'
import {currentReadingIndex,findHistoryReading,readingAnchor,readingAt} from './historyReading.js'

export function createHistoryChart(React,Chart) {
  function HistoryPeriods({count,period,choose}) {
    if (!count) return null
    return <div className="seg historyPeriods" role="group" aria-label="历史图表期数">
      {availablePeriods(count).map(({size,requests})=><button key={requests[0]} aria-pressed={requests.includes(period)}
        data-history-periods={requests.join(',')} onClick={()=>choose(requests.includes(period) ? period : requests.at(-1))}>
        {requests.length===1 ? requests[0]+' 期' : requests[0]+'–'+requests.at(-1)+' 期 · 同为 '+size+' 期'}
      </button>)}
    </div>
  }

  function HistoryReadings({points,label,unit}) {
    const [open,setOpen]=React.useState(false)
    const [anchor,setAnchor]=React.useState(null)
    const [query,setQuery]=React.useState('')
    const [lookupFailed,setLookupFailed]=React.useState(false)
    const index=open ? currentReadingIndex(points,anchor) : -1
    const item=open ? readingAt(points,index,unit) : null
    const total=points.length, position=item && '第 '+(index+1)+' / '+total+' 期'
    const empty=!total, fixed=empty || (!!item && total===1)
    const offered=React.useRef(false)
    // A collapsed summary may itself be focused when data disappears.
    // Retain only this visit's offered control, never a prior value.
    React.useLayoutEffect(()=>{if(!empty) offered.current=true},[empty])
    // A failed lookup describes the current release only; do not claim a
    // date is still absent after fresh data supplies it.
    const invalid=open && !empty && lookupFailed && findHistoryReading(points,query)<0
    function choose(next) {
      const selection=readingAnchor(points,next)
      if (!selection) return
      setAnchor(selection)
      setLookupFailed(false)
    }
    if (empty && !open && !offered.current) return null
    return <details className="historyReadings" onToggle={event=>setOpen(event.currentTarget.open)}>
      <summary aria-label={'逐期核对：'+label}>逐期核对</summary>
      {open && <>
        <p className="historyExact" role="status" aria-atomic="true">
          {item ? <>{item.isDate ? <time dateTime={item.label}>{item.label}</time> : <span>{item.label}</span>}
            {' · '}{position}{' · '}<strong>{item.text}</strong></>
            : total ? '原选观测已不在本窗口。请选择仍有记录的日期或期号。' : '本窗口暂无观测，未显示任何读数。'}
        </p>
        {/* Keep the reader's actual focused controls throughout a passive
            publication. Zero means no selection, and only appears outside
            the real 1…n indices when the chosen observation is absent. */}
        <label className="historyScrubber">观测期次
          <input type="range" min={item ? 1 : 0} max={total} value={index+1}
            aria-disabled={fixed || undefined} data-unselected={!item || undefined}
            aria-valuetext={item ? item.label+' · '+position : empty ? '暂无观测' : '未选定：原观测已不在本窗口'}
            onChange={event=>{if(!fixed) choose(Number(event.target.value)-1)}}/>
        </label>
        <div className="historyReadingControls" role="group" aria-label="逐期核对导航">
          <button type="button" onClick={()=>{if (!empty && index!==0) choose(0)}} aria-disabled={empty || index===0}>首期</button>
          <button type="button" onClick={()=>{if (item) choose(index-1)}} aria-disabled={!item || index===0}>上一期</button>
          <button type="button" onClick={()=>{if (item) choose(index+1)}} aria-disabled={!item || index===total-1}>下一期</button>
          <button type="button" onClick={()=>{if (!empty && index!==total-1) choose(total-1)}} aria-disabled={empty || index===total-1}>末期</button>
        </div>
        <form className="historyLookup" onSubmit={event=>{
          event.preventDefault()
          if (empty) return
          const next=findHistoryReading(points,query)
          if (next>=0) choose(next)
          else setLookupFailed(true)
        }}>
          <label>观测日期或期号
            <input type="text" value={query} placeholder="YYYY-MM-DD 或期号" autoComplete="off"
              readOnly={empty} aria-disabled={empty || undefined} aria-invalid={invalid || undefined}
              onChange={event=>{if(!empty){setQuery(event.target.value);setLookupFailed(false)}}}/>
          </label>
          <button type="submit" aria-disabled={empty || undefined}>查找</button>
        </form>
        {invalid && <p className="historyReadingNotice" role="status">
          {!query.trim() ? '请输入观测日期或期号。' : /^\d+$/.test(query.trim())
            ? '请填写 1–'+total+' 内的期号。' : '此日期没有可唯一定位的观测。'}
          {item && '仍显示原选读数。'}
        </p>}
      </>}
    </details>
  }

  function HistoryChart({points,period,label,unit,seriesId=label,h=330,bar=false,showEmpty=true}) {
    const count=points.length
    const [from]=points[0] || []
    const [to]=points.at(-1) || []
    const dates=points.map(([date])=>date)
    const years=historyYearMarks(dates)
    const suffix=unit==='%' ? '%' : unit ? ' '+unit : ''
    return <div className="historyChart" data-market-flow={bar && seriesId==='etf'?'':undefined}>
      {(count>0 || showEmpty) && <p className="historySpan"><b>实际 {count} 期</b>
        {count < period && <> / 请求 {period} 期</>}
        {from && <> · {from}{to!==from && ' 至 '+to}</>}
        {unit && <> · 单位：{unit}</>}
      </p>}
      {count>1 ? <Chart dates={dates} values={[points.map(([,value])=>value)]}
        labels={[label]} unit={unit} bar={bar} axes={historyAxes} formatValue={v=>numericTick(v)+suffix} h={h}/>
        : count===1 ? <p>仅有一次观测，无法绘制连续走势。</p> : showEmpty ? <p>暂无可核对的历史观测。</p> : null}
      {years.length>0 && <div className="historyYearAxis" data-dense={closelySpacedYears(years,count)}>
        <span aria-hidden="true">横轴观测年份：</span>
        <ol aria-label="横轴观测年份" role="list">{years.map(({year})=><li key={year}>{year}</li>)}</ol>
      </div>}
      <HistoryReadings key={JSON.stringify([seriesId,period])} points={points} label={label} unit={unit}/>
    </div>
  }
  return {HistoryChart,HistoryPeriods}
}

import {availablePeriods,closelySpacedYears,historyAxes,historyYearMarks,numericTick} from './historyAxes.js'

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

  function HistoryChart({points,period,label,unit,h=330,bar=false}) {
    const count=points.length
    const [from]=points[0] || []
    const [to]=points.at(-1) || []
    const dates=points.map(([date])=>date)
    const years=historyYearMarks(dates)
    const suffix=unit==='%' ? '%' : unit ? ' '+unit : ''
    return <div className="historyChart">
      <p className="historySpan"><b>实际 {count} 期</b>
        {count < period && <> / 请求 {period} 期</>}
        {from && <> · {from}{to!==from && ' 至 '+to}</>}
        {unit && <> · 单位：{unit}</>}
      </p>
      {count>1 ? <Chart dates={dates} values={[points.map(([,value])=>value)]}
        labels={[label]} unit={unit} bar={bar} axes={historyAxes} formatValue={v=>numericTick(v)+suffix} h={h}/>
        : count===1 ? <p>仅有一次观测，无法绘制连续走势。</p> : <p>暂无可核对的历史观测。</p>}
      {years.length>0 && <div className="historyYearAxis" data-dense={closelySpacedYears(years,count)}>
        <span aria-hidden="true">横轴观测年份：</span>
        <ol aria-label="横轴观测年份" role="list">{years.map(({year})=><li key={year}>{year}</li>)}</ol>
      </div>}
    </div>
  }
  return {HistoryChart,HistoryPeriods}
}

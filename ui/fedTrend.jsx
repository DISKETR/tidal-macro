import {fedTrend} from './fedTrend.js'
import {bjTime} from './freshness.js'
import {useEntryState} from './visit.js'

const outcomes=[['cut','降息'],['hold','持平'],['hike','加息']]
const band=base=>(base/100).toFixed(2)+'%–'+((base+25)/100).toFixed(2)+'%'
const signed=value=>(value>0?'+':'')+value.toFixed(2)

export function createFedTrend(React) {
  // Keep the feed's observation slots, including dates missing this meeting.
  // Separate columns never interpolate between different policy bands.
  function History({watch,rows,current,prior,choose}) {
    const byDate=new Map(rows.map(row=>[row.date,row]))
    const days=[...watch.history,current]
    const width=days.length*10
    // A single click target keeps touch hit testing out of adjacent empty
    // slots. Leave scrolling and pinch gestures entirely to the browser.
    function pick(event) {
      const box=event.currentTarget.getBoundingClientRect()
      const index=Math.floor((event.clientX-box.left)*days.length/box.width)
      const day=byDate.get(days[index]?.date)
      if (day) choose(day)
    }
    return <div className="fedHistory">
      <svg viewBox={'0 0 '+width+' 108'} preserveAspectRatio="none" role="img" onClick={pick}
        aria-label="各观测日定价，从下至上为降息、持平、加息。可用选择日期查看数值。">
        {days.map(({date},index)=>{
          const day=date===current.date?current:byDate.get(date)
          if (!day) return null
          const x=index*10+1, active=day===prior
          return <g key={day.date} data-observation={day.date} data-selected={active}>
            <title>{day.date+' · '+band(day.base)+' · '+outcomes.map(([k,name])=>name+' '+day[k]+'%').join(' · ')}</title>
            <rect x={x} y={100-day.cut} width="8" height={day.cut} fill="var(--cut)"/>
            <rect x={x} y={day.hike} width="8" height={day.hold} fill="var(--hold)"/>
            <rect x={x} y="0" width="8" height={day.hike} fill="var(--hike)"/>
            {active && <>
              <rect x={x} y="1" width="8" height="98" fill="none" stroke="currentColor"
                strokeWidth="2" vectorEffect="non-scaling-stroke"/>
              <rect x={x-1} y="102" width="10" height="6" fill="var(--focus)"/>
            </>}
            {day!==current && <rect x={x-1} width="10" height="108" fill="transparent" cursor="pointer"/>}
          </g>
        })}
        {days.map((day,i)=>i>0 && day.base!==days[i-1].base &&
          <rect key={day.date} x={i*10-0.4} width=".8" height="100" fill="currentColor">
            <title>{day.date+' 基准变为 '+band(day.base)}</title>
          </rect>)}
      </svg>
      <div className="fedAxis"><span>{watch.history[0].date}</span>
        <span>点柱对照 · {rows.length} 条历史</span>
        <span>{current.date}</span>
      </div>
    </div>
  }

  function Compare({watch,meeting,scope,current,rows}) {
    const [saved,save]=useEntryState(React,'fedComparison',null)
    const [open,setOpen]=React.useState(false)
    const picker=React.useRef(null)
    const prior=(saved?.scope===scope && rows.find(row=>row.date===saved.date)) || rows.at(-1)
    function choose(row) {
      if (row) save({scope,date:row.date})
      setOpen(false)
      if (open) picker.current?.focus()
    }
    return <section className="fedTrend" aria-label="同场会议定价变化"
      data-meeting={meeting} data-current={current.date} data-prior={prior.date}>
      <div className="fedTrendTitle"><h3>同场会议定价变化</h3><span>上方概览保留一位小数</span></div>
      <div className="fedChoices" onKeyDown={event=>{
        if (open && event.key==='Escape') {event.stopPropagation(); choose(null)}
      }}>
        <div className="fedSteps">
          {[1,5,20].map(n=><button key={n} type="button" data-lookback={n} disabled={rows.length<n}
            aria-pressed={!open && rows.at(-n)===prior} onClick={()=>choose(rows.at(-n))}>
            {n===1?'上一条':n+' 条前'}
          </button>)}
          <button ref={picker} type="button" data-choose-date="" aria-expanded={open}
            onClick={()=>setOpen(!open)}>{open?'收起日期':'选择日期'}</button>
        </div>
        {open && <div className="fedDates" role="group" aria-label="选择历史观测日">
          {rows.slice().reverse().map(row=><button key={row.date} type="button" data-date={row.date}
            aria-pressed={row===prior} onClick={()=>choose(row)}>{row.date}</button>)}
        </div>}
      </div>
      <div aria-live="polite" aria-atomic="true">
        <table aria-label="同场会议概率与变化">
          <thead><tr><th scope="col">方向</th>
            {[prior,current].map(row=><th scope="col" key={row.date}>
              <time dateTime={row.date}>{row.date.slice(0,4)}<wbr/>-{row.date.slice(5)}</time>
            </th>)}
            <th scope="col">变化<wbr/><span>（百分点）</span></th></tr></thead>
          <tbody>{outcomes.map(([key,name])=><tr key={key} data-outcome={key}>
            <th scope="row"><i style={{background:'var(--'+key+')'}}/>{name}</th>
            <td>{prior[key].toFixed(2)}%</td><td>{current[key].toFixed(2)}%</td>
            <td>{prior.delta?signed(prior.delta[key]):'—'}</td>
          </tr>)}</tbody>
        </table>
        {prior.delta?<div>目标区间基准 {band(current.base)}</div>:
          <div className="fedDifferent">基准不同，变化不可比
            {[prior,current].map(row=><span key={row.date}>{row.date}　{band(row.base)}</span>)}
          </div>}
      </div>
      <History {...{watch,rows,current,prior,choose}}/>
      <div className="fedAxis">
        <span>同步于 {bjTime(watch.asOf).slice(0,16)} 北京时间{watch.cached?' · 缓存':''}</span>
        <span>{[rows.length<watch.history.length && '空位缺测',
          watch.history.some(day=>day.base!==current.base) && '竖线示基准变更'].filter(Boolean).join(' · ')}</span>
      </div>
    </section>
  }

  return function FedTrend({watch,selected}) {
    const trend=fedTrend(watch,selected)
    if (!trend) return null
    const {meeting}=selected
    if (!trend.rows.length) return <div className="fedTrend" data-meeting={meeting}>暂无同场会议历史观测</div>
    const scope=[meeting,watch.viewBatch,watch.date,watch.asOf,watch.retrievedAt].join('|')
    return <Compare key={scope} scope={scope} meeting={meeting} watch={watch} {...trend}/>
  }
}

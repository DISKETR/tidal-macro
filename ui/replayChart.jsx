import {selectedCloses} from './replayTraining.js'
import {bj} from '../lib/events.ts'
import {fmt,signed} from '../lib/research.ts'
import {replayAxis} from './state.js'
import {barMinutes,isCpiCase,windows} from './cpi.js'
import {candleSeries,intervalText,markerGroups,markerTime,measure} from './candles.js'
import {createChartRange} from './chartRange.jsx'

function markerLines(groups,length) {
  if (!groups.length) return
  return {
    symbol:'none',silent:true,lineStyle:{color:'#829ebf'},
    data:groups.flatMap(group=>[...new Set(group.items.map(item=>item.slot))].map(slot=>({
      xAxis:slot,
      label:slot===group.slot ? {show:true,formatter:group.label,position:'end',distance:8,
        align:slot===0?'left':slot===length-1?'right':'center',fontSize:12,textBorderWidth:0,color:'#f7d98c'} : {show:false},
      lineStyle:slot===group.slot && group.label==='事件' ? {color:'#f3c668'} : undefined,
    }))),
  }
}

export function createReplayChart({React,events,Kline,xAxis,yAxis,Modal}) {
  const {useRange,RangeButtons,RangeInputs}=createChartRange(React)

  function Markers({groups}) {
    if (!groups.length) return <small>所选 K 线内没有收录的事件。</small>
    return <div className="candleEvents">
      <small>竖线标出事件所在 K 线，邻近标签合并。展开查看北京时间和来源。</small>
      {groups.map(({items,label},i)=><details key={i}>
        <summary>{label==='事件' ? label : '标记 '+label} · {items.length} 项　{items.length>1 ? '按时间查看明细' : items[0].title}</summary>
        <ol>{items.map((item,j)=><li key={j}>
          <time dateTime={new Date(item.stamp).toISOString()}>{markerTime(item.stamp)}</time>
          <b>{item.title}{item.anchor && ' · 本次复盘'}</b>
          <small>{item.kind}</small>
          {item.url ? <a className="textlink" href={item.url} target="_blank" rel="noreferrer">
            {item.source} ↗</a> : <small>{item.source} · 无可核对链接</small>}
        </li>)}</ol>
      </details>)}
    </div>
  }

  function Timeline({bars,base,caseName,source,minutes,id,schedule,revealed,partial}) {
    // Both layouts share one range and one chart. The keyed timeline owns
    // the dialog, so conceal or a new window also discards its plot and tooltip.
    const [expanded,setExpanded]=React.useState(false)
    const close=()=>setExpanded(false)
    const range=useRange(bars.length)
    const {start,end}=range
    const visible=bars.slice(start,end+1)
    const rows=visible.map(bar=>bar.row)
    const groups=markerGroups(events,schedule,id,visible,revealed)
    const move=measure(visible)
    const selected=selectedCloses(visible)
    const width=barMinutes[minutes]
    const labels=visible.map(({start})=>bj(start).slice(5))
    const sameDay=labels[0].slice(0,5)===labels.at(-1).slice(0,5)
    const axis=xAxis(labels)
    const chart=<section className="replayChart" aria-label="BTC/USDT 复盘 K 线">
      {expanded && <p className="chartOrigin">{caseName} · {bj(base.end)} 北京时间 · 观测窗口 {windows[minutes]}
        <br/>{source} · 事件前收盘 {fmt(base.close)} USDT</p>}
      <RangeButtons {...range}/>
      <div className="candleInfo">
        <b>每根 {width} 分钟 · 显示 {visible.length} / {bars.length} 根</b>
        <small>事件固定窗口 {windows[minutes]} · 北京时间，横轴为开盘时刻</small>
      </div>
      <Kline key={'plot-'+start+'-'+end} h={expanded?'var(--candle-height)':280}
        label={revealed?'事件锚点前后 BTC 分钟聚合 K 线':'仅事件前 BTC 分钟聚合 K 线'}
        option={{
          grid:{top:34,right:16,bottom:10,left:6,containLabel:true},
          xAxis:{...axis,boundaryGap:true,axisLabel:{...axis.axisLabel,color:'#adbed1',fontSize:12,margin:14,hideOverlap:true,
            formatter:sameDay ? value=>value.slice(6) : value=>value.replace(' ','\n')}},
          yAxis:replayAxis(yAxis(),rows),
          series:[{type:'candlestick',name:'BTC',data:rows.map(row=>row.slice(1)),
            itemStyle:{color:'#32ceab',borderColor:'#32ceab',color0:'#fa7087',borderColor0:'#fa7087'},
            markLine:markerLines(groups,visible.length)}]
        }}/>
      <RangeInputs {...range} labels={bars.map(intervalText)}/>
      <div className="candleReadout">
        <div className="row" role="status"><b>可见区间 · 所选 K 线收盘 {intervalText(selected)}</b>
          <strong className={move>0?'pos':move<0?'neg':''}>{Number.isFinite(move)?signed(move,move && Math.abs(move)<0.005 ? 6 : 2):'数据不足'}</strong>
        </div>
        {[bars[start],bars[end]].map((bar,i)=><div className="candleEnd" key={i}>
          <b>{i?'终点':'起点'}</b><span>{intervalText(bar)}</span><strong>{fmt(bar.close)} USDT</strong>
        </div>)}
        <small>拖动滑块或用方向键调整。起止均取可见完整 K 线的收盘价，时段含开盘、不含结束时刻。
          {revealed ? '事件收益另按固定分钟端点计算。' : '仅显示事件前已结束的 K 线。'}</small>
        {partial && <p className="pending">{windows[minutes]}后端点不可用。可用 K 线截至 {bj(bars.at(-1).end)}，不能据此计算完整事件收益。</p>}
      </div>
      {revealed && <Markers key={'events-'+start+'-'+end} groups={groups}/>}
    </section>
    return <>
      <div className="row candleHeader">
        <div><b>BTC/USDT　{fmt(base.close)}</b>
          <small>事件前最后完整分钟收盘 · {source}</small></div>
        <button className="expandChart" aria-haspopup="dialog" onClick={e=>{
          e.currentTarget.focus({preventScroll:true})
          setExpanded(true)
        }}>放大图表</button>
      </div>
      {expanded ? <Modal kind="chartDialog candleDialog" name="复盘 K 线大图" close={close}>
        <section className="chartSheet">
          <div className="chartHeading">
            <div>
              <h2>BTC/USDT · {revealed?'已揭晓':'仅事前'}</h2>
              <small>{windows[minutes]}窗口 · 每根 {width} 分钟 · 北京时间</small>
            </div>
            <button onClick={close} aria-label="关闭大图">关闭</button>
          </div>
          {chart}
        </section>
      </Modal> : chart}
    </>
  }

  return function Candles({event,caseName,record,minutes,now,revealed,schedule=[]}) {
    const bars=candleSeries(event,record,minutes,now,revealed)
    if (bars.length<2) return <p className="notice">价格基准或 K 线缺失、不连续或无法核对，暂停图表与区间收益。</p>
    const base=bars.find(bar=>bar.end===Date.parse(event.iso))
    const partial=revealed && bars.at(-1).end<Date.parse(event.iso)+minutes*60000
    // Reset the complete subtree, including the chart renderer and tooltip,
    // synchronously on conceal, release, case or observation-window changes.
    const source='Binance 现货'+(isCpiCase(event)?'':' · 内嵌档案，未逐根复核')
    return <Timeline key={[event.id,minutes,revealed,bars.length].join('-')} id={event.id}
      {...{bars,base,caseName,source,minutes,schedule,revealed,partial}}/>
  }
}

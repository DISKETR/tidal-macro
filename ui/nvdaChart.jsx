import {chartWindow,chartScale} from './nvdaChart.js'

const price=value=>value==null?'—':value.toFixed(2)
function shares(n) {
  if (n>=1e8) return (n/1e8).toFixed(2)+'亿'
  if (n>=1e4) return (n/1e4).toFixed(1)+'万'
  return String(n)
}
const direction=p=>p.close>p.open?'var(--market-up)':p.close<p.open?'var(--market-down)':'var(--mt)'

export function createNvdaChart(React) {
  const {useLayoutEffect,useState,useMemo,useRef,useId}=React

  function Plot({points,scale}) {
    const {x,y,right,step,ticks,volume}=scale
    const bar=Math.max(.65,step*.68)
    const labels=Math.min(points.length,1+Math.floor(step*(points.length-1)/66))
    return <>
      {ticks.map((value,i)=><g key={i}>
        <path d={`M0 ${y(value)}H${right}`} stroke="var(--line)"/>
      </g>)}
      <path d={`M0 211H${right}M0 262H${right}`} stroke="var(--line)"/>
      <text x={right+6} y="221">{shares(volume)}</text>
      {points.map((p,i)=>{
        const color=direction(p),center=x(i),top=y(Math.max(p.open,p.close))
        const height=48*p.volume/volume
        return <g key={p.date} fill={color}>
          <path d={`M${center} ${y(p.high)}V${y(p.low)}`} stroke={color} strokeWidth={Math.min(1,bar)}/>
          <rect x={center-bar/2} y={top} width={bar} height={Math.max(1,Math.abs(y(p.close)-y(p.open)))}/>
          <rect x={center-bar/2} y={262-height} width={bar} height={height} opacity=".72"/>
        </g>
      })}
      {['ma5','ma20'].map(key=><polyline key={key} className={key} stroke="currentColor" fill="none"
        strokeWidth="1.55" strokeLinejoin="round"
        points={points.map((p,i)=>p[key]==null?'':x(i)+','+y(p[key])).join(' ')}/>)}
      {Array.from({length:labels},(_,i)=>{
        const k=labels===1?points.length-1:Math.round(i*(points.length-1)/(labels-1))
        return <text key={k} x={Math.max(20,x(k))} y="280" textAnchor="middle">{points[k].date.slice(5)}</text>
      })}
    </>
  }
  return function NvdaChart({rows,index,onSelect}) {
    const [months,setMonths]=useState(3)
    const [width,setWidth]=useState(600)
    const [hover,setHover]=useState(null)
    const host=useRef(null),drag=useRef(null),hint=useId()
    const points=useMemo(()=>chartWindow(rows,index,months),[rows,index,months])
    useLayoutEffect(()=>{
      const node=host.current
      if (!node) return
      const measure=()=>setWidth(Math.max(180,node.clientWidth))
      measure()
      const observer=new ResizeObserver(measure)
      observer.observe(node)
      return ()=>observer.disconnect()
    },[])
    useLayoutEffect(()=>{ setHover(null); drag.current=null },[index,months,rows])
    const scale=useMemo(()=>points.length?chartScale(points,width):null,[points,width])
    const plot=useMemo(()=>scale && <Plot points={points} scale={scale}/>,[points,scale])
    if (!scale) return <div className="nvdaChart" ref={host}>暂无可用日线</div>

    const last=points.length-1,k=Math.min(hover??last,last)
    const p=points[k],selected=points[last],latest=rows.length-1
    const {x,y,right}=scale
    function select(i) {
      setHover(null)
      if (i>=0 && i<=latest) onSelect(i)
    }
    function keyDown(e) {
      const i=({ArrowLeft:index-1,ArrowRight:index+1,ArrowUp:index+1,ArrowDown:index-1,
        Home:0,End:latest,PageUp:Math.min(latest,index+20),PageDown:Math.max(0,index-20)})[e.key]
      if (!Number.isInteger(i)) return
      e.preventDefault()
      select(i)
    }
    function hit(e) {
      const box=e.currentTarget.getBoundingClientRect()
      return scale.hit((e.clientX-box.left)*width/box.width)
    }
    const reset=()=>{ drag.current=null; setHover(null) }
    return <div className="nvdaChart" ref={host}>
      <div className="nvChartTools">
        <strong>日 K · 美元</strong>
        <div role="group" aria-label="日线区间">
          {[1,3,6,12].map(n=><button key={n} type="button" aria-pressed={months===n}
            onClick={()=>setMonths(n)}>{n===12?'1年':n+'月'}</button>)}
        </div>
      </div>
      <div className="nvChartStats">
        <b>{p.date}{k!==last?' 预览':''}</b>
        <span>开 {price(p.open)}</span><span>高 {price(p.high)}</span>
        <span>低 {price(p.low)}</span><span>收 {price(p.close)}</span>
      </div>
      <div className="nvChartStats">
        <span className="ma5">MA5 {price(p.ma5)}</span><span className="ma20">MA20 {price(p.ma20)}</span>
        <span>量 {shares(p.volume)}股</span>
      </div>
      <div className="nvChartPlot" role="slider" tabIndex={0} aria-label="日 K 选择交易日"
        aria-valuemin={0} aria-valuemax={latest} aria-valuenow={index} aria-describedby={hint}
        aria-valuetext={`${selected.date} 开${selected.open} 高${selected.high} 低${selected.low} 收${selected.close} 成交${selected.volume}股`}
        onKeyDown={keyDown} onPointerDown={e=>{
          if (!e.isPrimary || e.button!==0) return
          drag.current=e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
          setHover(hit(e))
        }} onPointerMove={e=>{
          if (drag.current===e.pointerId || e.pointerType==='mouse') setHover(hit(e))
        }} onPointerUp={e=>{
          if (drag.current!==e.pointerId) return
          reset()
          select(points[hit(e)].index)
        }} onPointerCancel={reset} onPointerLeave={()=>{ if (drag.current==null) setHover(null) }}>
        <svg width="100%" height="288" viewBox={`0 0 ${width} 288`} aria-hidden="true">
          {plot}
          <path stroke="var(--mt)" strokeDasharray="3 4" d={`M${x(k)} 4V262 M0 ${y(p.close)}H${right}`}/>
          {scale.ticks.map((value,i)=>Math.abs(y(value)-y(p.close))>18 &&
            <text key={i} x={right+6} y={y(value)+4}>{price(value)}</text>)}
          <rect x={right} y={y(p.close)-10} width="56" height="20" rx="3" fill="var(--text)"/>
          <text x={right+6} y={y(p.close)+4} fill="var(--panel)" fontWeight="600">{price(p.close)}</text>
        </svg>
      </div>
      <div className="nvChartTools">
        <span id={hint}>点选或用方向键切换研判日</span>
        <div>
          <button type="button" aria-label="上一个交易日" disabled={!index} onClick={()=>select(index-1)}>‹</button>
          <button type="button" aria-label="下一个交易日" disabled={index===latest} onClick={()=>select(index+1)}>›</button>
          <button type="button" disabled={index===latest} onClick={()=>select(latest)}>回到最新</button>
        </div>
      </div>
    </div>
  }
}

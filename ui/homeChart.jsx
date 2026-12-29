import {fmt, palette} from '../lib/research.ts'
import {homeChartGeometry,tinyFlowReadout} from './homeChartGeometry.js'
import {lineGeometry, hitSample, tooltipLocation} from './homeChartPaths.js'

const colors={axis:'#263548',grid:'#223042',compare:'#adbed1',date:'#8498ae',flow:'#8296ae',
  pointer:'#8498ae'}
const empty='共同观测点不足，试试扩大时间范围或移除低频指标。'
const fallback='MacroHan, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
const emptyEvents=[]
let textContext, textWidths=new Map()

function textWidth(host,fontFamily,text,size) {
  const font='normal '+size+'px '+fontFamily
  const key=font+'\n'+text
  if (textWidths.has(key)) return textWidths.get(key)
  if (textContext===undefined) {
    try { textContext=host.ownerDocument.createElement('canvas').getContext('2d') }
    catch { textContext=null }
  }
  let width
  if (textContext) {
    textContext.font=font
    width=textContext.measureText(text).width
  } else {
    // A browser with disabled Canvas can still measure its real text.
    const probe=host.ownerDocument.createElement('span')
    probe.style.cssText='position:fixed;visibility:hidden;white-space:pre;pointer-events:none'
    probe.style.font=font
    probe.textContent=text
    host.append(probe)
    try { width=probe.getBoundingClientRect().width }
    finally { probe.remove() }
  }
  if (textWidths.size>=2048) textWidths=new Map()
  textWidths.set(key,width)
  return width
}

const flowColor=value=>Number.isFinite(value) && value!==0
  ? value>0 ? 'var(--market-up)' : 'var(--market-down)' : colors.flow
const sampleLabel=(val,unit,kind)=>
  ((kind==='flow'?tinyFlowReadout(val):null)??fmt(val,Math.abs(val)<.01?5:2))+unit
const layoutEqual=(a,b)=>a!==null&&a.width===b.width&&a.height===b.height&&a.font===b.font&&a.fontSize===b.fontSize&&a.epoch===b.epoch
const plotBottom=box=>box.y+box.height

function scrollOrigin(surface,{left,top}=surface.getBoundingClientRect()){
  const win=surface.ownerDocument.defaultView, visual=win?.visualViewport
  return [left,top,win?.scrollX,win?.scrollY,
    visual?.offsetLeft,visual?.offsetTop,visual?.pageLeft,visual?.pageTop,visual?.scale]
}

export function createHomeChart({React,events=emptyEvents}) {
  const {useRef,useState,useMemo,useEffect,useLayoutEffect,useId}=React

  function useChartBox(node) {
    const [box,setBox]=useState(null)
    useLayoutEffect(()=>{
      const host=node.current
      if (!host) return
      let alive=true,epoch=0,ready
      const fonts=host.ownerDocument.fonts
      function read() {
        if (!alive) return
        const style=host.ownerDocument.defaultView.getComputedStyle(host)
        const width=host.clientWidth,height=host.clientHeight
        const next={width,height,font:style.fontFamily||fallback,fontSize:parseFloat(style.fontSize)||12,epoch}
        setBox(old=>layoutEqual(old,next)?old:next)
      }
      function watchFonts() {
        const pending=fonts?.ready
        if (!pending || pending===ready) return
        ready=pending
        pending.then(()=>{
          if (!alive || ready!==pending) return
          textWidths.clear()
          epoch++
          read()
        })
      }
      // The host is now laid out. Read actual CSS pixels here so these complete
      // SVGs are committed before the first paint with data, not after a timer.
      read()
      const ro=new ResizeObserver(read)
      ro.observe(host)
      fonts?.addEventListener('loading',watchFonts)
      if (fonts?.status==='loading') watchFonts()
      return ()=>{
        alive=false
        ro.disconnect()
        fonts?.removeEventListener('loading',watchFonts)
      }
    },[node])
    return box
  }

  function ChartStructure({g,kind,seriesColors,seriesKeys,marks,id}) {
    const {plot,axis,xs,ys,bars,baseY}=g
    const flow=kind==='flow', axisColor=flow?colors.flow:colors.compare
    const size=axis.fontSize, graphBottom=plotBottom(plot)
    const xLine=Number.isFinite(g.axisLineY)?g.axisLineY:graphBottom
    const series=flow ? [] : ys.map((row,i)=>lineGeometry(xs,row,i===0?baseY:undefined))
    return <>
      <defs>
        <clipPath id={id+'-full-box'}>
          <rect x={plot.x} y={plot.y} width={plot.width} height={plot.height}/>
        </clipPath>
        {!flow&&<linearGradient id={id+'-area'} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={seriesColors[0]} stopOpacity={50/255}/>
          <stop offset="100%" stopColor={seriesColors[0]} stopOpacity={1/255}/>
        </linearGradient>}
      </defs>
      <g stroke={colors.grid} strokeDasharray="4 4">
        {axis.y.map(({value,y},i)=><line key={i} x1={plot.x} x2={plot.x+plot.width} y1={y} y2={y}/>)}
      </g>
      <line x1={plot.x} x2={plot.x+plot.width} y1={xLine} y2={xLine} stroke={colors.axis}/>
      <g className="homePlotY" fontSize={size} textAnchor="end" dominantBaseline="central" fill={axisColor}>
        {axis.y.map(({label,y,x,visible},i)=>visible!==false&&<text key={i} x={x??plot.x-8} y={y}>{label}</text>)}
      </g>
      <g className="homePlotX" fontSize={size} textAnchor="middle" dominantBaseline="central" fill={flow?colors.date:colors.compare}>
        {axis.x.map(({index,label,x,y,anchor,visible},i)=>visible!==false&&
          <text key={index??i} x={x} y={y??axis.labelY??graphBottom+8+size/2} textAnchor={anchor}>{label}</text>)}
      </g>
      {flow ? <g>{bars.map((bar,i)=>bar&&
        <rect key={i} x={bar.x} y={bar.y} width={bar.width} height={bar.height} fill={flowColor(bar.value)}/>)}</g> :
        <g clipPath={'url(#'+id+'-full-box)'}>
          {series[0]?.area&&<path d={series[0].area} fill={'url(#'+id+'-area)'}/>}
          {series.map((row,i)=>row.line&&<path key={i} data-observation-series={seriesKeys?.[i]} d={row.line} fill="none"
            stroke={seriesColors[i]} strokeWidth={i===0?2.25:1.65}/>)}
          {marks.map(({slot,title},i)=><line key={i} x1={xs[slot]} x2={xs[slot]} y1={plot.y} y2={graphBottom}
            stroke="#6d7d90" strokeDasharray="4 4"><title>{title}</title></line>)}
        </g>}
      {marks.map(({slot,label},i)=><text key={i} x={xs[slot]} y={graphBottom-13} fontSize={size}
        textAnchor="middle" fill="#a6b6c8">{label}</text>)}
    </>
  }

  function Plot({dates,values,labels,seriesColors,seriesKeys,kind,unit,height,withMarks,formatValue,legendRef}) {
    const host=useRef(null), pointer=useRef(null), pressed=useRef(null)
    const tip=useRef(null), tipBox=useRef(null), active=useRef(-1), touchAnchor=useRef(null)
    const [cursor,setCursor]=useState(null)
    const view=useChartBox(host)
    const svgId='tidal-home-'+useId().replace(/[^a-zA-Z0-9_-]/g,'')
    const coords=useMemo(()=>{
      if (!view || view.width<=0 || view.height<=0) return null
      const node=host.current
      const measure=(text,size,axisBox=false)=>textWidth(node,axisBox?'sans-serif':view.font,text,size)
      return homeChartGeometry({dates,values,width:view.width,height:view.height,kind,measure,fontSize:view.fontSize})
    },[view,dates,values,kind])
    const marks=useMemo(()=>{
      if (!withMarks) return emptyEvents
      return events.filter(event=>event.result).map(event=>({
        slot:dates.indexOf(event.iso.slice(0,10)),title:event.title,
        label:event.iso.slice(5,10)+' '+(event.topic==='cpi'?'CPI':'事件'),
      })).filter(item=>item.slot>=0)
    },[dates,withMarks])
    // Input motion updates the cursor and tooltip, not the durable series paths.
    const staticContents=useMemo(()=>coords&&<ChartStructure g={coords} kind={kind}
      seriesColors={seriesColors} seriesKeys={seriesKeys} marks={marks} id={svgId}/>,[coords,kind,seriesColors,seriesKeys,marks,svgId])
    const selectedIndex=coords&&cursor ? dates.indexOf(cursor.date) : -1
    const plot=coords?.plot
    // Keep the same gutter as the measured SVG even for long axis values.
    // A pinned legend must let the vertical labels pass beside it.
    useLayoutEffect(()=>{
      const node=legendRef?.current
      if (!node || !plot) return
      node.style.setProperty('--plot-gutter',plot.x+'px')
      return ()=>node.style.removeProperty('--plot-gutter')
    },[legendRef,plot?.x])
    const valueText=formatValue||(val=>sampleLabel(val,unit,kind))
    function placeTip(){
      if(!pointer.current||!tip.current||!tipBox.current||!view)return
      const {left,top}=tooltipLocation(pointer.current,view.width,view.height,tipBox.current)
      tip.current.style.left=left+'px'
      tip.current.style.top=Math.max(top,pointer.current.inset)+'px'
    }
    useLayoutEffect(()=>{
      active.current=selectedIndex
      if (!tip.current) {tipBox.current=null;return}
      const rect=tip.current.getBoundingClientRect()
      tipBox.current={width:rect.width,height:rect.height}
      placeTip()
    },[selectedIndex,coords,cursor])
    function clearCursor(){
      touchAnchor.current=null
      setCursor(null)
    }
    useEffect(()=>{
      // A wheel gesture can move the graph under a stationary pointer
      // without emitting another pointermove. Retire that stale readout.
      if (cursor?.touch===false && legendRef) {
        const win=host.current?.ownerDocument.defaultView
        win?.addEventListener('scroll',clearCursor,{once:true,passive:true})
        return ()=>win?.removeEventListener('scroll',clearCursor)
      }
      if (!cursor?.touch) return
      function dismiss(event) {
        if(event.type==='keydown' && event.key!=='Escape')return
        if(event.type==='pointerdown'&&host.current?.contains(event.target))return
        if(event.type==='scroll'){
          const anchor=touchAnchor.current
          // Browsers can notify a completed scroll after a tap. Keep its
          // readout if the chart and both viewport origins are still at the tap.
          if(anchor?.surface.isConnected &&
            scrollOrigin(anchor.surface).every((value,i)=>value===anchor.origin[i]))return
        }
        clearCursor()
      }
      const doc=host.current?.ownerDocument
      doc?.addEventListener('pointerdown',dismiss,true)
      doc?.addEventListener('keydown',dismiss)
      doc?.addEventListener('scroll',dismiss,true)
      return ()=>{
        doc?.removeEventListener('pointerdown',dismiss,true)
        doc?.removeEventListener('keydown',dismiss)
        doc?.removeEventListener('scroll',dismiss,true)
      }
    },[cursor?.touch,legendRef])
    function aim(e,touch){
      if(!coords)return
      const surface=e.currentTarget, rect=surface.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const x=(e.clientX-rect.left)*view.width/rect.width, y=(e.clientY-rect.top)*view.height/rect.height
      const index=hitSample(x,y,plot,coords.xs,coords.bars,view.width/rect.width/2,view.height/rect.height/2)
      if(index<0){clearCursor();return}
      touchAnchor.current=touch?{surface,origin:scrollOrigin(surface,rect)}:null
      // A deeply scrolled comparison can put the normal upward-flipped
      // readout behind the pinned legend. Only sample geometry while aiming.
      const legend=legendRef?.current
      const covered=legend?.hasAttribute('data-single-row') ? legend.getBoundingClientRect().bottom-rect.top : 0
      const inset=covered>0 ? covered+4 : 0
      pointer.current={x,y,inset}
      if(active.current===index)placeTip()
      setCursor(old=>old?.date===dates[index]&&old.touch===touch ? old : {date:dates[index],touch})
    }
    function onPointerDown(e) {
      if (e.pointerType==='mouse') {aim(e,false);return}
      pressed.current={id:e.pointerId,x:e.clientX,y:e.clientY}
    }
    function onPointerMove(e) {
      if(e.pointerType==='mouse') {aim(e,false);return}
      const contact=pressed.current
      if(contact?.id===e.pointerId && Math.hypot(e.clientX-contact.x,e.clientY-contact.y)>8){
        pressed.current=null
        clearCursor()
      }
    }
    function onPointerUp(e) {
      const contact=pressed.current
      pressed.current=null
      if(contact?.id===e.pointerId && Math.hypot(e.clientX-contact.x,e.clientY-contact.y)<=8)aim(e,true)
    }
    function onPointerCancel() {pressed.current=null;clearCursor()}
    const band=selectedIndex>=0 && kind==='flow' ? coords.xs[1]-coords.xs[0] : 0
    return <div className="homePlot" role="img" aria-label={labels.join('、')+' 走势'}
      style={{height,width:'100%',minWidth:0}} ref={host}>
      {coords&&<svg width={view.width} height={view.height} viewBox={'0 0 '+view.width+' '+view.height} aria-hidden="true"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={e=>{if(e.pointerType==='mouse')clearCursor()}}>
        {staticContents}
        {selectedIndex>=0&&<g clipPath={'url(#'+svgId+'-full-box)'} pointerEvents="none">
          {band ? <rect x={coords.xs[selectedIndex]-band/2} y={plot.y} width={band} height={plot.height}
            fill={colors.pointer} opacity=".16"/> :
            <line x1={coords.xs[selectedIndex]} x2={coords.xs[selectedIndex]} y1={plot.y} y2={plotBottom(plot)}
              stroke={colors.pointer} strokeDasharray="4 4"/>}
        </g>}
      </svg>}
      {selectedIndex>=0&&<div className="homePlotTip" aria-hidden="true" ref={tip}>
        <div>{dates[selectedIndex]}</div>
        {labels.map((label,i)=>{
          const value=values[i][selectedIndex]
          return <div className="homePlotTipRow" key={i}>
            <span><i className={kind==='flow'&&Number.isFinite(value)&&value!==0?'homeFlowMark':undefined} style={{backgroundColor:kind==='flow'?flowColor(value):seriesColors[i]}}/>{label}</span>
            <b>{valueText(value)}</b>
          </div>
        })}
      </div>}
    </div>
  }

  return function HomeChart({dates,values,labels,colors:seriesColors=palette,seriesKeys,kind,unit='',h,marks=false,formatValue,legendRef}) {
    if (dates.length<2) return <div className="empty">{empty}</div>
    return <Plot dates={dates} values={values} labels={labels} seriesColors={seriesColors} seriesKeys={seriesKeys} kind={kind} unit={unit} height={h}
      withMarks={marks} formatValue={formatValue} legendRef={legendRef}/>
  }
}

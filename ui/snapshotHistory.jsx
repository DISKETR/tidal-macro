import {fmt,signed} from '../lib/research.ts'
import {lineGeometry,nearestSample} from './homeChartPaths.js'
import {routeHash} from './state.js'
import {saveVisit} from './visit.js'
import {historyDeskPatch,historyWindow} from './snapshotHistory.js'

const ranges=[[1,'1个月'],[3,'3个月'],[12,'1年'],[0,'全部']]
const inks=['var(--market-down)','var(--mt)','var(--market-up)']
const ink=value=>inks[1+Math.sign(value)]
const label=(value,digits)=>Math.abs(value)>0 && Math.abs(value)<10**-digits ? String(value) : fmt(value,digits)

function geometry(rows,bars,flow,breaks,width,height,digits) {
  const values=rows.map(row=>row[1])
  let low=flow?0:Infinity,high=flow?0:-Infinity
  for (let i=0;i<rows.length;i++) {
    low=Math.min(low,bars?.[i]?.[3] ?? values[i])
    high=Math.max(high,bars?.[i]?.[2] ?? values[i])
  }
  const span=high-low || Math.max(10**-digits*4,Math.abs(high)*.02)
  low-=span*.08
  high+=span*.08
  const precision=Math.min(9,Math.max(0,Math.ceil(-Math.log10(span/5))))
  const ticks=Array.from({length:5},(_,i)=>high-i*(high-low)/4)
  if (flow) ticks[ticks.indexOf(ticks.reduce((a,b)=>Math.abs(a)<Math.abs(b)?a:b))]=0
  const labels=ticks.map(t=>fmt(t,precision))
  const right=width-Math.max(...labels.map(t=>t.length))*7.5-12
  const left=5,bottom=height-28
  const y=v=>12+(high-v)/(high-low)*(bottom-12)
  const step=(right-left)/(rows.length-(bars || flow ? 0 : 1))
  const xs=rows.map((_,i)=>left+step*(i+(bars || flow ? .5 : 0)))
  const ys=values.map(y)
  const count=Math.min(rows.length,Math.max(2,Math.floor((right-left)/85)+1))
  const dates=Array.from({length:count},(_,i)=>Math.round(i*(rows.length-1)/(count-1)))
  const dots=[]
  const paths=['','','']
  if (bars || flow) {
    for (let i=0;i<rows.length;i++) {
      const x=xs[i],v=values[i],a=bars?.[i]
      if (bars && !a) { dots.push(i); continue }
      const start=y(a?a[1]:0),end=ys[i]
      const half=Math.min(9,Math.max(.25,step*.34))
      const body='M'+(x-half)+','+start+'h'+2*half+'V'+(start===end?start+.7:end)+'h'+(-2*half)+'Z'
      paths[1+Math.sign(a?v-a[1]:v)]+=body+(a?'M'+x+','+y(a[2])+'V'+y(a[3]):'')
    }
  }
  const xLine=[],yLine=[]
  if (!bars && !flow) rows.forEach(([date],i)=>{
    if (breaks.has(date)) {xLine.push(null);yLine.push(null)}
    xLine.push(xs[i]);yLine.push(ys[i])
  })
  return {xs,ys,dots,paths,dates,labels,ticks,left,right,bottom,y,...lineGeometry(xLine,yLine,bottom)}
}

export function createSnapshotHistory(React) {
  const {useState,useMemo,useRef,useLayoutEffect,useId}=React
  function Plot({rows,bars,history,choose,index,readout,digits,locked}) {
    const ref=useRef(null),gradient=useId()
    const [[width,height],size]=useState([320,240])
    useLayoutEffect(()=>{
      const node=ref.current
      const measure=()=>size([node.clientWidth,node.clientHeight])
      measure()
      const observer=new ResizeObserver(measure)
      observer.observe(node)
      return ()=>observer.disconnect()
    },[])
    const {flow,breaks}=history
    const g=useMemo(()=>geometry(rows,bars,flow,breaks,width,height,digits),[rows,bars,flow,breaks,width,height,digits])
    const x=g.xs[index],y=g.ys[index]
    const color=bars?.[index] ? ink(rows[index][1]-bars[index][1]) : flow ? ink(rows[index][1]) : 'var(--teal)'
    function select(event) {
      if (!event.isPrimary || event.button>0) return
      const rect=event.currentTarget.getBoundingClientRect()
      choose(nearestSample(g.xs,(event.clientX-rect.left)*width/rect.width),event.type==='pointerdown' || !!event.buttons)
    }
    return <div className="snapshotPlot" ref={ref} role="slider" tabIndex={0} aria-label="历史观测"
      aria-valuemin={1} aria-valuemax={rows.length} aria-valuenow={index+1} aria-valuetext={readout}
      onPointerDown={select} onPointerMove={event=>{if (!locked || event.buttons) select(event)}}
      onKeyDown={event=>{
        const keys={ArrowLeft:index-1,ArrowRight:index+1,ArrowDown:index-1,ArrowUp:index+1,
          PageUp:index+10,PageDown:index-10,Home:0,End:rows.length-1}
        if (event.ctrlKey || event.metaKey || event.altKey || !Object.hasOwn(keys,event.key)) return
        event.preventDefault()
        choose(Math.max(0,Math.min(rows.length-1,keys[event.key])))
      }}>
      <svg aria-hidden="true" viewBox={'0 0 '+width+' '+height}>
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="var(--teal)" stopOpacity=".24"/><stop offset="1" stopColor="var(--teal)" stopOpacity=".015"/>
        </linearGradient></defs>
        {g.ticks.map((t,i)=><g key={i}>
          <line x1={g.left} x2={g.right} y1={g.y(t)} y2={g.y(t)} stroke={t===0?'var(--mt)':'var(--line)'}/>
          <text x={width-1} y={g.y(t)+4} textAnchor="end">{g.labels[i]}</text>
        </g>)}
        {g.dates.map((n,i)=><text key={n} x={g.xs[n]} y={height-6}
          textAnchor={!i?'start':i===g.dates.length-1?'end':'middle'}>
          {rows[0][0].slice(0,4)===rows.at(-1)[0].slice(0,4)?rows[n][0].slice(5):rows[n][0]}
        </text>)}
        {g.line && <>
          <path d={g.area} fill={'url(#'+gradient+')'}/>
          <path d={g.line} fill="none" stroke="var(--teal)" strokeWidth="2" strokeLinejoin="round"/>
          {rows.map(([date],i)=>i===0 || breaks.has(date) || breaks.has(rows[i+1]?.[0])
            ? <circle key={date} cx={g.xs[i]} cy={g.ys[i]} r="2" fill="var(--teal)"/> : null)}
        </>}
        {g.dots.map(i=><circle key={i} cx={g.xs[i]} cy={g.ys[i]} r="2.5" fill="var(--teal)"/>)}
        {g.paths.map((d,i)=>d && <path key={i} d={d} fill={inks[i]} stroke={inks[i]} strokeWidth={bars?Math.min(1,g.xs[1]-g.xs[0]):0}/>)}
        <path d={'M'+x+',8V'+g.bottom+'M'+g.left+','+y+'H'+g.right} stroke="var(--mt)" strokeDasharray="3 4" fill="none"/>
        <circle cx={x} cy={y} r="4" fill={color} stroke="var(--bg)" strokeWidth="1.5"/>
      </svg>
    </div>
  }
  return function SnapshotHistory({id,item,history,selection,go}) {
    const origin='history-desk:'+id
    const saved=window.history.state?.snapshotInspection
    const restore=saved?.hash===location.hash && saved.id===id && ranges.some(([n])=>n===saved.months)
    const [months,period]=useState(restore?saved.months:3)
    const [line,setLine]=useState(restore && saved.line===true)
    const [date,inspect]=useState(restore?saved.date:null)
    // Once explicitly selected, crossing the plot to reach the link
    // must not change the day. A new click, drag or key still selects.
    const [locked,lock]=useState(restore)
    const {flow,price,breaks}=history
    const {rows,bars,gaps,missing}=useMemo(()=>historyWindow(history,months),[history,months])
    const candles=!line && bars
    const selectedIndex=rows.findIndex(r=>r[0]===date)
    const index=selectedIndex<0 ? rows.length-1 : selectedIndex
    const digits=flow?1:id==='usd'?3:2
    if (!rows.length) return <p role="status">本批历史不足或口径待核实，暂不绘图。</p>
    const [selected,v]=rows[index]
    const [first,start]=rows[0],[last,end]=rows.at(-1)
    const patch=historyDeskPatch(id,item,months,selected)
    const quote=candles?.[index] ? ['开','高','低','收'].map((s,i)=>s+' '+label(candles[index][i+1],digits)) : candles ? ['仅单值'] : []
    const value=(flow && v>0?'+':'')+label(v,digits)+' '+item.unit
    const readout=[selected,value,...quote].join(' · ')
    const summary=flow ? '已披露合计 '+signed(rows.reduce((s,r)=>s+r[1],0),1,' '+item.unit)
      : rows.length<2 ? '' : '区间变化 '+(price ? signed((end/start-1)*100) : signed((end-start)*100,2,' bp'))
    return <section className="snapshotHistory" data-series={id} data-kind={candles?'candle':flow?'flow':'line'}
      data-from={first} data-through={last} data-count={rows.length} aria-label={item.name+'历史走势'}>
      <div className="snapshotToolbar">
        <div className="snapshotTools" role="group" aria-label="历史范围">
          {ranges.map(([n,text])=><button type="button" key={n} aria-pressed={months===n}
            onClick={()=>{period(n);inspect(null);lock(false)}}>{text}</button>)}
        </div>
        {bars ? <div className="snapshotTools" role="group" aria-label="图表类型">
          <button type="button" aria-pressed={!line} onClick={()=>setLine(false)}>日K</button>
          <button type="button" aria-pressed={line} onClick={()=>setLine(true)}>折线</button>
        </div> : <span>{flow?'每日净流量':price?'日线观测':'收益率'}</span>}
      </div>
      <div className="snapshotInspection">
        <div className="snapshotReadout"><time>{selected}</time><b>{value}</b>
          {candles && <div className="snapshotQuote">{quote.map(q=><span key={q}>{q}</span>)}</div>}
        </div>
        {rows.length>1 ? <Plot rows={rows} bars={candles} history={history} index={index} readout={readout}
          digits={digits} locked={locked} choose={(i,pin=true)=>{inspect(rows[i][0]);lock(pin)}}/> : <p>只有一次观测，可切换到更长区间。</p>}
      </div>
      <div className="snapshotStats"><span>{first} 至 {last} · {rows.length} 期</span><b>{summary}</b></div>
      {patch && <div className="snapshotDesk">
        <a className="textlink" data-return={origin} href={routeHash('asset','desk-'+id,{...selection,...patch})}
          onClick={event=>{
            if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            saveVisit({snapshotInspection:{hash:location.hash,id,months,line,date:selected}})
            go('asset','desk-'+id,patch,origin)
          }}>在全球市场同日对照 →</a>
        <span>{selected} · 回溯 {patch.days} 天 · 以最新可用快照为准</span>
      </div>}
      <p className="snapshotNote">点按图表或用左右键查值。按观测日等距排列，使用本批历史，未保存旧版历史序列。
        {history.cached && '含缓存观测。'}{history.omitted && '已排除未核实观测。'}
        {gaps && '区间有缺测，未补值。'}
        {candles && missing>0 && missing+' 期缺少完整开高低收，圆点仅代表单值。'}
        {price && !bars && '缺少完整开高低收，显示日线读数。'}</p>
    </section>
  }
}

import {normalBars,num} from './watchlist.js'
import {compactBars,completeOHLC,lineBasis} from './watchChartModel.js'
import {chartAmount,chartDatum,chartIndexAt,chartMoment,chartReadout,findChartMoment,marketStamp} from './watchMarketDetailModel.js'

const W=640,P=234,V=69,L=8,R=W-8
const cursorMemory=new Map()
function remember(key,t,withdrawn=false){
  cursorMemory.delete(key)
  if(t==null)return
  cursorMemory.set(key,{at:t,withdrawn})
  if(cursorMemory.size>64)cursorMemory.delete(cursorMemory.keys().next().value)
}
const candleTone=b=>!completeOHLC(b)?'flat':b.close>b.open?'up':b.close<b.open?'down':'flat'
const axisAmount=n=>num(n)?n.toLocaleString('en-US',{maximumSignificantDigits:6}):'—'
const plotColor=b=>candleTone(b)==='up'?'var(--watch-up)':candleTone(b)==='down'?'var(--watch-down)':'currentColor'

export function createMarketChart(React){
  return function MarketChart({symbol,range,bars,previousClose}){
    const {useMemo,useRef,useState}=React
    const key=symbol+'|'+range, [view,setView]=useState('candles'),[hover,preview]=useState(null),[,refresh]=useState(0),touch=useRef(null)
    const rows=useMemo(()=>normalBars(bars),[bars]),ts=useMemo(()=>rows.map(b=>chartMoment(b.time)),[rows])
    const draw=useMemo(()=>compactBars(rows,range,720),[rows,range])
    const pinned=cursorMemory.get(key),saved=pinned?.at
    React.useEffect(()=>{
      if(pinned&&!pinned.withdrawn&&!findChartMoment(rows,saved)&&cursorMemory.get(key)===pinned){
        remember(key,saved,true);refresh(x=>x+1)
      }
    },[rows,key,pinned,saved])
    const {wanted,selected,missing}=chartReadout(rows,saved,hover?.key===key?hover.at:null,pinned?.withdrawn)
    const shown=missing?null:chartDatum(selected||rows.at(-1)),at=chartMoment(selected?.time)
    const withdrawn=missing&&<div className="watch-market-readout" aria-label="K线数据" data-picked="missing">
      <strong role="status">所选时间桶已暂不可用 · {marketStamp(new Date(wanted).toISOString())}</strong>
      <small>旧数值已隐藏，不会自动恢复选择；可重新选取已核实的时间桶。</small>
    </div>
    const first=ts[0],last=ts.at(-1)
    const x=t=>first===last?W/2:L+(t-first)/(last-first)*(R-L)
    const values=draw.flatMap(b=>view==='line'||!completeOHLC(b)?[b.close]:[b.low,b.high])
    if(range==='1D'&&num(previousClose)&&previousClose>0)values.push(previousClose)
    const min=Math.min(...values),max=Math.max(...values),width=max-min||Math.max(Math.abs(max)*.004,.01)
    const hi=max+width*.08,lo=min-width*.08,y=p=>P-9-(p-lo)/(hi-lo)*(P-18)
    const grid=[0,1,2,3,4].map(n=>hi-(hi-lo)*(n/4))
    const maxVolume=Math.max(1,...draw.map(b=>num(b.volume)?b.volume:0))
    const temporalGap=draw.reduce((acc,b,i)=>!i?acc:Math.min(acc,Math.abs(x(chartMoment(b.time))-x(chartMoment(draw[i-1].time)))),Infinity)
    const bw=Math.max(1,Math.min(12,temporalGap*.64))
    const line=draw.map((b,i)=>(!i||b.gapBefore?'M':'L')+x(chartMoment(b.time))+' '+y(b.close)).join(' ')
    const firstClose=rows[0]?.close,baseline=lineBasis(range,previousClose,firstClose),end=rows.at(-1)?.close
    const tint=end>baseline?'var(--watch-up)':end<baseline?'var(--watch-down)':'currentColor'
    function point(e){
      const box=e.currentTarget.getBoundingClientRect()
      const v=(e.clientX-box.left)/box.width*W
      return ts[chartIndexAt(ts,first+(last-first)*Math.max(0,Math.min(1,(v-L)/(R-L))))]
    }
    function pin(t){remember(key,t);preview(null);refresh(x=>x+1)}
    function down(e){
      if(e.pointerType==='mouse')return
      touch.current={x:e.clientX,y:e.clientY,key}
      e.currentTarget.setPointerCapture?.(e.pointerId);preview({key,at:point(e)})
    }
    function move(e){
      if(e.pointerType==='mouse'||touch.current?.key===key)preview({key,at:point(e)})
    }
    function finish(e){
      if(e.pointerType==='mouse')return
      const t=touch.current;touch.current=null
      if(t?.key===key&&Math.hypot(t.x-e.clientX,t.y-e.clientY)<9)pin(point(e))
      else preview(null)
    }
    function cancel(){touch.current=null;preview(null)}
    function keyboard(e){
      if(!['ArrowLeft','ArrowRight','Home','End','Escape'].includes(e.key))return
      e.preventDefault()
      if(e.key==='Escape'){pin(null);return}
      const i=selected?chartIndexAt(ts,at):ts.length-1
      const target=e.key==='Home'?0:e.key==='End'?ts.length-1:Math.max(0,Math.min(ts.length-1,i+(e.key==='ArrowLeft'?-1:1)))
      pin(ts[target])
    }
    if(!rows.length)return <>{withdrawn}<p className="watch-muted">此区间暂无可用走势</p></>
    const picker=shown&&<div className="watch-market-readout" aria-label="K线数据" data-picked={selected?'true':'false'} data-point-time={shown.time}>
      <strong>{selected?'选中':'最新图点'} · {marketStamp(shown.time)}</strong>
      <span>开 {chartAmount(shown.open)}</span><span>高 {chartAmount(shown.high)}</span><span>低 {chartAmount(shown.low)}</span><span>收 {chartAmount(shown.close)}</span><span>量（股） {chartAmount(shown.volume)}</span>
      {shown.provisional&&<small>最近成交暂记；未形成正式分钟线，未填造开高低或量。</small>}
      {!shown.provisional&&!shown.complete&&<small>该条缺少可核实的完整 OHLC，未绘制蜡烛。</small>}
    </div>
    return <div className="watch-chart watch-market-chart" aria-label="价格与成交量">
      <span id="watch-market-chart-help" className="watch-market-sr-only">按左右方向键选择数据点，Home 和 End 跳到首尾，Escape 清除选点。所选时刻、开高低收及股数可在图上方读取。</span>
      <div className="watch-tools" aria-label="图表类型"><button aria-pressed={view==='candles'} onClick={()=>setView('candles')}>K线</button><button aria-pressed={view==='line'} onClick={()=>setView('line')}>折线</button>
        {saved!=null&&<button onClick={()=>pin(null)}>清除选点</button>}</div>
      {withdrawn||picker}
      <div className="watch-market-plot">
        <svg viewBox={'0 0 '+W+' '+(P+V)} preserveAspectRatio="none" role="img" aria-label="价格或成交量历史走势" aria-describedby="watch-market-chart-help" tabIndex={0}
          onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={cancel} onPointerLeave={()=>{if(!touch.current)preview(null)}}
          onClick={e=>{if(e.detail!==0&&(!e.nativeEvent.pointerType||e.nativeEvent.pointerType==='mouse'))pin(point(e))}}
          onBlur={()=>preview(null)} onKeyDown={keyboard}>
          {grid.map((v,i)=><line key={i} className="watch-market-grid" x1={L} x2={R} y1={y(v)} y2={y(v)}/>)}
          <line className="watch-market-grid" x1={L} x2={R} y1={P} y2={P}/>
          {range==='1D'&&num(previousClose)&&<line className="watch-market-cross" x1={L} x2={R} y1={y(previousClose)} y2={y(previousClose)} opacity=".55"/>}
          {view==='line'?<><path d={line} stroke={tint} strokeWidth="2" fill="none" vectorEffect="non-scaling-stroke"/><circle cx={x(last)} cy={y(end)} r="2.4" fill={tint}/></>:draw.map(b=>{
            const bx=x(chartMoment(b.time)),color=plotColor(b)
            return !b.provisional&&completeOHLC(b)?<g key={b.time} data-market-candle="" stroke={color}><line x1={bx} x2={bx} y1={y(b.high)} y2={y(b.low)} vectorEffect="non-scaling-stroke"/>
              <rect x={bx-bw/2} y={Math.min(y(b.open),y(b.close))} height={Math.max(1,Math.abs(y(b.open)-y(b.close)))} width={bw} fill={color}/></g>:b.provisional?<circle key={b.time} cx={bx} cy={y(b.close)} r="2.7" fill="#f0b90b"/>:null
          })}
          {draw.filter(b=>!b.provisional&&num(b.volume)&&b.volume>0).map(b=>{const h=(V-9)*(b.volume/maxVolume);return <rect key={b.time} data-market-volume="" fill={plotColor(b)} opacity=".72" x={x(chartMoment(b.time))-bw/2} y={P+V-h} width={bw} height={h}/>})}
          {selected&&<g className="watch-market-cross" data-crosshair=""><line x1={x(at)} x2={x(at)} y1="0" y2={P+V}/><line x1={L} x2={R} y1={y(selected.close)} y2={y(selected.close)}/></g>}
        </svg>
        <div className="watch-market-axis" aria-hidden="true">{grid.map((v,i)=><span key={i} style={{top:(100*y(v)/(P+V))+'%'}}>{axisAmount(v)}</span>)}<span className="watch-market-volaxis">量（股）</span></div>
      </div>
      <div className="watch-market-scale"><small>{marketStamp(rows[0].time)}</small><small>{marketStamp(rows.at(-1).time)}</small></div>
      <small>下栏为 Alpaca IEX 图中各数据桶成交量，单位股；它与上方时间轴对齐，缺值不补零。{draw.length<rows.length?'长区间图形按段汇总，选点仍显示原始数据桶。':''}</small>
    </div>
  }
}

import {normalBars,num} from './watchlist.js'
import {compactBars,completeOHLC,lineBasis} from './watchChartModel.js'
import {chartAmount,chartDatum,chartIndexAt,chartMoment,chartReadout,findChartMoment,marketStamp} from './watchMarketDetailModel.js'

const W=640,P=268,V=82,G=17,T=P+G+V,L=6,R=W-6
const timeTick=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const dateTick=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',month:'2-digit',day:'2-digit'})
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
const volumeColor=b=>candleTone(b)==='up'?'var(--watch-volume-up)':candleTone(b)==='down'?'var(--watch-volume-down)':'currentColor'

export function createMarketChart(React){
  return function MarketChart({symbol,range,bars,previousClose,view,overlays=[],clearToken,onPicked}){
    const {useMemo,useRef,useState}=React
    const key=symbol+'|'+range,[hover,preview]=useState(null),[,refresh]=useState(0),touch=useRef(null),clearSeen=useRef(clearToken)
    const rows=useMemo(()=>normalBars(bars),[bars]),ts=useMemo(()=>rows.map(b=>chartMoment(b.time)),[rows])
    const draw=useMemo(()=>compactBars(rows,range,720),[rows,range])
    const pinned=cursorMemory.get(key),saved=pinned?.at
    React.useEffect(()=>{
      if(pinned&&!pinned.withdrawn&&!findChartMoment(rows,saved)&&cursorMemory.get(key)===pinned){
        remember(key,saved,true);refresh(x=>x+1)
      }
    },[rows,key,pinned,saved])
    React.useEffect(()=>{onPicked(saved!=null);return()=>onPicked(false)},[saved,key,onPicked])
    React.useEffect(()=>{
      if(clearSeen.current===clearToken)return
      clearSeen.current=clearToken;remember(key,null);preview(null);refresh(x=>x+1)
    },[clearToken,key])
    const {wanted,selected,missing}=chartReadout(rows,saved,hover?.key===key?hover.at:null,pinned?.withdrawn)
    const shown=missing?null:chartDatum(selected||rows.at(-1)),at=chartMoment(selected?.time)
    const withdrawn=missing&&<div className="watch-market-readout watch-market-withdrawn" aria-label="K线数据" data-picked="missing">
      <strong role="status">所选时间桶已暂不可用 · {marketStamp(new Date(wanted).toISOString())}</strong>
      <small>旧数值已隐藏；请重新选择。</small>
    </div>
    if(!rows.length)return <div className="watch-market-chart-empty">{withdrawn}<p className="watch-muted">此区间暂无可用走势</p></div>
    const first=ts[0],last=ts.at(-1)
    const x=t=>first===last?W/2:L+(t-first)/(last-first)*(R-L)
    const values=draw.flatMap(b=>view==='line'||!completeOHLC(b)?[b.close]:[b.low,b.high])
    if(range==='1D'&&num(previousClose)&&previousClose>0)values.push(previousClose)
    for(const o of overlays)for(const group of o.segments)for(const point of group)values.push(point.value)
    const min=Math.min(...values),max=Math.max(...values),width=max-min||Math.max(Math.abs(max)*.004,.01)
    const hi=max+width*.08,lo=min-width*.08,y=p=>P-9-(p-lo)/(hi-lo)*(P-22)
    const grid=[0,1,2,3,4].map(n=>hi-(hi-lo)*(n/4))
    const maxVolume=Math.max(0,...draw.map(b=>num(b.volume)?b.volume:0))
    const labels=[...new Set([0,Math.floor((ts.length-1)/2),ts.length-1])]
    const temporalGap=draw.reduce((acc,b,i)=>!i?acc:Math.min(acc,Math.abs(x(chartMoment(b.time))-x(chartMoment(draw[i-1].time)))),Infinity)
    const bw=Math.max(1,Math.min(12,temporalGap*.64))
    const line=draw.map((b,i)=>(!i||b.gapBefore?'M':'L')+x(chartMoment(b.time))+' '+y(b.close)).join(' ')
    const firstClose=rows[0]?.close,baseline=lineBasis(range,previousClose,firstClose),end=rows.at(-1)?.close
    const tint=end>baseline?'var(--watch-up)':end<baseline?'var(--watch-down)':'currentColor'
    const endPoints=overlays.map(o=>({n:o.n,point:o.segments.at(-1)?.at(-1)})).filter(o=>o.point)
    const labelTime=t=>range==='1D'?timeTick.format(t):dateTick.format(t)
    function point(e){
      const box=e.currentTarget.getBoundingClientRect(),v=(e.clientX-box.left)/box.width*W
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
      if(t?.key===key&&(Math.hypot(t.x-e.clientX,t.y-e.clientY)<9||Math.abs(t.x-e.clientX)>1.3*Math.abs(t.y-e.clientY)))pin(point(e))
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
    const picker=shown&&<div className="watch-market-readout" aria-label="K线数据" data-picked={selected?'true':'false'} data-point-time={shown.time}>
      <strong>{selected?'选中':'最新图点'} · {marketStamp(shown.time)}</strong>
      <dl>{[['开',shown.open],['高',shown.high],['低',shown.low],['收',shown.close],['量（股）',shown.volume]].map(([key,value])=><div key={key}><dt>{key}</dt><dd>{chartAmount(value)}</dd></div>)}</dl>
      {shown.provisional&&<small>最近成交暂记；未形成正式分钟线，无开高低量。</small>}
      {!shown.provisional&&!shown.complete&&<small>缺少完整 OHLC，未绘制蜡烛。</small>}
    </div>
    return <div className="watch-chart watch-market-chart" aria-label="价格与成交量">
      <span id="watch-market-chart-help" className="watch-market-sr-only">按左右方向键选点，Home 和 End 跳首尾，Escape 清除。时刻、开高低收与股数显示在图内。</span>
      <div className="watch-market-plot">
        <div className="watch-market-float">
          {endPoints.length>0&&<div className="watch-market-legends" aria-label="均线数值">{endPoints.map(({n,point:p})=><span key={n} data-average={n}>SMA({n}): {axisAmount(p.value)}</span>)}</div>}
          {withdrawn||picker}
        </div>
        <svg viewBox={'0 0 '+W+' '+T} preserveAspectRatio="none" role="img" aria-label="价格或成交量历史走势" aria-describedby="watch-market-chart-help" tabIndex={0}
          onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={cancel} onPointerLeave={()=>{if(!touch.current)preview(null)}}
          onClick={e=>{if(e.detail!==0&&(!e.nativeEvent.pointerType||e.nativeEvent.pointerType==='mouse'))pin(point(e))}} onBlur={()=>preview(null)} onKeyDown={keyboard}>
          {labels.map(i=><line key={i} className="watch-market-grid" x1={x(ts[i])} x2={x(ts[i])} y1="0" y2={T}/>)}
          {grid.map((v,i)=><line key={i} className="watch-market-grid" x1={L} x2={R} y1={y(v)} y2={y(v)}/>)}
          <line className="watch-market-grid" x1={L} x2={R} y1={P} y2={P}/>
          <line className="watch-market-grid" x1={L} x2={R} y1={P+G} y2={P+G}/>
          {range==='1D'&&num(previousClose)&&<line className="watch-market-cross" x1={L} x2={R} y1={y(previousClose)} y2={y(previousClose)} opacity=".55"/>}
          {view==='line'?<><path d={line} stroke={tint} strokeWidth="2" fill="none" vectorEffect="non-scaling-stroke"/><circle cx={x(last)} cy={y(end)} r="2.4" fill={tint}/></>:draw.map(b=>{
            const bx=x(chartMoment(b.time)),color=plotColor(b)
            return !b.provisional&&completeOHLC(b)?<g key={b.time} data-market-candle="" stroke={color}><line x1={bx} x2={bx} y1={y(b.high)} y2={y(b.low)} vectorEffect="non-scaling-stroke"/>
              <rect x={bx-bw/2} y={Math.min(y(b.open),y(b.close))} height={Math.max(1,Math.abs(y(b.open)-y(b.close)))} width={bw} fill={color}/></g>:b.provisional?<circle key={b.time} cx={bx} cy={y(b.close)} r="2.7" fill="#f0b90b"/>:null
          })}
          {draw.filter(b=>!b.provisional&&num(b.volume)&&b.volume>0).map(b=>{
            const h=(V-9)*(b.volume/Math.max(1,maxVolume))
            return <rect key={b.time} data-market-volume="" fill={volumeColor(b)} x={x(chartMoment(b.time))-bw/2} y={T-h} width={bw} height={h}/>
          })}
          {overlays.flatMap(({n,segments})=>segments.map((group,i)=><g key={n+':'+i} data-market-sma={n} className={'watch-market-sma-'+n}>
            {group.length===1?<circle cx={x(group[0].time)} cy={y(group[0].value)} r="2" fill="none"/>:
              <path d={group.map((p,j)=>(j?'L':'M')+x(p.time)+' '+y(p.value)).join(' ')} fill="none" strokeWidth="1.3" vectorEffect="non-scaling-stroke"/>}
          </g>))}
          {selected&&<g className="watch-market-cross" data-crosshair=""><line x1={x(at)} x2={x(at)} y1="0" y2={T}/><line x1={L} x2={R} y1={y(selected.close)} y2={y(selected.close)}/></g>}
        </svg>
        <div className="watch-market-axis" aria-hidden="true"><small style={{top:(100*(P+G/2)/T)+'%'}}>USD</small>{grid.map((v,i)=>{
            // The smallest drawing is 346 CSS px: 28 plot units yield at least
            // 26 px between centers, enough for the chip and stationary label.
            if(selected&&Math.abs(y(v)-y(selected.close))<28)return null
            return <span key={i} data-price-tick="" style={{top:(100*y(v)/T)+'%'}}>{axisAmount(v)}</span>
          })}
          {maxVolume>0&&<span style={{top:(100*(P+G+13)/T)+'%'}}>{axisAmount(maxVolume)}</span>}
          <span className="watch-market-volaxis">股</span>
          {selected&&<span className="watch-market-price-chip" style={{top:(100*y(selected.close)/T)+'%'}}>{axisAmount(selected.close)}</span>}
        </div>
        <div className="watch-market-time-band" aria-hidden="true" style={{top:(100*P/T)+'%',height:(100*G/T)+'%'}}>
          {labels.map((i,k)=>(!selected||Math.abs(x(ts[i])-x(at))>=W*.18)&&<span key={i} className={'watch-market-axis-date pos-'+k} style={{left:(100*x(ts[i])/W)+'%'}}>{labelTime(ts[i])}</span>)}
          {selected&&<span className="watch-market-picked-time" style={{'--picked-x':(100*x(at)/W)+'%'}}>{labelTime(at)} 美东</span>}
        </div>
      </div>
      {draw.length<rows.length&&<div className="watch-market-chart-foot"><small>长区间按段绘制；选点仍用原始桶。</small></div>}
    </div>
  }
}

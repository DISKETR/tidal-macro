import {compactBars,lineBasis,completeOHLC} from './watchChartModel.js'
import {normalBars,num,money,timeLabel} from './watchlist.js'

export function createStockChart(React){
  return function StockChart({bars,range,previousClose,compact=false}){
    const [kind,setKind]=React.useState('line'),[pick,setPick]=React.useState(null)
    const all=React.useMemo(()=>normalBars(bars),[bars])
    const samples=React.useMemo(()=>compactBars(all,range),[all,range])
    React.useEffect(()=>setPick(null),[range,bars,kind])
    if(!samples.length)return <p className="watch-muted">{compact?'暂无走势':'此区间暂无可用走势'}</p>
    const w=compact?110:640,h=compact?32:160
    const ts=samples.map(b=>Date.parse(b.time)),first=ts[0],last=ts.at(-1)
    const chartPrices=samples.flatMap(b=>kind==='candles'?[b.low,b.high,b.open,b.close].filter(num):[b.close])
    if (range==='1D'&&num(previousClose)) chartPrices.push(previousClose)
    const lo=Math.min(...chartPrices),hi=Math.max(...chartPrices),vol=Math.max(1,...samples.map(b=>num(b.volume)?b.volume:0))
    const x=t=>last===first?w/2:3+(t-first)/(last-first)*(w-6),y=p=>hi===lo?h/2:3+(hi-p)/(hi-lo)*(h-6)
    const line=samples.map((b,i)=>(!i||b.gapBefore?'M':'L')+x(ts[i])+' '+y(b.close)).join(' ')
    const at=pick!=null?samples[Math.min(pick,samples.length-1)]:null
    function point(e){
      const rect=e.currentTarget.getBoundingClientRect()
      const time=first+(last-first)*Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))
      let best=0;for(let i=1;i<ts.length;i++)if(Math.abs(ts[i]-time)<Math.abs(ts[best]-time))best=i
      setPick(best)
    }
    const end=samples.at(-1).close,base=lineBasis(range,previousClose,all[0].close),color=end>base?'var(--watch-up)':end<base?'var(--watch-down)':'currentColor'
    return <div className={'watch-chart'+(compact?' compact':'')}>
      {!compact&&<div className="watch-tools" aria-label="图表类型">{[['line','折线'],['candles','K线'],['volume','成交量']].map(([k,v])=><button key={k} aria-pressed={kind===k} onClick={()=>setKind(k)}>{v}</button>)}</div>}
      <svg viewBox={'0 0 '+w+' '+h} preserveAspectRatio="none" role="img" aria-label={compact?'日内走势':'价格或成交量历史走势'} {...(!compact?{tabIndex:0,onPointerMove:point,onPointerDown:point,onPointerLeave:()=>setPick(null),onPointerUp:e=>{if(e.pointerType!=='mouse')setPick(null)},onBlur:()=>setPick(null),onKeyDown:e=>{if(!['ArrowLeft','ArrowRight','Escape'].includes(e.key))return;e.preventDefault();if(e.key==='Escape')setPick(null);else setPick(i=>Math.max(0,Math.min(samples.length-1,(i??samples.length-1)+(e.key==='ArrowLeft'?-1:1))))}}:{})}>
      {range==='1D'&&num(previousClose)&&kind!=='volume'&&<line x1="0" x2={w} y1={y(previousClose)} y2={y(previousClose)} stroke="currentColor" opacity=".5" strokeDasharray="3 3"/>}
      {kind==='line'?<><path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke"/>{samples.map((b,i)=>i===samples.length-1||((i===0||b.gapBefore)&&samples[i+1]?.gapBefore)?<circle key={b.time} cx={x(ts[i])} cy={y(b.close)} r="1.7" fill={color}/>:null)}</>:
        samples.map((b,i)=>kind==='volume'?(num(b.volume)&&<line key={b.time} x1={x(ts[i])} x2={x(ts[i])} y1={h} y2={h-h*b.volume/vol} stroke="currentColor" strokeWidth={Math.min(8,w/samples.length*.55)}/>):
        completeOHLC(b)&&<g key={b.time} stroke={b.close>b.open?'var(--watch-up)':b.close<b.open?'var(--watch-down)':'currentColor'}><line x1={x(ts[i])} x2={x(ts[i])} y1={y(b.low)} y2={y(b.high)}/><line x1={x(ts[i])} x2={x(ts[i])} y1={y(b.open)} y2={y(b.close)+.5} strokeWidth={Math.min(8,w/samples.length*.55)}/></g>)}
      {at&&<line x1={x(Date.parse(at.time))} x2={x(Date.parse(at.time))} y1={0} y2={h} stroke="currentColor" strokeDasharray="3 3"/>}
      </svg>
      {!compact&&<small>{at?timeLabel(at.time)+' · '+(kind==='volume'?'成交量 '+(at.volume??'—'):'收 '+money(at.close)):timeLabel(all[0].time)+' 至 '+timeLabel(all.at(-1).time)}{kind==='line'&&(range==='1D'&&num(previousClose)?' · 日内颜色基准：同源昨收':' · 颜色基准：区间首个收价')}{samples.length<all.length?' · 图形为分段汇总':''}</small>}
    </div>
  }
}

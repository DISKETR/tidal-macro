import {normalBars,num,money,timeLabel} from './watchlist.js'

const hasCandle=b=>[b.open,b.high,b.low,b.close].every(num)
const hasPoint=(b,kind)=>kind==='candles'?hasCandle(b):kind!=='volume'||num(b.volume)
const startTime=b=>Date.parse(b.firstSampleTime??b.time)

export function createStockChart(React){
  return function StockChart({bars,symbol,range,previousClose,compact=false}){
    const [kind,setKind]=React.useState('line'),[pick,setPick]=React.useState(null)
    const all=React.useMemo(()=>normalBars(bars),[bars])
    const samples=React.useMemo(()=>{
      if(all.length<=350)return all
      const n=Math.ceil(all.length/350), result=[]
      for(let i=0;i<all.length;i+=n){
        const xs=all.slice(i,i+n),first=xs[0],last=xs.at(-1)
        result.push({...last,firstSampleTime:first.time,open:first.open,high:Math.max(...xs.map(b=>b.high??b.close)),low:Math.min(...xs.map(b=>b.low??b.close)),volume:xs.every(b=>num(b.volume))?xs.reduce((t,b)=>t+b.volume,0):null})
      }
      return result
    },[all])
    const selectable=samples.filter(b=>hasPoint(b,kind))
    const sameScope=pick&&pick.symbol===symbol&&pick.range===range&&pick.kind===kind
    const selected=sameScope&&!pick.unavailable
      ?selectable.findIndex(b=>Date.parse(b.time)===pick.time&&startTime(b)===pick.first):-1
    const at=selectable[selected]
    // Keep only an exact time bucket, not an index or frozen price. When a
    // bucket is removed (or an aggregate gets new boundaries), do not adopt
    // an earlier/later bucket or recover the old pick after a future update.
    React.useEffect(()=>{
      if(!pick)return
      if(!sameScope||(!pick.unavailable&&selected<0))
        setPick(current=>current===pick?(sameScope?{...pick,unavailable:true}:null):current)
    },[pick,sameScope,selected])
    const unavailable=sameScope&&selected<0?'所选数据点已不可用':null
    const choose=b=>setPick(b?{symbol,range,kind,time:Date.parse(b.time),first:startTime(b)}:null)
    function key(e){
      if(!['ArrowLeft','ArrowRight','Escape'].includes(e.key))return
      e.preventDefault()
      if(e.key==='Escape'){setPick(null);return}
      const position=(selected<0?selectable.length-1:selected)+(e.key==='ArrowLeft'?-1:1)
      choose(selectable[Math.max(0,Math.min(selectable.length-1,position))])
    }
    if(!samples.length)return <><p className="watch-muted">{compact?'暂无走势':'此区间暂无可用走势'}</p>
      {unavailable&&<small role="status">{unavailable}</small>}</>
    const w=compact?110:640,h=compact?32:160
    const ts=samples.map(b=>Date.parse(b.time)),first=ts[0],last=ts.at(-1)
    const chartPrices=samples.flatMap(b=>kind==='candles'?[b.low,b.high,b.open,b.close].filter(num):[b.close])
    if (range==='1D'&&num(previousClose)) chartPrices.push(previousClose)
    const lo=Math.min(...chartPrices),hi=Math.max(...chartPrices),vol=Math.max(1,...samples.map(b=>num(b.volume)?b.volume:0))
    const x=t=>last===first?w/2:3+(t-first)/(last-first)*(w-6),y=p=>hi===lo?h/2:3+(hi-p)/(hi-lo)*(h-6)
    const gaps=ts.slice(1).map((t,i)=>t-ts[i]).sort((a,b)=>a-b),step=gaps[Math.floor((gaps.length-1)/2)]||60000
    const line=samples.map((b,i)=>(!i||ts[i]-ts[i-1]>step*2?'M':'L')+x(ts[i])+' '+y(b.close)).join(' ')
    function point(e){
      const rect=e.currentTarget.getBoundingClientRect()
      const time=first+(last-first)*Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))
      const distance=b=>Math.abs(Date.parse(b.time)-time)
      choose(selectable.reduce((best,b)=>!best||distance(b)<distance(best)?b:best,undefined))
    }
    const end=samples.at(-1).close,base=num(previousClose)?previousClose:samples[0].close,color=end>base?'var(--watch-up)':end<base?'var(--watch-down)':'currentColor'
    return <div className={'watch-chart'+(compact?' compact':'')}>
      {!compact&&<div className="watch-tools" aria-label="图表类型">{[['line','折线'],['candles','K线'],['volume','成交量']].map(([k,v])=><button key={k} aria-pressed={kind===k} onClick={()=>{if(k!==kind){setPick(null);setKind(k)}}}>{v}</button>)}</div>}
      <svg viewBox={'0 0 '+w+' '+h} preserveAspectRatio="none" role="img" aria-label={compact?'日内走势':'价格或成交量历史走势'} {...(!compact?{tabIndex:0,onPointerMove:point,onPointerDown:point,onPointerLeave:()=>setPick(null),onPointerUp:e=>{if(e.pointerType!=='mouse')setPick(null)},onPointerCancel:()=>setPick(null),onBlur:()=>setPick(null),onKeyDown:key}:{})}>
      {range==='1D'&&num(previousClose)&&kind!=='volume'&&<line x1="0" x2={w} y1={y(previousClose)} y2={y(previousClose)} stroke="currentColor" opacity=".5" strokeDasharray="3 3"/>}
      {kind==='line'?<><path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke"/><circle cx={x(last)} cy={y(end)} r="1.7" fill={color}/></>:
        samples.map((b,i)=>kind==='volume'?(num(b.volume)&&<line key={b.time} x1={x(ts[i])} x2={x(ts[i])} y1={h} y2={h-h*b.volume/vol} stroke="currentColor" strokeWidth={Math.min(8,w/samples.length*.55)}/>):
        hasCandle(b)&&<g key={b.time} stroke={b.close>b.open?'var(--watch-up)':b.close<b.open?'var(--watch-down)':'currentColor'}><line x1={x(ts[i])} x2={x(ts[i])} y1={y(b.low)} y2={y(b.high)}/><line x1={x(ts[i])} x2={x(ts[i])} y1={y(b.open)} y2={y(b.close)+.5} strokeWidth={Math.min(8,w/samples.length*.55)}/></g>)}
      {at&&<line x1={x(Date.parse(at.time))} x2={x(Date.parse(at.time))} y1={0} y2={h} stroke="currentColor" strokeDasharray="3 3"/>}
      </svg>
      {!compact&&<small>{unavailable&&<>{unavailable} · </>}{at?timeLabel(at.time)+' · '+(kind==='volume'?'成交量 '+(at.volume??'—'):(kind==='candles'?'开 '+money(at.open)+' · 高 '+money(at.high)+' · 低 '+money(at.low)+' · ':'')+'收 '+money(at.close)):timeLabel(all[0].time)+' 至 '+timeLabel(all.at(-1).time)}{samples.length<all.length?' · 图形按段聚合':''}</small>}
    </div>
  }
}

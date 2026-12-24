import {fmt,palette,signed} from '../lib/research.ts'
import {globalGroups,globalInfo,globalMarket,globalSeriesCheck,globalSeriesIssue} from './globalMarkets.js'
import {sourceUrl} from './evidence.js'
import {bjTime,validDay} from './freshness.js'
import {lineGeometry} from './homeChartPaths.js'
import {revealFocus} from './focus.js'
import {ranges,routeHash} from './state.js'
import {signedReadingClass} from './signedInk.js'
import {marketSeed,startTracking} from './trackingSource.js'

const sections={
  rates:['us10y','美债','国债收益率 · 实际利率 · 利差'],
  fx:['usd','美元','DXY · 日元 · 人民币'],
  metals:['gold','黄金','金属 · 白银 · 铜'],
  energy:['oil','原油','能源 · WTI · 布伦特'],
}
const shortName={us2y:'2 年',us10y:'10 年',real:'10 年实际',curve:'利差',usd:'美元指数',usdjpy:'兑日元',
  usdcny:'兑人民币',gold:'黄金',silver:'白银',copper:'铜',oil:'WTI',brent:'布伦特'}
const unitName={JPY:'日元/美元',CNY:'人民币/美元','USD/盎司':'美元/盎司','USD/磅':'美元/磅','USD/桶':'美元/桶'}
const unitOf=row=>unitName[row.unit] || row.unit
const level=(row,value)=>Number.isFinite(value) ? fmt(value,row.digits)+(row.unit==='%'?'':' ')+unitOf(row) : '—'
const deskPatch={through:null,chartFrom:null,chartTo:null,deskDay:null}

function chartGeometry(points,breaks,digits) {
  const values=points.map(row=>row[1])
  const low=Math.min(...values),high=Math.max(...values)
  // Build the grid out of multiples of one step. A curve crossing zero
  // then gets its own zero tick, even when almost all readings are positive.
  const unit=10**(-digits)
  const rough=Math.max(unit,(high-low)/4)
  const step=Math.ceil(rough/unit)*unit
  if (!Number.isFinite(step)) return null
  let first=Math.floor(low/step),last=Math.ceil(high/step)
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null
  if (last-first<2) {first--;last++}
  const yAt=value=>100*(last-value/step)/(last-first)
  const ticks=Array.from({length:last-first+1},(_,index)=>{
    const value=(last-index)*step
    return {text:fmt(value,digits),y:yAt(value),zero:value===0}
  })
  const xs=[],ys=[],holes=new Set(breaks)
  const coords=values.map((value,index)=>{
    const x=values.length===1 ? 50 : index*100/(values.length-1)
    const y=yAt(value)
    if (holes.has(points[index][0])) {xs.push(NaN);ys.push(NaN)}
    xs.push(x)
    ys.push(y)
    return {x,y}
  })
  const isolated=coords.filter((_,i)=>(!i || holes.has(points[i][0])) &&
    (i===coords.length-1 || holes.has(points[i+1][0])))
  return {coords,ticks,isolated,...lineGeometry(xs,ys,100)}
}

export function createGlobalMarkets(React) {
  function DeskLink({id,go,selection,origin,current,children,className}) {
    // Keep ordinary copy/open-in-new-tab links. In-app activation also records
    // the originating control and y position for Back and Forward.
    const hash=routeHash('asset','desk-'+id,{...selection,...deskPatch})
    return <a className={className} data-desk={id} data-return={origin} href={hash}
      aria-current={current?'page':undefined} onClick={event=>{
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        if (!current) go('asset','desk-'+id,deskPatch,origin)
      }}>{children}</a>
  }

  function GlobalGroups({go,selection,group}) {
    return <nav className="globalGroups" aria-label="全球市场">
      {Object.entries(sections).map(([key,[id,label,hint]])=>
        <DeskLink key={key} id={id} go={go} selection={selection} current={key===group}
          origin={(group?'desk':'home')+':group:'+key}>
          <b>{label}</b><small>{hint}</small><span aria-hidden="true">↗</span>
        </DeskLink>)}
    </nav>
  }

  function MarketLink({id,go,selection}) {
    const info=globalInfo(id)
    return info && <DeskLink id={id} go={go} selection={selection} origin="asset:desk" className="globalMarketLink textlink">
      {globalGroups[info.group].title} · 查看走势与同日对照 ↗
    </DeskLink>
  }

  function Move({row,change,compact=false}) {
    if (!change) return <>—</>
    const pct=Number.isFinite(change.pct)
    const amount=signed(change.delta,change.unit==='bp'?2:row.digits,'')
    const rate=pct && signed(change.pct)
    return <span className="globalMove">
      {(!compact || !pct) && <b className={signedReadingClass(amount)}>{amount} {unitName[change.unit] || change.unit}</b>}
      {pct && <b className={signedReadingClass(rate)}>{rate}</b>}
    </span>
  }

  function Trend({row,selected,choose,reset,color}) {
    const {points,breaks,digits}=row
    const gradient=React.useId()
    const plot=React.useRef(null),pointer=React.useRef(null)
    const [preview,show]=React.useState(null)
    const end=()=>{pointer.current=null;show(null)}
    React.useLayoutEffect(()=>{end()},[points,selected])
    const geometry=React.useMemo(()=>points.length ? chartGeometry(points,breaks,digits) : null,[points,breaks,digits])
    if (!geometry) return <div className="globalEmpty">本窗口暂无可绘制的观测。</div>
    const {ticks,coords,line,area,isolated}=geometry
    const last=points.length-1
    const dates=[...new Set([0,Math.round(last/4),Math.round(last/2),Math.round(3*last/4),last])]
    const middle=Math.round(last/2)
    const current=selected ? points.findIndex(([date])=>date===selected) : last
    const point=points[current],mark=coords[current]
    const hover=coords[preview],reading=points[preview]
    const label=point ? point[0]+' · '+level(row,point[1]) : selected+' 无有效观测'
    const pick=i=>{
      end()
      choose(points[Math.max(0,Math.min(i,last))][0])
    }
    const control=action=>event=>{
      if (event.currentTarget.getAttribute('aria-disabled')==='true') return
      event.currentTarget.focus({preventScroll:true})
      action()
    }
    const keyboard=event=>{
      const actions={ArrowLeft:current-1,ArrowRight:current+1,ArrowDown:current-1,ArrowUp:current+1,
        PageUp:current+10,PageDown:current-10,Home:0,End:last}
      if (!Object.hasOwn(actions,event.key) || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      pick(actions[event.key])
    }
    const sample=e=>{
      const {left,width}=plot.current.getBoundingClientRect()
      return Math.max(0,Math.min(last,Math.round((e.clientX-left)*last/width)))
    }
    // WebKit can replay a mouse move at a previous tap after navigation.
    // Only a real hover inside the trace gets a temporary readout. It never
    // replaces the committed date in the slider, history or comparison.
    const move=e=>{
      if (pointer.current===e.pointerId) return show(sample(e))
      if (!e.isPrimary || e.pointerType!=='mouse' || e.buttons || !matchMedia('(hover:hover)').matches) return
      const {left,top,right,bottom}=plot.current.getBoundingClientRect()
      show(e.clientX>=left && e.clientX<=right && e.clientY>=top && e.clientY<=bottom ? sample(e) : null)
    }
    return <>
      <div className="globalPlot" role="slider" aria-label={row.name+' · 逐日读数'}
        aria-valuemin={current<0?0:1} aria-valuemax={points.length} aria-valuenow={current+1}
        aria-valuetext={label} tabIndex={0} onKeyDown={keyboard} style={{'--series':color}}
        onPointerDown={e=>{
          if (!e.isPrimary || e.button!==0) return
          pointer.current=e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
          show(sample(e))
        }}
        onPointerMove={move}
        onPointerLeave={()=>{if (pointer.current===null) show(null)}}
        onPointerCancel={end} onLostPointerCapture={end}
        onPointerUp={e=>{
          if (pointer.current!==e.pointerId) return
          // Vertical touch panning emits pointercancel. Commit a date only
          // once on release, never on each sample of a drag or hover.
          pick(sample(e))
        }}>
        <div className="globalScale" aria-hidden="true">
          {ticks.map(({text,zero},i)=><span key={i} data-zero={zero||undefined}>{text}</span>)}
        </div>
        <div className="globalTrace" aria-hidden="true">
          <svg ref={plot} width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
            <defs><linearGradient id={gradient} x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity=".22"/><stop offset="1" stopColor={color} stopOpacity=".01"/>
            </linearGradient></defs>
            {ticks.map(({zero,y},i)=><line key={i} x1="0" x2="100" y1={y} y2={y} data-zero={zero||undefined}
              stroke={zero?'var(--accent)':'var(--line)'} vectorEffect="non-scaling-stroke"/>)}
            <path d={area} fill={'url(#'+gradient+')'}/>
            <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
          </svg>
          {isolated.map(({x,y})=><i key={x} style={{'--sample':x/100,top:y+'%'}}/>)}
          {mark && <><span className="globalCursor" style={{'--sample':mark.x/100}}/><i className="globalPoint" style={{'--sample':mark.x/100,top:mark.y+'%'}}/></>}
          {hover && preview!==current && <>
            <i style={{'--sample':hover.x/100,top:hover.y+'%'}}/>
            <span className="globalPreview" style={hover.x<50?{right:8}:{left:0}}>
              预览 {reading[0]}<b>{level(row,reading[1])}</b>
            </span>
          </>}
          <div className="globalDates">
            {dates.map(i=><time key={i} dateTime={points[i][0]} style={{left:coords[i].x+'%'}}
              className={i===0 || i===last ? 'edge' : i===middle ? 'middle' : 'quarter'}>
              {points[i][0]}</time>)}
          </div>
        </div>
      </div>
      <div className="globalCheck">
        <button aria-label="上一观测日" aria-disabled={current<=0} onClick={control(()=>pick(current-1))}>‹</button>
        <div><small>{point ? <>{point[0]} <span>{current+1}/{points.length} 期</span></> : selected}</small>
          <strong>{point ? level(row,point[1]) : '此日缺测'}</strong></div>
        <button aria-label="下一观测日" aria-disabled={current===last} onClick={control(()=>pick(current+1))}>›</button>
        <button onClick={control(()=>{end();reset()})} aria-disabled={!selected}>复位</button>
      </div>
      <small className="globalHint">{last===0 ? '仅 1 期，无法判断走势。' : '点选、横拖或用方向键调整对照终点。'}
        {row.id==='curve' && ticks.some(t=>t.zero) && <> <span>低于 0 bp 表示倒挂。</span></>}
        {breaks.length>0 && ' 缺测处已断线。'}</small>
    </>
  }

  function Source({row}) {
    return <section className="globalSource">
      <h3>来源与时段</h3>
      {sourceUrl(row.url) ? <a href={row.url} target="_blank" rel="noreferrer">{row.source} ↗</a> : <span>{row.source || '来源待核实'}</span>}
      <p>{row.session} {sourceUrl(row.sessionUrl) && <a href={row.sessionUrl} target="_blank" rel="noreferrer">时段说明 ↗</a>}</p>
      {row.delay && <p>{row.delay}</p>}
      {row.note && <p>{row.note}</p>}
      <small>下表时刻为北京时间，观测日按来源记录。</small>
      <dl>
        <dt>源端</dt><dd>{validDay(row.asOf) ? row.asOf+' · 仅观测日' : bjTime(row.asOf)}</dd>
        <dt>{row.id==='curve'?'计算':'采集'}标记</dt><dd>{bjTime(row.retrievedAt)}</dd>
        <dt>快照批次</dt><dd>{bjTime(row.snapshotAt)}</dd>
      </dl>
    </section>
  }

  function SameDates({model,go,selection,seriesIssue,partner,partnerCheck}) {
    const {active,rows,from,to,days}=model
    const other=partner==='usd'?'美元指数':'黄金'
    const partnerBlocked=partnerCheck.issue && ![from,to].every(d=>partnerCheck.points.some(([day])=>day===d))
    const cross=()=>go('cross',partner,{assets:[active.id,partner],hidden:[],days,through:to,
      chartFrom:from,chartTo:to,pairDays:null,lag:0},'desk:cross')
    return <section className="globalCompare">
      <h3>同日对照 · 区间变化</h3>
      <p>{from && to && from!==to ? from+' → '+to : '需要两个不同的有效观测日'}</p>
      <div className="globalRows">
        {rows.map(row=>{
          const c=row.comparison
          return <div key={row.id} data-series={row.id}>
            <DeskLink id={row.id} go={go} selection={selection} origin={'desk:row:'+row.id} current={row.id===active.id}>
              {shortName[row.id]}{row.id!==active.id && ' ↗'}
            </DeskLink>
            <div>{c ? <><Move row={row} change={c} compact/>
              <small>{fmt(c.base,row.digits)} → {level(row,c.value)}</small></> :
              <><b>—</b><small>{row.comparisonIssue || row.issue || '无法核对两端'}
                {row.date && row.date!==to && ' · 末日 '+row.date}</small></>}</div>
          </div>
        })}
      </div>
      <small>按相同观测日对照，各市场报价时刻可能不同。</small>
      <div className="globalActions">
        <button className="primary" disabled={!active.comparison || !!partnerBlocked} onClick={cross} data-return="desk:cross">
          与{other}联动 ↗
        </button>
        <button className="textlink" data-return="desk:series" disabled={!!seriesIssue}
          onClick={()=>go('asset',active.id,deskPatch,'desk:series')}>完整序列 ↗</button>
      </div>
      {seriesIssue && <small className="globalWarning">完整序列暂不可用 · {seriesIssue}</small>}
      {partnerCheck.issue && <small className="globalWarning">{other}{partnerBlocked ? '联动暂不可用' : '仅用已核实观测'} · {partnerCheck.issue}</small>}
    </section>
  }

  function GlobalMarkets({id,m,now,selection,update,go,loading,syncMarket,query}) {
    const {days,deskDay}=selection
    const selected=deskDay || (new URLSearchParams(query).has('on') ? '日期无效' : '')
    const model=React.useMemo(()=>globalMarket(m,id,days,now,selected),[m,id,days,now,selected])
    const seriesIssue=React.useMemo(()=>globalSeriesIssue(m,id,now),[m,id,now])
    const partner=id==='usd'?'gold':'usd'
    const partnerCheck=React.useMemo(()=>globalSeriesCheck(m,partner,now),[m,partner,now])
    const {group,active:row,rows,pinned}=model
    const color=palette[globalGroups[group].ids.indexOf(id)]
    const current=row.change
    const reset=()=>update({deskDay:null})
    return <div className="globalMarkets" data-series={id} onFocus={e=>revealFocus(e.target)}>
      <GlobalGroups go={go} selection={selection} group={group}/>
      <div className="globalInstruments" role="group" aria-label={globalGroups[group].title+'品种'}>
        {rows.map(item=><DeskLink key={item.id} id={item.id} go={go} selection={selection}
          origin={'desk:instrument:'+item.id} current={item.id===id}>
          {shortName[item.id]}<small>{item.symbol}</small>
        </DeskLink>)}
      </div>
      {loading ? <section className="panel" role="status">正在核对{row.name}的快照…</section> :
        <div className="globalBoard">
          <section className="panel globalTrend">
            <div className="globalQuote">
              <button type="button" className="textlink" data-tracking-source="market" data-return="tracking:market"
                onClick={()=>startTracking(go,marketSeed(m,id,days,selected))}>记录判断</button>
              <div className="globalTitle"><h2 data-page-title="" tabIndex={-1}>{row.name}</h2><span>{row.symbol}</span></div>
              <div className="globalValue"><strong>{level(row,row.value)}</strong>
                {current && <Move row={row} change={current}/>}</div>
              <div className="globalBasis">
                <span>观测 {row.date || '—'}</span>
                {current ? <span>较上次观测 {current.from} 的 {level(row,current.base)}</span> :
                  <span>变化 — · {row.changeIssue || row.issue || '缺少相邻观测'}</span>}
              </div>
              <div className="globalStatus"><span>{row.source} · {group==='rates'?'交易日日终':'日线快照'}</span>
                {row.warning && <span className="globalWarning">{row.warning}
                  {row.provisional && ['metals','energy'].includes(group) && '，未确认结算'}</span>}
              </div>
              {row.issue && row.points.length>0 && <div className="globalWarning">仅展示截至 {row.points.at(-1)[0]} 的历史观测。</div>}
              {row.issue && <button className="textlink" onClick={syncMarket}>重新同步行情</button>}
            </div>
            <div className="globalRanges" role="group" aria-label="走势区间">
              {[...ranges].map(([n,label])=><button key={n} data-days={n} aria-pressed={n===days}
                onClick={()=>update({days:n,deskDay:null})}>{label}</button>)}
            </div>
            <Trend key={id+':'+days} row={row} color={color} selected={selected} choose={date=>update({deskDay:date})} reset={reset}/>
            {selected && !pinned && <p className="globalWarning" role="status">
              {selected} 不在本窗口的有效观测中，已暂停对照。{!row.points.length && <button onClick={reset}>复位</button>}</p>}
          </section>
          <aside className="panel globalSide">
            <SameDates model={model} go={go} selection={selection} seriesIssue={seriesIssue}
              partner={partner} partnerCheck={partnerCheck}/>
            <Source row={row}/>
          </aside>
        </div>}
    </div>
  }
  return {GlobalMarkets,GlobalGroups,MarketLink}
}

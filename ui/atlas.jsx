import {fmt,last,signed} from '../lib/research.ts'
import {atlasGrowth,hasAtlasGrowth} from './atlasGrowth.js'
import {localIndicatorMatch,searchIdentity} from './search.js'
import {createHistoryChart} from './historyChart.jsx'
import {atlasEntryAnchor} from './visit.js'

const maxHistory=80

export const atlasListLimit=(top,bottom)=>Math.max(0,Math.floor(bottom-top-8))

export function atlasListShift(row,port,frame) {
  const shift=(start,end,min,max)=>max<=min ? 0 : start<min ? start-min : Math.max(0,end-max)
  const left=shift(row.left,row.right,Math.max(port.left,frame?.left ?? -Infinity),
    Math.min(port.right,frame?.right ?? Infinity))
  const top=frame ? shift(row.top,row.bottom,Math.max(port.top,frame.top),
    Math.min(port.bottom,frame.bottom)) : 0
  return {left,top}
}

function watchAtlasList(list) {
  const narrow=window.matchMedia('(max-width: 920px)')
  const visual=window.visualViewport
  const header=list.closest('main')?.querySelector('header.top')
  const property='--atlas-list-limit'
  const input=['keydown','pointerdown','touchstart','wheel']
  let selected=null, frame=0, limit, stopDesktop
  let placedTop=list.scrollTop, placedLeft=list.scrollLeft
  const release=()=>{selected=null}
  const scrolled=()=>{
    // Native scrollbar dragging does not reliably deliver pointer input.
    if (list.scrollTop!==placedTop || list.scrollLeft!==placedLeft) release()
  }
  const place=item=>{
    let clip
    if (!narrow.matches) {
      const top=visual?.offsetTop ?? 0, left=visual?.offsetLeft ?? 0
      clip={top:Math.max(top,header?.getBoundingClientRect().bottom ?? 0),
        bottom:top+(visual?.height ?? window.innerHeight),
        left,right:left+(visual?.width ?? window.innerWidth)}
      // The sticky pane need not have reached its CSS inset (e.g. a
      // publication notice above it). Make the actual scrollport fit.
      const next=atlasListLimit(list.getBoundingClientRect().top,clip.bottom)
      if (next!==limit) {
        limit=next
        list.style.setProperty(property,next+'px')
      }
    }
    if (item && list.contains(item) && !document.querySelector('dialog[open]')) {
      const bounds=list.getBoundingClientRect()
      const top=bounds.top+list.clientTop, left=bounds.left+list.clientLeft
      const port={top,left,bottom:top+list.clientHeight,right:left+list.clientWidth}
      const shift=atlasListShift(item.getBoundingClientRect(),port,clip)
      if (shift.top || shift.left) list.scrollBy({...shift,behavior:'instant'})
    }
    placedTop=list.scrollTop
    placedLeft=list.scrollLeft
  }
  const later=()=>{
    if (!frame) frame=requestAnimationFrame(()=>{
      frame=0
      place(selected)
    })
  }
  const change=()=>{
    stopDesktop?.()
    stopDesktop=null
    if (narrow.matches) {
      place(selected) // Keep the original horizontal strip.
      return
    }
    const viewport=list.closest('.viewport')
    const observer=typeof ResizeObserver==='function' ? new ResizeObserver(later) : null
    observer?.observe(list.parentElement)
    if (viewport) observer?.observe(viewport)
    window.addEventListener('resize',later,{passive:true})
    window.addEventListener('scroll',later,{passive:true})
    visual?.addEventListener('resize',later,{passive:true})
    visual?.addEventListener('scroll',later,{passive:true})
    list.addEventListener('scroll',scrolled,{passive:true})
    for (const event of input) window.addEventListener(event,release,{capture:true,passive:true})
    stopDesktop=()=>{
      observer?.disconnect()
      window.removeEventListener('resize',later)
      window.removeEventListener('scroll',later)
      visual?.removeEventListener('resize',later)
      visual?.removeEventListener('scroll',later)
      list.removeEventListener('scroll',scrolled)
      for (const event of input) window.removeEventListener(event,release,true)
      cancelAnimationFrame(frame)
      frame=0
      limit=undefined
      list.style.removeProperty(property)
    }
    place(selected)
  }
  narrow.addEventListener('change',change)
  change()
  return {
    select(item) {
      selected=item
      place(item)
      // The existing search/Back focus may finish after this child layout.
      // Do not chase the selected row after a fresh user input.
      if (!narrow.matches) later()
    },
    focus(item) {release();place(item)},
    stop() {
      cancelAnimationFrame(frame)
      narrow.removeEventListener('change',change)
      stopDesktop?.()
    }
  }
}

export function createAtlas({React,indicators,AtlasIcon,ExternalIcon,Source,Chart,Scenario,useValue}) {
  const groups=['全部',...new Set(indicators.map(item=>item.group))]
  const byId=new Map(indicators.map(item=>[item.id,item]))
  const {HistoryChart}=createHistoryChart(React,Chart)
  function ReadingBoundaries({metric}) {
    const rows=[
      ['易误读的情况',metric.exception],
      ['如何交叉核对',metric.verify],
      ['什么情况不支持这套解读',metric.invalid],
    ].filter(([,text])=>typeof text==='string' && text.trim())
    if (!rows.length) return null
    return <details className="atlasReading" key={metric.id}>
      <summary>本指标的解读边界</summary>
      <dl>{rows.map(([label,text])=><React.Fragment key={label}>
        <dt>{label}</dt><dd>{text}</dd>
      </React.Fragment>)}</dl>
    </details>
  }
  function Growth({id,data,item}) {
    function compare(key,label){
      const {previous,rate,label:period}=data[key]
      return <div data-growth={key} style={{minWidth:0,overflowWrap:'anywhere'}}>
        <div>{label} <strong>{rate===null?'—':signed(rate)}</strong></div>
        <span className="desc">{rate===null?'缺少'+period+'原值':period+' · '+fmt(previous,3)}</span>
      </div>
    }
    return <div data-atlas-growth={id} style={{overflowWrap:'anywhere',fontVariantNumeric:'tabular-nums'}}>
      <div className="desc">{data.label} · {data.quarterly?'实际 GDP（季调年率）':'价格指数（季调）'}{item.cached?' · 沿用缓存':''}</div>
      <strong className="big">{fmt(data.value,3)} {item.unit}</strong>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 155px),1fr))',gap:10,marginBlock:12}}>
        {compare('period',data.quarterly?'季环比折年':'环比')}
        {compare('year','同比')}
      </div>
      <p className="desc">按{item.cached?'缓存中的':'本批最新'}修订序列推算，受原值舍入影响。
        {data.quarterly?'季环比按本季与上季的比值复利折年，同比不折年。':''}
        日历中的首次公布值和预期差另行核对。</p>
    </div>
  }
  function Detail({metric,series,go}) {
    const raw=series[metric.id]
    const growth=atlasGrowth(metric.id,raw)
    const invalid=raw&&hasAtlasGrowth(metric.id)&&!growth
    const item=invalid?null:raw
    const points=item?.points.slice(-maxHistory) ?? []
    return <section className="atlasDetail" aria-labelledby="metric-heading">
      <section className="panel">
        <div className="row head">
          <h2 id="metric-heading" data-page-title tabIndex={-1}>{metric.name}</h2>
          <a className="textlink" href={metric.url} target="_blank" rel="noreferrer">{metric.source}<ExternalIcon size={14}/></a>
        </div>
        <span className="tag">{metric.group}</span> <span className="desc">{metric.timing}</span>
        <p>{metric.what}</p>
        <p>{metric.why}</p>
        {growth ? <Growth id={metric.id} data={growth} item={item}/>
          : invalid ? <p className="notice">原始序列的来源、统计期或读数待核实，暂不展示数值和增速。</p>
          : item ? <strong className="big">{fmt(last(item),item.unit==='%'?3:2)} {item.unit}</strong>
          : <p className="notice">当前未接入该项数值，点击来源查看原始披露。</p>}
        <HistoryChart points={points} period={maxHistory} label={metric.name} unit={item?.unit}
          seriesId={metric.id} h={155} showEmpty={!!item}/>
        {item && <Source m={series} id={metric.id}/>}
        <div className="two guard">
          <article><h3>高于预期或走强</h3><p>{metric.high}</p></article>
          <article><h3>低于预期或走弱</h3><p>{metric.low}</p></article>
        </div>
        <h3>跨资产影响</h3>
        <p>{metric.assets}</p>
        <ReadingBoundaries metric={metric}/>
        <h3>历史案例</h3>
        <p>{metric.example} <a href={metric.exampleUrl} target="_blank" rel="noreferrer" className="textlink">案例来源 ↗</a></p>
      </section>
      <section className="atlasTeaching" aria-label="独立教学情境" aria-describedby="atlas-teaching-scope">
        <p id="atlas-teaching-scope" className="desc">下面是可独立切换的教学情境，不代表当前指标的走势或结论。</p>
        <Scenario m={series} focus={metric.id} go={go} key={metric.id}/>
      </section>
    </section>
  }

  return function Atlas({m,focus,go,selectIndicator}) {
    const [savedGroup,setGroup]=useValue('atlasGroup','全部')
    const [query,setQuery]=useValue('atlasQuery','')
    const group=groups.includes(savedGroup) ? savedGroup : '全部'
    const matches=indicators.filter(item=>(group==='全部' || item.group===group) && localIndicatorMatch(item,query))
    const selected=byId.get(focus || 'cpi')
    const list=React.useRef(null), active=React.useRef(null), filter=React.useRef(null)
    const viewport=React.useRef(null)
    React.useLayoutEffect(()=>{
      const watcher=watchAtlasList(list.current)
      viewport.current=watcher
      return ()=>{watcher.stop();viewport.current=null}
    },[])
    React.useLayoutEffect(()=>{
      if (active.current && !history.state?.tidalSpot && history.state?.atlasChoice===selected?.id)
        active.current.focus({preventScroll:true})
    },[selected?.id])
    React.useLayoutEffect(()=>{
      viewport.current.select(active.current)
    },[selected?.id,query,group])
    const filtered=group!=='全部' || !!query.trim()
    const clear=()=>{
      setGroup('全部')
      setQuery('')
      filter.current?.focus({preventScroll:true})
    }

    return <div className="atlas">
      <aside className="panel" aria-labelledby="metric-directory">
        <h2 id="metric-directory"><AtlasIcon/>指标库</h2>
        <input ref={filter} aria-label="筛选指标" placeholder="搜索 CPI、利率、清算…" value={query} onChange={e=>setQuery(e.target.value)}/>
        <select aria-label="指标类别" value={group} onChange={e=>setGroup(e.target.value)}>
          {groups.map(group=><option key={group}>{group}</option>)}
        </select>
        <div className="metricFilterStatus">
          <p role="status">匹配 {matches.length} / 共 {indicators.length} 项</p>
          {filtered && <button className="textlink clearFilter" onClick={clear}>清空筛选</button>}
        </div>
        {!matches.length ? <p className="empty">未找到符合当前关键词或类别的指标。</p>
          : selected && !matches.includes(selected) && <p className="desc filterContext">当前打开的指标不在这些结果中。点击其他指标即可切换。</p>}
        <div className="ilist" ref={list} onFocus={e=>viewport.current?.focus(e.target)}>
          {matches.map(item=>{
            const identity=searchIdentity('atlas',item.id,item)
            return <button key={item.id} data-return={atlasEntryAnchor(item.id)} aria-pressed={selected===item} ref={selected===item?active:null}
              onClick={()=>selectIndicator(item.id)}>
              {item.name}{identity && <small className="searchIdentity">{identity}</small>}
            </button>
          })}
        </div>
      </aside>
      {selected && !matches.length ? <section className="panel" data-atlas-empty="">
        <p className="desc">上次查看</p>
        <h2 id="metric-heading" data-page-title tabIndex={-1}>{selected.name}</h2>
        <p>清空筛选即可恢复该指标的详情。</p>
      </section> : selected ? <Detail metric={selected} series={m} go={go}/>
        : <section className="panel"><h2 data-page-title tabIndex={-1}>未收录链接指定的指标</h2><p>请从指标库选择要查看的指标。</p></section>}
    </div>
  }
}

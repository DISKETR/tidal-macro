import {dialogOrigin,observeVisitChanges,focusTrigger,watchRestore} from './visit.js'
import {searchLimit} from './search.js'
import {fmt,pct,signed} from '../lib/research.ts'
import {createChartRange} from './chartRange.jsx'
import {detailAxes} from './chartWindow.js'
import {bjTime} from './freshness.js'
import {dateIndexText} from './chartContext.js'

const searchTarget=item=>item.page+(item.id?'/'+item.id:'')
// Holding the key that expanded the list must not activate the new focus.
const ignoreRepeatedEnter=event=>{if (event.key==='Enter' && event.repeat) event.preventDefault()}

function firstAfter(groups,offset) {
  for (const group of groups) {
    if (offset<group.matches.length) return group.matches[offset]
    offset-=group.matches.length
  }
}

function watchMoreInput(doc,dialog,trigger,root=doc,onMoved) {
  const events=['pointerdown','touchstart','keydown','wheel','input']
  let moved=false
  const cancel=event=>{
    // A held Enter is suppressed on the controls, not a fresh focus choice.
    if (event?.type==='keydown' && event.key==='Enter' && event.repeat) return
    moved=true
    onMoved?.()
  }
  const focus=event=>{
    // Losing the old button may naturally leave BODY or the dialog active.
    if (![doc.body,dialog,trigger].includes(event.target)) cancel()
  }
  for (const event of events) root.addEventListener(event,cancel,{capture:true,passive:true})
  root.addEventListener('focusin',focus,true)
  return {get moved(){return moved},stop(){
    for (const event of events) root.removeEventListener(event,cancel,true)
    root.removeEventListener('focusin',focus,true)
  }}
}

function revealSearchResult(box,dialog,target) {
  const doc=box.ownerDocument
  const bounds=dialog.getBoundingClientRect()
  const start=bounds.top+dialog.clientTop
  const toolbar=box.querySelector('.row')
  const visual=doc.defaultView.visualViewport
  const visualTop=visual?.offsetTop ?? 0
  const top=Math.max(start,toolbar?.getBoundingClientRect().bottom ?? start,visualTop)+4
  const bottom=Math.min(start+dialog.clientHeight,visualTop+(visual?.height ?? doc.defaultView.innerHeight))-4
  const result=target.getBoundingClientRect()
  if (bottom<=top) return
  // Move only the dialog, not the page or its original search trigger.
  // A taller result cannot satisfy both edges: keep one stable leading anchor.
  if (result.bottom-result.top>bottom-top) {
    const maxScroll=Math.max(0,dialog.scrollHeight-dialog.clientHeight)
    const leading=Math.max(0,Math.min(maxScroll,dialog.scrollTop+result.top-top))
    const dy=leading-dialog.scrollTop
    if (Math.abs(dy)>=1) dialog.scrollBy({top:dy,behavior:'instant'})
    return
  }
  const dy=result.top<top ? result.top-top : Math.max(0,result.bottom-bottom)
  if (dy) dialog.scrollBy({top:dy,behavior:'instant'})
}

function focusNewResult(box,request,hasMore) {
  const doc=box.ownerDocument
  const dialog=box.closest('dialog')
  if (!dialog?.open || dialog!==request.dialog || request.guard.moved ||
      ![request.owner,request.trigger,dialog,doc.body].includes(doc.activeElement)) return

  const row=box.querySelectorAll('button[data-search-target]')[request.offset]
  const exact=row?.dataset.searchTarget===request.target
  // A live reorder does not license focusing a different result. Preserve
  // the expansion, but land on a safe control if the original slot changed.
  const useInput=!exact && (!hasMore || !request.trigger.isConnected)
  const target=exact ? row : useInput ? box.querySelector('input') : request.trigger
  target?.focus({preventScroll:true})
  if (!target || useInput || doc.activeElement!==target) return
  revealSearchResult(box,dialog,target)
  return exact ? row : undefined
}

// A later feed can move the same focused button below the sticky viewport.
// Keep only a local, unclaimed scroll position; never refocus on refresh.
function watchRevealedResult(box,dialog,row,release) {
  const doc=box.ownerDocument
  let ownScroll=dialog.scrollTop
  const atOurScroll=()=>Math.abs(dialog.scrollTop-ownScroll)<1
  const guard=watchMoreInput(doc,dialog,row,dialog,release)
  const scrolled=event=>{if (event.target===dialog && !atOurScroll()) release()}
  dialog.addEventListener('scroll',scrolled,{passive:true})
  return {
    reveal(){
      if (!dialog.open || !row.isConnected || doc.activeElement!==row || !atOurScroll()) {release();return}
      revealSearchResult(box,dialog,row)
      ownScroll=dialog.scrollTop
    },
    stop(){
      guard.stop()
      dialog.removeEventListener('scroll',scrolled)
    },
  }
}

export function createDialogs({React,Chart,SearchIcon,CloseIcon}) {
  const {useRange,RangeButtons,RangeInputs}=createChartRange(React)
  function Modal({name,kind,close,children}) {
    const ref=React.useRef(null)
    const dismissing=React.useRef(false)
    const closeCurrent=React.useRef(close)
    closeCurrent.current=close
    React.useLayoutEffect(()=>{
      const dialog=ref.current
      const openedAt=dialogOrigin()
      dismissing.current=false
      dialog.showModal()
      const stop=observeVisitChanges(entry=>{
        if (entry===openedAt.entry || !dialog.open) return
        dismissing.current=true
        dialog.close()
        closeCurrent.current()
      })
      return ()=>{
        stop()
        dismissing.current=true
        dialog.close()
      }
    },[])
    return <dialog ref={ref} className={kind} aria-label={name}
      onClose={event=>{if(!dismissing.current && !event.currentTarget.open) closeCurrent.current()}}
      onClick={e=>{if(e.target===e.currentTarget) e.currentTarget.close()}}
      onKeyDown={e=>{
        if (e.key==='Escape') e.stopPropagation()
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='k') {
          e.preventDefault()
          e.stopPropagation()
        }
      }}>{children}</dialog>
  }

  function useSearchLanding(page,focus) {
    const pending=React.useRef(null), cold=React.useRef(null)
    React.useLayoutEffect(()=>()=>cold.current?.stop(),[page,focus])
    React.useLayoutEffect(()=>{
      const request=pending.current
      const title=document.querySelector('.viewport [data-page-title]')
      if (!request) {
        const waiting=cold.current
        if (waiting && title && !waiting.heading.isConnected) {
          // If a lookup opened the no-data detail, the live heading may
          // replace it. Restore focus once, only before the reader moves.
          focusTrigger(title,undefined,waiting.guard)
          waiting.stop()
        }
        return
      }
      if (request.page!==page || (request.id && request.id!==focus)) return
      pending.current=null
      cold.current?.stop()
      if (title) focusTrigger(title)
      else {
        const heading=page==='asset' && document.querySelector('.viewport h2')
        if (!heading) {
          document.querySelector('header.top h1')?.focus({preventScroll:true})
          return
        }
        heading.tabIndex=-1
        // The search selection explicitly moves focus; later feed updates do not.
        focusTrigger(heading)
        const guard=watchRestore(document)
        guard.target=heading
        const stop=()=>{
          guard.stop()
          window.removeEventListener('popstate',stop)
          cold.current=null
        }
        cold.current={heading,guard,stop}
        window.addEventListener('popstate',stop,{once:true})
      }
    })
    return (page,id)=>{pending.current={page,id}}
  }

  function Search({query,setQuery,results,choose,close}) {
    const choosing=React.useRef(false), box=React.useRef(null), pendingMore=React.useRef(null)
    const revealed=React.useRef(null)
    const [more,setMore]=React.useState(null)
    const limit=more?.query===query ? more.limit : 30
    const count=results.reduce((n,group)=>n+group.matches.length,0)
    function cancelMore() {
      pendingMore.current?.guard.stop()
      pendingMore.current=null
    }
    function releaseRevealed() {
      revealed.current?.stop()
      revealed.current=null
    }
    function expand(event) {
      const item=firstAfter(results,limit)
      const trigger=event.currentTarget, dialog=trigger.closest('dialog')
      if (!item || !dialog?.open) return
      cancelMore()
      releaseRevealed()
      const next={query,limit:limit+30}, doc=trigger.ownerDocument
      pendingMore.current={next,offset:limit,target:searchTarget(item),trigger,dialog,
        owner:doc.activeElement,guard:watchMoreInput(doc,dialog,trigger)}
      setMore(next)
    }
    React.useLayoutEffect(()=>()=>{cancelMore();releaseRevealed()},[])
    React.useLayoutEffect(()=>{
      // Pagination belongs to one uninterrupted query, not a cache of terms.
      if (more && more.query!==query) {cancelMore();releaseRevealed();setMore(null);return}
      const request=pendingMore.current
      if (!request) {revealed.current?.reveal();return}
      if (request.next.query!==query) {cancelMore();return}
      if (request.next!==more) return
      let row
      try {if (box.current) row=focusNewResult(box.current,request,count>limit)}
      finally {cancelMore()}
      if (row) revealed.current=watchRevealedResult(box.current,request.dialog,row,releaseRevealed)
    },[more,query,results])
    const pick=item=>{
      if (!item || choosing.current) return
      choosing.current=true
      choose(item.page,item.id)
    }
    return <Modal name="站内搜索" kind="searchDialog" close={close}>
      <section className="panel searchBox" ref={box}>
        <div className="row">
          <SearchIcon size={18} aria-hidden="true"/>
          <input aria-label="搜索资产、指标、新闻" value={query} placeholder="输入 BTC、通胀、黄金…"
            onChange={e=>setQuery(e.target.value)}
            onKeyDown={e=>{
              if (e.key!=='Enter' || e.nativeEvent.isComposing || e.keyCode===229) return
              // Cancel the input's default Enter before unmounting the modal.
              // Otherwise it can activate the restored search button again.
              e.preventDefault()
              e.stopPropagation()
              if (!e.repeat) pick(results[0]?.matches[0])
            }}/>
          <button type="button" className="icon" aria-label="关闭搜索" onClick={close}><CloseIcon size={18}/></button>
        </div>
        <p className="searchStatus" role="status">{count
          ? (query.trim() ? '匹配 ' : '可搜索 ') + count + ' 项' + (count>limit?' · 已显示 '+limit+' 项':'')
          : '没有匹配的记录。试试名称、代码或其他关键词。'}</p>
        {searchLimit(results,limit).map(group=><div className="searchGroup" key={group.kind} role="group" aria-label={group.label}>
          <h3 aria-hidden="true">{group.label}</h3>
          {group.matches.map(item=><button type="button" className="searchResult" key={item.id||item.page}
            data-search-target={searchTarget(item)} onKeyDown={ignoreRepeatedEnter} onClick={()=>pick(item)}>
            <small>{item.label}</small><span>{item.name}</span>
            {item.identity && <small className="searchIdentity">{item.identity}{item.missing && ' · 本批暂无行情'}</small>}
          </button>)}
        </div>)}
        {count>limit && <button type="button" className="textlink clearFilter" onKeyDown={ignoreRepeatedEnter} onClick={expand}>
          显示更多结果</button>}
      </section>
    </Modal>
  }

  function ChartDialog({data,close}) {
    const {dates,values,raw,labels,colors,mixed,marks}=data
    const range=useRange(dates.length)
    const {start,end}=range
    const reading=value=>Number.isFinite(value) ? fmt(value,mixed?3:4)+(mixed?'σ':'%') : '缺测'
    return <Modal kind="chartDialog" name="多资产联动大图" close={close}>
      <section className="chartSheet">
        <div className="chartHeading">
          <h2>多资产联动</h2>
          <button onClick={close} aria-label="关闭大图">关闭</button>
        </div>
        <p className="chartOrigin">{mixed ? '曲线按原区间 '+dates[0]+' 至 '+dates.at(-1)+' 标准化' : '曲线累计涨跌幅 · 基准日 '+dates[0]}
          {marks && ' · 大图省略事件线'} · 开图批次 {bjTime(data.batch)}（北京时间）</p>
        {data.note && <p className="trustNote">{data.note}</p>}
        <RangeButtons {...range}/>
        <p className="chartPeriod" role="status">{dates[start]} 至 {dates[end]} · {end-start+1} 个观测日</p>
        <div className="windowKey">
          <span>{mixed?'选区终点标准分':'所选区间涨跌'} · {dates[start]} 至 {dates[end]}</span>
          {labels.map((label,i)=><span key={i}>
            <i style={{background:colors[i]}}/>{label}
            <b style={{color:colors[i]}}>{mixed ? reading(values[i][end])
              : signed(pct(raw[i][start],raw[i][end]),2)}</b>
          </span>)}
        </div>
        <Chart values={values.map(row=>row.slice(start,end+1))} dates={dates.slice(start,end+1)}
          colors={colors} labels={labels} axes={(x,y)=>detailAxes(x,y,mixed)} formatValue={reading}
          h="clamp(220px,100dvh - 290px,740px)"/>
        <RangeInputs {...range} labels={dates} describe={dateIndexText}/>
        <table>
          <thead><tr><th scope="col">曲线读数<small className="curveBasis">{mixed ? "按开图全段" : "相对 "+dates[0]}</small></th><th scope="col">起点<time>{dates[start]}</time></th>
            <th scope="col">终点<time>{dates[end]}</time></th></tr></thead>
          <tbody>{labels.map((label,i)=><tr key={i}>
            <th scope="row"><i style={{background:colors[i]}}/>{label}</th>
            <td>{reading(values[i][start])}</td><td>{reading(values[i][end])}</td>
          </tr>)}</tbody>
        </table>
        <p className="chartOrigin">显示打开大图时的共同观测日。拖动滑块或用方向键调整起止点，至少保留两期。
          {!mixed && '图例的区间涨跌按所选起止日的原始读数计算。'}
          仅改变显示范围，原图基准和相关性样本保持不变。</p>
      </section>
    </Modal>
  }
  return {Search,ChartDialog,Modal,useSearchLanding}
}

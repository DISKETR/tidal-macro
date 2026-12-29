import {createAnnotations} from './chartAnnotations.jsx'
import {returnLabel} from './chartAnnotations.js'
import {dialogOrigin,observeVisitChanges,focusTrigger,mayRestore,saveVisit,visitIdentity,watchRestore} from './visit.js'
import {searchLimit} from './search.js'
import {readRoute} from './state.js'
import {filterStockDirectory,stockShortName} from './stockDirectory.js'
import {sectorStocks} from './market.js'
import {fmt,pct} from '../lib/research.ts'
import {createChartRange} from './chartRange.jsx'
import {detailAxes} from './chartWindow.js'
import {createChartSeriesFocus} from './chartSeriesFocus.jsx'
import {bjTime} from './freshness.js'
import {dateIndexText} from './chartContext.js'

const searchTarget=item=>item.page+(item.id?'/'+item.id:'')+(item.mode==='relative'?'?mode=relative':'')
function calendarSearchTarget(focus) {
  const row=document.querySelector('.viewport .agenda article[aria-current="true"]')
  return row?.dataset.event===focus ? row.querySelector('button.wide') : null
}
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

function isCommand(event,key) {
  const native=event.nativeEvent || event
  return !event.defaultPrevented && !native.isComposing && native.keyCode!==229 &&
    !event.altKey && !event.shiftKey && !event.getModifierState?.('AltGraph') &&
    Boolean(event.ctrlKey)!==Boolean(event.metaKey) && event.key?.toLowerCase()===key
}

const isSearchShortcut=event=>isCommand(event,'k')

const noFocusOwner=(doc,active=doc.activeElement)=>!active || active===doc.body || active===doc.documentElement

function visibleSearchLauncher(doc,hit=false) {
  const launcher=doc.getElementById('global-search')
  if (!launcher?.isConnected || launcher.disabled) return
  const {top,bottom,left,right,width,height}=launcher.getBoundingClientRect()
  const win=doc.defaultView, visual=win.visualViewport
  const x=visual?.offsetLeft ?? 0, y=visual?.offsetTop ?? 0
  if (width<=0 || height<=0 || left<x || top<y ||
      right>x+(visual?.width ?? win.innerWidth) || bottom>y+(visual?.height ?? win.innerHeight)) return
  if (!hit || launcher.contains(doc.elementFromPoint((left+right)/2,(top+bottom)/2))) return launcher
}

export function directoryResults(query,groups,inScope) {
  const term=query.normalize('NFKC').trim().toUpperCase()
  if(!term||query.length>80)return groups
  const matches=filterStockDirectory(query)
    .sort((a,b)=>Number(b.symbol===term)-Number(a.symbol===term))
    .map(row=>({page:'market-stock',id:row.symbol,name:stockShortName(row),label:row.symbol,
      identity:inScope&&!inScope(row.symbol)?row.market+' · 在全部中打开':row.market}))
  if (!matches.length) return groups
  // The directory owns the stock shortcut here. Keep other search routes,
  // including news and calendar entries mentioning that same ticker.
  const shown=new Set(matches.map(row=>row.id))
  const rest=groups.flatMap(group=>{
    if (group.kind!=='asset') return [group]
    const other=group.matches.filter(item=>!shown.has(sectorStocks[item.id]))
    return other.length ? [{...group,matches:other}] : []
  })
  return [{kind:'directory',label:'股票与 ETF',matches},...rest]
}

export function createDialogs({React,Chart,SearchIcon,CloseIcon,stockFilter}) {
  const {useRange,RangeButtons,RangeInputs}=createChartRange(React)
  let closingSearch
  const searchEdits=new WeakMap()
  function useSearchSession() {
    const [session,setSession]=React.useState(null)
    const serial=React.useRef(0)
    const id=session?.id
    function setOpen(open) {
      if (!open) {setSession(null);return}
      if (document.querySelector('dialog[open]')) return
      // Native Escape removes open before its queued close event. A fresh
      // command needs a fresh mount even while the old node is connected.
      setSession({id:++serial.current,query:''})
    }
    return {id,setOpen,query:session?.query ?? '',setQuery(query){
      setSession(active=>active && active.id===id && active.query!==query ? {...active,query} : active)
    },close(){
      // A queued close or text change only belongs to the previous session.
      setSession(active=>active?.id===id ? null : active)
    }}
  }

  function Modal({name,kind,close,children}) {
    const ref=React.useRef(null)
    const dismissing=React.useRef(false)
    const cancelWithoutOwner=React.useRef(null)
    const closeCurrent=React.useRef(close)
    closeCurrent.current=close
    React.useLayoutEffect(()=>{
      const dialog=ref.current
      const openedAt=dialogOrigin()
      dismissing.current=false
      const doc=document
      const owner=doc.activeElement, ownerless=noFocusOwner(doc,owner)
      const input=kind==='searchDialog' ? dialog.querySelector('input') : null
      const edit=input && {initial:input.value,last:null,ownerless}
      if (edit) searchEdits.set(input,edit)
      dialog.showModal()
      const dismiss=()=>{
        if (kind!=='searchDialog') return dialog.close()
        const previous=closingSearch, wasOpen=dialog.open
        closingSearch={dialog,owner}
        try {dialog.close()}
        finally {
          if (edit && wasOpen && !dialog.open) edit.closedByApp=true
          closingSearch=previous
        }
      }
      if (kind==='searchDialog' && ownerless) {
        const entry=visitIdentity(), hash=location.hash
        const sameVisit=()=>entry && visitIdentity()===entry && location.hash===hash &&
          !Object.hasOwn(dialogOrigin(),'expected')
        cancelWithoutOwner.current=event=>{
          if (!sameVisit() || event.currentTarget!==dialog || !dialog.open || !dialog.isConnected ||
              !dialog.contains(doc.activeElement) || doc.querySelectorAll('dialog[open]').length!==1 ||
              !visibleSearchLauncher(doc)) return
          // Do not wait for the queued onClose to position the next Tab.
          event.preventDefault()
          dismissing.current=true
          dismiss()
          const active=doc.activeElement
          if (sameVisit() && !doc.querySelector('dialog[open]') &&
              (noFocusOwner(doc,active) || dialog.contains(active))) {
            visibleSearchLauncher(doc,true)?.focus({preventScroll:true})
          }
          closeCurrent.current()
        }
      }
      const stop=observeVisitChanges(entry=>{
        if (entry===openedAt.entry || !dialog.open) return
        dismissing.current=true
        dismiss()
        closeCurrent.current()
      })
      return ()=>{
        stop()
        cancelWithoutOwner.current=null
        dismissing.current=true
        try {dismiss()}
        finally {if (input) searchEdits.delete(input)}
      }
    },[])
    return <dialog ref={ref} className={kind} aria-label={name}
      onClose={event=>{if(!dismissing.current && !event.currentTarget.open) closeCurrent.current()}}
      onClick={e=>{if(e.target===e.currentTarget) e.currentTarget.close()}}
      onKeyDown={e=>{
        if (e.key==='Escape') {
          e.stopPropagation()
          if (!e.defaultPrevented && !e.repeat && e.nativeEvent?.isTrusted && !e.nativeEvent.isComposing &&
              e.keyCode!==229 && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) cancelWithoutOwner.current?.(e)
        }
        if (e.currentTarget.open && isSearchShortcut(e)) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}>{children}</dialog>
  }

  function useSearchLanding(page,hash,entry) {
    const current=React.useRef(null)
    const [,redraw]=React.useState(0)
    const live=request=>request.hash===location.hash && request.entry===visitIdentity()
    React.useLayoutEffect(()=>()=>current.current?.stop(),[])
    React.useLayoutEffect(()=>{
      const request=current.current
      if (!request || !request.hash) return
      const {guard}=request
      if (!live(request) || guard.interacted) {request.stop();return}
      if (request.done || request.hash!==hash || request.entry!==entry) return
      const [,focus]=readRoute(hash)
      if (page==='calendar' && focus) {
        // Calendar normally focuses its selected wide button itself. Native
        // dialog close can instead restore the launcher; only hand it to the
        // exact selected event, never the generic page title or another row.
        const target=calendarSearchTarget(focus)
        if (target && document.activeElement!==target && mayRestore(guard,target)) {
          guard.target=target
          target.focus({preventScroll:true})
          if (document.activeElement===target && !guard.interacted)
            target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
        }
        request.stop()
        return
      }
      const title=page==='replay' && focus==='similar'
        ? document.querySelector('.viewport .matchQuery [data-return-heading]')
        : document.querySelector('.viewport [data-page-title]')
      if (title) {
        if (focusTrigger(title,undefined,guard)) {
          request.done=true
          // Leave focusTrigger's existing post-layout positioning frame
          // intact, but only while this entry has not been superseded.
          request.frame=requestAnimationFrame(request.stop)
        } else request.stop()
        return
      }
      if (request.waiting) return
      const deferred=page==='asset' || page==='story'
      const heading=page==='asset' ? document.querySelector('.viewport h2')
        : document.querySelector('header.top h1')
      if (heading) {
        if (!mayRestore(guard,heading)) {request.stop();return}
        if (page==='asset') {
          heading.tabIndex=-1
          if (!focusTrigger(heading,undefined,guard)) {request.stop();return}
        } else {
          guard.target=heading
          heading.focus({preventScroll:true})
        }
      }
      if (deferred) request.waiting=true
      else request.stop()
    })
    return navigate=>{
      current.current?.stop()
      let request
      const dialog=document.querySelector('dialog.searchDialog[open]')
      const modalReturn=target=>dialog && closingSearch?.dialog===dialog && closingSearch.owner===target
      const input=dialog?.querySelector('input'), edit=input && searchEdits.get(input)
      const submitted=edit && document.activeElement===input && edit.last===input.value &&
        edit.initial!==input.value ? input.value : null
      let committed=false
      function modalCommit(event) {
        // A native dialog with no opener can commit already chosen text
        // as focus falls back to BODY after close() returned.
        if (committed || submitted===null || !event.isTrusted ||
            event.target!==input || !input.isConnected || input.value!==submitted) return false
        const closing=closingSearch?.dialog===dialog
        const ownerlessCommit=edit?.ownerless && edit.closedByApp && !dialog.open && dialog.contains(input) &&
          request?.hash && !request.stopped && live(request) && noFocusOwner(document) &&
          !document.querySelector('dialog[open]')
        if (!closing && !ownerlessCommit) return false
        committed=true
        return true
      }
      // The same dialog may also return focus to a Ctrl/Meta+K opener.
      const guard=watchRestore(document,{routeHeading:true,formInput:true,modalReturn,modalCommit,
        onCancel:()=>request?.stop()})
      // Closing the dialog may legitimately return focus to its launcher.
      guard.target=document.getElementById('global-search')
      request={guard,stop(){
        if (request.stopped) return
        request.stopped=true
        guard.stop()
        request.unobserve?.()
        if (request.frame!=null) cancelAnimationFrame(request.frame)
        if (current.current===request) current.current=null
      }}
      current.current=request
      const origin={hash:location.hash,entry:visitIdentity()}
      let arrival
      try {arrival=navigate()}
      finally {
        if (!arrival || request.stopped || !live(arrival)) request.stop()
      }
      if (request.stopped) return
      // An explicit search choice can reopen a collapsed event without adding
      // a duplicate history entry. Restore only its disclosure, not filters or
      // replay state. A hidden result still requires “恢复并定位”.
      if (arrival.hash===origin.hash && arrival.entry===origin.entry) {
        const [page,focus]=readRoute(arrival.hash)
        const view=history.state?.calendarView
        if (page==='calendar' && focus && view?.focus===focus && view.closed===true &&
            calendarSearchTarget(focus)?.getAttribute('aria-expanded')==='false')
          saveVisit({calendarView:{...view,closed:false}})
      }
      Object.assign(request,arrival)
      request.unobserve=observeVisitChanges(next=>{
        if (next!==request.entry || !live(request)) request.stop()
      })
      redraw(value=>value+1)
    }
  }

  function Search({query,setQuery,results:siteResults,choose,close}) {
    const [inDirectory]=React.useState(()=>Boolean(stockFilter?.current))
    const results=inDirectory?directoryResults(query,siteResults,stockFilter?.current?.inScope):siteResults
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
    function canInteract() {
      // Native dismissal can close the dialog before React receives close.
      // An event in the old panel must not act on a different open dialog.
      const dialog=box.current?.closest('dialog.searchDialog')
      return dialog?.open === true && dialog.isConnected !== false
    }
    const pick=item=>{
      if (!item || choosing.current || !canInteract()) return
      if(inDirectory&&item.page==='market-stock')stockFilter?.current?.open?.(item.id)
      choosing.current=true
      if (item.mode==='relative') choose('replay','similar',{relative:true,btcOnly:false})
      else choose(item.page,item.id)
    }
    const dateNotice=siteResults.find(group=>group.kind==='calendar-notice')
    const status=<p className="searchStatus" role="status">{count
      ? (query.trim() ? '匹配 ' : '可搜索 ') + count + ' 项' + (count>limit?' · 已显示 '+limit+' 项':'')
      : !dateNotice && '没有匹配的记录。试试名称、代码或其他关键词。'}
      {dateNotice && <span className="searchDateNotice">{dateNotice.notice}</span>}</p>
    return <Modal name="站内搜索" kind="searchDialog" close={close}>
      <section className="panel searchBox" ref={box}>
        <div className="row">
          <SearchIcon size={18} aria-hidden="true"/>
          <input aria-label={inDirectory?"搜索股票或站内内容":"搜索资产、指标、新闻"} value={query}
            placeholder={inDirectory?"股票代码、名称或站内内容":"输入代码、关键词或日期…"}
            onChange={e=>{
              if (!canInteract()) return
              const input=e.currentTarget, edit=searchEdits.get(input)
              if (edit && e.nativeEvent.type==='input' && e.nativeEvent.isTrusted) edit.last=input.value
              setQuery(input.value)
            }}
            onKeyDown={e=>{
              // macOS normally interprets Ctrl+A as the start of the line.
              // Keep both physical-keyboard shortcuts local to this field.
              if (isCommand(e,'a') && canInteract()) {
                e.preventDefault()
                e.currentTarget.select()
                return
              }
              if (e.key!=='Enter' || e.nativeEvent.isComposing || e.keyCode===229 || !canInteract()) return
              // Cancel the input's default Enter before unmounting the modal.
              // Otherwise it can activate the restored search button again.
              e.preventDefault()
              e.stopPropagation()
              if (!e.repeat && !dateNotice?.invalid) pick(results[0]?.matches[0])
            }}/>
          <button type="button" className="icon" aria-label="关闭搜索" onClick={close}><CloseIcon size={18}/></button>
        </div>
        {results[0]?.kind==='directory'?<div className="stock-search-summary">
          {status}
          <button type="button" className="stock-apply-filter"
            onKeyDown={ignoreRepeatedEnter} onClick={()=>{
              if(!canInteract()||!stockFilter?.current)return
              stockFilter.current(query.trim())
              close()
            }}>筛选股市列表</button>
        </div>:status}
        {searchLimit(results,limit).map(group=><div className={group.kind==='directory'?'searchGroup stock-search-results':'searchGroup'} key={group.kind} role="group" aria-label={group.label}>
          <h3 aria-hidden="true">{group.label}</h3>
          {group.matches.map(item=>group.kind==='calendar'
            ? <button type="button" className="searchResult searchEvent" key={item.id}
                aria-label={item.name+'，北京时间 '+item.identity}
                data-search-target={searchTarget(item)} onKeyDown={ignoreRepeatedEnter} onClick={()=>pick(item)}>
                <span className="searchEventTitle">{item.name}</span>
                <small className="searchEventMeta">{item.identity}</small>
                <span className="searchEventArrow" aria-hidden="true">›</span>
              </button>
            : <button type="button" className="searchResult" key={searchTarget(item)}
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

  const {useSeriesFocus,SeriesFocus}=createChartSeriesFocus(React)
  const {useAnnotations,EventList}=createAnnotations(React)
  function ChartDialog({data,close}) {
    const {dates,values,raw,labels,colors,mixed,events,seriesKeys=[]}=data
    const range=useRange(dates.length)
    const {start,end}=range
    const shown=dates.slice(start,end+1)
    const annotations=useAnnotations(events,shown)
    const trace=useSeriesFocus(seriesKeys,colors,dates.length>=2)
    const swatch=id=>trace.enabled&&(!trace.active||trace.active===id)
    const reading=value=>Number.isFinite(value) ? fmt(value,mixed?3:4)+(mixed?'σ':'%') : '缺测'
    return <Modal kind="chartDialog" name="多资产联动大图" close={close}>
      <section className="chartSheet" ref={annotations.container}>
        <div className="chartHeading">
          <h2>多资产联动</h2>
          <button onClick={close} aria-label="关闭大图">关闭</button>
        </div>
        <p className="chartOrigin">{mixed ? '曲线按原区间 '+dates[0]+' 至 '+dates.at(-1)+' 标准化' : '曲线累计涨跌幅 · 基准日 '+dates[0]}
           · 开图批次 {bjTime(data.batch)}（北京时间）</p>
        {data.note && <p className="trustNote">{data.note}</p>}
        <RangeButtons {...range}/>
        <p className="chartPeriod" role="status">{dates[start]} 至 {dates[end]} · {end-start+1} 个观测日</p>
        <div className="windowKey">
          <span>{mixed?'选区终点标准分':'所选区间涨跌'} · {dates[start]} 至 {dates[end]}</span>
          {labels.map((label,i)=><span key={seriesKeys[i]||i} data-trace-emphasis={trace.active===seriesKeys[i]||undefined}>
            <i data-trace-swatch={swatch(seriesKeys[i])||undefined}
              style={{background:swatch(seriesKeys[i])?trace.paint[i]:colors[i]}}/>{label}
            <b style={{color:colors[i]}}>{mixed ? reading(values[i][end])
              : returnLabel(pct(raw[i][start],raw[i][end]),2)}</b>
          </span>)}
        </div>
        <SeriesFocus controller={trace} keys={seriesKeys} labels={labels}/>
        <Chart values={values.map(row=>row.slice(start,end+1))} dates={shown} marks={annotations.lines}
          colors={trace.paint} labels={labels} axes={(x,y)=>detailAxes(x,y,mixed)} formatValue={reading}
          h="clamp(220px,100dvh - 290px,740px)"/>
        <RangeInputs {...range} labels={dates} describe={dateIndexText}/>
        <EventList rows={annotations.rows}/>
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
  return {Search,ChartDialog,Modal,useSearchLanding,useSearchSession,isSearchShortcut}
}

import {nvdaRecordSeed} from './nvdaRecord.js'
import {isNvdaRoute,researchId,trackingAnchor} from './nvdaRoute.js'
import {createTrackingStore,readStudyNotes,trackingState,trackingTime} from './tracking.js'
import {trackingDestination,trackingSeed} from './trackingSource.js'
import {backTo,saveVisit,visitIdentity} from './visit.js'
import {focusForExplicitScroll,revealFocus} from './focus.js'
import {evidenceHref} from './evidence.js'
import {captureEvidence} from './trackingEvidence.js'
import {createNvdaPanel} from './nvdaPanel.jsx'
import {createTrackingStudy,dueEvidence} from './trackingStudy.jsx'

const lists={
  judgments:{name:'判断记录',type:'judgment',empty:'还没有判断记录',hint:'先写下判断与依据，再约一个复查时间。'},
  watches:{name:'观察清单',type:'watch',empty:'还没有观察目标',hint:'添加想跟踪的资产、事件或主题，随时写笔记或记录判断。'},
  notes:{name:'研究笔记',type:'note',empty:'还没有研究笔记',hint:'记下新的发现，也可以从已有观察目标开始。'}
}
const actions={
  judgment:['记录判断','保存判断','judgments'],note:['新建笔记','保存笔记','notes'],
  watch:['添加观察','保存观察','watches'],review:['追加复查','保存复查','judgments'],
  delete:['删除记录','确认删除']
}
const statusNames={all:'全部',due:'已到期',open:'跟踪中',closed:'已结案'}
const origins={report:'日报',learn:'交易学习',home:'市场总览',asset:'全球市场','market-stock':'个股详情',graph:'事件传导图'}
const topic=text=>text.trim().toLowerCase()
const stamp=ms=>trackingTime(ms).replace('T',' ')
const clock=()=>Date.now()

export function createTracking({React,Modal}) {
  const NvdaPanel=createNvdaPanel(React)
  const {Plan,Audit,Comparison,Recap,Prepare,Assess}=createTrackingStudy(React)
  // A return from an explicit public-source lookup may re-open one row.
  // Its ID lives in this document only, never in the router or native history.
  const visits=new Map()
  function remember(entry,tab,open=null,day=null,showNvda=false) {
    if (!entry) return
    visits.set(entry,{tab,open,day,showNvda})
    if (visits.size>32) visits.delete(visits.keys().next().value)
  }
  function openTracking(go,tab) {
    const visit=go('asset','tracking',undefined,'tracking-from-study',true)
    remember(visit?.entry,tab)
  }

  function Original({row}) {
    return <>
      <h3>原始判断 <small>记录于 {stamp(row.createdAt)}</small></h3>
      <dl className="trackingFacts">
        <dt>判断</dt><dd>{row.judgment}</dd>
        <dt>比较基准</dt><dd>{row.benchmark}</dd>
        <dt>事前证据</dt><dd>{row.evidence}</dd>
        <dt>失效条件</dt><dd>{row.invalidation}</dd>
        <dt>原定复查</dt><dd>{stamp(row.reviewAt)}</dd>
      </dl>
      {row.plan && <Plan plan={row.plan}/>}
      {row.reviews.length>0 && <>
        <h3>历次复查</h3>
        <ol className="trackingHistory">
          {row.reviews.map(({createdAt,result,conclusion,nextAt,audit},i)=><li key={i}>
            <b>第 {i+1} 次 · {result==='closed'?'结案':'继续跟踪'}</b> <small>{stamp(createdAt)}</small>
            {audit && <Audit audit={audit} row={row} index={i}/>}
            <p>{conclusion}</p>
            {nextAt!==null && <small>下次复查 {stamp(nextAt)}</small>}
          </li>)}
        </ol>
      </>}
    </>
  }

  function Editor({store,draft,cancel,finish,calendar,m}) {
    const {type,row,list,seed}=draft
    const [name,submit]=actions[type]
    const remove=type==='delete',review=type==='review'
    const [data,setData]=React.useState(()=>({
      target:seed?.topic??(row?.target.length<=80?row.target:''),text:'',judgment:'',
      benchmark:seed?.benchmark??'',evidence:seed?.evidence??'',invalidation:seed?.counterexample??'',
      signal:seed?.signal??'',metric:seed?.metric??'',outcome:'',mistake:'',manual:'',
      reviewAt:'',conclusion:'',nextAt:'',result:'continue'
    }))
    const receipt=React.useMemo(()=>data.metric ? captureEvidence(m,data.metric,clock()) : {},[m,data.metric])
    // The list's minute tick or a resumed tab can make an open draft due.
    // Freeze the comparison only once it is shown, without remounting the form.
    const [comparison,setComparison]=React.useState(null)
    React.useLayoutEffect(()=>{
      if (review && !comparison) {
        const at=clock()
        if (at>=row.nextAt) setComparison(dueEvidence(row,m,at))
      }
    })
    const [error,showError]=React.useState('')
    const [busy,setBusy]=React.useState(false)
    const pending=React.useRef(false),form=React.useRef(null)
    const feedback=React.useRef(null),submitButton=React.useRef(null)
    const base=React.useRef(draft.snapshot)
    const source=seed?.source??row?.source??null
    const [linked,associate]=React.useState(!!source)
    const sourceName=source && trackingDestination(source,calendar)?.label.replace(/^查看\s*/,'')
    // Native focus scrolling can leave a partially visible input underneath
    // the fixed title or action row, especially after the keyboard opens.
    React.useLayoutEffect(()=>{
      const fields=form.current.querySelector('.trackingFields')
      let frame
      function reveal() {
        frame=null
        const input=document.activeElement
        if (!fields.contains(input) || input===fields) return
        const box=input.getBoundingClientRect(),body=fields.getBoundingClientRect()
        const pad=Math.min(8,Math.max(0,(body.height-box.height)/2))
        if (box.top<body.top+pad) fields.scrollTop+=box.top-body.top-pad
        else if (box.bottom>body.bottom-pad) fields.scrollTop+=box.bottom-body.bottom+pad
      }
      function queue() {
        if (frame==null) frame=requestAnimationFrame(reveal)
      }
      fields.addEventListener('focusin',queue)
      const observer=window.ResizeObserver && new ResizeObserver(queue)
      observer?.observe(fields)
      return ()=>{
        fields.removeEventListener('focusin',queue)
        observer?.disconnect()
        if (frame!=null) cancelAnimationFrame(frame)
      }
    },[])
    // Native Escape and Modal's backdrop handler can close the dialog before
    // its close callback runs. Guard both paths for this editor alone.
    React.useLayoutEffect(()=>{
      const dialog=form.current.closest('dialog')
      function guard(event) {
        if (!pending.current || !dialog.open) return
        if (event.type==='keydown' && event.key!=='Escape') return
        if (event.type==='click' && event.target!==dialog) return
        event.preventDefault()
        event.stopPropagation()
      }
      const events=['keydown','cancel','click']
      for (const type of events) dialog.addEventListener(type,guard,true)
      return ()=>{for (const type of events) dialog.removeEventListener(type,guard,true)}
    },[])
    React.useLayoutEffect(()=>{
      // Disabling the initiating button must not leave keyboard focus on body.
      if (busy) feedback.current.focus({preventScroll:true})
      else if (error) {
        const missing=form.current.querySelector('select:invalid')
        if (missing) missing.focus()
        else submitButton.current.focus({preventScroll:true})
      }
    },[busy,error,comparison])
    function dismiss() {
      if (!pending.current && form.current) cancel()
    }
    function field(key,label,placeholder,max=1500,required=true) {
      const props={required,disabled:busy,placeholder,value:data[key],autoComplete:'off',
        onChange:e=>{
          if (key==='target') associate(false)
          setData({...data,[key]:e.target.value})
        }}
      return <label>{label}
        {max===0 ? <input type="datetime-local" {...props}/>
          : max<1500 ? <input maxLength={max} {...props}/>
          : <textarea rows={key==='text'?6:2} maxLength={max} {...props}/>}
      </label>
    }
    async function save(event) {
      event.preventDefault()
      const owner=event.currentTarget
      if (pending.current || owner!==form.current || !owner.closest('dialog[open]')) return
      if (review && row.plan && !comparison) {
        const at=clock()
        if (at>=row.nextAt) {
          setComparison(dueEvidence(row,m,at))
          showError('已到复查时间，请补充到期自评。草稿已保留。')
          return
        }
      }
      pending.current=true
      const action=remove ? {type,list,id:row.id,confirmed:true}
        : review ? {type,id:row.id,result:data.result,conclusion:data.conclusion,nextAt:data.nextAt}
        : {type,target:data.target,source:linked?source:null}
      if (review && data.outcome) {
        const point=comparison.point
        action.audit={outcome:data.outcome,mistake:data.mistake||null,point,
          manual:!point && data.manual.trim() ? data.manual : null}
      }
      if (type==='note') action.text=data.text
      if (type==='judgment') {
        const {judgment,benchmark,evidence,invalidation,reviewAt}=data
        Object.assign(action,{judgment,benchmark,evidence,invalidation,reviewAt})
        if (data.signal.trim() || data.metric || seed?.report) {
          action.plan={metric:data.metric||null,baseline:receipt.point??null,
            signal:data.signal,report:seed?.report??null}
        }
      }
      showError('')
      setBusy(true)
      const result=await store.write(base.current,action)
      // Navigating away can unmount this form while IndexedDB is waiting.
      // Even a return to the same URL must not apply an earlier receipt.
      if (owner!==form.current || !owner.closest('dialog[open]')) return
      if (result.ok) return finish(result)
      // Never silently rebase a destructive action or a review onto a
      // different original. New records can be retried after a conflict.
      if (!remove && !review) base.current=result.snapshot
      pending.current=false
      setBusy(false)
      showError(result.error)
    }
    return <Modal name={name} kind="trackingEditor" close={dismiss}>
      <form ref={form} method="dialog" aria-busy={busy} onSubmit={save} autoComplete="off" spellCheck={false} autoCorrect="off"
          onFocus={e=>revealFocus(e.target)}>
        <h2>{name}</h2>
        <div className="trackingFields">
          {remove ? <>
            <h3>{row.target}</h3>
            <p>将永久删除这条{lists[list].name}{list==='judgments'?'和全部复查记录':''}，操作无法撤销。</p>
          </> : review ? <>
            <h3>{row.target}</h3>
            <details><summary>对照初始判断与复查记录</summary><Original row={row}/></details>
            <Assess {...{data,setData,busy,field,row,comparison}}/>
            {field('conclusion','复查结论','与原判断相比，哪些证据发生了变化？')}
            <div className="trackingChoice" role="group" aria-label="复查处理">
              {['continue','closed'].map(value=><button type="button" key={value} disabled={busy}
                aria-pressed={data.result===value} onClick={()=>setData({...data,result:value})}>
                {value==='continue'?'继续跟踪':'结案'}</button>)}
            </div>
            {data.result==='continue' ? field('nextAt','下次复查时间（北京时间）',undefined,0)
              : <p>结案后保留原判断与历次复查，停止跟踪。</p>}
          </> : <>
            {type==='judgment' && <p>保存后保留原文，后续复查单独追加。</p>}
            {seed?.notice && <small className="trackingNotice">{seed.notice}</small>}
            {row?.text && <details>
              <summary>对照{row.legacy?'学习笔记':'研究笔记'} · 只读</summary>
              <p className="trackingText">{row.text}</p>
            </details>}
            {field('target','观察目标','资产、事件或研究主题',80)}
            {source && <label className="trackingAssociation">
              <input type="checkbox" checked={linked} disabled={busy} onChange={e=>associate(e.target.checked)}/>
              关联来源 · {sourceName||source.id}
            </label>}
            {type==='note' && field('text','笔记内容','记录观察、出处或待核实的问题')}
            {type==='judgment' && <>
              {field('judgment','判断','预计在什么时间内发生什么变化？')}
              {field('benchmark','比较基准','对照的标的、日期或基准值',160)}
              {field('evidence','事前证据','写下当时可核实的依据、时间与来源')}
              <Prepare {...{data,setData,busy,field,...receipt}} report={seed?.report}/>
              {field('invalidation','失效条件','什么情况会推翻这项判断？')}
              {field('reviewAt','复查时间（北京时间）',undefined,0)}
            </>}
          </>}
        </div>
        <div className="trackingFooter">
          {error && <p role="alert">{error}</p>}
          <div className="trackingSubmit" ref={feedback} tabIndex={busy?-1:undefined}
              role={busy?'status':undefined} aria-label={busy?'正在处理，请稍候':undefined}>
            <button type="button" onClick={dismiss} disabled={busy}>取消</button>
            <button type="submit" ref={submitButton} className={remove?'trackingDanger':'trackingPrimary'} disabled={busy}>
              {busy?'正在处理…':submit}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  }

  // Open in place so the chart, selected trading day and original return
  // receipt survive both cancellation and saving. Never route a private draft.
  function ResearchRecorder({children,calendar,m}) {
    const [store]=React.useState(()=>createTrackingStore())
    const [draft,edit]=React.useState(null)
    const [message,announce]=React.useState('')
    const pending=React.useRef(null)
    // A different day or tab also invalidates a slow local read.
    const clearRecordStatus=React.useCallback(()=>{
      pending.current=null
      announce('')
    },[])
    async function record(selection) {
      if (pending.current || draft) return
      const seed=nvdaRecordSeed(selection)
      if (!seed) return announce('请重新选择有收盘价的交易日。')
      const request=store.read()
      pending.current=request
      announce('正在读取本地记录…')
      const snapshot=await request
      if (pending.current!==request) return
      pending.current=null
      if (!snapshot.ok) return announce(snapshot.error)
      announce('')
      edit({type:'judgment',seed,snapshot})
    }
    return <>
      {children(record,message,clearRecordStatus)}
      {draft && <Editor store={store} draft={draft} calendar={calendar} m={m}
        cancel={()=>edit(null)} finish={()=>{
          edit(null)
          announce('已保存到本机，可在研究跟踪的判断记录中查看。')
        }}/>}
    </>
  }

  function Tracking({go,calendar,m,feed,batchState}) {
    const entry=visitIdentity()
    const [store]=React.useState(()=>createTrackingStore())
    const [snapshot,setSnapshot]=React.useState(null)
    const request=React.useRef(0)
    const [study,setStudy]=React.useState(()=>readStudyNotes())
    const [arrival]=React.useState(()=>visits.get(entry))
    const [tab,choose]=React.useState(arrival?.tab??'judgments')
    const [day,selectDay]=React.useState(()=>arrival ? arrival.day :
      history.state?.tidalSpot?.key===trackingAnchor ? history.state.tidalView?.nvdaTrackingDate : undefined)
    const [showNvda,setShowNvda]=React.useState(()=>arrival?.showNvda ?? history.state?.tidalSpot?.key==='tracking:nvda')
    const [seed]=React.useState(()=>trackingSeed())
    const [draft,setDraft]=React.useState(null)
    const editor=React.useRef(null)
    const [filter,select]=React.useState('all')
    const [query,search]=React.useState('')
    const [expanded,expand]=React.useState(arrival?.open??null)
    const [message,announce]=React.useState('')
    const [now,tick]=React.useState(clock)
    const activeRow=React.useRef(null),mainAction=React.useRef(null),focus=React.useRef(arrival?.open?'row':null)
    const from=history.state?.tidalFrom?.page
    const origin=Object.hasOwn(origins,from) && (from==='home' || from==='learn' || seed) ? origins[from] : ''

    function edit(next) {
      editor.current=next
      setDraft(next)
    }
    function accept(next,shared=false) {
      if (entry!==visitIdentity()) return
      request.current++
      setSnapshot(next)
      if (shared) announce('其他页面已更新记录，请核对。')
      if (next.ok && seed && !visits.has(entry)) {
        remember(entry,tab)
        edit({type:'judgment',seed,snapshot:next})
      }
    }
    async function read() {
      const id=++request.current
      const next=await store.read()
      if (id===request.current) accept(next)
    }
    React.useEffect(()=>{
      let timer,live=true
      const stop=store.subscribe(next=>{if (live) accept(next,true)})
      function refresh() {
        clearTimeout(timer)
        tick(clock())
        timer=setTimeout(refresh,60005-clock()%60000)
      }
      function resume() {
        refresh()
        read()
        setStudy(readStudyNotes())
      }
      function studyChanged(event) {
        if (event.key===null || event.key==='macro-study.v1') setStudy(readStudyNotes())
      }
      if (arrival?.open) remember(entry,tab)
      resume()
      window.addEventListener('pageshow',resume)
      window.addEventListener('storage',studyChanged)
      document.addEventListener('visibilitychange',resume)
      return ()=>{
        live=false
        request.current++
        stop()
        clearTimeout(timer)
        window.removeEventListener('pageshow',resume)
        window.removeEventListener('storage',studyChanged)
        document.removeEventListener('visibilitychange',resume)
      }
    },[store])
    React.useLayoutEffect(()=>{
      if (!snapshot || !focus.current || draft || entry!==visitIdentity()) return
      const el=focus.current==='row' && activeRow.current || mainAction.current
      focus.current=null
      if (!el) return
      focusForExplicitScroll(el)
      el.scrollIntoView({block:'nearest',behavior:'instant'})
    })

    // Render the public return anchor before IndexedDB resolves.
    const notes=[...(snapshot?.notes??[]),...study.notes.map(note=>({...note,legacy:true,id:'study:'+note.target}))]
    const judgments=(snapshot?.judgments??[]).map(row=>({...row,...trackingState(row,now)}))
      .sort((a,b)=>(a.nextAt??Infinity)-(b.nextAt??Infinity))
    const records={watches:snapshot?.watches??[],notes,judgments}
    const visible=records[tab].filter(row=>(filter==='all' || row.status===filter) &&
      topic(row.target).includes(topic(query)))
    const current=lists[tab],name=actions[current.type][0]

    function browse(next,match='') {
      remember(entry,next)
      choose(next)
      setShowNvda(false)
      search(match)
      select('all')
      expand(null)
      announce('')
      if (match) focus.current='main'
    }
    function begin(event,type,row) {
      event.currentTarget.focus({preventScroll:true})
      edit({type,row,list:tab,snapshot})
      announce('')
    }
    function cancel() {
      if (editor.current!==draft) return
      edit(null)
      if (entry!==visitIdentity()) return
      remember(entry,tab)
      if (draft.seed===seed && seed && origin) backTo(from)
    }
    function finish({id,snapshot}) {
      if (entry!==visitIdentity() || editor.current!==draft) return
      const removed=draft.type==='delete'
      accept(snapshot)
      edit(null)
      tick(clock())
      if (!removed) browse(actions[draft.type][2])
      expand(removed?null:id)
      announce(removed?'记录已删除。':'已保存到当前浏览器。')
      focus.current=removed?'main':'row'
    }

    function detail(row) {
      const same=item=>topic(item.target)===topic(row.target)
      const hasWatch=records.watches.some(same)
      const report=row.plan?.report
      const link=row.source && trackingDestination(row.source,calendar)
      return <div className="trackingDetail">
        {row.reviews && <Original row={row}/>}
        {report && <a className="trackingIssue"
          href={evidenceHref('report',report.day,null,{issued:report.created,hash:report.hash})}>
          核对 {report.day} 日报原版本 ↗</a>}
        {row.plan?.metric && row.status==='due' &&
          <div className="trackingProof"><Comparison comparison={dueEvidence(row,m,now)}/></div>}
        {row.text && <p className="trackingText">{row.text}</p>}
        {row.source && (link
          ? <button className="trackingLink" onClick={()=>{
              remember(entry,tab,row.id)
              go(link.page,link.id,link.patch)
            }}>{link.label} <span aria-hidden="true">↗</span></button>
          : <small>当前快照无法核对原始来源。</small>)}
        <div className="trackingActions">
          {row.reviews && row.status!=='closed' &&
            <button className="trackingPrimary" onClick={e=>begin(e,'review',row)}>追加复查</button>}
          {row.reviews?.length>0 && <button onClick={e=>{
            e.currentTarget.focus({preventScroll:true})
            edit({type:'judgment',list:tab,snapshot,seed:{topic:row.target,signal:row.plan?.signal,
              metric:row.plan?.metric,counterexample:row.invalidation,
              notice:'重新练习 · 请按当前证据写下新判断，并重新检查信号和反例。'}})
          }}>重新练习</button>}
          {tab!=='judgments' && <button onClick={e=>begin(e,'judgment',row)}>记判断</button>}
          {tab!=='notes' && <button onClick={e=>begin(e,'note',row)}>写笔记</button>}
          {!hasWatch && <button onClick={e=>begin(e,'watch',row)}>加入观察</button>}
          {tab!=='notes' && notes.some(same) && <button onClick={()=>browse('notes',row.target)}>查看笔记</button>}
          {tab!=='judgments' && judgments.some(same) && <button onClick={()=>browse('judgments',row.target)}>查看判断</button>}
          {!row.legacy && <button className="trackingRemove" onClick={e=>begin(e,'delete',row)}>删除</button>}
        </div>
      </div>
    }

    return <section className="tracking" aria-label="研究跟踪" onFocus={e=>revealFocus(e.target)}>
      {origin && <button className="trackingLink" onClick={()=>backTo(from)}>
        <span aria-hidden="true">← </span>返回{origin}</button>}
      <div className="trackingBar">
        <div className="trackingTabs" role="group" aria-label="研究栏目">
          {Object.entries(lists).map(([key,item])=><button key={key} aria-pressed={tab===key} onClick={()=>browse(key)}>
            {item.name}<span aria-hidden="true">{snapshot && records[key].length}</span></button>)}
        </div>
        <button className="trackingPrimary" ref={mainAction} onClick={e=>begin(e,current.type)} disabled={!snapshot?.ok}>
          <span aria-hidden="true">＋ </span>{name}
        </button>
        <div className="trackingInfo">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="4" y="8" width="12" height="10" rx="2"/><path d="M6.5 8V5.5a3.5 3.5 0 0 1 7 0V8M10 12v3"/>
          </svg>
          个人记录仅存当前浏览器，清除站点数据后会丢失。记录时间为北京时间。
        </div>
      </div>
      {tab==='judgments' && <NvdaPanel {...{m,now,day,selectDay,feed,batchState,showNvda,setShowNvda}} disabled={!snapshot?.ok}
        research={historicalDay=>{
          if (!entry || entry!==visitIdentity()) return
          remember(entry,tab,null,historicalDay,showNvda)
          // The source and destination have independent picks, even after reload.
          if (historicalDay || history.state?.tidalView?.nvdaTrackingDate)
            saveVisit({tidalView:{...history.state?.tidalView,nvdaTrackingDate:historicalDay}})
          const visit=go('asset',researchId,undefined,trackingAnchor,true)
          if (historicalDay && visit?.entry && visit.entry!==entry && visit.entry===visitIdentity() &&
              visit.hash===location.hash && isNvdaRoute(visit.hash) && history.state?.tidalFrom?.entry===entry)
            saveVisit({tidalView:{...history.state?.tidalView,nvdaResearchDate:historicalDay}})
        }}
        stock={()=>{
          remember(entry,tab,null,day,true)
          go('market-stock','NVDA',undefined,'tracking:nvda',true)
        }}
        record={(e,seed)=>{
          e.currentTarget.focus({preventScroll:true})
          edit({type:'judgment',list:tab,snapshot,seed})
          announce('')
        }}/>}
      {snapshot && !snapshot.ok && <p role="alert">{snapshot.error} <button onClick={read}>重新读取</button></p>}
      {tab==='notes' && !study.ok && <p role="alert">{study.error}</p>}
      {!snapshot ? <p role="status">正在读取本地记录…</p> : <div className="trackingPanel">
        <div className="trackingFilters">
          {tab==='judgments' ? <div className="trackingChoice" role="group" aria-label="判断状态">
            {Object.entries(statusNames).map(([key,label])=>
              <button key={key} aria-pressed={filter===key} onClick={()=>{select(key);expand(null);announce('')}}>
                {label}{key==='due' && <b aria-hidden="true">{judgments.filter(row=>row.status==='due').length}</b>}
              </button>)}
          </div> : tab==='notes' && study.ok ?
            <button className="trackingLink" onClick={()=>{remember(entry,tab);go('learn','notes')}}>
              打开学习笔记 <span aria-hidden="true">↗</span></button> : <h2>{tab==='notes'?'我的笔记':'我的观察'}</h2>}
          {(records[tab].length>0 || query) && <input type="search" aria-label="筛选主题" placeholder="筛选主题"
            autoComplete="off" spellCheck={false} value={query}
            onChange={e=>{search(e.target.value);expand(null);announce('')}}/>}
        </div>
        {message && <p role="status">{message}</p>}
        {!visible.length && <div className="trackingEmpty">
          <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M32 17V8a3 3 0 0 0-3-3H10a3 3 0 0 0-3 3v24a3 3 0 0 0 3 3h10M13 13h13m-13 7h8m-8 7h4"/>
            <circle cx="29" cy="28" r="8"/><path d="M29 24v4l3 2"/>
          </svg>
          {query || filter!=='all' ? <>
            <h2>没有符合条件的记录</h2>
            <button className="trackingLink" onClick={()=>browse(tab)}>清除筛选</button>
          </> : snapshot.ok ? <><h2>{current.empty}</h2><p>{current.hint}</p></> : <h2>记录暂不可用</h2>}
        </div>}
        {visible.map(row=>{
          const open=expanded===row.id
          return <article key={row.id} className="trackingRow">
            <button aria-expanded={open} ref={open?activeRow:null} onClick={()=>{expand(open?null:row.id);announce('')}}>
              <strong>{row.target}</strong>
              {row.status && <span className="trackingStatus" data-status={row.status}>{statusNames[row.status]}</span>}
              {row.legacy ? <small>学习笔记 · 只读</small> : <small>
                {row.reviews ? row.nextAt ? '复查 '+stamp(row.nextAt) : '结案 '+stamp(row.reviews.at(-1).createdAt)
                  : stamp(row.createdAt)}
                {row.reviews && ' · 已复查 '+row.reviews.length+' 次'}
              </small>}
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="m3 6 5 5 5-5"/>
              </svg>
            </button>
            {open && detail(row)}
          </article>
        })}
      </div>}
      {tab==='judgments' && judgments.length>0 && <Recap judgments={judgments} now={now} open={row=>{
        browse('judgments')
        expand(row.id)
        focus.current='row'
      }}/>}
      {draft && <Editor store={store} draft={draft} cancel={cancel} finish={finish} calendar={calendar} m={m}/>}
    </section>
  }
  return {Tracking,openTracking,ResearchRecorder}
}

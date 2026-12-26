import {withWeekRecord} from './cpiWeek.js'
import {createCpiStudy} from './cpiStudy.jsx'
import {analogyScope,createTrainingChains,fixedWindow,hypotheses,hypothesis,openTraining,selectedSignals,trainingReadiness} from './replayTraining.js'
import {cpiIdentity,cpiLabel,releaseDescription,storyAssets,storySelection} from './eventContext.js'
import {backTo,backToCalendarRow,reportReturnOrigin,saveVisit,useEntryField,useEntryState,visitIdentity} from './visit.js'
import {openAtTop} from './evidenceView.jsx'
import {revealFocus,updateWithLocalFocus} from './focus.js'
import {readRoute} from './state.js'
import {newYork} from './freshness.js'
import {createSimilar} from './similar.jsx'
import {bj} from '../lib/events.ts'
import {pct,signed} from '../lib/research.ts'
import {createReplayChart} from './replayChart.jsx'
import {cpiAudit,isCpiCase,marketWindow,missing,pathFor,priorFacts,quoteText,releaseFacts,windows} from './cpi.js'

const eventTime = event => Number.isFinite(Date.parse(event.iso)) ? bj(event.iso) : '公布时间未核实'
// Keep dates in the narrow picker, and the full title outside it. The tariff
// case has a post-event interpretation in its catalog title.
const pickerTitle=e=>e.id==='etp24' ? 'BTC ETP 首日' : e.id==='tariff' ? '关税消息'
  : e.topic==='fed' ? '美联储议息' : e.topic==='cpi' ? '美国 CPI' : e.title
const resultClass = status => status==='符合' ? 'pos' : status==='背离' ? 'neg' : 'pending'
const readNote = (key,fallback='') => {
  try { return localStorage.getItem(key) ?? '' } catch { return fallback }
}

export function createReplay(api) {
  const {React,events,replay,Scenario}=api
  const CpiStudy=createCpiStudy(React,Sources)
  const Candles=createReplayChart(api)
  const catalog=events.filter(e=>Object.hasOwn(replay,e.id)).reverse()
  const cases=catalog.filter(isCpiCase).reverse()
  const documentId=globalThis.crypto?.randomUUID?.() || String(Date.now())+':'+Math.random()
  const training=createTrainingChains(documentId)
  // History stores only the sanitized practice record and its actual visit.
  // The private rationale continues to live only in createTrainingChains.
  const captureEntry=(entry,chain,reveal,choice)=>({...training.capture(chain,reveal,choice),entry})
  function revealEntry(chain,reveal,choice) {
    const entry=visitIdentity()
    if (entry) saveVisit({trainingReveal:captureEntry(entry,chain,reveal,choice)})
  }

  function ReplayAnalogy({caseId,topic,reverse,go}) {
    const event=catalog.find(e=>e.id===caseId)
    if (!event || !Number.isFinite(Date.parse(event.iso))) return <small>没有可核实的历史类比。</small>
    const tariff=event.id==='tariff'
    const title=tariff ? '关税消息与美股盘后观察' : event.title
    const beijing=bj(event.iso), date=beijing.slice(0,10)
    const et=newYork(Date.parse(event.iso))
    const etTime=[Math.floor(et.minutes/60),et.minutes%60].map(n=>String(n).padStart(2,'0')).join(':')
    const clockLabel=tariff?'盘后观察锚点':event.id==='etp24'?'首日开盘观察锚点':'公布锚点'
    const {key,limit}=analogyScope(topic,reverse,event.id)
    return <div className="historical replayAnalogy" data-case-id={event.id}>
      <button className="textlink analogyEntry" data-return={key}
        onClick={()=>go('replay',event.id,undefined,key)}>
        查看 {date}（北京）「{title}」BTC/USDT 现货 K 线 ↗
      </button>
      <p className="desc analogyTime">{clockLabel}：<time dateTime={event.iso}>{beijing} 北京时间</time>
        {et.date!==date && '（'+et.date+' '+etTime+' 美东；两地日期不同）'}。
        {tariff && '不是消息首次发布时刻。'}
        {isCpiCase(event) && '统计期与口径：'+cpiLabel(event)+'。'}
      </p>
      <p className="desc analogyScope">历史类比 · 可对照观察锚点前后的 BTC/USDT 现货聚合 K 线、所选区间收盘变化。
        {limit} 同一时段出现不代表因果关系。</p>
    </div>
  }

  function CaseSelect({graph,event,change}) {
    return <select aria-label={graph?'核验 CPI 事件':'选择历史事件'} value={event?.id??''}
      onChange={e=>change(e.target.value)}>
      {!event && <option value="" disabled>选择历史事件</option>}
      {(graph ? cases : catalog).map(e=><option key={e.id} value={e.id}>
        {eventTime(e).slice(0,10)}　{graph ? e.title : pickerTitle(e)}</option>)}
    </select>
  }

  function useStoryCase(story) {
    const [saved,save]=useEntryField(React,'storyCase',null)
    const current=storySelection(story,saved)
    const change=patch=>save(storySelection(story,{...current,...patch}))
    return {story,asset:current.asset,assets:storyAssets,id:current.id,change}
  }

  // A curated article retains its own event and comparison. A generic
  // scenario reads the current visit, even when Back reuses this component.
  function GraphAudit({go,context}) {
    const [sample,saveSample]=useEntryState(React,'graphAuditSample',null)
    const origin=cpiIdentity(context?.story)
    const chosen=cases.find(e=>e.id===(context ? context.id : sample))
    const event=chosen || (!context && (cases.find(e=>e.id==='us22') || cases[0]))
    if (!event || (context && !origin)) return <p>{context?'该报道没有可核验的对应 CPI 案例。':'暂无可核验的 CPI 历史案例。'}</p>
    const id=event.id
    const switched=origin && origin.id!==id
    function setSample(id) {
      if (!cases.some(event=>event.id===id)) return
      saveSample(id)
    }
    // The same replay can be opened by the article's main action or this
    // contextual action; store the actual control in the originating visit.
    const anchor=origin ? 'story-cpi-audit:'+origin.id+':' : 'cpi-audit:'
    const graphAnchor=anchor+'graph:'+id
    const replayAnchor=anchor+'replay:'+id
    return <div className="historical">
      <h3>CPI 历史核验</h3>
      <div aria-live="polite">
        {switched && <p>原报道：{releaseDescription(origin)}</p>}
        {!context && sample && !chosen && <p>原选案例未收录，以下为可查阅的示例，可另选日期。</p>}
        <p>{switched?'已切换对照案例':origin?'本篇报道':'历史示例'}：{releaseDescription(event)}</p>
      </div>
      <div className="wrap">
        <CaseSelect graph event={event} change={context?next=>context.change({id:next}):setSample}/>
        {switched && <button className="textlink" onClick={()=>context.change({id:origin.id})}>回到本篇事件</button>}
        <button className="primary" data-return={graphAnchor}
          onClick={()=>go('graph','cpi:'+id,undefined,graphAnchor)}>进入历史传导图 →</button>
        <button className="textlink" data-return={replayAnchor}
          onClick={()=>go('replay',id,undefined,replayAnchor)}>在历史 K 线上验证 →</button>
      </div>
    </div>
  }

  function CpiLesson({id}) {
    const event=cases.find(e=>e.id===id)
    const now=Date.now()
    const prior=priorFacts(event,now)
    const release=releaseFacts(event,now)
    if (!release) return <>本课的 CPI 发布记录待核实。</>
    return <div className="cpiLessonFacts">
      <div>{releaseDescription(event)}。前值 {prior.profile.prior}，实际 {release.result}。
        <a className="cpiLessonSource" href={event.url} target="_blank" rel="noreferrer">核对来源 · BLS 公告 ↗</a></div>
      <div>公布前一致预期 {prior.forecast || '未核实'}，不是 BLS 预测。
        {prior.forecast && <a className="cpiLessonSource" href={event.forecastUrl} target="_blank" rel="noreferrer">
          {prior.profile.date} 调查 · {prior.profile.survey} ↗</a>}</div>
    </div>
  }

  function Sources({links}) {
    return <div className="wrap sources">{links.length ? links.map(([label,url])=>
      <a key={url} className="textlink" href={url} target="_blank" rel="noreferrer">{label} ↗</a>)
      : <small>未收录可比来源</small>}</div>
  }

  function Prior({event,now}) {
    const known=priorFacts(event)
    if (!known) return <>
      <p>{event.before}</p>
      <p>当时预期　{event.forecast || '无可靠一致预期记录'}</p>
    </>
    const {profile,forecast,aligned}=known
    if (!aligned || Date.parse(event.iso)>now) return <p>尚无可核实的历史时点。</p>
    return <div className="prior">
      <div><b>{cpiLabel(event)}</b><p>{event.before}</p>
        <Sources links={[[ 'BLS 前值 '+profile.prior,profile.priorUrl ]]}/></div>
      <div><small>公布前一致预期 · {profile.date}</small>
        <strong>{forecast || '未核实'}</strong>
        {forecast && <Sources links={[[profile.survey,event.forecastUrl]]}/>}</div>
    </div>
  }

  function Audit({audit,minutes,signals}) {
    const {cards,summary,control,target}=audit
    const supported=cards.filter(card=>card.status!==missing).length
    return <section className="panel audit">
      <h2>传导路径核验 · 公布后 {windows[minutes]}</h2>
      <p className="assessment"><b>{supported}/{cards.length} 个节点有可比依据。</b>{summary} 价格同向变化不能证明因果，还需核对提前定价与同期消息。</p>
      <small>除另注时区外均为北京时间。预测上行或下行时，持平不能确认方向；选择「符合预期」时，整体 CPI
        预期差为零即命中，不预设其他资产方向。口径与时段说明不代表已取得同窗行情。</small>
      {target && <p>目标分钟（UTC）　{target.join(' → ')}<br/>
        <small>取截止前最后一个完整分钟的收盘读数，按该分钟的起始时刻标记。</small></p>}
      <ol>{cards.map(({name,expect,status,before,after,detail,span,links},i)=>
        <li key={name} id={'evidence-'+i} tabIndex={-1} data-node={i}>
          <div className="row"><b>{i+1}　{name}</b><strong className={resultClass(status)}>{status}</strong></div>
          <small>预期方向　{expect}{signals.includes(name) && <b className="picked"> · 已选核验信号</b>}</small>
          <small>{span}</small>
          <dl>
            <dt>公布前基准</dt><dd>{before}</dd>
            <dt>公布后观测</dt><dd>{after}</dd>
          </dl>
          <p>{detail}</p>
          <Sources links={links}/>
        </li>)}</ol>
      {control && <div className="control">
        <h3>同场对照 · ETH/USDT　{signed(control.move)}</h3>
        <p>{quoteText(control.base)} → {quoteText(control.to)}</p>
        <small>同一交易所的另一组现货价格，可检查波动是否也出现在 ETH。不能替代利率、美元或股指证据。</small>
        <Sources links={control.links}/>
      </div>}
    </section>
  }

  function Results({event,record,now,minutes}) {
    const cpi=isCpiCase(event)
    const release=cpi ? releaseFacts(event,now) : event
    const week=marketWindow(event,record,10080,now,true)
    return <section className="panel outcome">
      <h2>{release?.result || '公布结果未核实'}　{cpi
        ? Number.isFinite(release?.surprise) && '预期差 '+signed(release.surprise,1,' 个百分点') : event.delta}</h2>
      {!cpi && <><p>{event.actual}</p><Sources links={[[event.source+' 原文',event.url],
        ['Binance 历史档案','https://data.binance.vision/?prefix=data/spot/']]}/></>}
      <div className="results">
        {Object.entries(windows).map(([n,label])=>{
          const {from,base,to}=marketWindow(event,record,+n,now,true)
          const move=pct(base?.value,to?.value)
          const span=fixedWindow(event.iso,+n)
          return <div key={n} aria-current={minutes===+n?'true':undefined}>
            <b>{label}</b><small>事件前 · {span && bj(span.start)} → {span && bj(span.event)}</small>{signed(pct(from?.value,base?.value))}
            <small>事件后 · {span && bj(span.event)} → {span && bj(span.end)}</small><strong className={move>0?'pos':move<0?'neg':''}>
              {Number.isFinite(move)?signed(move):'数据不足'}</strong>
          </div>
        })}
      </div>
      <small>北京时间；固定窗口按各端点前最后一个完整分钟的收盘价计算，缩放上方图表不改变本表。前后窗口等长。离事件越远，其他信息的影响可能越大。未结束或缺少端点的窗口不计算收益。</small>
      {week.to?.url && <details style={{overflowWrap:'anywhere'}}>
        <summary>核对 7 天端点 · BTC/USDT 分钟档</summary>
        {[week.from,week.base,week.to].map((point,i)=><p key={i}>{['事件前 7 天','公布基准','事件后 7 天'][i]} · {point ? quoteText(point) : missing}
          <br/>{point && <a className="textlink" href={point.url} rel="noreferrer" target="_blank">Binance · {point.stamp} UTC 开盘分钟 ↗</a>}
          {point?.url && <small> SHA-256 {point.sha}</small>}</p>)}
      </details>}
    </section>
  }

  function Notes({event,graph,opened,submitted,draftFailed,signals,setSignals,text,setText}) {
    const picks=submitted?.signals ?? signals
    const scope=submitted ? '本次提交的核验信号' : opened ? '同事件草稿中的核验信号' : '先选两个核验信号'
    return <div className="hypothesis">
      {isCpiCase(event) && <fieldset disabled={opened}>
        <legend>{scope} · {picks.length}/2</legend>
        {pathFor(false).slice(1).map(({name})=>{
          const chosen=picks.includes(name)
          return <label key={name}><input type="checkbox" checked={chosen} disabled={!chosen && picks.length>=2}
            onChange={()=>setSignals(chosen ? picks.filter(k=>k!==name) : [...picks,name])}/>{name}</label>
        })}
      </fieldset>}
      <textarea className="memo" aria-label="预判和失效条件" value={submitted?.text ?? text} readOnly={opened}
        placeholder="先写下预判。哪些信号支持它？什么结果会让你放弃判断？"
        onChange={e=>setText(e.target.value)}/>
      {submitted ? <small>以上是本次提交时的依据与信号，仅在当前页面会话保留。同事件共享草稿的改动不会改变本次提交。</small>
        : <small>{opened && '仅查看；此处为草稿，不计入盲测。'}
          {draftFailed?'浏览器无法保存草稿，请在离开前另行记录。':'草稿按事件保存在当前浏览器，同一事件的其他入口可继续编辑。'}
          {graph && !opened && '进入复盘时可继续填写。'}</small>}
    </div>
  }

  function Case({event,graph,now,selection,update,go,calendar}) {
    const entry=visitIdentity(),address=location.hash
    const [page,routeCase]=readRoute(address)
    const sameCase=graph ? page==='graph' && routeCase==='cpi:'+event.id :
      page==='replay' && (routeCase || 'cpi26')===event.id
    const stillHere=()=>sameCase && !!entry && entry===visitIdentity() && address===location.hash
    const [recorded,save]=useEntryField(React,'trainingReveal',null)
    const saved=entry && recorded?.entry===entry ? recorded : null
    const [chain]=React.useState(()=>training.enter(event.id,saved))
    const [local,setLocal]=React.useState({})
    const noteKey='hypo'+event.id,picksKey='signals:'+event.id
    const [text,editText]=React.useState(()=>readNote(noteKey))
    const [signals,editSignals]=React.useState(()=>selectedSignals(readNote(picksKey).split(',')))
    const draftErrors=React.useRef({text:false,signals:false})
    const cpi=isCpiCase(event)
    const minutes=selection.span || (cpi ? 5 : 240)
    const reference=hypothesis(selection.hypothesis)
    const released=Date.parse(event.iso)<=now
    function current(saved) {
      if (!entry || saved?.entry!==entry) return null
      const reveal=training.restore(chain,saved)
      if (!reveal) return null
      const submitted=training.submission(chain,reveal)
      return reveal.mode==='browse' || submitted ? {reveal,submitted} : null
    }
    const view=released && (current(saved) || current(local.saved))
    const show=view?.reveal,submitted=view?.submitted
    const opened=!!show
    const record=withWeekRecord(event,replay[event.id],now,opened)
    const choice=submitted?.direction ?? training.restoreChoice(chain,saved)
    const choose=id=>{if (!opened && stillHere()) save(captureEntry(entry,chain,null,id))}
    function persistDraft(field,key,value) {
      try {
        localStorage.setItem(key,value)
        draftErrors.current[field]=false
      } catch { draftErrors.current[field]=true }
    }
    function setText(value) {
      if (opened) return
      persistDraft('text',noteKey,value)
      editText(value)
    }
    function setSignals(values) {
      if (opened) return
      const next=selectedSignals(values)
      persistDraft('signals',picksKey,next.join(','))
      editSignals(next)
    }
    const draftFailed=draftErrors.current.text || draftErrors.current.signals
    const readiness=cpi ? trainingReadiness(choice,text,signals) : null
    const disclosure=React.useRef(null)
    // WebKit sends a compatibility mousedown after a tap. Its default blur
    // would lose the focused trigger before the click can hand off focus.
    const focusedTouch=React.useRef(null)
    const clearTouch=()=>{focusedTouch.current=null}
    function disclosureAction(run) {
      return {
        onPointerDown(e) {
          const button=e.currentTarget
          focusedTouch.current=e.isTrusted && !e.defaultPrevented && e.isPrimary &&
            e.pointerType==='touch' && e.button===0 && button.ownerDocument.activeElement===button ? button : null
        },
        onPointerCancel:clearTouch,
        onBlur:clearTouch,
        onMouseDown(e) {
          const button=focusedTouch.current
          clearTouch()
          if (button && e.currentTarget===button && button.ownerDocument.activeElement===button &&
              e.isTrusted && e.cancelable && !e.defaultPrevented && e.button===0) e.preventDefault()
        },
        onClick(e) {
          clearTouch()
          run(e?.isTrusted===false ? undefined : e)
        }
      }
    }
    const focusCommit=React.useRef(null)
    const replacement=()=>disclosure.current
    function afterCommit(commit,cancel) {
      focusCommit.current?.cancel()
      const handoff={commit,cancel}
      focusCommit.current=handoff
      return ()=>{if (focusCommit.current===handoff) focusCommit.current=null}
    }
    React.useLayoutEffect(()=>{focusCommit.current?.commit()},[opened,entry])
    React.useLayoutEffect(()=>()=>focusCommit.current?.cancel(),[])
    function showResult(mode,action) {
      const candidate=openTraining(mode,choice,text,signals,released)
      if (opened || !candidate || !stillHere()) return
      // Keep the replacement visible without taking back a later scroll or
      // focus action. Only a deliberate submission freezes the private note.
      updateWithLocalFocus(action?.currentTarget,()=>{
        if (!stillHere()) return
        const reveal=mode==='trained'?training.submit(chain,candidate,text):candidate
        if (!reveal) return
        const accepted=captureEntry(entry,chain,reveal,choice)
        // Bind the disclosure now, even if the reader leaves by an ordinary
        // route. Leaving never has to manufacture a copy on the destination.
        save(accepted)
        if (stillHere()) setLocal({saved:accepted})
      },replacement,{afterCommit})
    }
    function conceal(action) {
      updateWithLocalFocus(action?.currentTarget,()=>{
        if (!stillHere()) return
        training.restart(chain)
        save(captureEntry(entry,chain))
        // Shared drafts can have changed while this submission was open.
        // Keep unsaved local input if browser storage rejected its write.
        if (!draftErrors.current.text) editText(readNote(noteKey,text))
        if (!draftErrors.current.signals) editSignals(selectedSignals(readNote(picksKey,signals.join(',')).split(',')))
        setLocal({})
      },replacement,{afterCommit})
    }
    const audit=opened && cpi && cpiAudit(event,record,minutes,now,submitted?.direction??null)
    const topic=event.id==='tariff'?'oi':['hike26','dec26'].includes(event.id)?'hike':event.topic
    const report=graph ? null : reportReturnOrigin(history.state?.tidalFrom)
    const graphId=id=>'cpi:'+id
    const change=id=>go(graph?'graph':'replay',graph?graphId(id):id,{hypothesis:null,lower:false})
    function similar() {
      if (!stillHere()) return
      // Similarity keeps the exact originating visit, never a disclosure of
      // its own. A different route to the same case starts a separate chain.
      revealEntry(chain,opened?show:null,choice)
      go('replay','similar',undefined,'replay:'+event.id)
    }
    function next() {
      if (!stillHere()) return
      if (!cpi) return go('graph',topic,{hypothesis:null,lower:false})
      const target=graph?'replay':'graph', id=graph?event.id:graphId(event.id)
      const path='#'+target+'/'+encodeURIComponent(id)
      const from=visitIdentity()
      const reveal=opened?show:null
      revealEntry(chain,reveal,choice)
      const arrival=go(target,id,undefined,'case-next:'+event.id,true)
      // Search can use a soft read-only arrival. A private training
      // handoff also needs the actual recorded origin of this visit.
      const origin=history.state?.tidalFrom
      if (from && arrival?.entry && arrival.entry!==from && arrival.entry===visitIdentity() &&
          arrival.hash===location.hash && arrival.hash.split('?')[0]===path &&
          origin?.entry===from && origin.page===(graph?'graph':'replay')) revealEntry(chain,reveal,choice)
    }
    return <div className={'casePage'+(graph?' historical graph':'')} onFocus={e=>revealFocus(e.target)}>
      <section className="panel caseHeader">
        <div className="row head">
          <h2>{graph ? '历史事件传导图' : '事件回放 · '+(event.id==='tariff' && !opened ? '关税消息与美股盘后观察' : event.title)}</h2>
          <CaseSelect graph={graph} event={event} change={change}/>
          {!graph && <button className="textlink" data-return={'replay:'+event.id}
            onClick={similar}>历史相似行情 ↗</button>}
        </div>
        <div className="row">
          <span className="tag">{opened ? (cpi && show.mode==='trained'?'已提交盲测':cpi?'仅查看 · 未计入盲测':'已揭晓')
            : '当时已知'}</span>
          <b>{eventTime(event)} 北京时间</b>
          {report ? <a className="textlink contextReturn" href={report} onClick={event=>{
            if (openAtTop(event) && backTo('report')) event.preventDefault()
          }}>← 返回原日报引用</a> : <button className="textlink" onClick={()=>backToCalendarRow() || go('calendar',event.id)}>返回日历 ↗</button>}
        </div>
        <Prior event={event} now={now}/>
        {cpi && <div className="conditional">
          <div className="wrap"><b>待验证假设</b>
            <div className="seg">{Object.entries(hypotheses).map(([id,label])=><button key={id}
              aria-pressed={choice===id} disabled={opened} onClick={()=>choose(id)}>
              {label}</button>)}</div>
            <small>{choice ? '已选预判，不是公布结果。' : '未选择预判；不会根据历史结果预选。'}</small>
          </div>
          {reference && <p className="desc legacyPracticeReference">
            链接参考情景：{hypotheses[reference]}。此提示不计入本次预判，可用上方按钮手动选择。
          </p>}
          {graph && <ol className="hypPath">{pathFor(audit ? submitted?.direction??null : choice).map(({name,expect},i)=>
            <li key={name}><small>0{i+1} · {expect}</small><b>{name}</b>
              {audit && <button className={resultClass(audit.cards[i].status)}
                aria-label={'查看'+name+'证据'} onClick={()=>{
                  const card=document.getElementById('evidence-'+i)
                  card?.focus({preventScroll:true})
                  card?.scrollIntoView({block:'center'})
                }}>{audit.cards[i].status} ↓</button>}</li>)}</ol>}
        </div>}
        <div className="row interval">
          <b>观测窗口</b>
          <div className="seg">{Object.entries(windows).map(([n,label])=>
            <button key={n} aria-pressed={+n===minutes} onClick={()=>update({span:+n})}>{label}</button>)}</div>
        </div>
        {!graph && <Candles caseName={pickerTitle(event)} {...{event,record,minutes,now,revealed:opened,schedule:calendar}}/>}
        <Notes {...{event,graph,opened,submitted,draftFailed,signals,setSignals,text,setText}}/>
        <div className="wrap actions">
          {opened ? <button key="revealed" ref={disclosure} className="primary" aria-expanded="true" {...disclosureAction(conceal)}>
            隐藏后续行情</button> : <>
            <button ref={disclosure} className="primary" disabled={!released} aria-expanded="false"
              {...disclosureAction(action=>showResult('browse',action))}>{cpi
                ? graph?'仅查看 · 揭晓历史数据':'仅查看 · 揭晓实际结果与行情'
                : '揭晓实际结果与行情'}</button>
            {cpi && <button className="textlink" disabled={!released || !readiness.ready}
              {...disclosureAction(action=>showResult('trained',action))}>提交盲测并核验</button>}
          </>}
          {opened && cpi && <small>隐藏后续行情可重练；会清除本次预判方向，保留笔记与核验选项。</small>}
          {(cpi || opened) && <button className="textlink" data-return={'case-next:'+event.id} onClick={next}>
            {graph?'在历史 K 线上验证 →':cpi ? opened && show.mode==='trained'?'核对失效条件 →':'查看历史传导图 →':'查看通用情景 ↗'}</button>}
          {!cpi && opened && <small>通用情景含当前市场读数，不是本次事件的历史证据。</small>}
          {graph && <button className="textlink" onClick={()=>go('graph',choice==='lower'?'cool':'cpi',{hypothesis:null,lower:false})}>
            通用情景与反证 ↗</button>}
        </div>
        {cpi && !opened && <small className="trainingGuide" role="status">
          {readiness.ready?'可提交盲测。仅查看不会核对你的预判。':'提交前还需：'+readiness.unmet.join('、')+'。可跳过并仅查看。'}</small>}
      </section>
      {opened && !graph && <Results {...{event,record,now,minutes}}/>}
      {audit && <CpiStudy {...{event,record,now,minutes,chain}}/>}
      {audit && <Audit audit={audit} minutes={minutes} signals={submitted?.signals??[]}/>}
    </div>
  }

  const Similar=createSimilar({React,catalog,pickerTitle})
  function Replay(props) {
    if (props.focus?.startsWith('release:')) return <api.ReleaseView {...props} mode="replay"/>
    if (props.focus==='similar') return <Similar {...props}/>
    const event=catalog.find(e=>e.id===(props.focus || 'cpi26'))
    if (!event) return <section className="panel caseHeader" data-unavailable-case="">
      <h2 data-page-title tabIndex={-1}>未收录此案例</h2>
      <p>链接中的事件编号未匹配到历史案例。请重新选择事件，或返回日历查看其他日期。</p>
      <div className="row head">
        <CaseSelect change={id=>props.go('replay',id,{hypothesis:null,lower:false})}/>
        <button className="textlink" onClick={()=>backToCalendarRow() || props.go('calendar')}>返回日历 ↗</button>
      </div>
    </section>
    return <Case {...props} key={visitIdentity()+':'+event.id} event={event} graph={false}/>
  }

  function Graph(props) {
    const {focus,go}=props
    if (focus.startsWith('release:')) return <api.ReleaseView {...props} mode="graph"/>
    if (!focus.startsWith('cpi:')) return <Scenario {...props} focus={focus||'cpi'}/>
    const event=cases.find(e=>e.id===focus.slice(4))
    if (!event) return <section className="panel">未收录该 CPI 案例。
      <button className="textlink" onClick={()=>go('calendar')}>返回日历</button></section>
    return <Case {...props} key={visitIdentity()+':'+event.id} event={event} graph/>
  }
  return {Replay,Graph,GraphAudit,CpiLesson,ReplayAnalogy,useStoryCase}
}

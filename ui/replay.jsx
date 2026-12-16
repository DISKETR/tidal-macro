import {cpiIdentity,cpiLabel,releaseDescription,storyAssets,storySelection} from './eventContext.js'
import {backTo,reportReturnOrigin,saveVisit,useEntryField,useEntryState,visitIdentity} from './visit.js'
import {openAtTop} from './evidenceView.jsx'
import {revealFocus} from './focus.js'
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
const readNote = key => {
  try { return localStorage.getItem(key) || '' } catch { return '' }
}

export function createReplay(api) {
  const {React,events,replay,Scenario}=api
  const Candles=createReplayChart(api)
  const catalog=events.filter(e=>Object.hasOwn(replay,e.id)).reverse()
  const cases=catalog.filter(isCpiCase).reverse()

  function CaseSelect({graph,event,change}) {
    return <select aria-label={graph?'核验 CPI 事件':'选择历史事件'} value={event.id}
      onChange={e=>change(e.target.value)}>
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
      <small>除另注时区外均为北京时间。持平为待确认。口径与时段说明不代表已取得同窗行情。</small>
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
    return <section className="panel outcome">
      <h2>{release?.result || '公布结果未核实'}　{cpi
        ? Number.isFinite(release?.surprise) && '预期差 '+signed(release.surprise,1,' 个百分点') : event.delta}</h2>
      {!cpi && <><p>{event.actual}</p><Sources links={[[event.source+' 原文',event.url],
        ['Binance 历史档案','https://data.binance.vision/?prefix=data/spot/']]}/></>}
      <div className="results">
        {Object.entries(windows).map(([n,label])=>{
          const {from,base,to}=marketWindow(event,record,+n,now,true)
          const move=pct(base?.value,to?.value)
          return <div key={n} aria-current={minutes===+n?'true':undefined}>
            <b>{label}</b><small>事件前</small>{signed(pct(from?.value,base?.value))}
            <small>事件后</small><strong className={move>0?'pos':move<0?'neg':''}>
              {Number.isFinite(move)?signed(move):'数据不足'}</strong>
          </div>
        })}
      </div>
      <small>前后窗口等长。离事件越远，其他信息的影响可能越大。未结束或缺少端点的窗口不计算收益。</small>
    </section>
  }

  function Notes({event,graph,opened,signals,setSignals}) {
    const note='hypo'+event.id, picks='signals:'+event.id
    const [text,setText]=React.useState(()=>readNote(note))
    const [saved,setSaved]=React.useState(true)
    function save(key,value) {
      try { localStorage.setItem(key,value) } catch { setSaved(false) }
    }
    return <div className="hypothesis">
      {isCpiCase(event) && <fieldset disabled={opened}>
        <legend>先选两个核验信号 · {signals.length}/2</legend>
        {pathFor(false).slice(1).map(({name})=>{
          const chosen=signals.includes(name)
          return <label key={name}><input type="checkbox" checked={chosen} disabled={!chosen && signals.length>=2}
            onChange={()=>{
              const next=chosen ? signals.filter(k=>k!==name) : [...signals,name]
              setSignals(next)
              save(picks,next.join(','))
            }}/>{name}</label>
        })}
      </fieldset>}
      <textarea className="memo" aria-label="预判和失效条件" value={text} readOnly={opened}
        placeholder="先写下预判。哪些信号支持它？什么结果会让你放弃判断？"
        onChange={e=>{setText(e.target.value);save(note,e.target.value)}}/>
      <small>{saved?'预判按事件保存在当前浏览器。':'浏览器无法保存，请在离开前另行记录。'}
        {graph && '进入复盘时可继续填写。'}</small>
    </div>
  }

  function Case({event,graph,now,selection,update,go,calendar}) {
    // A fresh replay is blind. Only the deliberate detour to similar
    // markets captures the disclosure, separately from any notes or picks.
    const [revealed,setRevealed]=React.useState(()=>history.state?.shownCase===event.id)
    function similar() {
      saveVisit({shownCase:opened ? event.id : null})
      go('replay','similar',undefined,'replay:'+event.id)
    }
    function toggle() {
      if (history.state?.shownCase) saveVisit({shownCase:null})
      setRevealed(!opened)
    }
    const [signals,setSignals]=React.useState(()=>readNote('signals:'+event.id).split(',').filter(Boolean))
    const cpi=isCpiCase(event)
    const record=replay[event.id]
    const minutes=selection.span || (cpi ? 5 : 240)
    const lower=!!selection.lower
    const opened=revealed && Date.parse(event.iso)<=now
    const disclosure=React.useRef(null)
    // The event list can shift this button without firing another focus event.
    React.useLayoutEffect(()=>{
      if (disclosure.current===document.activeElement) revealFocus(disclosure.current)
    },[opened])
    const audit=opened && cpi && cpiAudit(event,record,minutes,now,lower)
    const topic=event.id==='tariff'?'oi':['hike26','dec26'].includes(event.id)?'hike':event.topic
    const report=graph ? null : reportReturnOrigin(history.state?.tidalFrom)
    const graphId=id=>'cpi:'+id
    const change=id=>go(graph?'graph':'replay',graph?graphId(id):id)
    const next=()=>graph ? go('replay',event.id) : go('graph',cpi?graphId(event.id):topic)
    return <div className={'casePage'+(graph?' historical graph':'')} onFocus={e=>revealFocus(e.target)}>
      <section className="panel caseHeader">
        <div className="row head">
          <h2>{graph ? '历史事件传导图' : '事件回放 · '+(event.id==='tariff' && !opened ? '关税消息与美股盘后观察' : event.title)}</h2>
          <CaseSelect graph={graph} event={event} change={change}/>
          {!graph && <button className="textlink" data-return={'replay:'+event.id}
            onClick={similar}>历史相似行情 ↗</button>}
        </div>
        <div className="row">
          <span className="tag">{opened?'已揭晓':'当时已知'}</span>
          <b>{eventTime(event)} 北京时间</b>
          {report ? <a className="textlink contextReturn" href={report} onClick={event=>{
            if (openAtTop(event) && backTo('report')) event.preventDefault()
          }}>← 返回原日报引用</a> : <button className="textlink" onClick={()=>go('calendar',event.id)}>返回日历 ↗</button>}
        </div>
        <Prior event={event} now={now}/>
        {cpi && <div className="conditional">
          <div className="wrap"><b>待验证假设</b>
            <div className="seg">{[false,true].map(flag=><button key={String(flag)}
              aria-pressed={lower===flag} onClick={()=>update({lower:flag})}>
              {flag?'低于预期':'高于预期'}</button>)}</div>
            <small>假设由你选择，未按实际结果预选。</small>
          </div>
          {graph && <ol className="hypPath">{pathFor(lower).map(({name,expect},i)=>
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
        <Notes {...{event,graph,opened,signals,setSignals}}/>
        <div className="wrap actions">
          <button ref={disclosure} className="primary" disabled={!(Date.parse(event.iso)<=now)} aria-expanded={opened}
            onClick={toggle}>{opened?'隐藏后续行情':graph?'揭晓历史数据并逐项核验':'揭晓实际结果与行情'}</button>
          {(cpi || opened) && <button className="textlink" onClick={next}>
            {graph?'在历史 K 线上验证 →':opened?'核对失效条件 →':'查看历史传导图 →'}</button>}
          {graph && <button className="textlink" onClick={()=>go('graph',lower?'cool':'cpi')}>通用情景与反证 ↗</button>}
        </div>
      </section>
      {opened && !graph && <Results {...{event,record,now,minutes}}/>}
      {audit && <Audit audit={audit} minutes={minutes} signals={signals}/>}
    </div>
  }

  const Similar=createSimilar({React,catalog,pickerTitle})
  function Replay(props) {
    if (props.focus==='similar') return <Similar {...props}/>
    const event=catalog.find(e=>e.id===props.focus) || catalog.find(e=>e.id==='cpi26')
    return <Case {...props} key={visitIdentity()+':'+event.id} event={event} graph={false}/>
  }

  function Graph(props) {
    const {focus,go}=props
    if (!focus.startsWith('cpi:')) return <Scenario {...props} focus={focus||'cpi'}/>
    const event=cases.find(e=>e.id===focus.slice(4))
    if (!event) return <section className="panel">未收录该 CPI 案例。
      <button className="textlink" onClick={()=>go('calendar')}>返回日历</button></section>
    return <Case {...props} key={visitIdentity()+':'+event.id} event={event} graph/>
  }
  return {Replay,Graph,GraphAudit,CpiLesson,useStoryCase}
}

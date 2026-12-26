import {fmt,last,tickers} from '../lib/research.ts'
import {ranges,dailyQuote} from './state.js'
import {stocks} from './market.js'
import {createObservationView} from './observationView.jsx'
import {signedReadingDirection} from './signedInk.js'
import {focusTrigger} from './visit.js'
import {homeReading} from './homeReading.js'
import {available,boardStatus,boardStore,canMove,cardIds,cardName,defaultCards,defaults,editBoard} from './dashboard.js'

const symbols={eth:'♦',nasdaq:'N',spx:'S',gold:'Au',usd:'$',us10y:'10',us2y:'2',vix:'V',real:'R'}
const temporary='浏览器未能保存偏好。当前页面内切换仍有效，刷新后可能丢失。'

// Native Tab navigation can stop behind the fixed header or sticky actions.
// Keep the same clearance as the controls' CSS scroll margins.
function revealControl(el) {
  const rect=el.getBoundingClientRect()
  if (rect.top<86 || rect.bottom>window.innerHeight-120) el.scrollIntoView({block:'center'})
}

export function createDashboard({React,Sparkline,BitcoinIcon}) {
  const store=boardStore()
  const {Times}=createObservationView(React)

  function Editor({initial,m,onSave,onCancel}) {
    const [draft,setDraft]=React.useState(initial)
    const [message,announce]=React.useState('')
    const panel=React.useRef(null)
    const focus=React.useRef('')
    const {cards,pinned,days}=draft
    const others=cardIds.filter(id=>!cards.includes(id))
    React.useLayoutEffect(()=>{
      if (!focus.current) return
      const control=panel.current.querySelector(focus.current)
      if (control) {
        control.focus()
        revealControl(control)
      }
      focus.current=''
    },[draft])

    function edit(id,action) {
      const next=editBoard(draft,id,action)
      if (next===draft) return
      if (action==='hide') {
        const neighbor=next.cards[Math.min(cards.indexOf(id),next.cards.length-1)]
        focus.current=neighbor ? '[data-id="'+neighbor+'"] [data-control="hide"]' : '[data-add="'+id+'"]'
        announce('已隐藏'+cardName(id))
      } else {
        const additions=others.filter(key=>key!==id)
        const neighbor=additions[Math.min(others.indexOf(id),additions.length-1)]
        const which=action==='add' ? 'pin' : action
        focus.current=action==='add' && neighbor ? '[data-add="'+neighbor+'"]'
          : '[data-id="'+id+'"] [data-control="'+which+'"]'
        announce(cardName(id)+'，第 '+(next.cards.indexOf(id)+1)+' 项，共 '+next.cards.length+' 项')
      }
      setDraft(next)
    }

    return <div className="boardEditor panel" id="boardEditor" ref={panel} onFocus={e=>{
      if (e.target.matches(':focus-visible') && !e.target.closest('.boardActions')) revealControl(e.target)
    }}>
      <div className="boardOptions">
        <h3>添加指标</h3>
        <p>新指标加在末尾。置顶项排在前面，两组分别排序。缺测时保留位置。</p>
        <div className="boardChoices">
          {others.map(id=>{
            const label=cardName(id)+(available(m[id]) ? '' : ' · 暂缺')
            return <button key={id} data-add={id} aria-label={'添加'+label}
              onClick={()=>edit(id,'add')}>＋ {label}</button>
          })}
          {!others.length && <span>已添加全部指标</span>}
        </div>
        <label>快捷联动区间
          <select value={days} onChange={e=>setDraft({...draft,days:Number(e.target.value)})}>
            {[...ranges].map(([day,text])=><option key={day} value={day}>{text}</option>)}
          </select>
        </label>
        <p>快捷联动比较看板前 6 项，按实际数量显示。只有打开快捷联动时才切换图表组合和区间。</p>
      </div>
      <div className="boardOrder">
        <div className="row"><h3>已选 {cards.length} 项</h3>
          <button disabled={!cards.length} onClick={()=>{
            focus.current='[data-add]'
            setDraft({...draft,cards:[],pinned:[]})
            announce('已全部隐藏，保存后生效')
          }}>全部隐藏</button></div>
        {!cards.length && <p>还没有选中指标。可添加指标或恢复默认看板。</p>}
        <ol aria-label="看板顺序">
          {cards.map((id,index)=>{
            const name=cardName(id), top=pinned.includes(id)
            return <li key={id} data-id={id}>
              <span>{index+1}. {name}{!available(m[id]) && <small>暂缺</small>}</span>
              <button data-control="pin" aria-label={'置顶'+name} aria-pressed={top}
                onClick={()=>edit(id,'pin')}>{top && '✓'}置顶</button>
              {['up','down'].map((action,i)=>{
                const text=i ? '下移' : '上移'
                return <button key={action} data-control={action} aria-label={text+name}
                  aria-disabled={!canMove(draft,id,i ? 1 : -1)} onClick={()=>edit(id,action)}>{text}</button>
              })}
              <button data-control="hide" aria-label={'隐藏'+name} onClick={()=>edit(id,'hide')}>隐藏</button>
            </li>
          })}
        </ol>
      </div>
      <div className="boardActions">
        <span role="status">{message}</span>
        <button onClick={()=>{setDraft(defaults());announce('已恢复默认顺序和区间，保存后生效')}}>恢复默认</button>
        <button onClick={onCancel}>取消</button>
        <button className="boardSave" onClick={()=>onSave(draft)}>保存看板</button>
      </div>
    </div>
  }

  function Tile({id,s,pinned,go,status,now}) {
    const index=defaultCards.indexOf(id)
    const coin=id==='btc' || id==='eth'
    const name=coin ? tickers[id]+'/USD' : cardName(id)
    const label=<span className="tileName">
      <i aria-hidden="true" className={'coin c'+index}>{id==='btc' ? <BitcoinIcon size={15}/> : symbols[id] || '股'}</i>
      {name}{coin && <small>日线</small>}{pinned && <small>置顶</small>}
    </span>
    if (!available(s)) return <div className="tile" data-asset={id}>{label}
      <strong>—</strong><span className="move" aria-hidden="true"/>
      <small className="delayed">快照暂缺 · 保留位置</small>
      {s && <><small>{status.period} · {status.label}</small><Times record={status}/></>}
    </div>
    if (status.unverified) return <div className="tile" data-asset={id}>{label}
      <strong>—</strong><span className="move" aria-hidden="true"/>
      <small>{status.period}</small><small className="delayed">{status.label}</small>
      <Times record={status}/>
    </div>
    const quote=coin && dailyQuote(s)
    const sparkDirection=last(s)>last(s,1) ? 'up' : last(s)<last(s,1) ? 'down' : undefined
    const readingDirection=signedReadingDirection(status.delta)
    const neutral='#b1c2d3'
    const color=sparkDirection ? 'var(--market-'+sparkDirection+')' : neutral
    const unit=s.unit==='%' ? '%' : Object.hasOwn(stocks,id) ? ' USD' : ''
    const prior=status.from
    const withheld=id==='vix' && !homeReading(id,s,now).record
    const delta=status.usable && !withheld
    const title=[s.source, s.asOf, s.delay].filter(Boolean).join(' · ')
    const returnKey='board-tile:'+id
    return <div className="tile">
      <button className="tileOpen" data-asset={id} data-return={returnKey}
        onClick={()=>go('asset',id,undefined,returnKey,true)} title={title}>
        {label}
        <strong>{withheld ? '收盘待核实' : fmt(last(s))+unit}</strong>
        {delta && <span className="move">
            <span className="num" data-market-direction={readingDirection} style={readingDirection?undefined:{color:neutral}}>{status.delta}</span>
            <Sparkline color={color} values={status.points.slice(-32).map(p=>p[1])}/>
        </span>}
        <small className="observed">{status.period}{coin && ' UTC'}</small>
        <small className={status.usable ? '' : 'delayed'}>{status.label}{coin && ' · '+quote.status}</small>
      </button>
      <details className="quoteMeta">
        <summary aria-label={name+' 来源与比较基准'}>
          {coin ? <span>{quote.time}</span> : '来源与比较基准'}
        </summary>
        <small>{s.source || '来源待核实'} · {coin?'日线快照':s.frequency}</small>
        <Times record={status}/>
        <small>{!delta ? '暂无可比较的涨跌数据 · '+(status.reason || status.label)
          : '相邻观测 '+prior+' → '+status.date}</small>
        {!delta && prior && <small>上次观测 {prior}</small>}
        {s.delay && <small>{s.delay}</small>}
      </details>
    </div>
  }

  return function Dashboard({m,go,now}) {
    const [prefs,setPrefs]=React.useState(store.read)
    const [editing,setEditing]=React.useState(false)
    const [saved,setSaved]=React.useState(false)
    const toggle=React.useRef(null)
    const {cards,pinned,days}=prefs.layout
    const first=cards.slice(0,6)
    const records=React.useMemo(()=>Object.fromEntries(cards.map(id=>[id,boardStatus(id,m[id],now)])),[cards,m,now])
    const missing=first.filter(id=>records[id].points.length<2 || records[id].unverified)
    const standard=cards.join()===defaultCards.join()
    function close(next) {
      if (next) {
        setPrefs(store.save(next))
        setSaved(true)
      }
      setEditing(false)
      const target=toggle.current
      if (!target) return
      target.focus()
      target.scrollIntoView({block:'nearest'})
      // Keep the normal return position unless the fixed header still covers it.
      if (document.activeElement===target) focusTrigger(target)
    }
    return <section className="dashboard" aria-labelledby="boardTitle"
      onKeyDown={e=>{if (editing && e.key==='Escape') close()}}>
      <div className="boardHeading">
        <h2 id="boardTitle" aria-label={'全球行情 · 我的看板 · '+cards.length+' 项'}>我的看板 <span>{cards.length} 项</span></h2>
        <button className="boardToggle" ref={toggle} aria-expanded={editing}
          aria-controls={editing ? 'boardEditor' : undefined}
          onClick={()=>{if (editing) close(); else {setSaved(false);setEditing(true)}}}>
          {editing ? '取消编辑' : '自定义看板'}
        </button>
      </div>
      <div role="status" className={'boardFeedback'+(prefs.temporary || prefs.invalid ? ' warning' : '')}>
        {prefs.temporary ? temporary : prefs.invalid ? '偏好格式无法读取，已使用默认值。保存看板会替换旧设置。'
          : saved ? '已保存到当前浏览器' : editing ? '仅在当前浏览器保存指标和区间。' : ''}
      </div>
      {editing ? <Editor initial={prefs.layout} m={m} onCancel={()=>close()} onSave={close}/> :
        !cards.length ? <p className="boardEmpty">看板已隐藏全部指标。选择“自定义看板”可添加指标或恢复默认。</p> : <>
          <div className="boardHint">
            <span>自选日线 · 涨跌较前次观测 · 各市场时段不同</span>
            {first.length>1 && (missing.length
              ? <span>快捷联动待补齐 · {missing.map(cardName).join('、')}</span>
              : <button className="textlink" data-return="board-shortcut"
                onClick={()=>go('cross','',{days,assets:first,hidden:[],through:null,window:20,lag:0},'board-shortcut')}>
                前 {first.length} 项 · {ranges.get(days)}历史联动 ↗</button>)}
          </div>
          <div className={'marketCards'+(standard ? '' : ' customGrid')}>
            {cards.map(id=><Tile key={id} id={id} s={m[id]} pinned={pinned.includes(id)} go={go} status={records[id]} now={now}/>)}
          </div>
        </>}
    </section>
  }
}

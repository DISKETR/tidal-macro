import {STOCK_CODES,stockDirectoryRecord,filterStockDirectory} from '../stockDirectory.js'
import {boardIcons} from './boardIcons.jsx'
import {boardSteps} from './boardModel.js'
import {marketPhase} from './marketClock.js'

const labels={closed:'非交易时段',overnight:'夜盘',pre:'盘前',regular:'盘中',post:'盘后',unknown:'时段待核实'}

export function createDeskNavigation(React,store){
  const {Badge,Icon,Star}=boardIcons(React)
  function Phase(){
    const [phase,setPhase]=React.useState(()=>marketPhase(Date.now()))
    React.useEffect(()=>{
      let timer
      const tick=()=>setPhase(marketPhase(Date.now()))
      function resume(){
        clearInterval(timer)
        if(document.hidden)return
        tick()
        timer=setInterval(tick,1000)
      }
      resume()
      document.addEventListener('visibilitychange',resume)
      window.addEventListener('pageshow',resume)
      return ()=>{
        clearInterval(timer)
        document.removeEventListener('visibilitychange',resume)
        window.removeEventListener('pageshow',resume)
      }
    },[])
    return <span data-market-phase={phase} role="status" title="美股当前交易时段（美东时间）">
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none"
        stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        {phase==='closed'?<path d="M3 7h11v4a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5Zm11 1h1.5a2.5 2.5 0 0 1 0 5h-2M6 2v2m4-2v2M2 18h14"/>:
          <><circle cx="10" cy="10" r="7.8"/><path d="M10 5.4V10l3 2"/></>}
      </svg>{labels[phase]}
    </span>
  }
  return function DeskNavigation({row,heading,onBack,order=STOCK_CODES,onSymbol}){
    const {symbol}=row
    const us=symbol!=='000660.KS'&&STOCK_CODES.includes(symbol)
    const dialog=React.useRef(null),input=React.useRef(null)
    const favorites=store.useFavorites()
    const from=history.state?.tidalFrom
    const scope=from?.page==='stocks'&&store.get(from.entry)
    const limited=scope?.order===order&&scope.settings.filter==='favorites'
    const step=boardSteps(order,symbol,limited?favorites.items:null)
    const [query,changeQuery]=React.useState('')
    const matches=filterStockDirectory(query)
    function select(value){
      if(!stockDirectoryRecord(value))return
      dialog.current?.close()
      if(value!==symbol)onSymbol(value)
    }
    return <header className="desk-nav stock-heading">
      <button type="button" onClick={onBack} aria-label="返回股市目录" title="返回股市目录"><Icon name="back" size={24}/></button>
      <div className="desk-id">
        <h1 id="stock-directory-detail-title" tabIndex={-1} ref={heading} data-page-title="" aria-label={symbol+' · '+(row.name||'身份待核实')}>
          <button type="button" aria-label="选择股票" aria-haspopup="dialog" onClick={()=>{dialog.current.showModal();input.current.focus()}}>
            {symbol}
          </button>
          {us&&<span className="stock-kind">{row.type?.startsWith('ETF')?'ETF':'美股'}</span>}
          <svg width="12" height="8" viewBox="0 0 12 8" fill="currentColor" aria-hidden="true"><path d="M.7 1h10.6L6 7z"/></svg>
        </h1>
        <small>{us&&<Phase/>}<span className="stock-issuer" title={row.name}>{row.name?.split('（')[0]||'资料待核'}</span></small>
      </div>
      {step&&<div className="desk-step">
        <button type="button" aria-label="上一只" title={step.previous||'已是第一只'} disabled={!step.previous}
          onClick={()=>select(step.previous)}><Icon name="left"/></button>
        <small>{step.position} / {step.count}</small>
        <button type="button" aria-label="下一只" title={step.next||'已是最后一只'} disabled={!step.next}
          onClick={()=>select(step.next)}><Icon name="right"/></button>
      </div>}
      <Star store={favorites} symbol={symbol}/>
      <dialog className="desk-choose" aria-label="选择股票" ref={dialog} onClose={()=>changeQuery('')}
        onClick={e=>{if(e.target===dialog.current)dialog.current.close()}}>
        <div><div className="desk-find"><Icon name="search"/>
          <input type="search" ref={input} value={query} aria-label="搜索股票" placeholder="代码、名称或市场" maxLength={80}
            onKeyDown={e=>{
              if(e.key==='Enter'&&!e.nativeEvent?.isComposing&&matches.length===1){
                e.preventDefault()
                select(matches[0].symbol)
              }
            }}
            onChange={e=>changeQuery(e.target.value)}/>
          <button type="button" aria-label="关闭选择" onClick={()=>dialog.current.close()}><Icon name="close"/></button>
        </div>
        <div className="desk-choices">
          {matches.map(r=><button key={r.symbol} type="button" aria-current={r.symbol===symbol?'true':undefined}
            onClick={()=>select(r.symbol)}><Badge symbol={r.symbol}/><b>{r.symbol}</b><span>{r.market} · {r.name}</span>
            {favorites.items.includes(r.symbol)&&<Icon name="star" solid size={14}/>}</button>)}
          {!matches.length&&<p>未找到匹配的标的</p>}
        </div></div>
      </dialog>
    </header>
  }
}

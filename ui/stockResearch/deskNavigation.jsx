import {STOCK_CODES,stockDirectoryRecord,filterStockDirectory} from '../stockDirectory.js'
import {boardIcons} from './boardIcons.jsx'

export function createDeskNavigation(React,store){
  const {Badge,Icon,Star}=boardIcons(React)
  return function DeskNavigation({row,heading,onBack,order=STOCK_CODES,onSymbol}){
    const eligible=order.filter(code=>code!=='000660.KS')
    const {symbol}=row,at=eligible.indexOf(symbol)
    const dialog=React.useRef(null),input=React.useRef(null)
    const favorites=store.useFavorites()
    const [query,changeQuery]=React.useState('')
    const matches=filterStockDirectory(query)
    function select(value){
      if(!stockDirectoryRecord(value))return
      dialog.current?.close()
      if(value!==symbol)onSymbol(value)
    }
    return <header className="desk-nav">
      <button type="button" onClick={onBack} aria-label="返回股市目录" title="返回股市目录"><Icon name="back" size={20}/></button>
      <Badge symbol={symbol}/>
      <div className="desk-id">
        <h1 id="stock-directory-detail-title" tabIndex={-1} ref={heading} data-page-title="" aria-label={symbol+' · '+(row.name||'身份待核实')}>
          <button type="button" aria-label="选择股票" aria-haspopup="dialog" onClick={()=>{dialog.current.showModal();input.current.focus()}}>
            {symbol}<Icon name="down" size={16}/>
          </button>
        </h1>
        <small title={row.name}>{row.name?.split('（')[0]||'资料待核'} · {row.market?.replace('美国 · ','')||'—'}</small>
      </div>
      <Star store={favorites} symbol={symbol}/>
      {at>=0&&eligible.length>1&&<div className="desk-step">
        <button type="button" aria-label="上一只" title={eligible[at-1]||'已是第一只'} disabled={at===0}
          onClick={()=>select(eligible[at-1])}><Icon name="left"/></button>
        <small>{at+1} / {eligible.length}</small>
        <button type="button" aria-label="下一只" title={eligible[at+1]||'已是最后一只'} disabled={at>=eligible.length-1}
          onClick={()=>select(eligible[at+1])}><Icon name="right"/></button>
      </div>}
      <dialog className="desk-choose" aria-label="选择股票" ref={dialog} onClose={()=>changeQuery('')}
        onClick={e=>{if(e.target===dialog.current)dialog.current.close()}}>
        <div><div className="desk-find"><Icon name="search"/>
          <input type="search" ref={input} value={query} aria-label="搜索股票" placeholder="代码、名称或市场" maxLength={80}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent?.isComposing&&matches.length===1)select(matches[0].symbol)}}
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

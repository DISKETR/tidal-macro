import {researchId,stockAnchor} from './nvdaRoute.js'
import {createMarketBoard} from './stockResearch/marketBoard.jsx'
import {createBoardState,onPublicSite,initialBoard} from './stockResearch/boardModel.js'
import {boardIcons} from './stockResearch/boardIcons.jsx'
import {createDeskNavigation} from './stockResearch/deskNavigation.jsx'
import {useStockArchive,createMarketPanels} from './stockResearch/marketPanels.jsx'
import {createIexDisplay} from './stockResearch/publicIex.jsx'
import {listedUS} from './stockResearch/publicIexModel.js'
import {STOCK_DIRECTORY,filterStockDirectory,stockDirectoryAnchor,stockDirectoryRecord,stockIssuerMarketLinks} from './stockDirectory.js'
import {backTo,saveVisit,useCollectionReturn,visitIdentity} from './visit.js'
import {createDirectorySearchMemory} from './directory/visitSearch.js'
import {createPublicStockDisplay,hasPublicStockDisplay} from './publicStockDisplay.jsx'
import {createPublicStockWorkbench} from './publicStockWorkbench.jsx'
import {createPublicStockDirectoryQuotes,keepPublicStockDirectory} from './publicStockDirectoryQuotes.jsx'
import {sectorBasket,sectorGroupForSymbol} from './sectors.js'
import {startTracking,stockSeed} from './trackingSource.js'

export function createStockViews(React,stockFilter) {
  const directorySearch=createDirectorySearchMemory()
  const boardState=createBoardState(React)
  // A chart can include several validated pages or a whole quarter. Keep
  // only recent departures in memory, never in the URL or serialized history.
  const chartReturns=new Map()
  const {Star}=boardIcons(React)
  const MarketBoard=createMarketBoard(React,boardState,stockFilter)
  const DeskNavigation=createDeskNavigation(React,boardState)
  function Official({row}) {
    return row.url?<a className="textlink stock-dir-source" href={row.url} target="_blank" rel="noopener noreferrer"
      referrerPolicy="no-referrer" aria-label={'查看 '+row.symbol+' 官方资料（新标签页）'}>官方资料 <span aria-hidden="true">↗</span></a>
      :<small className="stock-dir-source">官方资料待核实</small>
  }

  const {Price,Session}=createMarketPanels(React)
  const IexDisplay=createIexDisplay(React,Session)
  const RemoteDisplay=createPublicStockDisplay(React)
  function Display(props){
    const archive=useStockArchive(React)
    if(!hasPublicStockDisplay()&&listedUS(props.symbol))return <IexDisplay {...props}/>
    if(!hasPublicStockDisplay()&&archive?.find(props.symbol))return <Session symbol={props.symbol}/>
    return <RemoteDisplay {...props}/>
  }
  function Issuer({row}) {
    const links=stockIssuerMarketLinks(row.symbol)
    return <><Official row={row}/>{links.length>0&&<div className="stock-dir-issuer-links">
      <p>发行人页面是韩国 000660 普通股的韩元资料，不适用于美国挂牌的 SKHY。</p>
      {links.map(link=><a key={link.url} className="textlink stock-dir-source" href={link.url} target="_blank"
        rel="noopener noreferrer" referrerPolicy="no-referrer">{link.label} ↗</a>)}
    </div>}</>
  }
  const Workbench=createPublicStockWorkbench(React,Display,Issuer,DeskNavigation)
  const DirectoryQuotes=createPublicStockDirectoryQuotes(React)

  function StockDirectory(props){
    const entry=visitIdentity(),available=!hasPublicStockDisplay()&&!keepPublicStockDirectory('stocks')
    const [iex,select]=React.useState(()=>boardState.get(entry)?.source??onPublicSite())
    const change=source=>{
      const current=boardState.get(entry)
      const settings=current?.settings||initialBoard
      if(!source&&entry)directorySearch.set(entry,settings.query)
      boardState.save(entry,source&&entry?{...settings,query:directorySearch.get(entry)}:settings,current?.order,source)
      saveVisit({tidalSpot:null})
      select(source)
    }
    if(available&&iex)return <MarketBoard {...props} active={props.active!==false} onArchive={()=>change(false)}/>
    return <ArchiveDirectory {...props} showBoard={available?()=>change(true):null}/>
  }
  function ArchiveDirectory({go,active=true,showBoard}){
    const favorites=boardState.useFavorites()
    const stars=!!showBoard&&onPublicSite()
    const archive=useStockArchive(React)
    const entry=visitIdentity()
    const [local,setLocal]=React.useState({query:'',sort:'original'})
    const query=entry?directorySearch.get(entry):local.query
    const sort=entry?directorySearch.getSort(entry):local.sort
    function setQuery(value){
      if(visitIdentity()!==entry)return
      const next=value.slice(0,80)
      if(entry){
        directorySearch.set(entry,next)
        // Retire stale focus metadata; never write search text to history.
        saveVisit({tidalSpot:null})
      }
      setLocal({...local,query:next})
    }
    function setSort(next){
      if(visitIdentity()!==entry||(next!=='original'&&next!=='code'))return
      if(entry)directorySearch.setSort(entry,next)
      setLocal({...local,sort:next})
    }
    const [admitted,setAdmitted]=React.useState(false)
    const history=!!archive&&!hasPublicStockDisplay()&&!keepPublicStockDirectory('stocks')
    const rows=filterStockDirectory(query)
    if(sort==='code')rows.sort((a,b)=>a.symbol<b.symbol?-1:a.symbol>b.symbol?1:0)
    const catalogueKeys=STOCK_DIRECTORY.map(row=>stockDirectoryAnchor(row.symbol))
    const landing=useCollectionReturn(React,active?'stocks':null,
      admitted?catalogueKeys:rows.map(row=>stockDirectoryAnchor(row.symbol)),catalogueKeys,false)
    React.useImperativeHandle(stockFilter,()=>active&&!admitted?setQuery:null)
    function resetSearch(){
      setQuery('')
      document.getElementById('global-search')?.focus({preventScroll:true})
    }
    return <section className={'panel stock-directory stock-directory-list-page'+(history?' sip-list':'')} aria-labelledby="stock-directory-title" ref={landing.ref}>
      <header className="stock-dir-head">
        {showBoard&&<div className="mb-sources board-archive" role="group" aria-label="列表行情来源">
          <button type="button" aria-pressed="false" onClick={showBoard}>IEX 行情</button>
          <button type="button" aria-pressed="true">SIP 快照</button>
        </div>}
        {!showBoard&&<small>市场目录 · 固定 {STOCK_DIRECTORY.length} 个标的</small>}
        <h2 id="stock-directory-title" data-page-title="" {...landing.heading}>股市</h2>
        {history?<p className="sip-caption"><strong>{archive.complete?'历史快照':'延迟快照'}</strong><span>Alpaca · {archive.date} 美东 · 美元</span>
          <span>延迟 SIP · 非实时 · {archive.priced} 个标的有价格</span>
          <span className="sip-source-meta">{archive.synced?'Mac 同步':'存档'} · {archive.retrieved} 北京时间</span></p>:
          <p>{!keepPublicStockDirectory('stocks')&&!hasPublicStockDisplay()&&<strong>暂无站内行情。 </strong>}点任一行查看详情及官方资料。</p>}
        {landing.message&&<p id={landing.messageId} role="status">{landing.message}</p>}
      </header>
      {keepPublicStockDirectory('stocks')&&<DirectoryQuotes active={active} go={go} setAdmitted={setAdmitted}/>}
      {!admitted&&<>
      <div className="stock-dir-tools">
        {query&&<button type="button" className="stock-query" aria-label={'清除筛选 '+query} onClick={resetSearch}>
          <span>{query}</span><span aria-hidden="true">×</span></button>}
        <div className="stock-dir-order"><label htmlFor="stock-directory-order">排序</label>
          <select id="stock-directory-order" value={sort} autoComplete="off" aria-controls="fixed-stock-directory" onChange={e=>setSort(e.target.value)}>
            <option value="original">原始顺序</option><option value="code">按代码</option>
          </select></div>
        <p id="stock-directory-filter-status" role="status" aria-live="polite">{rows.length?'显示 '+rows.length+' / '+STOCK_DIRECTORY.length+' 个标的':'未找到匹配的标的。请换用代码或中文名称。'}</p>
      </div>
      {history&&<div className="sip-columns" aria-hidden="true"><span>代码 / 名称</span><span>市场 / 类型</span><span>价格 (USD)</span></div>}
      <ul className={'stock-dir-list'+(stars?' desk-archive-list':'')} id="fixed-stock-directory" role="list" aria-label="固定标的" hidden={!rows.length}>
        {rows.map(row=><li key={row.symbol} data-stock-code={row.symbol}>
          {stars&&<Star store={favorites} symbol={row.symbol}/>}
          <button type="button" className="textlink stock-dir-open" data-return={stockDirectoryAnchor(row.symbol)}
            aria-label={'查看 '+row.symbol+' 站内资料'} onClick={()=>go('market-stock',row.symbol,undefined,stockDirectoryAnchor(row.symbol))}>
            <span className="stock-dir-identity"><b>{row.symbol}</b><span>{row.name||'身份待核实'}</span></span>
            <span className="stock-dir-meta"><span>{row.market||'市场待核实'}</span><span>{row.type||'类型待核实'}</span></span>
            {history&&<Price symbol={row.symbol}/>}
            <span className="stock-dir-row-next" aria-hidden="true">›</span>
          </button>
        </li>)}
      </ul>
      </>}
    </section>
  }

  function StockDetails({focus,go,macroNotice}){
    const row=stockDirectoryRecord(focus)
    const from=history.state?.tidalFrom
    const source=from?.page==='stocks'?boardState.get(from.entry):null
    const order=source?.source&&source.order?.includes(focus)?source.order:undefined
    // The route shell remounts by symbol. Share display choices only within
    // this detail visit, never the old symbol's quote, crosshair or viewport.
    const entry=visitIdentity(),view=boardState.view(entry)
    const [period,setPeriod]=React.useState(()=>view?.period??'intraday')
    const [session,setSession]=React.useState(()=>view?.session??(onPublicSite()&&listedUS(focus)?'auto':'regular'))
    const [range,setRange]=React.useState(()=>view?.range??'1D')
    const [kind,setKind]=React.useState(()=>view?.kind??'candles')
    const [interactive,selectSource]=React.useState(()=>view?.interactive??source?.source??onPublicSite())
    const [indicators,setIndicators]=React.useState(()=>view?.indicators??{kind:'MA',5:true,10:true,20:true})
    React.useLayoutEffect(()=>{
      boardState.rememberView(entry,{period,range,session,kind,indicators,interactive})
      if(source?.source&&row)source.returnKey=stockDirectoryAnchor(row.symbol)
    },[entry,period,range,session,kind,indicators,source,row,interactive])
    const group=sectorGroupForSymbol(focus)
    const returnKey='stock-sector:'+focus
    const trigger=history.state?.tidalSpot?.key
    const returning=trigger===stockAnchor || trigger==='tracking:stock' || group && trigger===returnKey
    const saved=returning&&chartReturns.get(entry)
    const chart=React.useRef(null)
    const preferences={period,setPeriod,range,setRange,session,setSession,kind,setKind,indicators,setIndicators,interactive,selectSource,
      chart,resume:saved?.symbol===focus?saved:null}
    function rememberChart(){
      if(entry&&chart.current){
        chartReturns.delete(entry)
        chartReturns.set(entry,chart.current)
        if(chartReturns.size>3)chartReturns.delete(chartReturns.keys().next().value)
      }
    }
    function openResearch(){
      rememberChart()
      go('asset',researchId,undefined,stockAnchor,true)
    }
    function track(){
      rememberChart()
      startTracking(go,stockSeed(focus))
    }
    function compare(){
      rememberChart()
      go('cross','sectors',{basis:'snapshot',group,subject:focus,days:30},returnKey)
    }
    function changeSymbol(symbol){
      chartReturns.delete(entry)
      if(source?.source&&source.full&&(!order?.includes(symbol)||
        source.settings.filter==='favorites'&&!boardState.favorites().includes(symbol))){
        // A choice outside the original scope explicitly opens the full list.
        // Subsequent selections must not re-enter a discarded favorites order.
        boardState.save(from.entry,{...source.settings,filter:'all',query:''},source.full,true,source.full)
      }
      go('market-stock',symbol,undefined,'change-public-symbol')
    }
    const heading=React.useRef(null)
    React.useLayoutEffect(()=>{
      if(!returning&&document.activeElement===document.body)heading.current?.focus({preventScroll:true})
    },[focus])
    if(row)return <Workbench key={row.symbol} row={row} heading={heading} macroNotice={macroNotice}
      desk={!hasPublicStockDisplay()} order={order} onSymbol={changeSymbol}
      onResearch={focus==='NVDA'?openResearch:null}
      preferences={preferences} onTrack={track} onBack={()=>backTo('stocks')||go('stocks')}
      sector={group?{compare,returnKey,basket:sectorBasket(group,focus)}:null}/>
    return <section className="panel stock-directory stock-dir-detail"  aria-labelledby="stock-directory-detail-title">
      <button type="button" className="textlink stock-dir-back" onClick={()=>backTo('stocks')||go('stocks')}>← 返回股市目录</button>
      <header className="stock-dir-head">
        <small>公开资料 · 非行情</small>
        <h2 id="stock-directory-detail-title" ref={heading} data-page-title="" tabIndex={-1}>
          目录未收录该代码
        </h2>
      </header>
      <p>仅提供固定市场目录内的标的资料。请返回目录选择代码。</p>
    </section>
  }
  function PublicStockPages({page,focus,go,macroNotice}){
    const onList=page==='stocks'
    return <>
      <div className="public-stock-directory-persistent" hidden={!onList}>
        <StockDirectory go={go} active={onList}/>
      </div>
      {!onList&&<StockDetails focus={focus} go={go} macroNotice={macroNotice}/>}
    </>
  }
  return {StockDirectory,StockDetails,PublicStockPages,keepPublicStockDirectory}
}

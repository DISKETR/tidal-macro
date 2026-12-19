import initial from '../../content/stock-iex-start.json'
import {STOCK_DIRECTORY,stockDirectoryAnchor} from '../stockDirectory.js'
import {useCollectionReturn,visitIdentity,saveVisit} from '../visit.js'
import {marketStamp} from '../watchMarketDetailModel.js'
import {money,sessionName} from '../watchlist.js'
import {initialBoard,boardRows,tone,signed,changeSort,onPublicSite,rangePosition} from './boardModel.js'
import {useDirectoryFeed} from './directoryFeed.js'
import {boardIcons} from './boardIcons.jsx'

const filters=[['all','全部'],['favorites','我的关注'],['us','美股'],['etf','ETF']]
const labels={initial:'内置快照',synced:'分钟同步',offline:'同步失败 · 保留快照',older:'已拦截旧数据'}
const columns=[['code','名称'],['price','价格'],['percent','涨跌幅'],['volume','成交量'],['range','日内区间'],['chart','分时走势']]
const allKeys=STOCK_DIRECTORY.map(row=>stockDirectoryAnchor(row.symbol))
const time=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const compact=new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1})
const vol=n=>Number.isFinite(n)?compact.format(n):'—'
const shortName=row=>row.name?.split('（')[0]||row.market||'资料待核'
export function createMarketBoard(React,store){
  const {Icon,Badge,Star}=boardIcons(React)
  function Spark({history}){
    const points=history?.points
    if(!points||points.length<2)return <>—</>
    const values=points.map(x=>x[1]),low=Math.min(...values),high=Math.max(...values)
    const range=high-low,first=Date.parse(points[0][0]),span=Date.parse(points.at(-1)[0])-first
    if(!span)return <>—</>
    const path=points.map(([stamp,v],i)=>(i?'L':'M')+((Date.parse(stamp)-first)/span*102+1).toFixed(1)+' '+
      (range?30-27*(v-low)/range:17).toFixed(1)).join('')
    return <svg className={'mb-spark '+tone(values.at(-1)-values[0])} viewBox="0 0 104 34" aria-hidden="true">
      <path d={path+' L103 34 L1 34 Z'} fill="currentColor" fillOpacity=".065"/>
      <path d={path} strokeWidth="1.5" strokeLinejoin="round" fill="none" stroke="currentColor"/>
    </svg>
  }
  function Sort({field,label,settings,update}){
    const active=settings.sort===field
    const dir=active?(settings.direction===1?'升序':'降序'):''
    return <button type="button" data-sort={field} data-direction={active?settings.direction:undefined}
      aria-label={label+'排序'+(dir?'，当前'+dir:'')} title={label+'排序 · 再次点击切换，第三次还原'} onClick={()=>update(changeSort(settings,field))}>
      {label}<svg viewBox="0 0 8 14" width="8" height="14" aria-hidden="true"><path d="M4 1 8 6H0Z"/><path d="M0 8h8l-4 5Z"/></svg></button>
  }
  function Ticker({row,open,favorites,latestDay}){
    const {symbol,values:v,feed}=row
    const q=feed?.quote,change=tone(v.percent),stamp=q?marketStamp(v.observed):null
    const range=Number.isFinite(v.low)&&Number.isFinite(v.high)&&v.low<=v.high
    const position=rangePosition(v,q?.session)
    const old=v.day&&v.day!==latestDay
    const session=q?.isCached||q?.isStale?'缓存':q?.session==='regular'?'盘中':sessionName(q?.session)
    const typed=row.type?.startsWith('ETF')?'ETF':null
    const caption=symbol==='000660.KS'?'韩国 KRX · 普通股':symbol==='SKHY'?'美国 Nasdaq · ADS':shortName(row)
    return <li data-stock-code={symbol} className="mb-item">
      <Star symbol={symbol} store={favorites}/>
      <button type="button" className="stock-dir-open mb-cells" data-return={stockDirectoryAnchor(symbol)}
        aria-label={'查看 '+symbol+' 站内资料'} onClick={open} title={(row.name||symbol)+' · '+(row.market||'')+' · '+(row.type||'')}>
        <span className="mb-id"><Badge symbol={symbol}/><span><b>{symbol}{typed&&<i>{typed}</i>}</b><small>{caption}</small></span></span>
        <span className="mb-last" title={stamp||'未覆盖'}><b>{money(v.price)}</b>
          {old&&<small className="mb-earlier">较早成交<br/>{v.day}</small>}
          <small>{v.observed?session+' '+time.format(Date.parse(v.observed)):symbol==='000660.KS'?'仅资料':'待核验'}</small></span>
        <span className={'mb-move '+change}><b>{signed(v.percent,'%')}</b><small>{signed(v.change)}</small></span>
        <span className="mb-vol" title={v.volume==null?'暂无数据':v.volume.toLocaleString('zh-CN')+' 股'}>{vol(v.volume)}</span>
        <span className="mb-range">{range?<><span>{money(v.low)}</span><span>{money(v.high)}</span>
          <span className="mb-track">{position!=null&&<i style={{left:position+'%'}}/>}</span></>:'—'}</span>
        <span className="mb-trend" title={feed?.history?feed.history.tradingDate+' 美东常规时段 · 采样收盘价':'暂无常规时段走势'}><Spark history={feed?.history}/>
          {feed?.history&&feed.history.tradingDate!==latestDay&&<small>{feed.history.tradingDate}</small>}</span>
        <span className="mb-open" aria-hidden="true"><Icon name={feed?'candle':'right'} size={17}/></span>
      </button>
    </li>
  }
  return function MarketBoard({active,go,onArchive}){
    const entry=visitIdentity()
    const [settings,set]=React.useState(()=>store.get(entry)?.settings||initialBoard)
    const [refreshing,busy]=React.useState(false)
    const search=React.useRef(null),timer=React.useRef(null),viewAll=React.useRef(null)
    React.useEffect(()=>()=>clearTimeout(timer.current),[])
    const favorites=store.useFavorites()
    function toggle(symbol){
      const current=rows.findIndex(row=>row.symbol===symbol)
      favorites.toggle(symbol)
      if(settings.filter==='favorites'&&current>=0){
        const neighbor=rows[current+1]||rows[current-1]
        requestAnimationFrame(()=>{
          if(visitIdentity()!==entry)return
          const next=neighbor&&landing.ref.current?.querySelector('[data-favorite="'+neighbor.symbol+'"]')
          ;(next||viewAll.current)?.focus()
        })
      }
    }
    const feed=useDirectoryFeed(React,initial,active)
    const rows=React.useMemo(()=>boardRows(feed.rows,settings,favorites.items),[settings,feed.rows,favorites.items])
    const landing=useCollectionReturn(React,active?'stocks':null,rows.map(row=>stockDirectoryAnchor(row.symbol)),allKeys,false,store.get(entry)?.returnKey)
    const days=Object.values(feed.rows).map(r=>r.quote?.tradingDate).filter(Boolean).sort()
    const latestDay=days.at(-1)
    const valid=rows.filter(r=>r.values.day===latestDay&&Number.isFinite(r.values.percent))
    const prior=rows.filter(r=>r.values.day&&r.values.day!==latestDay).length
    const missing=rows.length-valid.length-prior
    const up=valid.filter(r=>r.values.percent>0).length,down=valid.filter(r=>r.values.percent<0).length
    function update(next){
      if(visitIdentity()!==entry)return
      set(next)
      store.save(entry,next)
      saveVisit({tidalSpot:null})
    }
    function open(row){
      store.save(entry,settings,rows.map(r=>r.symbol))
      go('market-stock',row.symbol,undefined,stockDirectoryAnchor(row.symbol))
    }
    function clear(){
      update({...settings,query:''})
      search.current?.focus({preventScroll:true})
    }
    const date=latestDay||'—'
    return <section ref={landing.ref} className="panel market-board stock-directory-list-page" aria-labelledby="stock-directory-title" data-feed-state={feed.state}>
      <header className="mb-title">
        <h2 id="stock-directory-title" data-page-title="" {...landing.heading}>股市</h2>
        <div className="mb-sources" role="group" aria-label="列表行情来源">
          <button type="button" aria-pressed="true">IEX 行情</button>
          <button type="button" aria-pressed="false" onClick={onArchive}>SIP 快照</button>
        </div>
        <div className="mb-status"><span>{labels[feed.state]}</span>{onPublicSite()&&<button type="button" aria-label="刷新行情" aria-busy={refreshing}
          onClick={()=>{feed.refresh();busy(true);clearTimeout(timer.current);timer.current=setTimeout(()=>busy(false),900)}}><Icon name="refresh" size={16}/></button>}</div>
      </header>
      <div className="mb-context">
        <span>Alpaca IEX · 美东 {date} · 美元</span>
        <span>单一交易场所 · 非逐笔 · 较前收 · 成交量（股）</span>
        {feed.latestGeneratedAt&&<span className="mb-file">最新文件 {marketStamp(feed.latestGeneratedAt)}</span>}
      </div>
      <div className="mb-tools">
        <div className="mb-filters" role="group" aria-label="股票范围">
          {filters.map(([id,label])=><button key={id} type="button" data-market-filter={id} aria-pressed={settings.filter===id}
            title={id==='favorites'?'关注只保存在当前浏览器':undefined}
            onClick={()=>update({...settings,filter:id})}>{id==='favorites'&&<Icon name="star" size={14} solid/>}{label}
            {id==='favorites'&&favorites.items.length>0&&<small>{favorites.items.length}</small>}</button>)}
        </div>
        <div className="mb-search"><Icon name="search"/><input type="search" id="stock-directory-filter" ref={search} autoComplete="off"
          placeholder="搜索股票代码或名称" aria-label="搜索代码或名称" aria-controls="fixed-stock-directory" maxLength={80}
          value={settings.query} onKeyDown={e=>{if(e.key==='Escape'&&!e.nativeEvent?.isComposing){e.preventDefault();clear()}
            else if(e.key==='Enter'&&rows.length===1&&!e.nativeEvent?.isComposing)open(rows[0])}}
          onChange={e=>update({...settings,query:e.target.value})}/>
          {settings.query&&<button type="button" aria-label="清空搜索" onClick={clear}><Icon name="close" size={16}/></button>}
        </div>
      </div>
      <div className="mb-overview">
        <span role="status">{rows.length} 个标的</span>
        {valid.length>0&&<><span className="positive">涨 {up}</span>
          <span className="mb-breadth" aria-hidden="true"><i style={{width:100*up/valid.length+'%'}}/><i style={{width:100*down/valid.length+'%'}}/></span>
          <span className="negative">跌 {down}</span><span>平 {valid.length-up-down}</span></>}
        {prior>0&&<span>较早 {prior}</span>}
        {missing>0&&<span>缺值 {missing}</span>}
        {settings.sort!=='original'&&<button type="button" onClick={()=>update({...settings,sort:'original',direction:1})}>还原顺序</button>}
      </div>
      {favorites.temporary&&<p className="mb-notice">浏览器存储不可用，关注仅在本页有效。</p>}
      {landing.message&&<p className="mb-notice" id={landing.messageId} role="status">{landing.message}</p>}
      <div className="mb-head mb-cells">
        {columns.map(([field,label],i)=>i<4?<Sort key={field} {...{field,label,settings,update}}/>:
          <span key={field} className={i===4?'mb-range':'mb-trend'}>{label}</span>)}
        <span className="mb-open">看图</span>
      </div>
      <ul className="mb-list" role="list" aria-label="固定标的" id="fixed-stock-directory">
        {rows.map(row=><Ticker key={row.symbol} row={row} latestDay={latestDay} favorites={{...favorites,toggle}} open={()=>open(row)}/>)}
      </ul>
      {!rows.length&&<div className="mb-empty">{settings.filter==='favorites'&&!favorites.items.length?'点击股票旁的星标加入关注，仅保存在此浏览器。':'未找到匹配的标的。'}
        <button ref={viewAll} type="button" onClick={()=>{update(initialBoard);search.current?.focus()}}>查看全部</button></div>}
      <footer className="mb-disclaimer">报价包含盘前和盘后成交。缩略线为常规时段采样，颜色按首末点比较。星标仅保存在当前浏览器。</footer>
    </section>
  }
}

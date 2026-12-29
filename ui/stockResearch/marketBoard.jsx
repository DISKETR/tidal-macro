import initial from '../../content/stock-iex-start.json'
import {STOCK_DIRECTORY,stockDirectoryAnchor} from '../stockDirectory.js'
import {useCollectionReturn,visitIdentity,saveVisit} from '../visit.js'
import {marketStamp} from '../watchMarketDetailModel.js'
import {money} from '../watchlist.js'
import {initialBoard,boardRows,boardInfo,boardSearch,shortName,tone,signed,changeSort,onPublicSite,rangePosition} from './boardModel.js'
import {dailyNotice,useDailyFeed} from './dailyFeed.js'
import {useDirectoryFeed} from './directoryFeed.js'
import {marketPhase} from './marketClock.js'
import {boardIcons} from './boardIcons.jsx'

const filters=[['all','全部'],['favorites','自选'],['us','美股'],['etf','ETF']]
const labels={initial:'内置快照',synced:'分钟同步',offline:'同步失败，保留快照',older:'已拦截旧数据'}
const phases={closed:'休市',overnight:'夜盘',pre:'盘前',regular:'盘中',post:'盘后',unknown:'时段待核实'}
const columns=[['code','代码'],['price','最新价'],['percent','涨跌幅'],['volume','成交量']]
const allKeys=STOCK_DIRECTORY.map(row=>stockDirectoryAnchor(row.symbol))
const nyDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const vol=n=>!Number.isFinite(n)?'—':n>=1e8?(n/1e8).toFixed(1)+'亿':n>=1e4?(n/1e4).toFixed(1)+'万':String(n)
const prefix='tidal.public.board.'
function preference(key,allowed,fallback){
  try{if(localStorage.getItem(prefix+key)===allowed)return allowed}catch{}
  return fallback
}
function remember(key,value){
  try{localStorage.setItem(prefix+key,value)}catch{}
}
function returnAnchor(saved,keys){
  const key=saved?.returnKey
  if(!key||keys.includes(key)||saved.settings.filter!=='favorites')return key
  const order=saved.order?.map(stockDirectoryAnchor)||[],index=order.indexOf(key)
  if(index<0)return key
  return order.slice(index+1).find(k=>keys.includes(k))||order.slice(0,index).reverse().find(k=>keys.includes(k))||keys[0]||key
}
export function createMarketBoard(React,store,stockFilter){
  const {Icon,Star}=boardIcons(React)
  function Spark({history,symbol}){
    const points=history?.points
    if(!points||points.length<2)return <>—</>
    const values=points.map(x=>x[1]),low=Math.min(...values),high=Math.max(...values)
    const range=high-low,first=Date.parse(points[0][0]),span=Date.parse(points.at(-1)[0])-first
    if(!span)return <>—</>
    const path=points.map(([stamp,v],i)=>(i?'L':'M')+((Date.parse(stamp)-first)/span*140+1).toFixed(2)+' '+
      (range?38-36*(v-low)/range:20).toFixed(2)).join('')
    const change=values.at(-1)-values[0],id='mb-fill-'+symbol
    return <svg className={'mb-spark '+tone(change)} viewBox="0 0 142 40" preserveAspectRatio="none"
      role="img" aria-label={'盘中走势，首末采样'+(change>0?'上涨':change<0?'下跌':'持平')}>
      <defs><linearGradient id={id} x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".21"/><stop offset="1" stopColor="currentColor" stopOpacity=".015"/>
      </linearGradient></defs>
      <path d={path+' L141 40 H1 Z'} fill={'url(#'+id+')'}/>
      <path d={path} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" fill="none" stroke="currentColor"/>
    </svg>
  }
  function Sort({field,label,settings,update}){
    const active=settings.sort===field
    const dir=active?(settings.direction===1?'升序':'降序'):''
    return <button type="button" data-sort={field} aria-pressed={active} data-direction={active?settings.direction:undefined}
      aria-label={label+'排序'+(dir?'，当前'+dir:'')} title={label+'排序 · 再次点击切换，第三次还原'} onClick={()=>update(changeSort(settings,field))}>
      {label}<svg viewBox="0 0 8 14" width="8" height="14" aria-hidden="true"><path d="M4 1 8 6H0Z"/><path d="M0 8h8l-4 5Z"/></svg></button>
  }
  function Ticker({row,open,favorites,latestDay,info=false}){
    const {symbol,values:v,feed,selected}=row
    const source=v?.price!=null?selected?.source:null
    const night=source==='BOATS'
    const fallback=feed?.daily?.overnight&&selected?.settlement
    const stamp=night?marketStamp(selected.time):null
    const volume=night?'BOATS 夜盘量':source==='SIP'?(selected.settlement?'SIP 常规日量':'SIP 分时量'):'IEX 日量'
    const origin=night?'BOATS 夜盘 · '+stamp+' · 延迟至少 15 分钟':source&&((selected.delayed?'延迟 '+source:source)+' · '+volume)
    const price=info?null:money(v.price)
    const old=v?.day&&v.day!==latestDay
    const range=Number.isFinite(v?.low)&&Number.isFinite(v?.high)&&v.low<=v.high
    const position=range?rangePosition(v,selected?.session):null
    const numeric='mb-values-'+symbol
    return <li data-stock-code={symbol} className={info?'mb-info-item':'mb-item'}>
      <Star symbol={symbol} store={favorites} board/>
      <button type="button" className="stock-dir-open mb-cells" data-return={stockDirectoryAnchor(symbol)}
        aria-label={'查看 '+symbol+' 站内资料'+(origin?'，报价来自 '+origin:'')} aria-describedby={info?undefined:numeric+' '+numeric+'-change'}
        onClick={open} title={[row.name,row.market,row.type].filter(Boolean).join(' · ')}>
        <span className="mb-id"><b>{symbol}</b><small>{shortName(row)}</small></span>
        {info?<span className="mb-description">韩国 · KRX　仅资料</span>:<>
          <span id={numeric} className="mb-last" data-quote-source={source} title={origin}>
            <b className={price.length>=8?'mb-precise':undefined}>{price}</b>
            {!v.observed?<small className="mb-earlier" title={v.status}>待核验</small>:
              night?<small className="mb-session-time">夜盘 {stamp.slice(11,16)}</small>:
              fallback?<small className="mb-earlier">{v.day.slice(5)} 收盘</small>:
              old?<small className="mb-earlier">较早行情<br/>{v.day}</small>:
              v.status&&<small className="mb-earlier">{v.status}</small>}
          </span>
          <span id={numeric+'-change'} className={'mb-move '+tone(v.percent)}
            title={origin&&origin+' · 较上一交易日常规收盘'}>
            <b>{signed(v.percent,'%')}</b><small>{signed(v.change)}</small>
          </span>
          <span className="mb-vol" title={v.volume==null?'暂无数据':volume+' · '+v.volume.toLocaleString('zh-CN')+' 股'}>
            {vol(v.volume)}{night?<small>夜盘量</small>:v.volume!=null&&(selected.settlement||feed.daily?.generatedAt||['offline','older','invalid'].includes(feed.daily?.dailyState))&&
              <small>{selected.settlement?'SIP 日量':volume}</small>}
          </span>
          <span className="mb-range">{range?<><span>{money(v.low)}</span>
            {position==null&&<span aria-hidden="true">–</span>}<span>{money(v.high)}</span>
            {position!=null&&<span className="mb-track"><i style={{left:position+'%'}}/></span>}</>:'—'}</span>
          <span className="mb-trend" title={feed?.history?feed.history.tradingDate+' 美东常规时段 · 采样收盘价':'暂无常规时段走势'}>
            <Spark history={feed?.history} symbol={symbol}/>
            {feed?.history&&feed.history.tradingDate!==latestDay&&<small>{feed.history.tradingDate}</small>}
          </span>
        </>}
      </button>
    </li>
  }
  function MarketInfo({day,feed,onArchive,sip,daily,settled,hasSettlement}){
    const [now,setNow]=React.useState(Date.now)
    const [refreshing,busy]=React.useState(false)
    const about=React.useRef(null),timer=React.useRef(null)
    React.useEffect(()=>{
      let clock
      function tick(){
        clearTimeout(clock)
        if(document.hidden)return
        const ms=Date.now()
        setNow(ms)
        clock=setTimeout(tick,60000-ms%60000)
      }
      tick()
      document.addEventListener('visibilitychange',tick)
      window.addEventListener('pageshow',tick)
      return ()=>{
        clearTimeout(clock)
        clearTimeout(timer.current)
        document.removeEventListener('visibilitychange',tick)
        window.removeEventListener('pageshow',tick)
      }
    },[])
    const phase=marketPhase(now)
    const delayed=day&&['pre','regular','post'].includes(phase)&&day<nyDate.format(now)
    const night=daily.overnight
    const syncing=!night&&!settled&&feed.postState==='loading'
    const sources=night?(daily.night?'延迟 BOATS':'夜盘待核实'):settled?'SIP 收盘':sip.length?'IEX + 延迟 SIP':'IEX'
    const postWarning=night||settled?null:feed.postState==='offline'?
      (daily.generatedAt?'SIP 盘后摘要同步失败':'延迟 SIP 同步失败'):feed.postState==='older'?'已拦截较早的 SIP 盘后摘要':null
    const warning=dailyNotice(daily,hasSettlement)
    const date=day?.replaceAll('-','/')||'—'
    return <>
      <div className="mb-context" data-daily-state={daily.dailyState}>
        <button type="button" data-board-info="" aria-haspopup="dialog" title="行情说明" onClick={()=>about.current.showModal()}>
          <span data-market-phase={phase}>{phases[phase]}</span>
          <span>·</span><span title={date+' 美东'}><span className="mb-year">{date.slice(0,-5)}</span>{date.slice(-5)} 美东</span><span>·</span>
          <span><span aria-live="polite" className="mb-sources-label">
            {syncing?(sip.length?'延迟 SIP 同步中':'IEX · 同步中'):sources}
          </span><span className="mb-currency"> · 美元</span></span>
          <Icon name="info" size={16}/><span className="mb-sr">行情说明</span>
        </button>
        <div className="mb-status">
          {onPublicSite()&&<button type="button" aria-label="刷新行情" title="刷新行情" aria-busy={refreshing||daily.dailyState==='loading'}
            onClick={()=>{feed.refresh();busy(true);clearTimeout(timer.current);timer.current=setTimeout(()=>busy(false),900)}}><Icon name="refresh" size={17}/></button>}
          <button type="button" aria-label="SIP 快照" title="切换到 SIP 快照" onClick={onArchive}>SIP<span> 快照</span></button>
        </div>
      </div>
      {(warning||delayed||feed.state!=='synced'||postWarning||feed.missingDaily&&!settled)&&<div role="status" className="mb-warning">
        {warning&&<span>{warning}</span>}
        {delayed&&<span>行情仍为 {date} 的成交</span>}{feed.state!=='synced'&&<span>{settled||night?'IEX 走势 · ':'IEX · '}{labels[feed.state]}</span>}
        {feed.missingDaily&&!settled&&<span>未标「SIP 收盘」的标的显示最近报价，可能含盘后成交</span>}
        {postWarning&&<span>{postWarning}</span>}
      </div>}
      {night&&<div className="mb-warning" role="status">{daily.night?'BOATS 延迟至少 15 分钟':'夜盘成交待核实'} · 缺夜盘价时沿用 SIP 收盘</div>}
      <dialog className="mb-about" aria-label="行情说明" ref={about} onClick={e=>{if(e.target===about.current)about.current.close()}}>
        <div>
          <h2>行情说明<button type="button" aria-label="关闭行情说明" onClick={()=>about.current.close()}><Icon name="close"/></button></h2>
          <p>美东交易日 {date}，美元计价。顶部时段按美东交易日历显示。Alpaca IEX 按分钟同步，可能延迟。休市优先显示 SIP 常规日线收盘。盘后优先显示已核实的最新成交，缺失时保留常规收盘。SIP 补充盘后成交，延迟至少 15 分钟。</p>
          {daily.generatedAt&&<p>SIP 日线文件生成于 {marketStamp(daily.generatedAt)}，收盘后至少 16 分钟才可用。列表走势仍取自 IEX。</p>}
          {syncing&&<p>延迟 SIP 报价同步中，部分价格和排序可能更新。</p>}
          {!night&&sip.length>0&&<p className="mb-sip-symbols">当前列表中，{sip.join('、')} 使用延迟 SIP 报价，其余有效报价来自 IEX。</p>}
          {night?<p>夜盘价格为 BOATS 最近有成交的分钟收盘价，时间为美东时间，高低与成交量仅统计夜盘。涨跌按上一交易日 SIP 常规收盘价计算。无夜盘成交时保留标注日期的 SIP 收盘及当日统计，不计入夜盘涨跌家数。</p>:
            <p>最新价可包含盘前、盘后成交，报价时间见个股详情。日涨跌按同源上一交易日常规收盘价计算。缺少可核实的基准时显示「—」。</p>}
          <p>成交量以股计。SIP 收盘使用常规日线的量和区间，标注「SIP 分时量」的盘后报价只统计已发布的盘后成交。IEX 报价配 IEX 单一场所的当日日线量和区间，即使成交在盘后。不同来源或时段的量不可直接比较。</p>
          <p>IEX 盘中走势取自常规时段，颜色按首末采样价比较。美股含美国市场股票和存托股，ETF 单列。涨跌家数只统计同日有效数据。</p>
          <p>IEX {labels[feed.state]}{feed.latestGeneratedAt&&<><br/>IEX 最新文件 {marketStamp(feed.latestGeneratedAt)}</>}
            {feed.checkedAt&&<><br/>最近核对 {marketStamp(feed.checkedAt)}</>}</p>
        </div>
      </dialog>
    </>
  }
  return function MarketBoard({active,go,onArchive}){
    const entry=visitIdentity(),saved=store.get(entry)
    const [settings,set]=React.useState(()=>saved?.settings||initialBoard)
    const [theme,setTheme]=React.useState(()=>preference('theme','light','dark'))
    const [held,hold]=React.useState(null)
    const viewAll=React.useRef(null)
    const favorites=store.useFavorites()
    const base=useDirectoryFeed(React,initial,active)
    const daily=useDailyFeed(React,active)
    const quotes=React.useMemo(()=>Object.fromEntries(Object.entries(base.rows)
      .map(([symbol,row])=>[symbol,{...row,daily}])),[base.rows,daily])
    const feed={...base,rows:quotes,refresh(){base.refresh();daily.retry()},
      missingDaily:!daily.overnight&&daily.closed&&Object.keys(daily.rows).length<Object.keys(base.rows).length}
    const sorted=React.useMemo(()=>boardRows(feed.rows,settings,favorites.items),[settings,feed.rows,favorites.items])
    // Keep the order under the finger until click, without delaying withdrawals.
    const rows=held?held.map(s=>sorted.find(r=>r.symbol===s)).filter(Boolean):sorted
    const info=boardInfo(settings,favorites.items)
    const visible=[...rows,...info],keys=visible.map(row=>stockDirectoryAnchor(row.symbol))
    const landing=useCollectionReturn(React,active?'stocks':null,keys,allKeys,false,returnAnchor(saved,keys))
    const unlock=React.useRef(null)
    React.useLayoutEffect(()=>{
      if(!active)unlock.current?.()
      return ()=>unlock.current?.()
    },[active])
    function lockOrder(e){
      if(e.button!==0||['original','code'].includes(settings.sort))return
      unlock.current?.()
      hold(rows.map(row=>row.symbol))
      const pointer=e.pointerId
      let timer
      function release(){
        clearTimeout(timer)
        window.removeEventListener('pointerup',end,true)
        window.removeEventListener('pointercancel',end,true)
        window.removeEventListener('blur',release)
        document.removeEventListener('visibilitychange',release)
        unlock.current=null
        hold(null)
      }
      function end(event){
        if(event.pointerId!==pointer)return
        if(event.type==='pointercancel')release()
        else timer=setTimeout(release,0)
      }
      unlock.current=release
      window.addEventListener('pointerup',end,true)
      window.addEventListener('pointercancel',end,true)
      window.addEventListener('blur',release)
      document.addEventListener('visibilitychange',release)
    }
    function toggle(symbol){
      const current=visible.findIndex(row=>row.symbol===symbol)
      favorites.toggle(symbol)
      if(settings.filter==='favorites'&&current>=0){
        const neighbor=visible[current+1]||visible[current-1]
        requestAnimationFrame(()=>{
          if(visitIdentity()!==entry)return
          const next=neighbor&&landing.ref.current?.querySelector('[data-favorite="'+neighbor.symbol+'"]')
          ;(next||viewAll.current)?.focus()
        })
      }
    }
    const days=Object.values(quotes).map(r=>r.daily.rows[r.quote?.symbol]?.tradeDate??r.quote?.tradingDate).filter(Boolean).sort()
    const latestDay=daily.overnight?daily.night?.tradeDate:Object.keys(daily.rows).length?daily.day:days.at(-1)
    const sip=rows.filter(r=>r.selected?.source==='SIP').map(r=>r.symbol)
    const valid=rows.filter(r=>r.values.day===latestDay&&Number.isFinite(r.values.percent))
    const prior=rows.filter(r=>r.values.day&&r.values.day!==latestDay).length
    const missing=rows.length-valid.length-prior
    const up=valid.filter(r=>r.values.percent>0).length,down=valid.filter(r=>r.values.percent<0).length
    const flat=valid.length-up-down
    function update(next){
      if(visitIdentity()!==entry)return
      set(next)
      store.save(entry,next)
      saveVisit({tidalSpot:null})
    }
    const search=boardSearch({store,entry,settings,rows,source:feed.rows,favorites:favorites.items,update})
    function open(row){
      search.open(row.symbol)
      go('market-stock',row.symbol,undefined,stockDirectoryAnchor(row.symbol))
    }
    React.useImperativeHandle(stockFilter,()=>active?search:null)
    function clear(){
      update({...settings,query:''})
      document.getElementById('global-search')?.focus({preventScroll:true})
    }
    const column=settings.column||'volume'
    const renderRow=(row,info=false)=><Ticker key={row.symbol} row={row} info={info} latestDay={latestDay} favorites={{...favorites,toggle}} open={()=>open(row)}/>
    return <section ref={landing.ref} className="panel market-board stock-directory-list-page" aria-labelledby="stock-directory-title"
      data-feed-state={feed.state} data-post-state={feed.postState} data-active-board={active?'':undefined} data-column={column} data-board-theme={theme}>
      {active&&<button type="button" className="mb-theme" aria-label={theme==='light'?'切换深色':'切换浅色'}
        onClick={()=>{const next=theme==='light'?'dark':'light';setTheme(next);remember('theme',next)}}>
        <Icon name={theme==='light'?'moon':'sun'} size={20}/>
      </button>}
      <div className="mb-content">
        <header className="mb-title">
          <h2 id="stock-directory-title" data-page-title="" {...landing.heading}>股市</h2>
          {active&&<MarketInfo day={latestDay} feed={feed} onArchive={onArchive} sip={sip} daily={daily} hasSettlement={rows.some(r=>r.selected.settlement)} settled={rows.length>0&&rows.every(r=>r.selected.settlement)}/>}
          <div className="mb-filters" role="group" aria-label="股票范围">
            {filters.map(([id,label])=><button key={id} type="button" data-market-filter={id} aria-pressed={settings.filter===id}
              title={id==='favorites'?'自选只保存在当前浏览器':undefined}
              onClick={()=>update({...settings,filter:id})}>{id==='favorites'&&<Icon name="star" size={16} solid/>}{label}
              {id==='favorites'&&favorites.items.length>0&&<small>{favorites.items.length}</small>}</button>)}
          </div>
        </header>
        <div className="mb-tools">
          <div className="mb-overview" role="status">
            <span><strong>{rows.length}</strong> 只</span><span className="positive">涨 {up}</span>
            <span className="mb-breadth" aria-hidden="true">
              {up>0&&<i className="positive" style={{flex:up}}/>}{flat>0&&<i style={{flex:flat}}/>}{down>0&&<i className="negative" style={{flex:down}}/>}
            </span>
            <span className="negative">跌 {down}</span><span>平 {flat}</span>
          </div>
          <div className="mb-switch" role="group" aria-label="最右列">
            {[['volume','成交量'],['trend','走势']].map(([id,label])=><button key={id} type="button"
              data-board-column={id} aria-pressed={column===id} onClick={()=>update({...settings,column:id})}>{label}</button>)}
          </div>
          {(!!prior||!!missing)&&<div className="mb-stale">{prior>0&&<span>较早 {prior}</span>}{missing>0&&<span>缺值 {missing}</span>}</div>}
        </div>
        {settings.query&&<button type="button" className="stock-query" aria-label={'清除筛选 '+settings.query} onClick={clear}>
          <span>{settings.query}</span><span aria-hidden="true">×</span></button>}
        {favorites.temporary&&<p className="mb-notice">浏览器存储不可用，自选仅在本页有效。</p>}
        {landing.message&&<p className="mb-notice" id={landing.messageId} role="status">{landing.message}</p>}
        <div className="mb-head mb-cells">
          {columns.map(([field,label])=><Sort key={field} {...{field,label,settings,update}}/>)}
          <span className="mb-range">报价时段区间</span>
          <span className="mb-trend">常规时段<span>走势 · </span><span>首末采样</span></span>
        </div>
        <ul className="mb-list" role="list" aria-label="固定标的" id="fixed-stock-directory"
          onPointerDown={lockOrder}>
          {rows.map(row=>renderRow(row))}
        </ul>
        {info.length>0&&<>
          <h3 className="mb-other">其他市场<small>仅资料 · 不计入涨跌</small></h3>
          <ul className="mb-list" role="list" aria-label="其他市场">{info.map(row=>renderRow(row,true))}</ul>
        </>}
        {!visible.length&&<div className="mb-empty">
          <Icon name={settings.query?'search':'star'} size={28}/>
          <strong>{settings.query?'未找到匹配标的':'自选列表还是空的'}</strong>
          <p>{settings.query?'试试其他代码或公司名称。':'点亮代码左侧的星标，即可添加到自选。'}</p>
          <button ref={viewAll} type="button" onClick={()=>{update({...settings,filter:'all',query:''});landing.ref.current?.querySelector('[data-market-filter="all"]')?.focus()}}>查看全部</button>
        </div>}
        <footer className="mb-disclaimer">Alpaca IEX{sip.length>0&&' + 延迟 SIP'} · 成交量（股） · 星标仅保存在当前浏览器
          {feed.latestGeneratedAt&&<span> · IEX 最新文件 {marketStamp(feed.latestGeneratedAt)}</span>}</footer>
      </div>
    </section>
  }
}

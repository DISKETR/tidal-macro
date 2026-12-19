import initial from '../../content/stock-iex-start.json'
import {createIexCache,publicIexUrl} from './publicIexModel.js'
import {createMarketChart} from '../watchMarketChart.jsx'
import {regularBreaks,findPeriod} from '../watchPeriodPresentation.js'
import {deskMeans,deskPeriods} from './deskPeriods.js'
import {onPublicSite,signed} from './boardModel.js'
import {boardIcons} from './boardIcons.jsx'
import {money,sessionName} from '../watchlist.js'
import {marketStamp,chartAmount} from '../watchMarketDetailModel.js'
import {quoteChartBaseline} from '../watchChartModel.js'

const modes=[['line','分时'],['intraday','1分'],['5Min','5分'],['15Min','15分'],['1Hour','1小时'],['4Hour','4小时']]

const empty=[]
const {startingPoint,receive}=createIexCache(initial)
export function createIexDisplay(React,Session){
  const Chart=createMarketChart(React)
  const {Icon}=boardIcons(React)
  const {useEffect,useMemo,useState}=React
  function useFeed(symbol,online,enabled){
    const [feed,update]=useState(()=>({data:startingPoint(symbol,online),state:'initial'}))
    useEffect(()=>{
      if(!enabled)return
      let pending=null
      async function refresh(){
        if(document.hidden||pending)return
        const controller=new AbortController()
        pending=controller
        const timeout=setTimeout(()=>{
          if(pending!==controller)return
          stop()
          if(!document.hidden)update(prev=>({...prev,state:'offline'}))
        },15000)
        try{
          const response=await fetch(publicIexUrl(symbol,Date.now()),{credentials:'omit',redirect:'error',
            referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal})
          if(!response.ok)throw Error('http')
          const raw=await response.text()
          if(raw.length>256000)throw Error('size')
          if(pending!==controller||document.hidden)return
          const data=receive(symbol,JSON.parse(raw))
          if(data)update({data,state:'synced'})
          else update(prev=>({...prev,state:'older'}))
        }catch{
          if(pending===controller)update(prev=>({...prev,state:'offline'}))
        }finally{
          clearTimeout(timeout)
          if(pending===controller)pending=null
        }
      }
      function stop(){pending?.abort();pending=null}
      const visibility=()=>document.hidden?stop():refresh()
      document.addEventListener('visibilitychange',visibility)
      window.addEventListener('online',refresh)
      const timer=setInterval(refresh,60000)
      refresh()
      return ()=>{
        stop();clearInterval(timer)
        document.removeEventListener('visibilitychange',visibility)
        window.removeEventListener('online',refresh)
      }
    },[symbol,enabled])
    return useMemo(()=>online?{...feed,data:startingPoint(symbol)}:feed,[feed,online,enabled,symbol])
  }
  function Interactive({symbol,data,state,preferences,active}){
    const {history,q,quote}=data
    const {period:mode,setPeriod:choose,kind,setKind,indicators,setIndicators}=preferences
    const [all,showAll]=useState(false)
    const [picked,pick]=useState(false)
    const [clear,requestClear]=useState(0)
    const [wide,expand]=useState(false)
    const expandButton=React.useRef(null),root=React.useRef(null)
    const returnScroll=React.useRef(null)
    function toggleWide(){
      if(!wide)returnScroll.current=window.scrollY
      expand(!wide)
    }
    const [narrow,setNarrow]=useState(()=>window.innerWidth<650)
    const [scope,reset]=React.useReducer(n=>n+1,0)
    const [viewport,resetViewport]=React.useReducer(n=>n+1,0)
    const [localSize,limit]=useState(null)
    const instance=React.useId()
    useEffect(()=>{
      const measure=()=>setNarrow(window.innerWidth<650)
      window.addEventListener('resize',measure)
      return ()=>window.removeEventListener('resize',measure)
    },[])
    React.useLayoutEffect(()=>{
      if(!wide||!active){
        if(active&&returnScroll.current!==null){
          expandButton.current?.focus({preventScroll:true})
          window.scrollTo({top:returnScroll.current,behavior:'instant'})
          returnScroll.current=null
        }
        return
      }
      expandButton.current?.focus({preventScroll:true})
      const prev=document.body.style.overflow
      document.body.style.overflow='hidden'
      return ()=>{document.body.style.overflow=prev}
    },[wide,active])
    useEffect(()=>{
      if(!wide||!active)return
      function keys(e){
        if(e.key==='Escape'){
          e.preventDefault();e.stopPropagation()
          if(picked)requestClear(n=>n+1)
          else expand(false)
          return
        }
        if(e.key!=='Tab')return
        const targets=root.current.querySelectorAll('button:not(:disabled),[tabindex="0"]')
        const first=targets[0],last=targets[targets.length-1]
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
      }
      document.addEventListener('keydown',keys,true)
      return ()=>document.removeEventListener('keydown',keys,true)
    },[wide,active,picked])
    const interval=mode==='line'?'intraday':mode
    const periods=useMemo(()=>history?deskPeriods(data):null,[data,history])
    const result=periods?.[interval],rows=result?.rows||empty
    const emptyRange=!rows.length
    React.useLayoutEffect(()=>{
      if(emptyRange){reset();limit(null);showAll(false)}
    },[emptyRange])
    const breaks=useMemo(()=>regularBreaks(rows,result?.withheldBuckets),[rows,result])
    const means=useMemo(()=>({
      price:[5,10,20].filter(n=>indicators[n]).map(n=>deskMeans(rows,n)),
      volume:[5,10].map(n=>deskMeans(rows,n,'volume'))
    }),[rows,indicators])
    const status={initial:'内置快照',offline:'同步失败，保留上次快照',older:'已拦截旧数据',synced:'分钟同步'}[state]
    const size=narrow?64:120
    const select=id=>{
      choose(id);setKind(id==='line'?'line':'candles');showAll(false);limit(null)
      requestClear(n=>n+1);reset()
    }
    return <section ref={root} className={'watch watch-private-detail iex-public-detail'+(wide?' desk-wide':'')} aria-label={symbol+' · Alpaca IEX 互动行情'}
      role={wide?'dialog':undefined} aria-modal={wide||undefined}
      data-iex-state={state} data-iex-symbol={symbol} data-iex-bars={rows.length} data-iex-generated={data.generatedAt}>
      <div className="iex-summary">
        <div className="iex-price">
          <div>{wide&&<b className="desk-wide-id">{symbol}</b>}<strong>{money(quote.price)}</strong> USD
          {quote.percent!=null&&<b className={'watch-change '+(quote.percent>0?'up':quote.percent<0?'down':'flat')}>
            {signed(quote.change)} ({signed(quote.percent,'%')})</b>}</div>
          <small>{q?sessionName(q.session)+' · '+marketStamp(quote.observed):'成交待核实'}{q&&quote.status?' · '+quote.status:''}</small>
        </div>
        {q&&<dl>{[['开盘',quote.open],['日高',quote.high],['日低',quote.low],['前收',quote.baseline]].map(([name,value])=>
          <div key={name}><dt>{name}</dt><dd>{money(value)}</dd></div>)}
          <div><dt>日量（股）</dt><dd>{chartAmount(quote.volume)}</dd></div></dl>}
      </div>
      <div className="iex-meta"><span>Alpaca IEX · 美东常规时段 {history?.tradingDate||'待核验'}</span>
        <span role="status">{data.quoteFromDirectory?'报价来自行情榜 · ':''}{status} · 非逐笔</span></div>
      {data.chartBehind&&<div className="iex-meta" role="status">{history?'图表待更新 · 已核实至 '+marketStamp(history.asOf):'正在等待对应的完整分钟数据'}</div>}
      <div className="desk-strip">
        <div className="iex-tools desk-grain" role="group" aria-label="互动行情周期">
          {modes.map(([id,label])=><button key={id} type="button" aria-pressed={mode===id} onClick={()=>select(id)}>{label}</button>)}
        </div>
        <div className="iex-tools desk-controls" role="group" aria-label="图窗与样式">
          <button type="button" title="切换图形" aria-label={kind==='line'?'切换为K线':'切换为折线'}
            onClick={()=>{setKind(kind==='line'?'candles':'line');if(mode==='line')choose('intraday')}}>
            <Icon name={kind==='line'?'candle':'line'}/></button>
          <button type="button" disabled={!rows.length} aria-pressed={all} onClick={()=>{showAll(true);limit(null);resetViewport()}}>全图</button>
          <button type="button" title={'最近 '+size+' 根，已全显时放大一级'} disabled={rows.length<=5}
            onClick={()=>{showAll(false);limit(rows.length<=size?Math.max(5,Math.round(rows.length*.8)):null);resetViewport()}}>局部</button>
          <button type="button" ref={expandButton} aria-label={wide?'退出展开':'展开图表'} title={wide?'退出展开 (Esc)':'展开图表'} onClick={toggleWide}>
            <Icon name={wide?'collapse':'expand'}/></button>
        </div>
        <small>{kind==='candles'?'点 K 线看明细':'点折线看明细'}</small>
      </div>
      {rows.length?<Chart terminal symbol={symbol} bars={rows} range="1D" interval={interval} memoryScope={instance+'-'+scope}
        view={kind} rangeLabel="单交易日" bucketSpan={findPeriod(interval).span}
        exactBreaks={breaks} derived={interval!=='intraday'} lastBars={all?null:localSize??size} viewportScope={viewport}
        allExplicit={all} onWindowZoom={showAll} affectedDates={history.historyAffectedTradingDates}
        overlays={means.price} volumeOverlays={means.volume} clearToken={clear} onPicked={pick}
        previousClose={q?quoteChartBaseline(history,q):null}/>:
        <p className="iex-gap">{symbol} 暂无可核实的{modes.find(([id])=>id===mode)?.[1]}数据，可切换周期或查看 SIP 快照。</p>}
      <div className="iex-tools iex-ma" role="group" aria-label="图表指标">
        {[5,10,20].map(n=><button type="button" key={n} data-ma={n} aria-pressed={indicators[n]}
          onClick={()=>setIndicators(old=>({...old,[n]:!old[n]}))}>SMA {n}</button>)}
        {picked&&<button type="button" onClick={()=>requestClear(x=>x+1)}>清除选点</button>}
        <small>{rows.length} 根 · 成交量（股）</small>
      </div>
      <div className="iex-meta iex-note"><span>行情文件生成于 {marketStamp(data.generatedAt)}</span>
        <span>滚轮或双指缩放 · 方向键选点 · Esc 退出</span></div>
    </section>
  }
  return function IexDisplay({symbol,active,preferences}){
    const online=onPublicSite()
    const {interactive,selectSource:select}=preferences
    const feed=useFeed(symbol,online,online&&active&&interactive)
    return <div className="iex-switch">
      <div className="iex-tools iex-sources" role="group" aria-label="行情来源">
        <button type="button" aria-pressed={interactive} onClick={()=>select(true)}>IEX 互动</button>
        <button type="button" aria-pressed={!interactive} onClick={()=>select(false)}>SIP 快照</button>
        <small>{interactive?'单一交易场所':'全市场延迟快照'}</small>
      </div>
      {interactive?<Interactive symbol={symbol} {...feed} preferences={preferences} active={active}/>:<Session symbol={symbol}/>}
    </div>
  }
}

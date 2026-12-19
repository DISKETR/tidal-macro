import {createHistoryHook} from './watchHistoryHook.js'
import {withLivePeriod} from './watchLivePeriod.js'
import {createPeriodControls} from './watchPeriodControls.jsx'
import {defaults,findPeriod,getPeriodWindow,classifyPeriods,isDerived,periodPresentation,regularBreaks,nativeLegacyPoints} from './watchPeriodPresentation.js'
import {backTo,useCollectionReturn} from './visit.js'
import {createWatchDetailParts} from './watchDetailParts.jsx'
import {quoteChartBaseline} from './watchChartModel.js'
import {colorPreference,saveColor,closeSyncKey} from './watchDetailModel.js'
import {createQuoteHook,privateSession} from './watchStream.js'
import {createStockChart} from './watchChart.jsx'
import {clearPrivateChartMemory,createMarketChart} from './watchMarketChart.jsx'
import {stockSma,stockVolumeSma,periodMove} from './watchSmaModel.js'
import {stockDailyMean,stockDailyMove} from './watchDailyAverages.js'
import {createWeek52} from './watchWeek52.jsx'
import {chartAmount,isDay,marketDetail,marketStamp} from './watchMarketDetailModel.js'
import {symbolOK,validList,mergeIntraday,privateMode,createClient,errorLabel,num,money,timeLabel,sessionName,move,safeNews} from './watchlist.js'

const empty=Object.freeze([])
const sign=n=>num(n)?(n>0?'+':'')+n.toFixed(2):'—'
const tone=n=>num(n)&&n>0?'up':num(n)&&n<0?'down':'flat'

export function createWatchlist(React){
  const {useState,useRef,useEffect,useMemo,useLayoutEffect}=React
  const useQuotes=createQuoteHook(React),useHistory=createHistoryHook(React),Chart=createStockChart(React),MarketChart=createMarketChart(React),Week52=createWeek52(React)
  const {Sessions,Coverage,ProfileFields,Membership}=createWatchDetailParts(React)
  const PeriodControls=createPeriodControls(React)
  function useData(key,task){
    const [state,set]=useState(null)
    useEffect(()=>{
      if(!key)return
      const c=new AbortController()
      Promise.resolve().then(()=>task(c.signal)).then(data=>{if(!c.signal.aborted)set({key,data})},e=>{if(!c.signal.aborted)set({key,error:errorLabel(e)})})
      return ()=>c.abort()
    },[key])
    return state?.key===key?state:{}
  }
  function Change({q,amount}){
    return <span className={'watch-change '+tone(q?.change)}>{q?.change==null?'—':amount?sign(q.change):sign(q.changePercent)+'%'}</span>
  }
  const QuoteRow=(React.memo||(fn=>fn))(function QuoteRow({id,q,quoteFailed,live,client,active,open,amount,toggle,name,refresh,reportVisible,signals}){
    const ref=useRef(null),[visible,setVisible]=useState(false)
    useEffect(()=>{
      const elem=ref.current
      if(!window.IntersectionObserver){setVisible(true);reportVisible(id,true);return ()=>reportVisible(id,false)}
      const observer=new IntersectionObserver(([entry])=>{setVisible(entry.isIntersecting);reportVisible(id,entry.isIntersecting)},{rootMargin:'64px'})
      observer.observe(elem);return ()=>{observer.disconnect();reportVisible(id,false)}
    },[id,reportVisible])
    const bars=useHistory({key:visible?id+'-'+refresh+'-'+(q?.quoteRevision||0)+'-'+(q?.regularCloseUnavailableReason||''):'',id,range:'1D',client,signals})
    const points=useMemo(()=>mergeIntraday(bars.data,live||empty,q),[bars.data,live,q])
    return <li ref={ref} className="watch-row"><button className="watch-stock" data-return={'watch-'+id} onClick={()=>open(id)} aria-label={'查看 '+id+' 详情'}>
      <span><strong>{id}</strong><small>{name||q?.name||'美国股票'}</small></span>
      <span className="watch-mini" aria-hidden="true">{points.length?<Chart bars={points} range="1D" previousClose={quoteChartBaseline(bars.data,q)} compact/>:'—'}</span>
      <span className="watch-number"><b>{money(q?.price)}</b><small>{q?.invalidateQuote?'原成交已撤销 · 等待核验':quoteFailed?'报价刷新失败':q?.unavailable?(num(q.price)?'缓存 · 获取失败':'行情不可用'):q?.isCached?'缓存':q?.isStale?'较早成交':active?'推送已确认':q?'仅快照':'行情暂缺'}</small></span>
    </button><button className="watch-unit" onClick={toggle} aria-label={id+' 切换涨跌幅或涨跌额'}><Change q={q} amount={amount}/></button></li>
  })
  function MoreInfo({client,id}) {
    const p=useData(id+'-profile',s=>client.detail(id,'profile',null,s)),n=useData(id+'-news',s=>client.detail(id,'news',null,s))
    const profile=p.data?.source==='finnhub'?p.data.profile:null,items=Array.isArray(n.data?.items)?n.data.items:[]
    return <><h3>公司资料</h3><p>{profile?.name || profile?.companyName || p.error || (p.data?.profile?'资料来源待核，暂不展示':'暂无公司资料')}</p><ProfileFields profile={profile} source={p.data?.source}/>
      <h3>相关新闻</h3>{items.length?<ul>{items.slice(0,10).map((x,i)=>safeNews(x.url)&&<li key={x.id??i}><a href={safeNews(x.url)} target="_blank" rel="noopener noreferrer">{x.headline||x.title||'原文'}</a> <small>{x.source} {x.time?timeLabel(x.time):''}</small></li>)}</ul>:<p>{n.error||'暂无新闻'}</p>}</>
  }
  function Detail({id,q,quoteFailed,live,recovery,client,refresh,go,value,apply,signals,syncDetail,sessionLive,sessionLabel,macroNotice}){
    const [selectedPeriod,setPeriod]=useState(null),[customView,setView]=useState(null)
    const [more,show]=useState(false),[activeTab,setTab]=useState('price'),[indicators,setIndicators]=useState({5:true,20:true}),[clearToken,requestClear]=useState(0),[picked,setPicked]=useState(false)
    const selection=selectedPeriod?.id===id?selectedPeriod:defaults
    const {periodId,windowId:range}=selection
    const period=findPeriod(periodId),scope=id+'|'+range+'|'+periodId
    const view=customView?.scope===scope?customView.type:periodId==='intraday'?'line':'candles'
    const [viewWindow,setViewWindow]=useState(null)
    const [narrow,setNarrow]=useState(()=>globalThis.matchMedia?.('(max-width: 650px)').matches||false)
    useEffect(()=>{
      const m=globalThis.matchMedia?.('(max-width: 650px)')
      if(!m)return
      const sync=()=>setNarrow(m.matches)
      sync();m.addEventListener?.('change',sync)
      return ()=>m.removeEventListener?.('change',sync)
    },[])
    const priceRef=useRef(null),sessionsRef=useRef(null),infoRef=useRef(null),sourceRef=useRef(null)
    const data=useHistory({key:id+range+'-'+refresh+'-'+(q?.quoteRevision||0)+'-'+(q?.regularCloseUnavailableReason||''),id,range,client,signals,recovery,live,quote:q})
    const lastCheck=useRef(null),closeKey=closeSyncKey(id,data.data,q)
    useEffect(()=>{if(closeKey&&closeKey!==lastCheck.current&&syncDetail(id))lastCheck.current=closeKey},[closeKey,id,syncDetail])
    const history=data.data
    const historical=useMemo(()=>classifyPeriods(id,range,history),[id,range,history])
    // Keep the source proof intact. Only the selected intraday view needs a
    // live overlay, except at the open before the first full minute exists.
    const results=useMemo(()=>{
      if(range!=='1D'||!history)return historical
      const next={...historical}
      for(const [key,result] of Object.entries(historical)){
        if(key===periodId||result.status==='empty')
          next[key]=withLivePeriod({history,result,live:live||empty,quote:q})
      }
      return next
    },[historical,range,periodId,history,live,q])
    const actual=useMemo(()=>periodPresentation({symbol:id,selection,history,error:data.error,result:results[periodId]}),
      [id,selection,history,data.error,results,periodId])
    const points=useMemo(()=>actual.nativeFallback?nativeLegacyPoints({history,live:live||empty,quote:q,domain:actual.domain}):actual.rows||empty,[history,live,q,actual])
    const exactBreaks=useMemo(()=>actual.preciseRegular?regularBreaks(points,actual.withheld):null,[points,actual])
    const resetPeriod=useRef(id)
    useEffect(()=>{
      if(resetPeriod.current!==id){
        resetPeriod.current=id;setPeriod(null);setView(null);setViewWindow(null)
      }
    },[id])
    const quote=marketDetail(id,q)
    const volumeDay=num(quote.volume)&&quote.volume>=0&&isDay(quote.day)?quote.day:null
    const volumeHelp=volumeDay?'对应美东 '+volumeDay+'；股数快照时刻未提供，并非最近成交时刻。':'IEX 日累计快照暂无已核股数。'
    const fields=[['日高',quote.high],['日低',quote.low],['日桶开',quote.open],['前收',quote.baseline],['IEX 日累计快照（股）',volumeDay?quote.volume:null,volumeHelp]]
    const quoteStatusParts=quote.status?.match(/[^，]+，?/g)||empty
    const observedStamp=marketStamp(quote.observed),hasEasternSuffix=observedStamp.endsWith(' 美东')
    const barSpan=actual.shown?period.span:null
    const dayMode=barSpan==='1日',derived=isDerived(periodId)
    const legacyRegular=periodId==='intraday'||periodId==='5Min'
    const hasLegacyMean=actual.shown&&(legacyRegular||dayMode)
    const volumeCaption=barSpan?period.actualLabel+' · 量（股）'+(hasLegacyMean?' · 均5/10按根数':''):'量（股）'
    const count=dayMode?35:narrow?64:120
    const canWindow=points.length>count
    const recent=canWindow&&!(viewWindow?.scope===scope&&viewWindow.all)
    const overlays=useMemo(()=>hasLegacyMean?[5,20].filter(n=>indicators[n]).map(n=>{
      const opts={symbol:id,range,history,rows:points,period:n}
      // The private model labels the bucket size. The chart's optional
      // label names a study, and would replace both distinct SMA legends.
      const {segments,reason}=dayMode?stockDailyMean({...opts,measure:'close'}):stockSma(opts)
      return {n,segments,reason}
    }):empty,[id,range,history,points,indicators,dayMode,hasLegacyMean])
    const volumeOverlays=useMemo(()=>hasLegacyMean?[5,10].map(n=>{
      const opts={symbol:id,range,history,rows:points,period:n}
      const {segments,reason}=dayMode?stockDailyMean({...opts,measure:'shares'}):stockVolumeSma(opts)
      return {n,segments,reason}
    }):empty,[id,range,history,points,dayMode,hasLegacyMean])
    const perf=useMemo(()=>legacyRegular?periodMove({symbol:id,range,history,rows:points}):null,[id,range,history,points,legacyRegular])
    const dayPerf=useMemo(()=>dayMode?[5,20,60].map(n=>({n,result:stockDailyMove({symbol:id,range,history,rows:points,period:n})})):null,[id,range,history,points,dayMode])
    const dayAsOf=dayPerf?.find(x=>x.result)?.result.ended
    const rangeLabel=getPeriodWindow(selection).window.label
    const bucketSummary=<span className="watch-market-bucket">{rangeLabel} · {barSpan?(view==='line'?'每点':'每根')+barSpan:'采样粒度待核'}</span>
    const historyWarning=!!(history?.historyIntegrityPending||history?.displayUnverifiedCalendarWindow||history?.refreshError||history?.isPartial||
      ['cached_on_error','stale_calendar','withheld'].includes(history?.coverageStatus))
    const historyAlert=history?.historyIntegrityPending?'历史成交待核验，受影响数据已隐藏':
      history?.displayUnverifiedCalendarWindow||history?.coverageStatus==='stale_calendar'?'历史交易日历待核验':
      history?.refreshError||history?.coverageStatus==='cached_on_error'?'历史刷新失败 · 保留可核快照':'历史区间仅部分覆盖'
    useEffect(()=>{setTab('price');show(false)},[id])
    const tabs=[['price','价格',priceRef],['session','分时',sessionsRef],['info','信息',infoRef],['sources','来源',sourceRef]]
    function selectTab(key,ref){
      setTab(key);if(key==='info')show(true)
      if(key==='sources'&&ref.current)ref.current.open=true
      ref.current?.focus({preventScroll:true});ref.current?.scrollIntoView({block:'start'})
    }
    return <div className="watch-market-detail">
      <header className="watch-market-header">
      <div className="watch-market-title" ref={priceRef} tabIndex={-1}>
        <button className="watch-back" aria-label="返回自选列表" onClick={()=>backTo('watchlist')||go('watchlist')}><span aria-hidden="true">←</span></button>
        <div className="watch-market-identity">
          <h2 data-page-title="" tabIndex={-1}>{id} <small aria-hidden="true">美股</small></h2>
          <p><span className={'watch-market-phase'+(sessionLive?' live':'')}><i aria-hidden="true"/>{sessionName(q?.marketNow)}</span>{q?.name&&<span className="watch-market-name">{q.name}</span>}</p>
        </div>
        <Membership client={client} id={id} value={value} apply={apply}/>
      </div>
      <nav className="watch-market-tabs" aria-label="个股详情章节">
        {tabs.map(([key,label,ref])=><button key={key} aria-current={activeTab===key?'true':undefined} onClick={()=>selectTab(key,ref)}>{label}</button>)}
      </nav>
      </header>
      <div className="watch-market-hero"><div className="watch-market-quote"><small>最近成交 · {sessionName(q?.session)}</small>
        <p className="watch-hero-price">{money(quote.price)} {quote.price!==null&&<span>USD</span>}</p>
        <p className={'watch-change '+tone(quote.change)} aria-label="变动">{quote.change===null||quote.percent===null?'暂无已核对基准':sign(quote.change)+' USD / '+sign(quote.percent)+'%'}</p>
        <small className="watch-market-observation">成交 {hasEasternSuffix?<>{observedStamp.slice(0,-3)} <span className="watch-market-time-zone">美东</span></>:observedStamp}{quoteStatusParts.length>0&&<>{' '}<span className="watch-market-observation-state">
          {quoteStatusParts.map((part,i)=><React.Fragment key={i}>{i>0&&<wbr/>}<span className="watch-market-observation-phrase">{i===0?'·\u00a0':''}{part}</span></React.Fragment>)}
        </span></>}</small>
        {quoteFailed&&!q?.invalidateQuote&&<small role="status" className="watch-quote-warning">{quote.price!==null?'报价刷新失败，显示上次有效成交。':'报价刷新失败，暂无有效成交。'}</small>}
      </div>
      <section aria-label="日度指标" className="watch-market-stats">
        <dl>{fields.map(([k,v,help])=><div key={k} data-watch-day-volume={help?'':undefined}><dt title={help}>{k}</dt><dd>{chartAmount(v)}</dd></div>)}</dl>
      </section>
      <div className="watch-market-price-meta" aria-label="报价时间与状态">
        <small>{q?.exchange?'上市地 '+q.exchange+' · ':''}Alpaca IEX</small><small title={sessionLabel}>{sessionLabel}</small>
      </div></div>
      <section className="watch-section watch-market-history" aria-label="价格与成交量">
        <div className="watch-market-toolbar has-period-picker">
          <PeriodControls selection={selection} results={results} actualDataState={actual}
            onChange={({periodId,windowId})=>setPeriod({id,periodId,windowId})}
            actions={<div className="wp-actions" role="group" aria-label="图窗与样式">
              {canWindow&&<button className="watch-market-window" aria-label={dayMode?'仅显示近35根日K':'仅显示局部图窗'}
                title={recent?'显示全部已加载数据':'切回可拖动图窗'} aria-pressed={recent} onClick={()=>setViewWindow({scope,all:recent})}>{recent?(dayMode?'近35根':'局部图窗'):'全图窗'}</button>}
              <button className="watch-market-mode" aria-pressed={view==='line'} aria-label={view==='line'?'切换为K线':'切换为折线'} title={view==='line'?'切换为K线':'切换为折线'}
                onClick={()=>setView({scope,type:view==='line'?'candles':'line'})}>
                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">{view==='line'?<path d="M3 3v12m6-10v11m6-13v12M1.5 6h3v5h-3zm6 2h3v4h-3zm6-1h3v4h-3z" />:<path d="M2 3v12h14M3.5 12l4-4 3 2 5-6"/>}</svg>
              </button>
            </div>}/>
        </div>
        {historyWarning&&<p className="watch-market-native-warning" role="status">{historyAlert}</p>}
        {!historyWarning&&data.recoveryWarning&&<p className="watch-market-native-warning" role="status">{data.recoveryWarning}</p>}
        {historyWarning&&<div className="watch-market-inline"><Coverage history={history}/></div>}
        {/* Keep exact cursor history while hidden; only loading suspends, not a proved withdrawal. */}
        <MarketChart symbol={id} bars={points} range={range} interval={periodId} view={view} bucketSpan={barSpan} rangeLabel={rangeLabel}
          suspend={actual.mode==='loading'} exactBreaks={exactBreaks} derived={derived} lastBars={recent?count:null} allExplicit={viewWindow?.scope===scope&&viewWindow.all}
          affectedDates={history?.historyAffectedTradingDates} overlays={overlays} volumeOverlays={volumeOverlays} clearToken={clearToken}
          onWindowZoom={all=>setViewWindow({scope,all})}
          onPicked={setPicked} previousClose={periodId==='intraday'?quoteChartBaseline(history,q):null}/>
        {actual.shown?<>
          <div className="watch-market-indicators" role="group" aria-label="已核实收盘均线">
            {hasLegacyMean&&[5,20].map(n=><button key={n} aria-pressed={!!indicators[n]} onClick={()=>setIndicators(s=>({...s,[n]:!s[n]}))}
              title={dayMode?'最近 '+n+' 根经日界后再次取得的 IEX 原始日桶收盘价均值，不保证连续交易日':'最近 '+n+' 根连续已核实 IEX 桶的收盘均值'}>SMA {n}{dayMode?' 日K':''}</button>)}
            <small>{volumeCaption}</small>{!hasLegacyMean&&<small>暂无已核均线</small>}
            {picked&&<button className="watch-market-clear" onClick={()=>requestClear(n=>n+1)}>清除选点</button>}
          </div>
          {dayPerf?<section className="watch-market-observed-move" aria-label="已核日K首末原价比较">
            <div className="watch-market-observed-values">{dayPerf.map(({n,result})=><div key={n}>
              <small>{n}个日K</small><span className={'watch-change '+(result?tone(result.value):'flat')}
                title={result?result.started+' '+money(result.firstClose)+' → '+result.ended+' '+money(result.lastClose)+' USD；非连续交易日或全市场':'没有足够的可核原始日桶端点'}>{result?sign(result.value)+'%':'—'}</span>
            </div>)}</div>
            <small>{bucketSummary} · IEX原价、未复权不含息{dayAsOf?' · 至 '+dayAsOf:' · 资料不足'}</small>
          </section>:legacyRegular?<div className="watch-market-performance" aria-label="本图首末已核收盘">
            <small>{bucketSummary} · 本图首末已核收盘</small>
            {perf?<><strong className={'watch-change '+tone(perf.value)}>{sign(perf.value)}%</strong><small>{marketStamp(perf.first)} → {marketStamp(perf.last)}</small></>:<small>暂不可比</small>}
          </div>:<p className="watch-market-performance">{bucketSummary}</p>}
          <details className="watch-market-coverage"><summary>历史覆盖与图表口径</summary>
            {!historyWarning&&<Coverage history={data.data}/>}
            <p>{[data.data.source,data.data.feed,data.data.adjustment].filter(Boolean).join(' / ')}。股数与价格共用时间轴，缺值不补零。</p>
            {overlays.map(({n,reason})=><p key={n}>SMA {n}{dayMode?' 日K':''} · {reason||(dayMode?'最近有核实来源的已结束日桶收盘价算术均值，不保证连续交易日。':'最近连续已核实收盘桶的简单平均。')}</p>)}
            <p>单交易日内，分时和 1 分钟 K 线共用 IEX 常规时段数据。选择 15 分、1 小时或 4 小时后，从美东开盘时刻起合并。盘前和盘后成交只更新对应报价。</p>
            <p>盘中暂记仅反映已收到的成交，股数待分钟线核对。未定稿的成交不参与已核均线和区间涨跌计算。拖动查看历史，点“回到最新”恢复跟随。</p>
            <p>5 分图使用常规时段的 5 分钟线。量柱表示每根 K 线的成交股数，均 5 和均 10 按根数计算。</p>
            {dayMode?<p>日K是美东日期的 IEX 供方原始桶，未复权（拆股会影响原价对比）；不是官方收盘。日量按供方规则聚合，未另筛常规时段，不代表全市场股数。日K均线、量均和首末原价变化只用日界后再次取得凭据的已结束日桶；均量按 5／10 根可核日桶，不代表连续交易日。待订正或缺股数不补。</p>:
              derived?<p>本档只画已核实的常规时段基础桶所能组成的观察。未结束、源覆盖落后、缺口、短交易尾段及扣留桶不补为整段，也不套用旧粒度的均线或区间涨跌。</p>:<p>分时量均 5／10 只用同一美东交易日内连续、已核实并结束的对应 IEX 分钟桶股数；例如 1周的均5是 5 根 5 分钟桶。缺量、待核或不满根数时不画该段。周K与月K暂不计算均线。</p>}
            {canWindow&&<p>拖动只查看此范围内已加载的实际观察桶，不读取更早数据。局部图窗按观察桶排布，间距不表示连续时间；缺口会标记或断开。全图窗按自然时间排布，均值及原价比较仍用所选范围内完整可核的样本。</p>}
            <p>粒度与回看范围是两个独立选择。同一美东交易日内缺桶、尚未结束或待重核时不跨接。VWAP 缺少可核加权数据，暂不支持；不从 OHLC 代算。</p>
          </details>
        </>:null}
      </section>
      <section className="watch-market-anchor" ref={sessionsRef} tabIndex={-1} aria-label="分时">
        {q?<Sessions q={q} live={sessionLive}/>:<p className="watch-muted">暂未取得可核实的分时成交。</p>}
      </section>
      <section className="watch-market-anchor" ref={infoRef} tabIndex={-1} aria-label="公司信息">
        <Week52 id={id} client={client} refresh={refresh}/>
        <button onClick={()=>show(!more)} aria-expanded={more}>公司资料与新闻</button>{more&&<MoreInfo client={client} id={id}/>}
      </section>
      <details className="watch-market-scope watch-market-anchor" ref={sourceRef} tabIndex={-1}><summary>行情口径与来源</summary>
        <p>美国股票。上市地与成交来源不同；Alpaca IEX 是单一交易所，非全市场。</p>
        <p>右列开、高、低与股数来自同一美东交易日的 IEX 供方日桶。股数是日累计快照，未提供单独快照时刻，不以最近成交时刻代替；未拆分盘前、常规、盘后，不是滚动 24 小时或全市场成交量。</p>
        {(volumeDay||quote.baselineDay)&&<p>{volumeDay?'股数快照对应美东交易日 '+volumeDay+'。':''}{quote.baselineDay?' 前收交易日 '+quote.baselineDay+'，主价变动相比该同源前收。':''}</p>}
        {macroNotice}
      </details>
    </div>
  }
  function Editor({value,client,apply,close}){
    const [base,setBase]=useState(value),[draft,setDraft]=useState(()=>value.symbols.slice()),[q,search]=useState(''),[term,setTerm]=useState('')
    const [pending,setPending]=useState(false),[error,err]=useState(''),[conflict,setConflict]=useState(null)
    const drag=useRef(-1),controller=useRef(null),busy=useRef(false)
    useEffect(()=>()=>controller.current?.abort(),[])
    useEffect(()=>{const t=setTimeout(()=>setTerm(q.trim().slice(0,80)),200);return ()=>clearTimeout(t)},[q])
    const result=useData(term,s=>client.search(term,s))
    const candidates=result.data?.items||[]
    async function save(){
      if(busy.current||conflict)return
      const c=controller.current=new AbortController();busy.current=true;setPending(true);err('')
      try{const out=await client.put({version:base.version,symbols:draft},c.signal)
        if(!validList(out))throw Error()
        if(!c.signal.aborted)apply(out)
      }catch(e){if(c.signal.aborted)return;err(errorLabel(e));if(e.status===409){
        let remote=e.body;if(!validList(remote))try{remote=await client.list(c.signal)}catch{}
        if(!c.signal.aborted)setConflict(validList(remote)?remote:{unavailable:true})
      }}finally{busy.current=false;if(!c.signal.aborted)setPending(false)}
    }
    return <div className="watch-editor"><h3>管理自选</h3><label>搜索美股代码或公司名<input type="search" value={q} maxLength={80} onChange={e=>search(e.target.value)} autoComplete="off"/></label>
      {term&&term===q.trim()&&<div className="watch-results">{result.error?<p>{result.error}</p>:!result.data?<p>搜索中…</p>:!candidates.length?<p>没有找到匹配股票</p>:candidates.filter(x=>symbolOK(x.symbol)).slice(0,30).map(x=><button key={x.symbol} disabled={pending||draft.length>=100||draft.includes(x.symbol)} onClick={()=>setDraft(d=>d.includes(x.symbol)?d:[...d,x.symbol])}><b>{x.symbol}</b> {x.name} · {x.exchange||x.market} {draft.includes(x.symbol)?'已加入':'＋'}</button>)}</div>}
      <ol>{draft.map((s,i)=><li key={s} draggable={!pending} onDragStart={()=>{drag.current=i}} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!pending)setDraft(d=>move(d,drag.current,i));drag.current=-1}} onDragEnd={()=>drag.current=-1}><b>{s}</b><button disabled={pending||i===0} aria-label={'上移 '+s} onClick={()=>setDraft(d=>move(d,i,i-1))}>↑</button><button disabled={pending||i===draft.length-1} aria-label={'下移 '+s} onClick={()=>setDraft(d=>move(d,i,i+1))}>↓</button><button disabled={pending} aria-label={'移除 '+s} onClick={()=>setDraft(d=>d.filter(x=>x!==s))}>移除</button></li>)}</ol>
      {error&&<p role="alert">{error}。未保存的修改仍保留。</p>}
      {conflict&&!conflict.unavailable&&<button onClick={()=>{setBase(conflict);setDraft(conflict.symbols.slice());setConflict(null);err('')}}>放弃草稿，载入其他设备的版本</button>}
      <div className="watch-tools"><button disabled={pending||!!conflict} onClick={save}>保存列表</button><button disabled={pending} onClick={()=>setDraft(base.symbols.slice())}>撤销全部修改</button><button disabled={pending} onClick={close}>取消</button></div>
    </div>
  }
  function Private({id,detail,go,macroNotice,setDenied}){
    const client=useMemo(()=>privateSession(createClient(),()=>{
      clearPrivateChartMemory()
      setDenied(true)
    }),[setDenied])
    const [v,save]=useState(null),[err,setErr]=useState(''),[refresh,retry]=useState(0),[edit,setEdit]=useState(false),[amount,flip]=useState(false)
    const [visible,setVisible]=useState(()=>new Set()),reportVisible=React.useCallback((symbol,isVisible)=>setVisible(old=>{
      if(old.has(symbol)===isVisible)return old
      const next=new Set(old);if(isVisible)next.add(symbol);else next.delete(symbol);return next
    }),[])
    const [color,setColor]=useState(colorPreference)
    const symbols=v?.symbols||empty
    const pick=detail?(id?[id]:[]):[...symbols.filter(s=>visible.has(s)),...symbols.filter(s=>!visible.has(s))]
    const quotes=useQuotes(client,detail?(id?[id]:[]):symbols,refresh,pick)
    useEffect(()=>{const c=new AbortController()
      client.list(c.signal).then(x=>{if(!validList(x))throw Error();if(!c.signal.aborted){save(x);setErr('')}}).catch(e=>{if(!c.signal.aborted){if([401,403].includes(e.status))save(null);setErr(errorLabel(e))}})
      return ()=>c.abort()
    },[client,refresh])
    const open=React.useCallback(symbol=>go('stock',symbol,undefined,'watch-'+symbol),[go])
    const toggle=React.useCallback(()=>flip(x=>!x),[])
    const anchors=symbols.map(x=>'watch-'+x)
    const landing=useCollectionReturn(React,detail?null:'watchlist',anchors,anchors,!v&&!err)
    const times=Object.values(quotes.rows).map(q=>Date.parse(q.receivedAt)).filter(Number.isFinite)
    const controls=<div className="watch-meta">{!detail&&<span>私人行情 · {quotes.label}</span>}<label className="watch-palette">涨跌配色 <select aria-label="涨跌配色" value={color} onChange={e=>{setColor(e.target.value);saveColor(e.target.value)}}><option value="green-up">绿涨红跌（默认）</option><option value="red-up">红涨绿跌</option></select></label><button onClick={()=>retry(r=>r+1)}>重新同步</button></div>
    return <section className={'panel watch'+(detail&&id?' watch-private-detail':'')} ref={landing.ref} data-watch-colors={color}>{!detail&&controls}
      {err&&<p role="status">{err}。{v?'保留本页最后读取的列表。':'未载入私人列表。'}</p>}
      {detail?(id?<Detail id={id} sessionLabel={quotes.label} sessionLive={quotes.active.includes(id)} syncDetail={quotes.syncDetail} macroNotice={macroNotice} q={quotes.rows[id]} quoteFailed={quotes.quoteFailures[id]} client={client} live={quotes.bars[id]} recovery={quotes.recovery} signals={quotes.historySignals[id]} refresh={refresh} go={go} value={v} apply={save}/>:<><p>股票代码无效</p><button onClick={()=>go('watchlist')}>返回自选列表</button></>):
      <><div className="watch-head"><div><small>个人市场观察</small><h2 data-page-title="" {...landing.heading}>我的自选</h2>{landing.message&&<p id={landing.messageId} role="status">{landing.message}</p>}</div>{v&&!edit&&<button onClick={()=>setEdit(true)}>管理自选</button>}</div>
      {edit&&v?<Editor client={client} value={v} apply={x=>{save(x);setEdit(false);setErr('')}} close={()=>{setEdit(false);retry(x=>x+1)}}/>:
      !v?<p>{err?'没有可显示的列表':'读取列表中…'}</p>:!symbols.length?<p>还没有自选股。打开「管理自选」，搜索并添加第一只股票。</p>:
      <ul className="watch-rows">{symbols.map(s=><QuoteRow key={s} id={s} q={quotes.rows[s]} quoteFailed={quotes.quoteFailures[s]} live={quotes.bars[s]} signals={quotes.historySignals[s]} active={quotes.active.includes(s)} client={client} open={open} amount={amount} toggle={toggle} reportVisible={reportVisible} refresh={refresh}/>)}</ul>}
      {!edit&&v&&<p className="watch-muted">价格来自私有服务；单一交易所的成交不代表全市场。{times.length?'最近接收：'+timeLabel(new Date(Math.max(...times)).toISOString()):'尚无已验证的行情时间。'}</p>}</>}
      {detail&&<div className="watch-market-actions" aria-label="私有行情设置">{controls}</div>}
      {/* Macro sync is independent of stock quotes. Never insert its late
          notification above a touchable, already visible private list. */}
      {!detail&&macroNotice}
    </section>
  }
  function AccessGate(props){
    const [denied,setDenied]=useState(false),[checking,setChecking]=useState(false),pending=useRef(null)
    useEffect(()=>()=>pending.current?.abort(),[])
    if(!denied)return <Private {...props} setDenied={setDenied}/>
    // Unmount all restricted panels. Never reveal a previous watchlist, chart
    // or quote while a fresh same-origin permission check is outstanding.
    async function retry(){
      if(pending.current)return
      const controller=pending.current=new AbortController()
      setChecking(true)
      try{
        const list=await createClient().list(controller.signal)
        if(!controller.signal.aborted&&validList(list))setDenied(false)
      }catch{/* Keep the gate closed on network failure or renewed denial. */}
      finally{
        pending.current=null
        if(!controller.signal.aborted)setChecking(false)
      }
    }
    return <section className="panel watch">
      <h2 data-page-title="" tabIndex={-1}>私人行情</h2>
      <p role="alert">无访问权限。请恢复私有服务访问权限后重新同步。</p>
      <button type="button" disabled={checking} onClick={retry}>{checking?'正在核验权限…':'重新同步'}</button>
      <button type="button" onClick={()=>props.go('home')}>返回市场总览</button>
    </section>
  }
  return function Watchlist({page,focus,go,macroNotice}){
    if(!privateMode())return <section className="panel watch"><small>个人市场观察</small><h2 data-page-title="" tabIndex={-1}>私人自选股</h2><p>此公开页面不连接行情服务。请从你的 Mac 私有站点打开自选股。</p><button onClick={()=>go('home')}>返回市场总览</button></section>
    return <AccessGate detail={page==='stock'} id={symbolOK(focus)?focus:''} go={go} macroNotice={macroNotice}/>
  }
}

import {isNvdaRoute} from './nvdaRoute.js'
import {createWatchlist} from './watchlistView.jsx'
import {stockFrames} from './stockResearch/marketPanels.jsx'
import {createStockViews} from './stockDirectoryView.jsx'
import {privateMode,symbolOK} from './watchlist.js'
import {hasStudyDeparture,createVisitControls,backTo,factorReturnReceipt,visitIdentity} from './visit.js'
import {createAtlas} from './atlas.jsx'
import {searchGroups,filterMarketRows,searchIdentity,parseCalendarQuery} from './search.js'
import {createEvidence} from './evidenceView.jsx'
import {createReport} from './report.jsx'
import {createReader,createSnapshotRefresh,startupInterrupted} from './refresh.js'
import {reviewStory} from '../lib/news.js'
import {headlineGuide,headlineTerms} from '../lib/headlines.js'
import {createNewsFeed} from './newsFeed.jsx'
import {revealFocus} from './focus.js'
import {createSources} from './sources.jsx'
import {fedLiquidityState,fedRatePoints,readMarketSeries} from './market.js'
import {createLiveSpot} from './spotView.jsx'
import {createBtcEvidence} from './btcEvidence.jsx'
import {createHome} from './home.jsx'
import {createGlobalMarkets} from './globalMarketsView.jsx'
import {createNavigation,isTrackingRoute} from './navigation.jsx'
import {createNvdaResearch} from './nvdaResearch.jsx'
import {createTracking} from './trackingView.jsx'
import {createStudy} from './study.jsx'
import {observeGoldDollar,currentGoldDollar,interruptGoldDollar} from './goldDollar.js'
import {createRouter,deskId,readRoute,replayAxis} from './state.js'
import {createDialogs} from './dialogs.jsx'
import {createComparison} from './comparison.jsx'
import {createCalendar} from './calendar.jsx'
import {storyRelease} from './eventContext.js'
import {createStoryRelease} from './storyRelease.jsx'
import {createStoryMarket} from './storyMarket.jsx'
import {createReplay} from './replay.jsx'
import {releaseCalendar} from './releaseStudy.js'
import {createReleaseView} from './releaseView.jsx'
import {createReleaseNews,createStoryReleaseLink} from './releaseNews.jsx'
import {createHistoryChart} from './historyChart.jsx'
export {events} from '../lib/events.ts'
export {expandFrozenMarket} from './frozenMarket.js'

// Adapter for the existing single-file dashboard. Reuse its React instance,
// chart renderer, source links and the exact calendar / replay catalog.
export function createViews(api) {
  const {React, pages} = api
  // Keep every scenario in the document for wider screens. On small screens
  // the current path and its reverse remain outside the disclosure.
  function GraphTopics({topics,current,compact,choose}) {
    const [open,setOpen]=React.useState(false)
    const trigger=React.useRef(null)
    const id=React.useId()
    function close() {
      setOpen(false)
      trigger.current?.focus({preventScroll:true})
    }
    return <div className={compact?'':'graphTopics'} onKeyDown={e=>{
      if (e.key==='Escape' && open) close()
    }}>
      {!compact && <button className="graphPicker" type="button" ref={trigger}
        aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>
        {open?'收起情景':'更换情景'} · {topics.length} 项 <span aria-hidden="true">{open?'▴':'▾'}</span>
      </button>}
      <div className="wrap pills" id={id}>
        {(compact?topics.slice(0,4):topics).map(item=>
          <button key={item.topic} type="button" aria-pressed={item.topic===current}
            onClick={()=>{if (open) close();choose(item.topic)}}>{item.name}</button>)}
      </div>
    </div>
  }
  const sources=createSources(React)
  const {StorySource}=sources
  const offline=()=>location.protocol==='file:' || navigator.onLine===false
  function useMarketSeries(snapshot) {
    React.useEffect(()=>{stockFrames.accept(snapshot?.stockDisplay)},[snapshot])
    const [view,save]=React.useState(null)
    const [nowAtSync,setClock]=useBrowserTime()
    const [loading,setLoading]=React.useState(()=>!offline())
    const initial=React.useRef(null)
    const lifetime=React.useRef(null)
    const generation=React.useRef(0)
    // Responses from a request begun before an interruption may arrive
    // after a successful retry. Discard them before committing any data.
    function beginSync() {
      const id=generation.current
      const signal=initial.current?.signal
      return {signal,lifetime:lifetime.current?.signal,generation:id,active:()=>id===generation.current && !signal?.aborted}
    }
    const setLocal=React.useCallback((failed,reason)=>{
      // One initial deadline, even if a manual sync overlaps startup. Only
      // the first completion can commit. Subsequent refreshes keep the UI.
      initial.current?.abort(reason)
      initial.current=null
      setLoading(false)
      const local=failed || offline()
      if (local) generation.current++
      const now=Date.now()
      setClock(now)
      save(old=>{
        if (local) return {...old,local,goldWindow:interruptGoldDollar(old.goldWindow,old.series,now)}
        if (!old.local) return old
        return {...old,local,goldWindow:{...old.goldWindow,reason:'同步已恢复，等待两项新报价'}}
      })
    },[])

    // Keep the observation clock at the app level, including on other routes.
    // Apply a pause or expiry before painting the market and its alert count.
    const now=Date.now(), tick=performance.now()
    const changed=view?.snapshot!==snapshot
    const series=changed ? readMarketSeries(snapshot) : view.series
    const local=view?.local || offline()
    let goldWindow=currentGoldDollar(view?.goldWindow,now,tick)
    if (local && (changed || !view?.local)) goldWindow=interruptGoldDollar(goldWindow,series,now)
    else if (changed) goldWindow=observeGoldDollar(goldWindow,series,now,tick)
    if (changed || view.goldWindow!==goldWindow || view.local!==local)
      save({snapshot,series,local,goldWindow})

    React.useEffect(()=>{
      const mounted=new AbortController()
      lifetime.current=mounted
      const lost=()=>setLocal(true,startupInterrupted)
      window.addEventListener('offline',lost)
      return ()=>{
        window.removeEventListener('offline',lost)
        mounted.abort()
      }
    },[setLocal])

    // Arm before the app's first sync effect. Bound version lookup, body
    // reads and validation together, even if a fetch never resolves.
    React.useEffect(()=>{
      if (!loading) return
      const controller=new AbortController()
      initial.current=controller
      const timer=setTimeout(()=>{
        if (initial.current===controller) setLocal(true,startupInterrupted)
      },8000)
      return ()=>{
        clearTimeout(timer)
        controller.abort()
      }
    },[loading,setLocal])

    const {until,deadline}=goldWindow
    React.useEffect(()=>{
      if (!until) return
      let timer
      function check() {
        clearTimeout(timer)
        const wall=Date.now(), elapsed=performance.now()
        const remaining=Math.min(until-wall,deadline-elapsed)
        if (remaining>0) timer=setTimeout(check,Math.ceil(remaining))
        save(old=>{
          const next=currentGoldDollar(old.goldWindow,wall,elapsed)
          return next===old.goldWindow ? old : {...old,goldWindow:next}
        })
      }
      check()
      document.addEventListener('visibilitychange',check)
      window.addEventListener('pageshow',check)
      return ()=>{
        clearTimeout(timer)
        document.removeEventListener('visibilitychange',check)
        window.removeEventListener('pageshow',check)
      }
    },[until,deadline])
    return {series,goldWindow,now:nowAtSync,loading:loading && !local,local,setLocal,beginSync}
  }
  pages.watchlist='自选股'; pages.stock='个股详情'
  if (privateMode() && Array.isArray(api.links) && !api.links.some(([page])=>page==='watchlist')) api.links.push(['watchlist','自选股',api.CompareIcon])
  const Watchlist=createWatchlist(React)
  if (!privateMode()) {
    pages.stocks='股市'
    pages['market-stock']='公开个股资料'
    if (Array.isArray(api.links) && !api.links.some(([page])=>page==='stocks')) {
      const start=api.links.findIndex(([page])=>page==='btc')
      api.links.splice(start<0?api.links.length:start,0,['stocks','股市',api.CompareIcon])
    }
  }
  // The shell reads its heading from this table on each route render.
  pages.home='市场总览'
  const assetTitle=pages.asset
  if (assetTitle) Object.defineProperty(pages,'asset',{enumerable:true,configurable:true,
    get:()=>{
      const hash=globalThis.location?.hash || ''
      if (isNvdaRoute(hash)) return '英伟达研究台'
      if (isTrackingRoute(hash)) return '研究跟踪'
      const [page,focus,query]=readRoute(hash)
      return page==='asset' && deskId(focus,query) ? '全球市场' : assetTitle
    }})
  const useRoute = createRouter(React, pages)
  // Only a mounted stock list can offer its in-memory filter to the site search.
  const stockFilter={current:null}
  const {Search,ChartDialog,Modal,useSearchLanding,useSearchSession,isSearchShortcut} = createDialogs({...api,stockFilter})
  const visits=createVisitControls(React)
  const NewsFeed=createNewsFeed(React,visits,sources.NewsStatus)
  const {StockDirectory,StockDetails,PublicStockPages,keepPublicStockDirectory}=createStockViews(React,stockFilter)
  const Atlas=createAtlas({...api,useValue:visits.useValue})
  const Comparison = createComparison({...api,ChartDialog})
  const Calendar = createCalendar({...api,calendarRows:releaseCalendar})
  const ReleaseView=createReleaseView({...api,ReleaseNews:createReleaseNews(React)})
  const StoryReleaseLink=createStoryReleaseLink(React)
  const StoryMarket = createStoryMarket(api)
  const StoryRelease = createStoryRelease(React)
  const LiveSpot=createLiveSpot({React,Modal})
  const {GlobalMarkets,GlobalGroups,MarketLink}=createGlobalMarkets(React)
  const Home=createHome({...api,Comparison,Calendar,LiveSpot,GlobalGroups})
  const Navigation=createNavigation({...api,Modal})
  const evidence=createEvidence({...api,MarketLink})
  const {Tracking,openTracking,ResearchRecorder}=createTracking({React,Modal})
  const NvdaResearch=createNvdaResearch(React)
  function Asset(props) {
    if (isNvdaRoute(location.hash)) {
      const stock=history.state?.tidalFrom?.page==='market-stock'
      const from=stock?'market-stock':'asset'
      const returnButton=<button type="button" className="textlink contextReturn" onClick={()=>backTo(from) ||
          (stock ? props.go('market-stock','NVDA') : props.go('asset','tracking'))}>
          <span aria-hidden="true">← </span>返回{stock?'NVDA 个股详情':'研究跟踪'}
        </button>
      return <ResearchRecorder key={visitIdentity()} calendar={props.calendar} m={props.m}>
        {(onRecord,recordStatus,clearRecordStatus)=>
          <NvdaResearch {...props} returnButton={returnButton} {...{onRecord,recordStatus,clearRecordStatus}}/>}
      </ResearchRecorder>
    }
    if (isTrackingRoute(location.hash)) return <Tracking key={visitIdentity()} go={props.go} calendar={props.calendar} m={props.m}
      feed={props.feed} batchState={props.batchState}/>
    const id=deskId(props.focus,props.query)
    return id ? <GlobalMarkets {...props} id={id}/> : <evidence.Asset {...props}/>
  }
  const readStore=createReader()
  const useSnapshotRefresh=createSnapshotRefresh(React,readStore)
  const Report=createReport({...api,readStore},evidence)

  // The embedded snapshot may be days old. Check its age on the first
  // render, including when offline, before effects or a refresh can run.
  function useBrowserTime() {
    const [now,setNow]=React.useState(Date.now)
    React.useEffect(()=>{
      const timer=setInterval(()=>setNow(Date.now()),30000)
      return ()=>clearInterval(timer)
    },[])
    return [now,setNow]
  }

  function isPrivateMarketView(page,focus) {
    return privateMode()&&(page==='watchlist'||(page==='stock'&&symbolOK(focus)))
  }
  function StockSnapshotNotice({notice,page}) {
    if(page==='watchlist')return <p className="store-notice watch-list-macro" role="status">宏观快照：{notice}</p>
    return <details className="store-notice watch-macro-notice">
      <summary aria-describedby="private-stock-macro-notice">宏观快照提示 <span>· 与个股报价分开</span></summary>
      <p id="private-stock-macro-notice" role="status">{notice}</p>
    </details>
  }

  const labels={graph:'传导图',atlas:'原指标',fed:'联储政策',asset:'行情详情',
    btc:'比特币分析',replay:'相似案例',sources:'数据与来源',story:'新闻详情',home:'市场总览',learn:'交易学习'}
  function ReturnLink({page,focus}) {
    if (page==='asset' && (isTrackingRoute(location.hash) || isNvdaRoute(location.hash))) return null
    const stored=history.state?.tidalFrom, from=stored?.page
    const needsFactorProof=!!stored && Object.hasOwn(stored,'factor')
    const factor=needsFactorProof ? factorReturnReceipt() : null
    const label=stored?.release && from==='replay' ? '历史复盘' : labels[from]
    // The news, replay, sector and archived-evidence views already provide
    // contextual return controls with safe fallbacks for direct entry.
    if (!label || (from==='learn' && !hasStudyDeparture()) ||
        (needsFactorProof && (!factor || page!=='asset' || focus!==factor.source.mark.id)) ||
        stored?.trigger==='global-search' || (page==='replay' && focus==='similar') ||
        (page==='cross' && focus==='sectors')) return null
    return <button className="textlink contextReturn" onClick={()=>backTo(from,factor)}>← 返回{label}</button>
  }
  function Headline({story, go, label, m, context, now}) {
    const terms=headlineTerms(story)
    const guide=story.title===story.raw && headlineGuide(story.source,story.raw)
    return <><section className="panel story" onFocus={e=>revealFocus(e.target)}>
      <div className="head row">
        <button className="textlink" onClick={()=>backTo('news') || go('news')}>← 返回财经新闻</button>
        <span className="stars">{'★'.repeat(story.score)}</span>
      </div>
      <h1 data-page-title tabIndex={-1}>{story.title}</h1>
      {story.raw && story.title!==story.raw && <details>
        <summary>标题译文 · 展开英文原题</summary><p lang="en">{story.raw}</p>
      </details>}
      <StorySource key={story.url} story={story}/>
      <span className="tag">{story.label || label || '综合'}</span>
      <StoryReleaseLink story={story} go={go}/>
      <p className="desc">仅收录标题，全文待核验。</p>
      {guide && <p className="headlineTerms"><strong>读题提示 · 关键词</strong>　{guide}</p>}
      {terms && <p className="headlineTerms"><strong>缩写常见释义</strong>　{terms}</p>}
      {story.check && <><h2>核验要点</h2><p>{story.check}</p></>}
    </section>
    {context && <StoryMarket {...{m,story,context,now}}/>}
    </>
  }

  function findSearch(series,stories,query,context={}) {
    const groups=searchGroups({links:api.links,series,indicators:api.indicators,stories,headlineTerms,
      calendar:[...(api.events ?? []),...releaseCalendar(context.calendar)],now:context.now},query)
    // A date notice isn't a result: leave matching stories clickable and don't
    // count the notice or give it a keyboard target in the paginated groups.
    const {kind,words}=parseCalendarQuery(query)
    let notice
    if (kind==='invalid') notice='日期无效，请检查年月日'
    else if (kind==='date' && !groups.some(group=>group.kind==='calendar'))
      notice=context.loading || context.batchState==='pending' ? '正在读取日历…'
        : words.length ? '当前日历未收录这一天与关键词匹配的事件' : '当前日历未收录这一天的事件'
    if (notice) groups.push({kind:'calendar-notice',matches:[],notice,invalid:kind==='invalid'})
    return groups
  }
  return {BtcEvidence:createBtcEvidence(api),Watchlist,StockDirectory,StockDetails,PublicStockPages,keepPublicStockDirectory,StockSnapshotNotice,isPrivateMarketView,Search,Atlas,findSearch,filterMarketRows,searchIdentity,useSearchLanding,useSearchSession,isSearchShortcut,Navigation,Home,ReturnLink,fedLiquidityState,fedRatePoints,...visits,NewsFeed,
    useMarketSeries,useRoute,Comparison,GraphTopics,Calendar,Headline,StoryMarket, StoryRelease, storyRelease,
    ...sources,useSnapshotRefresh,...createHistoryChart(React,api.Chart),
    ...createStudy({...api,openTracking}),...createReplay({...api,Modal,ReleaseView}),reviewStory, headlineTerms, Report, Asset}
}

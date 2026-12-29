import {studyPicker} from './studyPicker.jsx'
import {chartIndicators,hourlyStudies} from './chartIndicators.js'
import initial from '../../content/stock-iex-start.json'
import {createIexCache,publicIexUrl} from './publicIexModel.js'
import {createMarketChart} from '../watchMarketChart.jsx'
import {regularBreaks,findPeriod} from '../watchPeriodPresentation.js'
import {deskMeans,deskPeriods} from './deskPeriods.js'
import {longSeries,longMeans} from './longPeriods.js'
import {useHistoryFeed} from './historyFeed.js'
import {maxPages,useEarlierWeeks,pageSeries} from './historyPages.js'
import {useFullHistory,supportsFullHistory} from './fullHistory.js'
import {mergeFullHistory,fullStudies} from './fullHistoryModel.js'
import {fullHistoryViews} from './fullHistoryViews.jsx'
import {useArchiveWindow,quarterText} from './archiveWindow.js'
import {dismissesQuoteMenu} from './stockQuote.jsx'
import {useSessionFeed} from './sessionFeed.js'
import {marketPhase} from './marketClock.js'
import {nightDay} from './nightDirectory.js'
import {completedDay,dailyNotice,useDailyFeed} from './dailyFeed.js'
import {selectPublicQuote,sessionValues} from './publicQuote.js'
import {sessionName} from '../watchlist.js'
import {sessionSeries,sessionWeek,sessionMeans} from './sessionModel.js'
import {sessionViews} from './sessionViews.jsx'
import {onPublicSite} from './boardModel.js'
import {boardIcons} from './boardIcons.jsx'
import {marketStamp} from '../watchMarketDetailModel.js'
import {quoteChartBaseline} from '../watchChartModel.js'

const modes=[['line','分时'],['intraday','1分'],['5Min','5分'],['15Min','15分'],['1Hour','1小时'],['4Hour','4小时'],
  ['1Day','日K'],['1Week','周K'],['1Month','月K']]
const rangeNames={'1D':'单日','1W':'近7天','1M':'1个月','3M':'3个月','6M':'6个月',YTD:'今年','1Y':'1年','3Y':'3年','5Y':'5年',ALL:'全部'}
const allowed={'1Day':['1M','3M','6M','YTD','1Y'],'1Week':['1Y','3Y','5Y'],'1Month':['1Y','3Y','5Y','ALL']}
const ranges=id=>allowed[id]??(id==='line'||id==='intraday'?['1D']:['1D','1W'])
const hourly=id=>id==='1Hour'||id==='4Hour'
// The IEX archive has a daily bar here but no one- or five-minute bars.
const outageDay='2025-03-10'
const regularViewport=(id,range)=>range==='1W'&&(hourly(id)||id==='15Min')
const defaultRange=(id,regular)=>allowed[id]?.at(-1)??(regular&&(hourly(id)||id==='15Min')&&onPublicSite()?'1W':'1D')
const nyDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
function domain(rows,mode){
  if(!rows.length)return ''
  const format=row=>mode==='1Day'&&row.tradingDate?row.tradingDate:nyDay.format(Date.parse(row.time)).slice(0,mode==='1Month'?7:10)
  const start=format(rows[0]),end=format(rows.at(-1))
  return start===end?start:start+' — '+end
}

function currentTradeDay(now){
  const phase=marketPhase(now)
  if(phase==='overnight')return nightDay(now)
  if(phase==='closed')return completedDay(now)
  return phase==='unknown'?null:nyDay.format(now)
}
const publicQuote=id=>['regular','auto','all'].includes(id)
const empty=[]
const {startingPoint,receive}=createIexCache(initial)
export function createIexDisplay(React,Session){
  const Chart=createMarketChart(React)
  const Studies=studyPicker(React)
  const {FullHistoryControls,FullHistorySource}=fullHistoryViews(React)
  const {Picker,Summary,Coverage,Empty,Quote,Choices}=sessionViews(React)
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
    const {history,q,directory}=data
    // A sector round-trip reuses the chart's existing zoom/pan and cursor
    // memory. Restore only the last painted view, never an in-flight gesture.
    const {period:mode,setPeriod:choose,range:requestedRange,setRange,kind,setKind,indicators,setIndicators}=preferences
    const {session:choice,setSession}=preferences
    const [resume]=useState(()=>{
      const saved=preferences.resume
      return saved?.symbol===symbol&&saved.mode===mode&&saved.choice===choice&&saved.requestedRange===requestedRange?saved:null
    })
    // Explicit regular history has a separate source. Keep the
    // user's preference for the next interval that supports all sessions.
    const long=allowed[mode]?.includes(requestedRange)
    const requested=long?'regular':choice==='auto'?'all':choice
    const combined=requested==='all',single=!publicQuote(requested)
    const fetchWeek=requested!=='regular'&&requestedRange==='1W'
    const daily=useDailyFeed(React,active&&!single)
    const needsToday=!daily.overnight&&state!=='initial'&&(daily.postPhase||daily.rows[symbol]||q?.session==='regular'||q?.session==='pre')
    const previousFor=!fetchWeek&&requested==='overnight'?requested:null
    const delayed=useSessionFeed(React,symbol,active&&(requested!=='regular'||needsToday),fetchWeek,previousFor)
    // Archived daily OHLCV cannot be split back into individual feeds.
    // Drop the entire window immediately on an explicit source withdrawal.
    const packet=delayed.data
    const withdrawn=packet&&(packet.sessions.overnight===null||
      packet.previousClose===null&&['pre','regular','post'].every(id=>packet.sessions[id]===null))
    const fullPast=useFullHistory(React,symbol,active&&onPublicSite()&&!withdrawn,applyFull,resume?.full)
    const view=fullPast.current
    const current=useMemo(()=>single?null:selectPublicQuote({symbol,daily,q,history,directory,state,
      data:delayed.data,delayedState:delayed.currentState,postRow:delayed.postRow}),
      [single,daily,symbol,q,history,directory,state,delayed.data,delayed.currentState,delayed.postRow])
    const wrongDay=combined&&delayed.data&&delayed.data.tradeDate!==currentTradeDay(Date.now())
    const selected=useMemo(()=>requested==='regular'?null:
      fetchWeek&&!wrongDay&&(delayed.days||single)?sessionWeek(delayed.days,requested,mode):
      sessionSeries(wrongDay?null:delayed.data,requested,mode),
      [requested,mode,fetchWeek,single,wrongDay,delayed.days,delayed.data])
    // A returning IEX chart can render immediately from its verified cache.
    // An empty all-session placeholder during revalidation would discard its
    // zoom and selection. Switch back to all sessions as soon as verified.
    const priorFallback=React.useRef(!!resume?.fallback)
    React.useLayoutEffect(()=>{
      if(delayed.state!=='loading'||selected?.rows.length)priorFallback.current=false
    },[delayed.state,selected])
    const fallback=!view&&combined&&choice==='auto'&&(wrongDay||!selected.rows.length&&(delayed.state!=='loading'||priorFallback.current))
    const session=fallback?'regular':requested
    const multi=session!=='regular',week=multi&&fetchWeek
    const range=fallback&&mode==='1Day'?'1Y':requestedRange
    const extended=!multi&&range!=='1D'
    const full=session==='all',windowed=full&&mode!=='line'&&mode!=='1Day'
    const settlement=current?.settlement
    const dailyWarning=dailyNotice(daily,settlement)
    const after=current?.source==='SIP'&&!settlement
    const night=current?.source==='BOATS'
    // The header and chart marker share the same quote. The plotted candles
    // and their statistics continue to come from the chosen chart source.
    const latestQuote=useMemo(()=>single?sessionValues({symbol,session,data:delayed.data,
      days:delayed.days,summary:selected.summary}):current.values,
      [single,symbol,session,delayed.data,delayed.days,selected,current])
    const archive=useHistoryFeed(React,symbol,active&&extended)
    const [all,showAll]=useState(resume?.all??(multi&&!windowed||extended&&!allowed[mode]&&!regularViewport(mode,range)))
    const [autoFill,fill]=useState(resume?.autoFill??true)
    const [picked,pick]=useState(false)
    const reviewRef=React.useRef(null)
    const [clear,requestClear]=useState(0)
    const [wide,expand]=useState(false)
    const expandButton=React.useRef(null),root=React.useRef(null)
    const returnScroll=React.useRef(null)
    function toggleWide(){
      if(!wide)returnScroll.current=window.scrollY
      expand(!wide)
    }
    const [narrow,setNarrow]=useState(()=>window.innerWidth<650)
    const [scope,reset]=React.useReducer(n=>n+1,resume?.scope??0)
    const [viewport,resetViewport]=React.useReducer(n=>n+1,resume?.viewport??0)
    const [localSize,limit]=useState(resume?.localSize??null)
    const [manualSize,rememberSize]=useState(resume?.manualSize??null)
    const [startPan,setStartPan]=useState(resume?.startPan??0)
    // A transfer belongs to the first render of the new period only. Never
    // replay a cleared selection when the feed or the chart later remounts.
    React.useLayoutEffect(()=>{
      if(startPan?.review)setStartPan({capacity:startPan.capacity})
    },[startPan])
    const [archived,setArchived]=useState(!!resume?.past)
    const online=active&&extended&&onPublicSite()
    const pageView=online&&range==='1W'
    const historic=online&&(pageView||mode==='1Day'&&range==='1Y')
    const paging=pageView&&!archived
    const older=useEarlierWeeks(React,archive.data,mode,paging,pan=>{
      setStartPan(pan);showAll(false);limit(null);resetViewport()
    },archive.retry,resume?.older)
    const currentSeries=useMemo(()=>!extended?null:range==='1W'?pageSeries(archive.data,older.pages,mode):
      longSeries(archive.data,mode,range),[extended,archive.data,mode,range,older.pages])
    const quarterPan=React.useRef(null)
    const past=useArchiveWindow(React,archive.data,mode,historic,currentSeries,choice=>{
      // An explicit five-year jump starts at the oldest verified bar. A drag
      // across the rolling boundary keeps the previous edge in view.
      const pan=quarterPan.current?.target===choice?quarterPan.current.pan:
        choice==='back'?earlierPan():choice==='first'?{time:0,capacity:size,fraction:.25}:0
      setArchived(true);fill(false);setStartPan(pan);showAll(false);limit(null)
      requestClear(x=>x+1);reset();resetViewport()
    },resume?.past)
    const historical=!!past.data
    React.useLayoutEffect(()=>{if(!historical)setArchived(false)},[historical])
    const source=past.data??currentSeries
    const fresh=React.useId(),instance=resume?.instance??fresh
    React.useLayoutEffect(()=>{
      const chart=preferences.chart
      if(!chart||!active)return
      chart.current={symbol,mode,choice,requestedRange,fallback,instance,scope,viewport,all,autoFill,localSize,manualSize,
        startPan:startPan?.capacity?{capacity:startPan.capacity}:0,
        full:view,past:past.current,older:older.loaded}
      return ()=>{chart.current=null}
    })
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
        if(root.current?.querySelector('dialog[open],.quote-trigger[aria-expanded=true]'))return
        if(e.key==='Escape'){
          e.preventDefault();e.stopPropagation()
          if(picked)requestClear(n=>n+1)
          else expand(false)
          return
        }
        if(e.key!=='Tab')return
        const targets=Array.from(root.current.querySelectorAll('button:not(:disabled),select:not(:disabled),[tabindex="0"]')).filter(el=>el.getClientRects().length)
        const first=targets[0],last=targets[targets.length-1]
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
      }
      document.addEventListener('keydown',keys,true)
      return ()=>document.removeEventListener('keydown',keys,true)
    },[wide,active,picked])
    const interval=mode==='line'?'intraday':mode
    const periods=useMemo(()=>!multi&&history?deskPeriods(data):null,[data,history,multi])
    const merged=useMemo(()=>view?mergeFullHistory(view.data,view.manifest,mode,
      wrongDay||!delayed.data?empty:delayed.days??[delayed.data]):null,
      [view,mode,wrongDay,delayed.days,delayed.data])
    const result=merged??(multi?selected:extended?source:periods?.[interval]),rows=result?.rows||empty
    const missingDay=past.current?.quarter==='2025-01'&&rows[0]?.tradingDate<outageDay&&
      rows.at(-1)?.tradingDate>outageDay&&!rows.some(row=>row.tradingDate===outageDay)
    const emptyRange=!rows.length
    React.useLayoutEffect(()=>{
      if(emptyRange&&!startPan){reset();limit(null);showAll(multi&&!windowed||extended&&!allowed[mode]&&!regularViewport(mode,range))}
    },[emptyRange,extended,multi,startPan,mode,windowed])
    const breaks=useMemo(()=>multi||extended?result.breaks:regularBreaks(rows,result?.withheldBuckets),[multi,extended,rows,result])
    const mean=multi?sessionMeans:extended?longMeans:deskMeans
    const hours=hourly(mode)
    const weekHours=hours&&extended&&range==='1W'
    const weekMinutes=extended&&range==='1W'&&(mode==='5Min'||mode==='15Min')
    const means=useMemo(()=>merged?fullStudies(merged,indicators):weekHours?hourlyStudies(rows,indicators):({
      price:indicators.kind==='SMA'?[5,10,20].filter(n=>indicators[n]).map(n=>mean(rows,n)):
        chartIndicators(rows,indicators.kind,{periods:indicators[indicators.kind],breaks,
          regularMinutes:weekMinutes?{symbol,mode,affectedDates:result?.affectedDates}:null}),
      volume:[5,10].map(n=>mean(rows,n,'volume'))
    }),[merged,rows,indicators,mean,breaks,weekHours,weekMinutes,symbol,mode,result?.affectedDates])
    const status={initial:'内置快照',offline:'同步失败，保留上次快照',older:'已拦截旧数据',synced:'分钟同步'}[state]
    // Preserve the initial bar count while rotating or entering expanded mode.
    const compactView=React.useRef(narrow).current
    // The time span should change with the interval, not the candle width.
    const target=manualSize??(compactView?40:96)
    const size=windowed?(mode==='4Hour'?(compactView?14:22):target):!multi&&regularViewport(mode,range)?target:mode==='1Month'?(compactView?35:60):allowed[mode]?(compactView?42:110):(compactView?64:120)
    useEffect(()=>{
      if(!paging||!hours||!autoFill||older.state!=="idle"||archive.state!=="ready")return
      if(rows.length>0&&rows.length<target)older.load(null)
      else if(rows.length>=target&&rows.length<target*2)older.warm?.()
    },[paging,mode,hours,autoFill,rows.length,target,older.state,archive.state,archive.data])
    function viewportIntent(held){fullPast.intent();fill(false);older.intent(held);past.intent()}
    const appendMinutes=!multi&&onPublicSite()&&range==='1D'&&(mode==='5Min'||mode==='15Min')
    const singleDay=extended&&regularViewport(mode,range)&&periods?.[interval]?.rows?.at(-1)
    // Compare a real minute's start with the end of the last complete
    // historical candle. Retrieval times alone do not prove a newer trade.
    const newerDay=!historical&&singleDay&&Date.parse(singleDay.lastSourceTime)>=Date.parse(rows.at(-1)?.endTime)
    const browse=!multi&&!historical&&hours&&onPublicSite()&&(range==='1D'||!older.pages.length&&rows.length>2)
    const panSize=Math.max(2,Math.min(mode==='4Hour'?5:12,Math.floor(rows.length*.6)))
    function browseHistory(fraction){
      fill(false)
      setRange('1W');showAll(false);limit(null);setStartPan(fraction)
      requestClear(n=>n+1);reset()
    }
    function applyFull(id,pan){
      past.reset();setArchived(false)
      setSession('all');choose(id);setRange('1W')
      if(mode!==id)setKind('candles')
      setStartPan(pan);showAll(id==='1Day');limit(null);rememberSize(null)
      requestClear(n=>n+1);reset();resetViewport()
    }
    function returnFull(){
      fullPast.reset()
      setSession('all');setRange('1W')
      setStartPan(0);showAll(mode==='1Day');limit(null);rememberSize(null)
      requestClear(n=>n+1);reset();resetViewport()
    }
    function changeSession(id){
      if(id===choice&&!long&&!view){fullPast.intent();return}
      fullPast.reset()
      past.reset();setArchived(false);rememberSize(null)
      fill(true)
      setStartPan(0)
      setSession(id)
      const nextMode=allowed[mode]&&id!=='regular'&&!(mode==='1Day'&&id==='all')?'5Min':mode
      if(mode!==nextMode){choose(nextMode);setKind('candles')}
      const next=id==='all'&&mode==='1Day'?'1W':allowed[mode]||hours||mode==='15Min'?
        (single&&!publicQuote(id)?range:defaultRange(nextMode,publicQuote(id))):range
      setRange(next)
      showAll(id==='all'?nextMode==='line':id!=='regular'||next==='1W'&&!regularViewport(nextMode,next))
      limit(null);reset()
      requestClear(n=>n+1)
    }
    const select=(id,windowId,returnRecent=false)=>{
      if(view&&!windowId&&supportsFullHistory(id)){
        if(mode===id)fullPast.intent()
        else fullPast.load(id)
        return
      }
      fullPast.reset()
      if(windowId)past.intent()
      const recent=paging&&windowId==='1W'&&(older.pages.length>0||!all||autoFill)
      if(!view&&!recent&&id===mode&&(!windowId||windowId===range&&!historical))return
      if(windowId||!ranges(id).includes('1W')){past.reset();setArchived(false);rememberSize(null)}
      if(windowId)older.reset()
      const review=!windowId&&pageView&&ranges(id).includes('1W')?reviewRef.current:null
      fill(!review&&(!windowId||returnRecent))
      setStartPan(review?{review,capacity:review.capacity}:0)
      const dailyAll=id==='1Day'&&choice!=='regular'&&!windowId
      if(single&&allowed[id])setSession(dailyAll?'all':'regular')
      const next=windowId??(dailyAll?'1W':range==='1W'&&mode!=='1Day'&&ranges(id).includes('1W')?'1W':defaultRange(id,!single))
      const nextFull=!allowed[id]&&['all','auto'].includes(choice)&&!fallback
      choose(id);setRange(next)
      if(!windowId)setKind(id==='line'?'line':'candles')
      const fit=nextFull?id==='line':next!=='1D'&&(!!windowId&&!returnRecent||!regularViewport(id,next))
      showAll(!review&&!allowed[id]&&(single||fit));limit(null)
      if(!review)requestClear(n=>n+1)
      reset()
    }
    const lookback=view?(mode==='1Day'?'全时段历史':quarterText(view.quarter)):historical?(past.current.daily?'5年':quarterText(past.current.quarter)):
      range!=='1W'?rangeNames[range]:full&&!delayed.days?'仅本交易日':multi?'近5个交易日':older.pages.length?'多周':'近7天'
    const extendFull=!withdrawn&&!view&&full&&week&&supportsFullHistory(mode)&&onPublicSite()&&!!rows.length
    const canLoad=paging&&rows.length>0&&older.state!=='end'
    const fullIndex=view?.file?view.options.indexOf(view.quarter):-1
    const previousQuarter=fullIndex>=0?view.options[fullIndex+1]:historical&&!past.current.daily&&past.options[past.index+1]
    const nextQuarter=fullIndex>=0?view.options[fullIndex-1]:historical&&!past.current.daily&&past.options[past.index-1]
    const endOfWeeks=paging&&older.pages.length===maxPages
    const extendDay=historic&&mode==='1Day'&&!historical
    // Only a gesture crossing a quarter uses the opposite edge of the
    // destination. Explicit navigation, retries and superseding requests
    // must never inherit a cancelled gesture's position.
    async function openQuarter(target,pan){
      if(view)return fullPast.load(mode,target,pan)
      const request=pan?{target,pan}:null
      quarterPan.current=request
      try{await past.load(target)}
      finally{if(quarterPan.current===request)quarterPan.current=null}
    }
    function crossQuarter(target,capacity){
      const count=capacity>=rows.length?size:capacity
      return openQuarter(target,target===nextQuarter?{capacity:count,time:0,fraction:.25}:{capacity:count})
    }
    function goBack({capacity}){
      if(previousQuarter)return crossQuarter(previousQuarter,capacity)
      if(past.state!=='loading')return past.load('back')
    }
    function earlierPan(){
      const visible=Number(root.current?.querySelector('[data-watch-capacity]')?.dataset.watchCapacity)
      return {time:Date.parse(rows[0].time),capacity:visible||size,fraction:.75}
    }
    function loadEarlier(){
      past.intent()
      fill(false)
      older.load(earlierPan())
    }
    const oneDay=!view&&full&&mode==='1Day'&&rows.length===1&&delayed.state!=='loading'&&onPublicSite()
    const stale=delayed.state==='offline'||delayed.state==='older'
    const name=modes.find(([id])=>id===mode)[1]
    const failed=archive.state==='offline'||archive.state==='older'
    const missing=archive.state==='local'?'长周期请在公开站查看':
      archive.state==='loading'?'正在读取历史行情…':failed?'未能取得可核实的历史行情':symbol+' 暂无该时段的完整'+name
    const menu=<Picker session={session} change={changeSession} snapshot={()=>{
      if(wide)toggleWide()
      preferences.selectSource(false)
    }}/>
    const secondary=id=>narrow&&['5Min','1Week','1Month'].includes(id)
    const grain=([id,label])=><button key={id} type="button" data-grain={id} aria-pressed={mode===id}
      title={id==='1Day'&&choice!=='regular'?'全时段日K':multi&&allowed[id]?'切换至 IEX 历史图':id==='line'?'分时走势':'每根 '+findPeriod(id).span}
      aria-label={id.endsWith('Hour')?label:undefined}
      onClick={()=>select(id)}>{id.endsWith('Hour')?
        <><span className="grain-hour">{label}</span><span className="grain-hour-short" aria-hidden="true">{id[0]}h</span></>:
        label}{full&&['1Week','1Month'].includes(id)&&'·盘中'}</button>
    return <section ref={root} className={'watch watch-private-detail iex-public-detail'+(wide?' desk-wide':'')} aria-label={symbol+(multi?' · 分时段互动行情':night?' · BOATS 夜盘报价 · IEX 互动图表':settlement?' · SIP 常规收盘 · IEX 互动图表':after?' · SIP 盘后报价 · IEX 互动图表':daily.overnight?' · 夜盘待核实 · IEX 互动图表':' · Alpaca IEX 互动行情')}
      role={wide?'dialog':undefined} aria-modal={wide||undefined}
      data-full-window={view?(view.file?view.quarter:'daily'):undefined}
      data-full-state={withdrawn&&combined?'withdrawn':fullPast.status?.loading?'loading':fullPast.status?.error?'error':view?'ready':undefined}
      data-active-session={session} data-session-state={multi||fallback?delayed.state:'idle'}
      data-hour-studies={weekHours||undefined}
      data-archive-window={past.current?.quarter??(historical?'daily':undefined)} data-archive-state={historic?past.state:undefined}
      data-history-pages={paging?older.pages.length:undefined} data-page-state={paging?older.state:undefined}
      data-iex-state={state} data-iex-symbol={symbol} data-iex-bars={rows.length} data-iex-generated={view?undefined:multi?delayed.data?.generatedAt:data.generatedAt}
      data-iex-mode={mode} data-iex-range={view?(view.file?'1Q':'5Y'):range} data-history-state={extended?archive.state:undefined}>
      {single?<Summary {...{symbol,session,wide,week}} data={delayed.data} days={delayed.days} summary={latestQuote}/>:<>
        <Quote {...{symbol,wide}} reference={current.reference} source={current.source} values={latestQuote} delayed={current.delayed} post={after} night={night} settlement={settlement}/>
        <div className="iex-meta stock-stamp" data-daily-state={daily.dailyState} data-quote-source={current.source} data-quote-session={current.session}>
          {night?<><span><b>夜盘分钟价</b> {marketStamp(current.time).replace(':00 美东',' 美东')}</span>
            <span role="status"><b>BOATS 延迟至少 15 分钟</b>{!full&&' · 图表 IEX'}</span></>:
          daily.overnight?<><span><b>{daily.night?.rows[symbol]?.overnight===null?'夜盘暂无成交':'夜盘成交待核实'}</b></span>
            <span role="status">{settlement?'沿用 '+latestQuote.day+' SIP 常规收盘':'SIP 收盘待核实'}{!full&&' · 图表 IEX'}</span></>:
          settlement?<><span><b>常规收盘</b> {marketStamp(current.time).replace(':00 美东',' 美东')}</span>
            <span role="status">SIP 日线{!full&&' · 图表价量来自 IEX'}</span></>:after?<><span title="SIP 盘后分钟价"><b>盘后<span className="stamp-basis">分钟价</span></b> {marketStamp(current.time).replace(':00 美东',' 美东')}</span>
            <span role="status"><b>SIP 延迟至少 15 分钟</b>{!full&&' · 图表 IEX'}</span></>:
            <><span>{latestQuote?.price!=null?<><b>{current.session==='regular'?'盘中':sessionName(current.session)}</b> {marketStamp(current.time)}{latestQuote.status&&' · '+latestQuote.status}</>:'成交待核实'}</span>
              <span role="status">IEX · {data.quoteFromDirectory?'行情榜 · ':''}{status} · 非逐笔</span></>}
        </div>
      {(dailyWarning||!daily.overnight&&daily.closed&&!settlement&&!current.reference?.daily)&&<div className="iex-meta" role="status">
        <span>{dailyWarning||'SIP 日线收盘待核实'}</span>
        {onPublicSite()&&<button type="button" className="textlink" disabled={daily.dailyState==='loading'} onClick={daily.retry}>重试 SIP 日线</button>}
      </div>}
      {!multi&&!extended&&data.chartBehind&&<div className="iex-meta" role="status">{history?'图表待更新 · 已核实至 '+marketStamp(history.asOf):'正在等待对应的完整分钟数据'}</div>}
      </>}
      {view?<FullHistorySource view={view} data={merged} delayed={delayed} wrongDay={wrongDay}/>:full&&<Coverage {...{mode,week,delayed,wrongDay}} coverage={selected.coverage} last={rows.at(-1)?.lastSourceTime}/>}
      {fallback&&delayed.state==='loading'&&!wrongDay?<div className="iex-meta" role="status">全时段数据核验中，暂时显示盘中 IEX</div>:
      fallback&&<div className="iex-meta" data-session-fallback="" role="status">
        <span>{wrongDay?'全时段交易日不符':stale||selected.coverage?.some(d=>d.missingSessions.length)?
          '全时段数据暂不可用':'全时段暂无可核实成交'}，已切至盘中 IEX</span>
        <button className="textlink" type="button" onClick={delayed.retry}>重试全时段</button></div>}
      {oneDay&&<div className="desk-retry" data-day-gap="" role="status">
        <span>近 5 个交易日仅核实 1 根全时段日 K</span>
        {!withdrawn&&<button type="button" disabled={fullPast.status?.loading}
          onClick={()=>fullPast.load('1Day')}>{fullPast.status?.loading?'正在读取历史…':'查看全时段历史'}</button>}
        <button type="button" onClick={()=>select('1Day','1Y')}>切到 IEX 日K</button>
        {stale&&<button type="button" onClick={delayed.retry}>重试近5日</button>}
      </div>}
      {!oneDay&&!view&&multi&&stale&&rows.length>0&&<div className="desk-retry" role="status">
        {delayed.state==='older'?'已拦截旧数据':'时段更新失败'}，保留上次核实的数据
        <button type="button" onClick={delayed.retry}>重试</button></div>}
      <div className="desk-strip">
        <div className="iex-tools desk-grain" role="group" aria-label="互动行情周期">
          {modes.filter(([id])=>!secondary(id)).map(grain)}
          {narrow&&<Choices name="extra-periods" title={secondary(mode)?name:'更多'} active={secondary(mode)}>
            {modes.filter(([id])=>secondary(id)).map(grain)}
          </Choices>}
        </div>
        <div className="iex-tools desk-controls" role="group" aria-label="图窗与样式">
          <button type="button" title="切换图形" aria-label={kind==='line'?'切换为K线':'切换为折线'}
            onClick={()=>{setKind(kind==='line'?'candles':'line');if(mode==='line'){choose('intraday');if(full)showAll(false)}}}>
            <Icon name={kind==='line'?'candle':'line'}/></button>
          {menu}
          <button type="button" ref={expandButton} aria-label={wide?'退出展开':'展开图表'} title={wide?'退出展开 (Esc)':'展开图表'} onClick={toggleWide}>
            <Icon name={wide?'collapse':'expand'}/></button>
        </div>
      </div>
      {extended&&failed&&rows.length>0&&<div className="desk-retry" role="status">
        {archive.state==='older'?'已拦截旧文件':'历史同步失败'}，保留上次核实的数据
        <button type="button" onClick={archive.retry}>重试</button></div>}
      {paging&&older.state==='error'&&<div className="desk-retry" role="status">
        更早行情加载失败，已保留当前图表
        <button type="button" onClick={loadEarlier}>重试</button></div>}
      {rows.length?<Chart terminal latestQuote={latestQuote} sessions={multi} allSessions={full} symbol={symbol} bars={rows} range={range} interval={interval} memoryScope={instance+'-'+session+'-'+scope}
        view={kind} rangeLabel={view||extended||week?lookback:'单交易日'} bucketSpan={findPeriod(interval).span}
        moreHistory={!!(extendFull||canLoad||appendMinutes||browse&&range==='1D'||previousQuarter||endOfWeeks||extendDay)}
        onBarCountChange={!multi&&regularViewport(mode,range)?rememberSize:undefined}
        onBrowseHistory={browse?browseHistory:undefined} onReachStart={extendFull?pan=>fullPast.load(mode,undefined,pan):appendMinutes||browse&&range==='1D'?browseHistory:canLoad?older.load:previousQuarter||endOfWeeks||extendDay?goBack:undefined}
        onReachEnd={nextQuarter?({capacity})=>crossQuarter(nextQuarter,capacity):undefined}
        onReturnRecent={view?returnFull:nextQuarter?()=>select(mode,range,true):undefined}
        onViewportIntent={historic?viewportIntent:fullPast.intent} ignorePress={dismissesQuoteMenu}
        startPan={startPan} reviewRef={pageView?reviewRef:null} archived={historical||!!view&&(fullIndex>0||wrongDay||rows.at(-1).tradingDate!==packet?.tradeDate)}
        exactBreaks={breaks} derived={full&&mode==='1Day'||['15Min','1Hour','4Hour'].includes(interval)||!extended&&interval==='5Min'} lastBars={all?null:startPan?startPan.capacity??panSize:localSize??size} viewportScope={viewport}
        allExplicit={all} onWindowZoom={showAll} affectedDates={view?result.affectedDates:multi?empty:extended?result.affectedDates:history.historyAffectedTradingDates}
        overlays={means.price} volumeOverlays={means.volume} clearToken={clear} onPicked={pick}
        previousClose={view?null:multi?delayed.data?.previousClose:!extended&&q?quoteChartBaseline(history,q):null}/>:
        view?<p className="iex-gap" role="status">本期暂无可核实的全时段成交，请切换季度或返回近期。</p>:
        multi?<Empty wrongDay={wrongDay} symbol={symbol} session={session} feed={delayed} week={week} back={()=>changeSession('regular')}/>:
        extended?<div className="iex-gap desk-gap" role="status"><span>{missing}</span>
          {failed&&<button type="button" onClick={archive.retry}>重试</button>}
          {archive.state==='local'&&<a href={'https://disketr.github.io/tidal-macro/#market-stock?symbol='+symbol}>打开公开站</a>}
          {singleDay?<button type="button" onClick={()=>select(mode,'1D')}>查看单日{name}</button>:
            <button type="button" onClick={()=>select('intraday')}>切回 1 分</button>}</div>:
        <p className="iex-gap">{symbol} 暂无可核实的{modes.find(([id])=>id===mode)?.[1]}数据，可切换周期或查看 SIP 快照。</p>}
      {rows.length>0&&means.price.length>0&&!means.price.some(line=>line.segments.length)&&
        <p className="study-gap">连续完整的 K 线不足，暂不绘制指标</p>}
      <Studies {...{indicators,setIndicators,picked}} clear={()=>requestClear(x=>x+1)}/>
      {(ranges(mode).length>1||combined&&onPublicSite())&&<div className="desk-history">
        <div role="group" aria-label="回看范围"><span>回看</span>
          {combined&&onPublicSite()&&(withdrawn?<span role="status">部分来源不可用，暂停全时段历史
            <button type="button" onClick={delayed.retry}>重试来源</button></span>:
            <FullHistoryControls mode={mode} history={fullPast} back={returnFull}/>)}
          {!view&&mode==='1Day'&&onPublicSite()&&<button type="button" aria-pressed={full} onClick={()=>changeSession('all')}>全时段近5日</button>}
          {full&&mode!=='1Day'&&<button type="button" onClick={()=>changeSession('regular')}>盘中历史</button>}
          {ranges(mode).filter(id=>!view||id!=='1W').map(id=><button key={id} type="button" data-lookback={id} aria-pressed={!view&&!historical&&range===id&&!(paging&&older.pages.length)}
            onClick={()=>select(mode,id)}>{full&&mode==='1Day'&&'盘中'}{multi&&id==='1W'?'近5个交易日':rangeNames[id]}</button>)}
          {newerDay&&<span role="status">单日有更新，可切换到单日查看</span>}
          {paging&&rows.length>0&&<span className="earlier-weeks" role="status">
            {canLoad?<button type="button" data-load-older="" disabled={older.state==='loading'} onClick={loadEarlier}>
              {older.state==='loading'?'加载中…':older.state==='changed'?'版本已更新，刷新历史':
                older.state==='error'?'加载失败，重试':'加载更早'}</button>:
              <span>{older.pages.length===maxPages?'更早数据可按季度查看':'暂无更早数据'}</span>}
          </span>}
          {historic&&rows.length>0&&<button type="button" data-load-archive="" aria-pressed={historical}
            disabled={past.state==='loading'} onClick={()=>{
              if(historical)return select(mode,range,true)
              older.intent();past.load()
            }}>
            {past.state==='loading'?'载入中…':historical?'返回近期':'5年历史'}</button>}
        </div>
        {past.state==='error'&&<span role="status">历史读取失败，保留原图，请重试</span>}
        {historical&&!past.current.daily&&<div className="quarter-picker" role="group" aria-label="历史季度">
          <button type="button" disabled={!previousQuarter||past.state==='loading'} onClick={()=>openQuarter(previousQuarter)}>上一季</button>
          <select aria-label="跳转季度" value={past.current.quarter} disabled={past.state==='loading'}
            onChange={e=>openQuarter(e.target.value)}>
            {past.options.map(id=><option key={id} value={id}>{quarterText(id)}</option>)}
          </select>
          <button type="button" disabled={!past.index||past.state==='loading'} onClick={()=>openQuarter(nextQuarter)}>下一季</button>
        </div>}
        {missingDay&&<span role="status" data-archive-gap={outageDay}>{outageDay} 盘中数据缺失</span>}
        {(view||extended||week)&&rows.length>0&&<span className="desk-dates">{view?rows[0].tradingDate+' – '+rows.at(-1).tradingDate:domain(rows,mode)} · {rows.length} 根</span>}
      </div>}
      <div className="iex-tools desk-window" role="group" aria-label="图表范围">
          <button type="button" disabled={!rows.length} aria-pressed={all} onClick={()=>{viewportIntent();setStartPan(0);showAll(true);limit(null);resetViewport()}}>全图</button>
          <button type="button" title={browse?'查看更早的小时线':'最近 '+size+' 根，已全显时放大一级'} disabled={!rows.length||(!browse&&rows.length<=5)}
            onClick={()=>{
              viewportIntent()
              if(browse){browseHistory(.25);return}
              setStartPan(0);showAll(false);limit(rows.length<=size?Math.max(5,Math.round(rows.length*.8)):null);resetViewport()
            }}>局部</button>
        <small>{rows.length} 根 · {view?'全时段历史':multi?'分时段图':'IEX'} · 未复权</small>
      </div>
      <div className="iex-meta iex-note"><span>{view?'归档 '+view.manifest.first+' – '+view.manifest.last+' · 未复权':multi?(delayed.data?'成交数据截至 '+marketStamp(delayed.data.through)+' · 未复权':'分时段行情') :extended?'历史核验至 ' +marketStamp(result.asOf):(after?'IEX 图表文件生成于 ':'行情文件生成于 ')+marketStamp(data.generatedAt)}</span>
        {weekHours&&rows.length>0&&<span>指标按交易柱连续计算，含收盘短尾，缺数据时重新起算</span>}
        {mode==='1Week'&&<span>仅显示已结束的周，日期为周一</span>}
        {mode==='1Month'&&<span>仅显示已结束的月份</span>}
        <span>滚轮或双指缩放 · 方向键选点 · Esc 退出</span></div>
    </section>
  }
  return function IexDisplay({symbol,active,preferences}){
    const online=onPublicSite()
    const {interactive,selectSource:select}=preferences
    const multi=!publicQuote(preferences.session)
    const feed=useFeed(symbol,online,online&&active&&interactive&&!multi)
    return <div className="iex-switch">
      {interactive?<Interactive symbol={symbol} {...feed} preferences={preferences} active={active}/>:<>
        <div className="iex-tools stock-return" role="group" aria-label="行情来源">
          <button type="button" onClick={()=>select(true)}>{multi?'分时互动':'IEX 互动'}</button>
          <button type="button" aria-pressed="true">SIP 快照</button>
        </div>
        <Session symbol={symbol}/>
      </>}
    </div>
  }
}

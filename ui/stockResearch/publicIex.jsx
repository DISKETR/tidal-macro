import initial from '../../content/stock-iex-start.json'
import {readIex,reconcileIex,publicIexUrl} from './publicIexModel.js'
import {createMarketChart} from '../watchMarketChart.jsx'
import {regularBreaks,findPeriod} from '../watchPeriodPresentation.js'
import {stockSma,stockVolumeSma} from '../watchSmaModel.js'
import {money,sessionName} from '../watchlist.js'
import {marketStamp,chartAmount} from '../watchMarketDetailModel.js'
import {quoteChartBaseline} from '../watchChartModel.js'

const modes=[['line','分时'],['intraday','1分'],['15Min','15分'],['1Hour','1小时'],['4Hour','4小时']]
const signed=n=>(n>0?'+':'')+n.toFixed(2)
const empty=[]
// Keep the most recent public response across visits in this page. Only
// withdrawal timestamps survive a reload in the same tab, never prices.
const latest=new Map()
const stopKey=symbol=>'tidal.public-iex-v1.withdrawn.'+symbol
function withdrawal(symbol){
  try{return JSON.parse(sessionStorage.getItem(stopKey(symbol)))||{}}
  catch{return {}}
}
function remember(symbol,data){
  if(!data.q||!data.history){
    const stop=withdrawal(symbol)
    const at=Date.parse(data.generatedAt)
    try{
      sessionStorage.setItem(stopKey(symbol),JSON.stringify({
        quote:data.q?stop.quote:Math.max(at,stop.quote||0),
        history:data.history?stop.history:Math.max(at,stop.history||0)
      }))
    }catch{}
  }
  latest.set(symbol,data)
}
function startingPoint(symbol,online){
  if(!online)return readIex(symbol,initial[symbol])
  if(latest.has(symbol))return latest.get(symbol)
  const seed={...initial[symbol]},stop=withdrawal(symbol)
  for(const name of ['quote','history']){
    if(Date.parse(seed.generatedAt)<=stop[name])seed[name]=null
  }
  return readIex(symbol,seed)
}
function allowed(symbol,next){
  const stop=withdrawal(symbol),at=Date.parse(next.generatedAt)
  return at>=Math.max(stop.quote||0,stop.history||0)&&
    !(next.q&&at<=stop.quote||next.history&&at<=stop.history)
}
export function createIexDisplay(React,Session){
  const Chart=createMarketChart(React)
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
        const timeout=setTimeout(()=>controller.abort(),15000)
        try{
          const response=await fetch(publicIexUrl(symbol,Date.now()),{credentials:'omit',redirect:'error',
            referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal})
          if(!response.ok)throw Error('http')
          const raw=await response.text()
          if(raw.length>256000)throw Error('size')
          const next=readIex(symbol,JSON.parse(raw))
          if(pending!==controller)return
          const data=allowed(symbol,next)&&reconcileIex(startingPoint(symbol,true),next)
          if(data){
            remember(symbol,data)
            update({data,state:'synced'})
          }else update(prev=>({...prev,state:'older'}))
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
    return feed
  }
  function Interactive({symbol,data,state}){
    const {history,periods,q,quote}=data
    const [mode,choose]=useState('intraday')
    const [all,showAll]=useState(false)
    const [picked,pick]=useState(false)
    const [clear,requestClear]=useState(0)
    const [indicators,setIndicators]=useState({5:true,20:true})
    const interval=mode==='line'?'intraday':mode
    const minute=interval==='intraday'
    const result=periods?.[interval]
    const rows=result?.rows||empty
    const breaks=useMemo(()=>regularBreaks(rows,result?.withheldBuckets),[rows,result])
    const means=useMemo(()=>{
      if(!minute||!rows.length)return {}
      const calculate=fn=>n=>({n,...fn({symbol,range:'1D',history,rows,period:n})})
      return {price:[5,20].filter(n=>indicators[n]).map(calculate(stockSma)),volume:[5,10].map(calculate(stockVolumeSma))}
    },[minute,symbol,history,rows,indicators])
    const status={initial:'内置快照',offline:'同步失败，保留上次快照',older:'收到较早版本，保留上次快照',synced:'分钟同步'}[state]
    return <section className="watch watch-private-detail iex-public-detail" aria-label="Alpaca IEX 互动行情"
      data-iex-state={state} data-iex-symbol={symbol} data-iex-bars={rows.length} data-iex-generated={data.generatedAt}>
      <div className="iex-summary">
        <div className="iex-price">
          <div><strong>{money(quote.price)}</strong> USD
          {quote.percent!=null&&<b className={'watch-change '+(quote.percent>0?'up':quote.percent<0?'down':'flat')}>{signed(quote.percent)}%</b>}</div>
          <small>{q?sessionName(q.session)+' · '+marketStamp(quote.observed):'成交待核实'}{q&&quote.status?' · '+quote.status:''}</small>
        </div>
        {q&&<dl>{[['开盘',quote.open],['日高',quote.high],['日低',quote.low],['前收',quote.baseline]].map(([name,value])=>
          <div key={name}><dt>{name}</dt><dd>{money(value)}</dd></div>)}
          <div><dt>日量（股）</dt><dd>{chartAmount(quote.volume)}</dd></div></dl>}
      </div>
      <div className="iex-meta"><span>Alpaca IEX · 美东常规时段 {history?.tradingDate}</span>
        <span role="status">{status} · 非逐笔</span></div>
      <div className="iex-tools" role="group" aria-label="互动行情周期">
        {modes.map(([id,label])=><button key={id} type="button" aria-pressed={mode===id}
          onClick={()=>{choose(id);showAll(false)}}>{label}</button>)}
      </div>
      {rows.length?<Chart symbol={symbol} bars={rows} range="1D" interval={interval}
        view={mode==='line'?'line':'candles'} rangeLabel="单交易日" bucketSpan={findPeriod(interval).span}
        exactBreaks={breaks} derived={!minute} lastBars={all?null:window.innerWidth<650?64:120}
        allExplicit={all} onWindowZoom={showAll} affectedDates={history.historyAffectedTradingDates}
        overlays={means.price} volumeOverlays={means.volume} clearToken={clear} onPicked={pick}
        previousClose={minute&&q?quoteChartBaseline(history,q):null}/>:
        <p className="iex-gap">此周期暂无完整的已核实行情，可切换周期或查看 SIP 快照。</p>}
      <div className="iex-tools iex-ma" role="group" aria-label="图表指标">
        {minute&&[5,20].map(n=><button type="button" key={n} aria-pressed={indicators[n]}
          onClick={()=>setIndicators(old=>({...old,[n]:!old[n]}))}>SMA {n}</button>)}
        {picked&&<button type="button" onClick={()=>requestClear(x=>x+1)}>清除选点</button>}
        <small>{rows.length} 根 · 成交量（股）</small>
      </div>
      <div className="iex-meta iex-note"><span>行情文件生成于 {marketStamp(data.generatedAt)}</span>
        <span>拖动查看历史，滚轮或双指缩放，轻点查看明细</span></div>
    </section>
  }
  return function IexDisplay({symbol,active}){
    const online=location.origin==='https://disketr.github.io'&&location.pathname.startsWith('/tidal-macro/')
    const [interactive,select]=useState(online)
    const feed=useFeed(symbol,online,online&&active&&interactive)
    return <div className="iex-switch">
      <div className="iex-tools iex-sources" role="group" aria-label="行情来源">
        <button type="button" aria-pressed={interactive} onClick={()=>select(true)}>IEX 互动</button>
        <button type="button" aria-pressed={!interactive} onClick={()=>select(false)}>SIP 快照</button>
        <small>{interactive?'单一交易场所':'全市场延迟快照'}</small>
      </div>
      {interactive?<Interactive symbol={symbol} {...feed}/>:<Session symbol={symbol}/>}
    </div>
  }
}

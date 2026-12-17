import {createHistoryHook} from './watchHistoryHook.js'
import {backTo,useCollectionReturn} from './visit.js'
import {createWatchDetailParts} from './watchDetailParts.jsx'
import {quoteChartBaseline} from './watchChartModel.js'
import {colorPreference,saveColor,closeSyncKey} from './watchDetailModel.js'
import {createQuoteHook} from './watchStream.js'
import {createStockChart} from './watchChart.jsx'
import {createMarketChart} from './watchMarketChart.jsx'
import {createWeek52} from './watchWeek52.jsx'
import {chartAmount,marketDetail,marketStamp} from './watchMarketDetailModel.js'
import {symbolOK,validList,mergeIntraday,privateMode,createClient,errorLabel,num,money,timeLabel,sessionName,ranges,rangeNames,move,safeNews} from './watchlist.js'

const empty=Object.freeze([])
const sign=n=>num(n)?(n>0?'+':'')+n.toFixed(2):'—'
const tone=n=>num(n)&&n>0?'up':num(n)&&n<0?'down':'flat'

export function createWatchlist(React){
  const {useState,useRef,useEffect,useMemo,useLayoutEffect}=React
  const useQuotes=createQuoteHook(React),useHistory=createHistoryHook(React),Chart=createStockChart(React),MarketChart=createMarketChart(React),Week52=createWeek52(React)
  const {Sessions,Coverage,ProfileFields,Membership}=createWatchDetailParts(React)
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
  const QuoteRow=(React.memo||(fn=>fn))(function QuoteRow({id,q,live,client,active,open,amount,toggle,name,refresh,reportVisible,signals}){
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
      <span className="watch-number"><b>{money(q?.price)}</b><small>{q?.invalidateQuote?'原成交已撤销 · 等待核验':q?.unavailable?(num(q.price)?'缓存 · 获取失败':'行情不可用'):q?.isCached?'缓存':q?.isStale?'较早成交':active?'推送已确认':q?'仅快照':'行情暂缺'}</small></span>
    </button><button className="watch-unit" onClick={toggle} aria-label={id+' 切换涨跌幅或涨跌额'}><Change q={q} amount={amount}/></button></li>
  })
  function MoreInfo({client,id}) {
    const p=useData(id+'-profile',s=>client.detail(id,'profile',null,s)),n=useData(id+'-news',s=>client.detail(id,'news',null,s))
    const profile=p.data?.source==='finnhub'?p.data.profile:null,items=Array.isArray(n.data?.items)?n.data.items:[]
    return <><h3>公司资料</h3><p>{profile?.name || profile?.companyName || p.error || (p.data?.profile?'资料来源待核，暂不展示':'暂无公司资料')}</p><ProfileFields profile={profile} source={p.data?.source}/>
      <h3>相关新闻</h3>{items.length?<ul>{items.slice(0,10).map((x,i)=>safeNews(x.url)&&<li key={x.id??i}><a href={safeNews(x.url)} target="_blank" rel="noopener noreferrer">{x.headline||x.title||'原文'}</a> <small>{x.source} {x.time?timeLabel(x.time):''}</small></li>)}</ul>:<p>{n.error||'暂无新闻'}</p>}</>
  }
  function Detail({id,q,live,client,refresh,go,value,apply,signals,syncDetail,sessionLive,sessionLabel}){
    const [range,choose]=useState('1D'),[more,show]=useState(false)
    const data=useHistory({key:id+range+'-'+refresh+'-'+(q?.quoteRevision||0)+'-'+(q?.regularCloseUnavailableReason||''),id,range,client,signals})
    const lastCheck=useRef(null),closeKey=closeSyncKey(id,data.data,q)
    useEffect(()=>{if(closeKey&&closeKey!==lastCheck.current&&syncDetail(id))lastCheck.current=closeKey},[closeKey,id,syncDetail])
    const points=useMemo(()=>mergeIntraday(data.data,live||empty,q),[data.data,live,q])
    const quote=marketDetail(id,q),fields=[['开盘',quote.open],['最高',quote.high],['最低',quote.low],['前一交易日常规收盘',quote.baseline],['成交量（股）',quote.volume]]
    return <div className="watch-market-detail">
      <div className="watch-market-title">
        <button className="watch-back" aria-label="返回自选列表" onClick={()=>backTo('watchlist')||go('watchlist')}><span aria-hidden="true">←</span><span className="watch-market-back-text" aria-hidden="true"> 自选列表</span></button>
        <div className="watch-market-identity"><h2 data-page-title="" tabIndex={-1}>{id}</h2>{q?.name&&<p>{q.name}</p>}
          <small>{q?.exchange?'上市地 '+q.exchange+' · ':''}Alpaca IEX</small></div>
        <Membership client={client} id={id} value={value} apply={apply}/>
      </div>
      <div className="watch-market-hero"><div className="watch-market-quote"><small>最近成交 · {sessionName(q?.session)}</small>
        <p className="watch-hero-price">{money(quote.price)} {quote.price!==null&&<span>USD</span>}</p>
        <p className={'watch-change '+tone(quote.change)} aria-label="变动">{quote.change===null||quote.percent===null?'暂无已核对基准':sign(quote.change)+' USD / '+sign(quote.percent)+'%'}</p>
      </div>
      <section aria-label="日度指标" className="watch-market-stats"><h3>日度指标 <small>IEX 快照</small></h3>
        <dl>{fields.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{chartAmount(v)}</dd></div>)}</dl>
      </section>
      <div className="watch-market-price-meta" aria-label="报价时间与状态"><small>成交 {marketStamp(quote.observed)}{quote.status?' · '+quote.status:''}</small>
        <small>当前 {sessionName(q?.marketNow)}</small><small>私人行情 · {sessionLabel}</small>
      </div></div>
      <section className="watch-section watch-market-history"><h3>价格与成交量</h3><div className="watch-tools watch-market-periods" aria-label="走势周期">{ranges.map((r,i)=><button aria-pressed={range===r} key={r} onClick={()=>choose(r)}>{rangeNames[i]}</button>)}</div>
      {data.error?<p role="status">{data.error}</p>:!data.data?<p>读取走势中…</p>:<><MarketChart symbol={id} bars={points} range={range} previousClose={quoteChartBaseline(data.data,q)}/><small>{[data.data.source,data.data.feed,data.data.adjustment].filter(Boolean).join(' / ')}</small><Coverage history={data.data}/></>}
      </section>
      <details className="watch-market-scope"><summary>行情口径与来源</summary>
        <p>美国股票。上市地与成交来源不同；Alpaca IEX 是单一交易所，非全市场。</p>
        <p>{quote.day?'交易日 '+quote.day+' · ':''}供应商日线未拆分盘前盘后；不是滚动 24 小时。{quote.baselineDay?' 前收交易日 '+quote.baselineDay+'，主价变动相比该同源前收。':''}</p>
      </details>
      <Sessions q={q} live={sessionLive}/><Week52 id={id} client={client} refresh={refresh}/>
      <button onClick={()=>show(!more)} aria-expanded={more}>公司资料与新闻</button>{more&&<MoreInfo client={client} id={id}/>}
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
  function Private({id,detail,go}){
    const client=useMemo(()=>createClient(),[]),[v,save]=useState(null),[err,setErr]=useState(''),[refresh,retry]=useState(0),[edit,setEdit]=useState(false),[amount,flip]=useState(false)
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
      {detail?(id?<Detail id={id} sessionLabel={quotes.label} sessionLive={quotes.active.includes(id)} syncDetail={quotes.syncDetail} q={quotes.rows[id]} client={client} live={quotes.bars[id]} signals={quotes.historySignals[id]} refresh={refresh} go={go} value={v} apply={save}/>:<><p>股票代码无效</p><button onClick={()=>go('watchlist')}>返回自选列表</button></>):
      <><div className="watch-head"><div><small>个人市场观察</small><h2 data-page-title="" {...landing.heading}>我的自选</h2>{landing.message&&<p id={landing.messageId} role="status">{landing.message}</p>}</div>{v&&!edit&&<button onClick={()=>setEdit(true)}>管理自选</button>}</div>
      {edit&&v?<Editor client={client} value={v} apply={x=>{save(x);setEdit(false);setErr('')}} close={()=>{setEdit(false);retry(x=>x+1)}}/>:
      !v?<p>{err?'没有可显示的列表':'读取列表中…'}</p>:!symbols.length?<p>还没有自选股。打开「管理自选」，搜索并添加第一只股票。</p>:
      <ul className="watch-rows">{symbols.map(s=><QuoteRow key={s} id={s} q={quotes.rows[s]} live={quotes.bars[s]} signals={quotes.historySignals[s]} active={quotes.active.includes(s)} client={client} open={open} amount={amount} toggle={toggle} reportVisible={reportVisible} refresh={refresh}/>)}</ul>}
      {!edit&&v&&<p className="watch-muted">价格来自私有服务；单一交易所的成交不代表全市场。{times.length?'最近接收：'+timeLabel(new Date(Math.max(...times)).toISOString()):'尚无已验证的行情时间。'}</p>}</>}
      {detail&&<div className="watch-market-actions" aria-label="私有行情设置">{controls}</div>}
    </section>
  }
  return function Watchlist({page,focus,go}){
    if(!privateMode())return <section className="panel watch"><small>个人市场观察</small><h2 data-page-title="" tabIndex={-1}>私人自选股</h2><p>此公开页面不连接行情服务。请从你的 Mac 私有站点打开自选股。</p><button onClick={()=>go('home')}>返回市场总览</button></section>
    return <Private detail={page==='stock'} id={symbolOK(focus)?focus:''} go={go}/>
  }
}

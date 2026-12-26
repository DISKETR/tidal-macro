import {bj} from '../lib/events.ts'
import {fmt} from '../lib/research.ts'
import {dailyPrices,stamp} from './closed.js'
import {day,utcDate} from './freshness.js'
import {cachedAt} from './market.js'
import {matchesInstrument} from './evidence.js'
import {pairs,refreshTick,spotUrl,tickerUrl,tickDue,tickStatus} from './spot.js'

const spotReturn=id=>'spot:'+id

// Use UTC calendar slots. A missing close leaves a gap at its own date.
export function spotDailyWindow(key,series,now) {
  if (!['btc','eth'].includes(key) || !matchesInstrument(key,series) || !Number.isFinite(now)) return []
  const collected=stamp(series.retrievedAt),batch=stamp(series.snapshotAt)
  if (!(stamp(series.asOf)<=collected && collected<=batch && batch<=now) ||
      (series.failedYears && !Array.isArray(series.failedYears) && typeof series.failedYears!=='string')) return []
  const {prices}=dailyPrices(key,series,now)
  const today=Date.parse(utcDate(now))
  const rows=[]
  for (let i=0;i<30;i++) {
    const time=today-(30-i)*day,date=utcDate(time)
    if (prices.has(time) && !cachedAt(series,date)) rows.push({i,date,value:prices.get(time)})
  }
  return rows
}

function wrapQuoteTab(event) {
  if (event.key!=='Tab' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
  // Native Tab can exit to browser chrome at an open dialog's edge.
  const stops=Array.from(event.currentTarget.querySelectorAll('button:not(:disabled),a[href]'))
    .filter(control=>control.tabIndex>=0 && control.getClientRects().length &&
      getComputedStyle(control).visibility==='visible')
  const first=stops[0],last=stops.at(-1)
  if (!first || event.target!==(event.shiftKey?first:last)) return
  event.preventDefault()
  const next=event.shiftKey?last:first
  next.focus()
}

export function createLiveSpot({React,Modal}) {
  // Retain the last good tick and the per-pair retry window across routes.
  const ticks=Object.fromEntries(pairs.map(id=>[id,{failures:0,next:0}]))
  const file=location.protocol==='file:'
  let fileEnabled=false

  function DailyTrend({asset,series,now}) {
    const rows=React.useMemo(()=>spotDailyWindow(asset.toLowerCase(),series,now),
      [asset,series,utcDate(now)])
    if (rows.length<2) return null
    const values=rows.map(row=>row.value)
    const low=Math.min(...values),span=Math.max(...values)-low
    const last=rows.at(-1)
    const coords=rows.map(({i,value})=>[5+i*10,span?65-60*(value-low)/span:35])
    const path=coords.map(([x,y],i)=>
      (rows[i-1]?.i===rows[i].i-1?'L':'M')+x+' '+y.toFixed(1)).join('')
    return <figure className="spotTrend" data-series={asset.toLowerCase()} data-through={last.date} data-count={rows.length}>
      <figcaption><b>{asset}/USD · 近 30 日收盘</b><span>{fmt(last.value)} USD</span></figcaption>
      <svg viewBox="0 0 300 70" role="img" aria-label={asset+'/USD 已收日线，'+last.date+' 收盘 '+fmt(last.value)+' 美元'}>
        <path d="M5 35H295" stroke="var(--line)" strokeDasharray="4 4"/>
        <path d={path} stroke="currentColor" strokeWidth="2" fill="none"/>
        {coords.map(([x,y],i)=><circle key={x} cx={x} cy={y} r={i===coords.length-1?3:1.5} fill="currentColor"/>)}
      </svg>
      <small>Yahoo Finance · UTC · 截至 <time dateTime={last.date}>{last.date}</time>{rows.length<30 && ' · 缺 '+(30-rows.length)+' 日'}</small>
    </figure>
  }

  function Quote({id,now,close,go,m}) {
    const tick=ticks[id]
    const {quote,error}=tick
    const status=tickStatus(tick,now)
    const [asset]=id.split('-')
    const name=id.replace('-','/')+' 现货'
    return <Modal name={name} kind="spotDialog" close={close}>
      <section onKeyDown={wrapQuoteTab}>
        <div className="row">
          <h2>{name}</h2>
          <button type="button" className="textlink" onClick={close}>关闭</button>
        </div>
        <p className="spotPrice">{quote ? quote.price+' USDT' : '暂无报价'}</p>
        <p>OKX 现货最新成交价 · 以 USDT 计价</p>
        {quote && <dl>
          <dt>报价生成时间</dt><dd>{bj(quote.ts,true)}</dd>
          <dt>读取时间</dt><dd>{bj(quote.received,true)}</dd>
        </dl>}
        <p role="status" className="warn">{status}{error && ' · '+error}
          {quote && status && '。仅展示上次读数，不代表当前价格。'}</p>
        <small>北京时间 · 前台约 15 秒刷新，报价时效为 90 秒。
          {error && '失败后间隔 30 秒至 4 分钟重试。'}
          {tick.waiting && '上次请求因页面切换或隐藏而中止，页面可见时会按原计划再次查询。'}</small>
        <DailyTrend asset={asset} series={m?.[asset.toLowerCase()]} now={now}/>
        <div className="spotLinks">
          <a href={spotUrl(id)} target="_blank" rel="noreferrer">查 OKX 行情 ↗</a>
          <a href={tickerUrl(id)} target="_blank" rel="noreferrer">原始 JSON ↗</a>
        </div>
        <small>两项均为外站，可能受地区或网络限制。接口展示最新数据，不是此刻的存档。</small>
        <div className="spotDaily">
          <button type="button" className="textlink" onClick={()=>{
            // The quote launcher is the origin, not the deleted modal button.
            // Capture it before the route commits; use the existing visit guard.
            close()
            go('asset',asset.toLowerCase(),undefined,spotReturn(id))
          }}>查看 USD 日线</button>
          <small>{asset}/USD · Yahoo Finance 日线快照。计价货币、来源和更新频率均与上方报价不同。</small>
        </div>
      </section>
    </Modal>
  }

  return function LiveSpot({go,m}) {
    const [enabled,setEnabled]=React.useState(file ? fileEnabled : /^https?:$/.test(location.protocol))
    const now=Date.now()
    const [,redraw]=React.useReducer(count=>count+1,0)
    const [open,setOpen]=React.useState(null)
    const toggle=()=>{fileEnabled=!enabled;setEnabled(fileEnabled)}

    React.useEffect(()=>{
      if (!enabled) return
      let timer,stopped=false
      const pending=new Map()
      function poll() {
        clearTimeout(timer)
        if (stopped || document.hidden) {
          for (const controller of pending.values()) controller.abort()
          return
        }
        redraw()
        for (const id of pairs) {
          if (pending.has(id) || !tickDue(ticks[id])) continue
          const controller=new AbortController()
          pending.set(id,controller)
          refreshTick(id,ticks[id],controller).finally(()=>{
            pending.delete(id)
            if (!stopped && !document.hidden) redraw()
          })
        }
        timer=setTimeout(poll,1000)
      }
      timer=setTimeout(poll,0)
      document.addEventListener('visibilitychange',poll)
      return ()=>{
        stopped=true
        document.removeEventListener('visibilitychange',poll)
        poll()
      }
    },[enabled])

    if (!enabled) return file ? <section className="liveSpot localQuote">
      <div className="liveSpotLabel">
        <b>BTC / ETH 现货</b>
        <small>本地文件默认读取快照。开启后仅向 OKX 查询公开报价，每 15 秒更新。</small>
      </div>
      <button type="button" className="textlink" onClick={toggle}>开启联网报价</button>
    </section> : null

    return <>
      <section className="liveSpot" aria-label="OKX 现货最新成交价">
        <div className="liveSpotLabel">
          <b>OKX 现货最新成交价</b>
          <small>约 15 秒刷新 · 报价时间为北京时间</small>
          {file && <button type="button" className="textlink" onClick={toggle}>停止联网报价</button>}
        </div>
        {pairs.map(id=>{
          const {quote,error}=ticks[id]
          const status=tickStatus(ticks[id],now)
          return <button type="button" key={id} className="spotButton" aria-haspopup="dialog"
            data-return={spotReturn(id)}
            onClick={e=>{e.currentTarget.focus({preventScroll:true});setOpen(id)}}>
            <span>{id.replace('-','/')} <span aria-hidden="true">›</span></span>
            <strong>{quote?.price??'—'}</strong>
            <small>{quote && <time dateTime={new Date(quote.ts).toISOString()}>{bj(quote.ts,true)}</time>}
              {status && <span className={error||quote?'warn':''}>{status}</span>}</small>
          </button>
        })}
      </section>
      {/* A native Escape can queue close after another pair has already opened. */}
      {open && <Quote key={open} id={open} now={now} close={()=>setOpen(null)} go={go} m={m}/>}
    </>
  }
}

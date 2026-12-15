import {reviewStory, reviewArchive} from '../lib/news.js'
import {bj} from '../lib/events.ts'
import {fmt, last, signed, change, names, tickers} from '../lib/research.ts'
import {createRouter, replayAxis, dailyQuote} from './state.js'
import {createComparison} from './comparison.jsx'
import {createCalendar} from './calendar.jsx'
import {divergence, riskContext, cpiSteps} from './insights.js'

// Adapter for the existing single-file dashboard. Reuse its React instance,
// chart renderer, source links and the exact calendar / replay catalog.
export function createViews(api) {
  const {React, pages, events, Sparkline, BitcoinIcon, LogicIcon} = api
  const useRoute = createRouter(React, pages)
  const Comparison = createComparison(api)
  const Calendar = createCalendar(api)

  function Headline({story, go, label}) {
    return <section className="panel story">
      <div className="head row">
        <button className="textlink" onClick={()=>go('news')}>← 新闻中心</button>
        <span className="stars">{'★'.repeat(story.score)}</span>
      </div>
      <h1>{story.title}</h1>
      {story.raw && story.title!==story.raw && <details>
        <summary>标题译文 · 展开英文原题</summary><p lang="en">{story.raw}</p>
      </details>}
      <p><a href={story.url} target="_blank" rel="noreferrer" className="textlink">{story.source} 原文 ↗</a>
        {'　'}{bj(story.iso)} 北京时间</p>
      <span className="tag">{story.label || label || '综合'}</span>
      <p className="desc">仅收录标题，全文待核验。</p>
      {story.check && <><h2>核验要点</h2><p>{story.check}</p></>}
    </section>
  }

  function Brief({m, now, calendar, go}) {
    const next = [...events,...calendar].filter(e=>e.score>=4 && Date.parse(e.iso)>now)
      .sort((a,b)=>Date.parse(a.iso)-Date.parse(b.iso))[0]
    const date = key => m[key]?.points.at(-1)?.[0] || '缺测'
    const fact = key => <button className="observation" onClick={()=>go('asset',key)}>
      {names[key]} {key==='etf' ? signed(last(m[key]),1,' 百万美元') : change(m[key])}
      {' · '}{date(key)}{m[key]?.cached && ' · 缓存'} ↗
    </button>
    const dates = new Set(['nasdaq','vix','real','etf'].map(date))
    return <section className="panel brief">
      <div className="head row">
        <h2><LogicIcon/>今日市场研判</h2>
        <small>最近观测{dates.size>1 && ' · 跨日参考'} · 点击查看依据</small>
      </div>
      <div className="briefGrid">
        <div>
          <h3>{riskContext(m)}</h3>
          {fact('nasdaq')}{fact('vix')}
        </div>
        <div>
          <h3>资金成本与现货申赎</h3>
          {fact('real')}{fact('etf')}
        </div>
        <div>
          <h3>下一项重要日程</h3>
          <button className="observation" onClick={()=>go('calendar')}>
            {next ? <>{next.title} ↗<br/>{bj(next.iso)} 北京时间</> : '暂无已收录日程 · 查看日历 ↗'}
          </button>
        </div>
      </div>
      <small>各市场收盘时刻不同。ETF 按已披露交易日统计，不能用来判断盘中资金方向。</small>
    </section>
  }

  function Cards({m, go}) {
    return <div className="marketCards">
      {Object.entries(tickers).map(([key,symbol],index)=>{
        const s = m[key]
        if (!s?.points.length) return <div className="tile" key={key}>{names[key]}　暂无</div>
        const coin = ['btc','eth'].includes(key)
        const quote = coin && dailyQuote(s)
        const color = last(s)>=last(s,1) ? '#35d4a7' : '#f16f82'
        return <button className="tile" key={key} onClick={()=>go('asset',key)}
          title={[s.source, s.asOf, s.delay].join(' · ')}>
          <span className="tileName">
            <i className={'coin c'+index}>{key==='btc' ? <BitcoinIcon size={15}/> : ['','♦','N','S','Au','$','10','V'][index]}</i>
            {coin ? symbol+'/'+s.unit : names[key]}
          </span>
          <strong>{fmt(last(s))}{key==='us10y' && '%'}</strong>
          <span className="num" style={{color}}>{change(s)}</span>
          <Sparkline color={color} values={s.points.slice(-32).map(p=>p[1])}/>
          <small>{s.points.at(-1)[0]}{coin && ' UTC'}{s.cached && ' · 缓存'}</small>
          {coin && <span className="quoteMeta">
            <small>{s.source.split(' · ')[0]} · 日线快照</small>
            <small>{quote.time}</small>
            <small>{quote.status}</small>
            <small>{quote.prior ? '较 '+quote.prior+' 日线' : '无前次观测'}</small>
          </span>}
        </button>
      })}
    </div>
  }

  function Factors({m,go,now}) {
    const signal = divergence(m,now)
    const rows = [
      ['宏观利率','10Y 美债',change(m.us10y),'us10y'],
      ['风险偏好','VIX',fmt(last(m.vix)),'vix'],
      ['机构资金','ETF 净流量',signed(last(m.etf),1,'M'),'etf'],
      ['市场情绪','恐惧与贪婪',fmt(last(m.fear),0)+' / 100','fear']
    ]
    return <section className="panel logic">
      <div className="head row"><h2><LogicIcon/>核心驱动与反证</h2></div>
      {rows.map(([group,label,value,key])=>
        <button key={key} className="factor" onClick={()=>go('asset',key)}>
          <span>{group}</span><small>{label}</small>
          <b className={value.startsWith('-')?'neg':value.startsWith('+')?'pos':''}>{value}</b>
          <small>{m[key]?.points.at(-1)?.[0] || '缺测'}{m[key]?.cached && ' · 缓存'}</small>
        </button>)}
      {signal ? <div className="divergence">
        <h3>收益率回落，纳指也下跌</h3>
        <p>{signal.end} · 连续 {signal.streak} 期。近 90 日同起止日期的 {signal.valid} 个区间中，
          两者同跌 {signal.matches} 次（含本期）。仅凭利率回落无法解释股价，需核对 VIX 和增长数据。</p>
        <button className="textlink" onClick={()=>go('cross','',{assets:['us10y','nasdaq'],days:90,hidden:[],lag:0})}>
          比较这两个市场 ↗</button>
      </div> : <p className="desc">收益率与纳指同跌时，需检查增长预期。仅核对起止日一致、近期且非缓存的观测。</p>}
      <button className="textlink" aria-label="比特币详细分析" onClick={()=>go('btc')}>查看五维归因与反证 ↗</button>
    </section>
  }

  function GraphAudit({go,initial}) {
    const cases = events.filter(event=>api.replay[event.id] && cpiSteps(event,{}).length)
    const [id,setId] = React.useState(initial)
    const [minutes,setMinutes] = React.useState(5)
    const [open,setOpen] = React.useState(false)
    const event = cases.find(e=>e.id===id) || cases[0]
    if (!event) return null
    const marks = api.replay[event.id].marks
    const windows = {5:'5 分钟',60:'1 小时',240:'4 小时',1440:'24 小时',10080:'7 天'}
    return <div className="historical">
      <div className="wrap">
        <button className="textlink" aria-expanded={open} onClick={()=>setOpen(!open)}>
          {open ? '收起历史核验' : '揭晓历史数据并逐项核验'}</button>
        <select aria-label="核验 CPI 事件" value={event.id} onChange={e=>setId(e.target.value)}>
          {cases.map(item=><option key={item.id} value={item.id}>{bj(item.iso).slice(0,10)}　{item.title}</option>)}
        </select>
        <button className="primary" onClick={()=>go('replay',event.id)}>在历史 K 线上验证 →</button>
      </div>
      {open && <>
        <div className="wrap">
          <small>{bj(event.iso)} 北京时间 · 上方节点为当前参考，以下单独核对历史窗口</small>
          <div className="seg">
            {Object.keys(marks).map(key=><button key={key} aria-pressed={+key===minutes}
              onClick={()=>setMinutes(+key)}>{windows[key]}</button>)}
          </div>
        </div>
        <CpiAudit event={event} mark={marks[minutes]} window={windows[minutes]}/>
      </>}
    </div>
  }

  function CpiAudit({event, mark, window}) {
    const steps = cpiSteps(event,mark)
    if (!steps.length) return null
    return <section className="audit">
      <h3>传导路径核验 · 公布后 {window}</h3>
      <p className="desc">起点取本次发布值和公布前预期。BTC/USDT 使用 Binance 历史档案的分钟收盘价。
        其他节点需要同一窗口的盘中观测，日线不能代替。</p>
      <div className="wrap">
        <a href={event.forecastUrl} className="textlink" target="_blank" rel="noreferrer">预期来源 ↗</a>
        <a href={event.url} className="textlink" target="_blank" rel="noreferrer">公布结果 ↗</a>
        <a href="https://data.binance.vision/?prefix=data/spot/" className="textlink" target="_blank" rel="noreferrer">BTC 行情来源 ↗</a>
      </div>
      <ol>{steps.map(([name,status,detail])=><li key={name}>
        <b>{name}</b><span className={status==='符合'?'pos':status==='背离'?'neg':''}>{status}</span><small>{detail}</small>
      </li>)}</ol>
      <p>从利率预期开始缺少同期证据。{steps.at(-1)[1]==='背离'
        ? 'BTC 走势与预设方向背离，需重新检查定价和现货需求。'
        : '不能仅凭 BTC 走势确认整条路径，还需排查提前定价和独立卖压。'}</p>
    </section>
  }

  return {useRoute, Comparison, Calendar, Headline, Brief, Cards, Factors, CpiAudit, GraphAudit,
    reviewStory, reviewArchive, replayAxis}
}

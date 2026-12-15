import {reviewStory, reviewArchive} from '../lib/news.js'
import {bj} from '../lib/events.ts'
import {readMarketSeries} from './market.js'
import {createHome} from './home.jsx'
import {createRouter, replayAxis} from './state.js'
import {createComparison} from './comparison.jsx'
import {createCalendar} from './calendar.jsx'
import {cpiSteps} from './insights.js'

// Adapter for the existing single-file dashboard. Reuse its React instance,
// chart renderer, source links and the exact calendar / replay catalog.
export function createViews(api) {
  const {React, pages, events} = api
  const {Brief,Cards,Factors} = createHome(api)
  const useMarketSeries = snapshot => React.useMemo(()=>readMarketSeries(snapshot),[snapshot])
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

  return {useMarketSeries, useRoute, Comparison, Calendar, Headline, Brief, Cards, Factors, CpiAudit, GraphAudit,
    reviewStory, reviewArchive, replayAxis}
}

import {createEvidence} from './evidenceView.jsx'
import {createReport} from './report.jsx'
import {reviewStory} from '../lib/news.js'
import {bj} from '../lib/events.ts'
import {readMarketSeries} from './market.js'
import {createHome} from './home.jsx'
import {observeGoldDollar} from './goldDollar.js'
import {createRouter, replayAxis} from './state.js'
import {createDialogs} from './dialogs.jsx'
import {createComparison} from './comparison.jsx'
import {createCalendar} from './calendar.jsx'
import {createReplay} from './replay.jsx'
export {events} from '../lib/events.ts'

// Adapter for the existing single-file dashboard. Reuse its React instance,
// chart renderer, source links and the exact calendar / replay catalog.
export function createViews(api) {
  const {React, pages} = api
  const {Brief,Cards,Factors} = createHome(api)
  function useMarketSeries(snapshot) {
    // Keep the last pair across route changes, never across page reloads.
    // Derive the next view during the same render as the new snapshot so
    // an old alert can't flash alongside corrected or missing prices.
    const [view,setView]=React.useState(null)
    if (view?.snapshot===snapshot) return view
    const series=readMarketSeries(snapshot)
    const goldWindow=observeGoldDollar(view?.goldWindow,series,Date.now())
    const next={snapshot,series,goldWindow}
    setView(next)
    return next
  }
  const useRoute = createRouter(React, pages)
  const {Search,ChartDialog} = createDialogs(api)
  const Comparison = createComparison({...api,ChartDialog})
  const Calendar = createCalendar(api)
  const evidence=createEvidence(api)
  const Report=createReport(api,evidence)

  // The embedded snapshot may be days old. Check its age on the first
  // render, including when offline, before effects or a refresh can run.
  function useBrowserTime() {
    const [now,setNow]=React.useState(Date.now)
    React.useEffect(()=>{
      const timer=setInterval(()=>setNow(Date.now()),30000)
      return ()=>clearInterval(timer)
    },[])
    return now
  }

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

  return {Search, useBrowserTime, useMarketSeries, useRoute, Comparison, Calendar, Headline, Brief, Cards, Factors,
    ...createReplay(api),reviewStory, Report, Asset:evidence.Asset}
}

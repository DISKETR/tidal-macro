import {headlineGuide,headlineTerms} from '../lib/headlines.js'
import {newsDepth,newsDepthOptions} from './newsDepth.js'
import {newsMatch} from './newsMatch.js'

const step=16
const compactWidth='(max-width: 710px)'
const isNarrow=()=>globalThis.matchMedia?.(compactWidth).matches ?? false
function watchWidth(update) {
  const media=globalThis.matchMedia?.(compactWidth)
  media?.addEventListener('change',update)
  return ()=>media?.removeEventListener('change',update)
}

function guide(story) {
  return !story.id && story.title===story.raw ? headlineGuide(story.source,story.raw) : ''
}

export function createNewsFeed(React,{useValue,useNewsReturn,newsSourceChoices},NewsStatus) {
  return function NewsFeed({go,now,stories,compact=false,loading,feed,batchState,labels,NewsIcon,NextIcon,rank,format}) {
    const [query,setQuery]=useValue('newsQuery','')
    const [score,setScore]=useValue('newsScore',0)
    const [source,setSource]=useValue('newsSource','全部来源')
    const [savedDepth,setDepth]=useValue('newsDepth','')
    const [order,setOrder]=useValue('newsOrder','最新')
    const [limit,setLimit]=useValue('newsLimit',step)
    const narrow=React.useSyncExternalStore(watchWidth,isNarrow)
    const reveal=React.useRef(null)
    const search=React.useRef(null)
    const depth=!compact && newsDepthOptions.some(option=>option.id===savedDepth) ? savedDepth : ''
    const evidence=React.useMemo(()=>compact ? null :
      new Map(stories.map(item=>[item,newsDepth(item,now)])),[compact,stories,now])
    const filtered=!!query || score!==0 || source!=='全部来源' || !!depth
    const term=query.trim().toLowerCase()
    const matches=stories.filter(item=>item.score>=score && Date.parse(item.iso)<=now &&
      (source==='全部来源' || item.source===source) &&
      (!depth || evidence.get(item).id===depth) &&
      (!term || newsMatch([item.title,item.raw,item.label||labels[item.topic],item.source,headlineTerms(item),guide(item)]
        .join(' '),term)))
    if (order==='重要' && !compact) matches.sort((a,b)=>b.score-a.score)

    // The selected URL can move when fresh items arrive during a detail visit.
    // Extend its batch before the existing return hook resolves a DOM target.
    const spot=history.state?.tidalSpot
    const index=spot?.collection==='news' ? matches.findIndex(item=>item.url===spot.key) : -1
    const count=Math.max(limit,Math.ceil((index+1)/step)*step)
    let rows=matches
    if (compact) {
      const lead=matches.filter(item=>item.score>=3).slice(0,3)
      rows=[...lead,...rank(matches,now).filter(item=>!lead.includes(item))].slice(0,6)
    } else if (narrow) rows=matches.slice(0,count)
    const landing=useNewsReturn(rows,stories,loading,compact)
    const remaining=matches.length-rows.length
    React.useLayoutEffect(()=>{
      const url=reveal.current
      if (!url) return
      reveal.current=null
      const target=Array.from(landing.ref.current.querySelectorAll('.newsline')).find(el=>el.dataset.return===url)
      target?.focus({preventScroll:true})
      target?.scrollIntoView({block:'nearest',behavior:'instant'})
    })
    function change(setter,value) {
      if (limit!==step) setLimit(step)
      setter(value)
    }
    function clear() {
      change(setQuery,'')
      setScore(0)
      setSource('全部来源')
      setDepth('')
      setOrder('最新')
    }
    return <section className="panel feed" ref={landing.ref}>
      <div className="row head">
        <h2 {...landing.heading}><NewsIcon/>{compact?'全球财经快讯':'新闻列表'}</h2>
        {compact ? <button className="textlink" onClick={()=>go('news')}>财经新闻 ↗</button>
          : <div className="seg">{['最新','重要'].map(name=>
            <button key={name} aria-pressed={name===order} onClick={()=>change(setOrder,name)}>{name}</button>)}</div>}
      </div>
      {landing.message && <p id={landing.messageId} className="returnStatus" role="status">{landing.message}</p>}
      {!compact && <>
        <div className="wrap filters newsFilters">
          <input ref={search} aria-label="搜索新闻" placeholder="搜索中文主题、标题、英文原文" value={query}
            onChange={event=>change(setQuery,event.target.value)}/>
          <select aria-label="选择来源" value={source} onChange={event=>change(setSource,event.target.value)}>
            {newsSourceChoices(stories,source).map(name=><option key={name}>{name}</option>)}
          </select>
          <select aria-label="筛选等级" value={score} onChange={event=>change(setScore,+event.target.value)}>
            {[0,3,4,5].map(n=><option key={n} value={n}>{n?n+' 星以上':'全部星级'}</option>)}
          </select>
          <select aria-label="研究类型" value={depth} onChange={event=>change(setDepth,event.target.value)}>
            <option value="">研究类型</option>
            {newsDepthOptions.map(({id,label})=><option key={id} value={id}>{label}</option>)}
          </select>
          <div className="newsFilterInfo">
            <small>{matches.length} 条 · 星级按事件类型评定</small>
            {filtered && matches.length>0 && <button type="button" className="textlink"
              onClick={()=>{clear();search.current?.focus()}}>清空筛选</button>}
          </div>
        </div>
        <NewsStatus {...{feed,batchState,source,clear,filtered}} empty={!matches.length}/>
      </>}
      {rows.map(item=>{
        const time=format(item.iso),hint=guide(item),badge=evidence?.get(item)
        return <button key={item.url} className="newsline" data-return={item.url}
          onClick={()=>go('story',item.url,undefined,compact?undefined:item.url)}>
          <time dateTime={item.iso}>{time.slice(11)}<small><span>{time.slice(0,4)}</span> {time.slice(5,10)}</small></time>
          <div><b>{item.title}</b>
            {hint && <small>读题提示 · {hint}</small>}
            <small>{badge && <span data-news-depth={badge.id}>{badge.label}</span>}<span>{item.source}</span>　<span>{item.label||labels[item.topic]||'综合'}</span>
              {!item.id && item.raw && item.raw!==item.title && <span> · 标题译文</span>}
              {!item.id && <span> · 全文待核验</span>}</small>
          </div>
          <span className={'stars s'+item.score} aria-label={item.score+' 星'}>{'★'.repeat(item.score)}</span>
          <NextIcon size={14}/>
        </button>
      })}
      {compact && !rows.length && <p className="empty">暂无匹配消息，请调整筛选条件。</p>}
      {!compact && narrow && matches.length>step && <footer className="news-batches">
        <small role="status">已显示 {rows.length} / {matches.length} 条</small>
        {remaining>0 && <button type="button" className="primary" data-more-news=""
          onClick={()=>{reveal.current=matches[rows.length].url;setLimit(rows.length+step)}}>
          再看 {Math.min(step,remaining)} 条</button>}
        <button type="button" className="textlink" onClick={()=>{
          const heading=landing.ref.current.querySelector('[data-return-heading]')
          heading.focus({preventScroll:true})
          heading.scrollIntoView({block:'start',behavior:'instant'})
        }}>回到筛选 ↑</button>
      </footer>}
    </section>
  }
}

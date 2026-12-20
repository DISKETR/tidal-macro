import {NEWS_BATCH, matchNews, pageNews, newsTime} from './newsFeed.js'
import {saveVisit,visitIdentity} from './visit.js'
import {revealFocus} from './focus.js'

// Full news centre only. Home keeps its independent compact selection and markup.
export function createNewsFeed(React,{useValue,useNewsReturn,newsSourceChoices,NewsStatus}) {
  function NewsRow({story,stamp,latest,topics,go,Chevron}) {
    const theme=story.label || topics[story.topic] || '综合'
    const note=theme+(story.id?'':(story.raw&&story.raw!==story.title?' · 标题译文':'')+' · 全文待核验')
    return <button type="button" className="newsline" data-return={story.url}
      aria-label={story.title+'，'+stamp.full+' 北京时间，'+story.source+'，'+note+'，'+story.score+' 星'}
      onClick={()=>go('story',story.url,undefined,story.url)}>
      <time dateTime={story.iso}>{stamp.time}{!latest&&<small><span>{stamp.day.slice(0,4)}</span> {stamp.day.slice(5)}</small>}</time>
      <div><b>{story.title}</b><small>{story.source}　<span>{note}</span></small></div>
      <span className={'stars s'+story.score}>{'★'.repeat(story.score)}</span><Chevron size={14}/>
    </button>
  }

  return function NewsFeedFull({go,now,stories,loading,feed,batchState,topics,Icon,Chevron}) {
    const [query,saveQuery]=useValue('newsQuery',''), [score,saveScore]=useValue('newsScore',0)
    const [source,saveSource]=useValue('newsSource','全部来源'), [order,saveOrder]=useValue('newsOrder','最新')
    const [limit,saveLimit]=useValue('newsLimit',NEWS_BATCH)
    const matched=React.useMemo(()=>matchNews(stories,{now,query,score,source,order,labels:topics}),
      [stories,now,query,score,source,order,topics])
    const entry=visitIdentity(), spot=history.state?.tidalSpot
    const target=spot?.collection==='news'?spot.key:null
    const model=pageNews(matched,limit,target)
    // A URL may move into a later batch while its detail is open. Mount that
    // batch now, before the shared layout hook looks up its actual button.
    const landing=useNewsReturn(matched,stories,loading,false)
    React.useLayoutEffect(()=>{
      if (!loading && target && entry===visitIdentity() && history.state?.tidalSpot?.key===target && model.limit>limit) {
        // Preserve the return receipt. The ordinary input setter intentionally
        // invalidates that receipt; background refresh is not a user action.
        saveVisit({tidalView:{...history.state?.tidalView,newsLimit:model.limit}})
      }
    },[loading,entry,target,model.limit,limit])

    const handoff=React.useRef(null)
    React.useLayoutEffect(()=>{
      const request=handoff.current
      if (!request) return
      handoff.current=null
      if (request.entry!==visitIdentity()) return
      const next=Array.from(landing.ref.current?.querySelectorAll('.newsline')||[])
        .find(el=>el.dataset.return===request.url)
      if (!next) return
      // Touch keeps the reader at the old end of the list. Keyboard and
      // assistive activation continue *through the new rows*, not past them.
      if (request.keyboard || !model.remaining) {
        next.focus({preventScroll:true})
        if (request.keyboard) revealFocus(next)
      }
    },[model.rows.length,model.remaining,entry,landing.ref])

    const change=(active,next,save)=>{
      if (active===next) return
      save(next)
      saveLimit(NEWS_BATCH)
    }
    const clear=()=>{
      saveQuery('');saveScore(0);saveSource('全部来源');saveLimit(NEWS_BATCH)
    }
    const more=e=>{
      if (!model.nextCount) return
      handoff.current={entry,url:matched[model.rows.length].url,keyboard:e.detail===0}
      saveLimit(model.rows.length+NEWS_BATCH)
    }
    const latest=order==='最新'
    let lastDay
    return <section className="panel feed newsFeedFull" ref={landing.ref}>
      <div className="row head"><h2 {...landing.heading}><Icon/>全球财经快讯</h2>
        <div className="seg">{['最新','重要'].map(value=><button key={value} type="button" aria-pressed={order===value}
          onClick={()=>change(order,value,saveOrder)}>{value}</button>)}</div></div>
      {landing.message&&<p id={landing.messageId} className="returnStatus" role="status">{landing.message}</p>}
      <div className="wrap filters"><input placeholder="搜索中文主题、标题、英文原文" aria-label="搜索中文主题、标题、英文原文"
        value={query} onChange={e=>change(query,e.target.value,saveQuery)}/>
        <select aria-label="选择来源" value={source} onChange={e=>change(source,e.target.value,saveSource)}>
          {newsSourceChoices(stories,source).map(name=><option key={name}>{name}</option>)}</select>
        <select aria-label="筛选等级" value={score} onChange={e=>change(score,Number(e.target.value),saveScore)}>
          {[0,3,4,5].map(n=><option key={n} value={n}>{n?n+' 星以上':'全部星级'}</option>)}</select></div>
      <div className="newsFeedInfo">
        <span role="status" aria-live="polite" aria-atomic="true">已显示 {model.rows.length} / {model.total} 条</span>
        <span>时间为北京时间{latest?'':' · 星级表示事件重要程度'}</span></div>
      <NewsStatus feed={feed} batchState={batchState} source={source} empty={!matched.length}
        filtered={!!query||score!==0||source!=='全部来源'} clear={clear}/>
      {model.rows.map(story=>{
        const stamp=newsTime(story.iso), start=latest && stamp.day!==lastDay
        lastDay=stamp.day
        return <React.Fragment key={story.url}>
          {start&&<h3 className="newsFeedDay"><time dateTime={stamp.day}>{stamp.heading}</time></h3>}
          <NewsRow {...{story,stamp,latest,topics,go,Chevron}}/>
        </React.Fragment>
      })}
      {!!model.remaining&&<button type="button" className="newsFeedMore" onClick={more}>
        显示更多 {model.nextCount} 条（剩余 {model.remaining} 条）</button>}
    </section>
  }
}

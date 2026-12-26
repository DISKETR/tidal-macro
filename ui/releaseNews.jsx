import {storyAnalysis} from './releaseNewsAnalysis.js'
import {newsForRelease,releaseForStory} from './releaseNews.js'

export function createStoryReleaseLink(React) {
  return function StoryReleaseLink({story,go}) {
    const now=Date.now()
    const release=releaseForStory(story,now)
    if (!release) {
      const card=storyAnalysis(story,now)
      if (!card) return null
      return <section className="storyRelease" data-story-analysis="" aria-label="新闻条件推演">
        <h2>{card.label} · 条件推演</h2>
        <small>仅据标题列出核验路径。资金流向与提前定价均待核实。</small>
        <p><strong>资金流向</strong>　{card.flow}</p>
        <p><strong>提前定价</strong>　{card.pricing}</p>
        <p><strong>撤回条件</strong>　{card.retract}</p>
      </section>
    }
    const {id}=release
    const graph='story-release:'+id, replay='story-review:'+id
    return <div className="wrap" style={{marginTop:12}} data-story-release={id}>
      <button className="primary" style={{minHeight:44}} data-release-open="" data-return={graph}
        onClick={()=>go('graph','release:'+id,undefined,graph)}>查看本次发布与反应 →</button>
      <button className="textlink" data-release-replay="" data-return={replay}
        onClick={()=>go('replay','release:'+id,undefined,replay)}>盲复盘 →</button>
    </div>
  }
}

export function createReleaseNews(React) {
  return function ReleaseNews({study,event,stories,go,now,batchState,feed}) {
    if (study.phase==='blind') return null
    const story=study.phase==='published' && newsForRelease(event,stories,now)
    const anchor='release-story:'+event.id
    const empty=study.phase==='pending' ? '尚未到计划发布时间，暂不显示本次公告。'
      : batchState==='pending' ? '正在核对本次发布的站内新闻。'
      : '当前新闻快照中没有与本次发布核对一致的报道。'
    return <div data-release-news="">
      {story ? <button className="textlink" data-return={anchor} data-release-story={event.id}
        onClick={()=>go('story',story.url,undefined,anchor)}>查看站内新闻 · {story.title} →</button>
        : <p className="desc">{empty}</p>}
      {feed?.sources?.BEA?.ok===false && study.phase==='published' &&
        <small>本批 BEA 新闻未更新。</small>}
    </div>
  }
}

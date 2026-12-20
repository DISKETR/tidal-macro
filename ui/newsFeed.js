import {bj} from '../lib/events.ts'
import {headlineTerms} from '../lib/headlines.js'

export const NEWS_BATCH=30

// The merged story collection already has the site's latest-first order.
// Only the full news view ranks by importance, on a filtered copy.
export function matchNews(stories,{now,query='',score=0,source='全部来源',order='最新',labels={}}) {
  const term=query.toLowerCase()
  const matched=stories.filter(story=>
    story.score>=score && Date.parse(story.iso)<=now &&
    (source==='全部来源' || story.source===source) &&
    (!term || [story.title,story.raw,story.label||labels[story.topic],story.source,headlineTerms(story)]
      .join(' ').toLowerCase().includes(term)))
  return order==='重要' ? matched.sort((a,b)=>b.score-a.score) : matched
}

// A reading visit remembers its batch ceiling, not a particular row number.
// On Back, the same URL can now live beyond that ceiling. Outside restoration
// the caller leaves targetUrl empty so manual changes always start a new page.
export function pageNews(matched,limit=NEWS_BATCH,targetUrl=null) {
  const ceiling=Number.isSafeInteger(limit) && limit>0 ? Math.ceil(limit/NEWS_BATCH)*NEWS_BATCH : NEWS_BATCH
  const index=targetUrl ? matched.findIndex(story=>story.url===targetUrl) : -1
  limit=Math.max(ceiling,Math.ceil((index+1)/NEWS_BATCH)*NEWS_BATCH)
  const rows=matched.slice(0,limit), total=matched.length, remaining=total-rows.length
  return {rows,limit,total,remaining,nextCount:Math.min(NEWS_BATCH,remaining)}
}

// Only matched (valid and already visible) timestamps reach the row renderer.
export function newsTime(iso) {
  const full=bj(iso), day=full.slice(0,10), time=full.slice(11)
  const [year,month,date]=day.split('-')
  const weekday='日一二三四五六'[new Date(day+'T00:00:00Z').getUTCDay()]
  return {day,time,full,heading:year+' 年 '+Number(month)+' 月 '+Number(date)+' 日 周'+weekday}
}

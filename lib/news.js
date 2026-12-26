import {translateHeadline} from './headlines.js'
import rules from './headline-rules.json' with { type: 'json' }

// Keep ingestion, Mac/cache reads and report ranking on the same ordered rules.
// RSS topic and stars alone are never evidence for a market transmission path.
const patterns = rules.map(rule => ({ ...rule, match: new RegExp(rule.pattern, 'i') }))
const specific = patterns.filter(rule => !rule.fallback)
const fallback = patterns.filter(rule => rule.fallback)
const feeds = new Set(['美联储','联储讲话','BLS','BEA','CoinDesk','SEC','欧洲央行'])

function feedRating(source,raw) {
  if (source==='联储讲话') return {topic:'speech',score:3}
  if (source==='欧洲央行') return {topic:'ecb',score:/monetary policy decisions/i.test(raw) ? 4 : 2}
  if (source==='SEC') return {topic:'sec',score:/\b(?:crypto(?:currency|currencies)?|bitcoin|digital assets?|ether|ethereum|stablecoins?)\b/i.test(raw) ? 3 : 1}
  return fallback.find(item => item.match.test(raw)) ??
    {topic:'other',score:source==='BEA' || source==='CoinDesk' ? 2 : 1}
}
const releases = {
  cpi: ['BLS', '通胀', '对照核心与整体 CPI、环比与同比，另查公布前的一致预期。'],
  ppi: ['BLS', '生产价格', '核对最终需求分项与前值修订，再检查成本变化能否传导到消费端。'],
  jobs: ['BLS', '就业', '核对新增就业、前值修订和时薪变化，区分全国与地区口径。'],
  pce: ['BEA', '消费与物价', '分别核对核心 PCE 价格和实际消费支出。'],
  fed: ['美联储', '货币政策', '对照前次政策声明及会前利率定价，区分当前决议与未来指引。'],
  minutes: ['美联储', '会议纪要', '核对会议日期与纪要发布日期，区分委员讨论和最终投票。'],
}
export function reviewStory(story) {
  // Some older feeds generated title from just a substring of raw. A changed
  // direction, negation or regional scope must invalidate that summary too.
  const raw = (typeof story.raw==='string' && story.raw.trim()) ||
    (typeof story.title==='string' && story.title.trim()) || ''
  const title = translateHeadline(story.source,raw) || raw
  const rule = specific.find(item => item.match.test(raw))
  const rating = rule || (feeds.has(story.source) && raw ? feedRating(story.source,raw) : null)
  const staleTag = ['oi', 'liquidations', 'funding', 'corporate', 'regulation', 'ipo', 'technology', 'mstr'].includes(story.topic)
  const topic = rating?.topic ?? (staleTag ? 'other' : story.topic)
  const score = rating?.score ?? (staleTag || ![1,2,3,4,5].includes(story.score) ? 2 : story.score)
  const release = Object.hasOwn(releases,topic) && releases[topic]
  const official = release && release[0] === story.source && !rule
  const check = rule?.check || (official ? release[2] : '')
  const label = rule?.label || (official ? release[1] : '')
  // Never let RSS metadata stand in for an explicitly curated calendar event.
  const {source, url, iso} = story
  return { source, url, iso, raw, title, topic, score, label, check }
}

export function headlineStatus(story) {
  return [story.label, story.title!==story.raw && '标题译文', '仅收录标题，全文待核验'].filter(Boolean).join(' · ')
}

// Correct legacy auto-generated headline checks at read/export time only.
// Preserve the dated archive, editorial text, links and curated event rows.
export function reviewArchive(report, stories) {
  if (report.mode === 'AI 研究首刊') return report
  const byUrl = new Map(stories.map(item => [item.url, item]))
  return { ...report, sections: report.sections.map(section => {
    if (section.title !== '重点消息') return section
    return { ...section, rows: section.rows.map(row => {
      if (!row.body.includes('依据标题，未核验全文。') || !row.check?.startsWith('推演 · ')) return row
      const source = byUrl.get(row.links[0]?.url)
      const story = reviewStory(source?.raw ? source : { title: row.title, topic: 'other' })
      const body = row.body.replace(/\d+\/5 重要度。依据标题，未核验全文。$/, '')
      return { ...row, title: story.title, body: body + headlineStatus(story),
        check: story.check ? '核验要点 · ' + story.check : '' }
    }) }
  }) }
}

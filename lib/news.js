import rules from './headline-rules.json' with { type: 'json' }

// Keep ingestion, Mac/cache reads and report ranking on the same ordered rules.
// RSS topic and stars alone are never evidence for a market transmission path.
const patterns = rules.map(rule => ({ ...rule, match: new RegExp(rule.pattern, 'i') }))
const translations = new Map([
  ['Cayman Islands court strips BitMart board of power and hands control to provisional liquidators',
    '开曼群岛法院解除 BitMart 董事会职权，将控制权交给临时清盘人'],
  ['U.S. application window opens for stablecoin issuers, and OCC urges rapid action',
    '美国开放稳定币发行人申请，OCC 敦促尽快行动'],
  ['In the age of AI, cryptography cannot stand still', '人工智能时代，密码学不能停滞不前'],
  ['Crypto’s tough IPO market could push more firms to sell in 2027, investment bank Houlihan Lokey says',
    '投行 Houlihan Lokey 认为，加密企业上市遇冷可能促使更多公司在 2027 年寻求出售'],
])
const releases = {
  cpi: ['BLS', '通胀', '对照核心与整体 CPI、环比与同比，另查公布前的一致预期。'],
  ppi: ['BLS', '生产价格', '核对最终需求分项与前值修订，再检查成本变化能否传导到消费端。'],
  jobs: ['BLS', '就业', '核对新增就业、前值修订和时薪变化，区分全国与地区口径。'],
  pce: ['BEA', '消费与物价', '分别核对核心 PCE 价格和实际消费支出。'],
  fed: ['美联储', '货币政策', '对照前次政策声明及会前利率定价，区分当前决议与未来指引。'],
  minutes: ['美联储', '会议纪要', '核对会议日期与纪要发布日期，区分委员讨论和最终投票。'],
}
export function reviewStory(story) {
  const raw = story.raw?.trim() || story.title
  const title = translations.get(raw) || story.title
  const rule = patterns.find(item => item.match.test(raw))
  const release = Object.hasOwn(releases, story.topic) && releases[story.topic]
  const staleTag = ['oi', 'liquidations', 'funding', 'corporate', 'regulation', 'ipo', 'technology'].includes(story.topic)
  const topic = rule?.topic ?? (staleTag ? 'other' : story.topic)
  const score = rule?.score ?? (staleTag || ![1,2,3,4,5].includes(story.score) ? 2 : story.score)
  const official = release && release[0] === story.source && !rule
  const check = rule?.check || (official ? release[2] : '')
  const label = rule?.label || (official ? release[1] : '')
  // Never let RSS metadata stand in for an explicitly curated calendar event.
  const {source, url, iso} = story
  return { source, url, iso, raw, title, topic, score, label, check }
}

export function headlineStatus(story) {
  return [story.label, '仅收录标题，全文待核验'].filter(Boolean).join(' · ')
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

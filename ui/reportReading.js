import {headlineGuide,translateHeadline} from '../lib/headlines.js'

// Older CoinDesk rows can differ from rolling headlines at the same URL.
// Match whole archived strings after trying the shared editorial dictionary.
const archiveTitles=new Map([
  ["Live updates: Bitcoin makes Christmas push for $50,000",
    "滚动报道｜比特币圣诞节冲击 5 万美元"],
  ["Live updates: Bitcoin slips back to $46,000 as inflation data points to more rate hikes",
    "滚动报道｜通胀数据指向进一步加息，比特币回落至 4.6 万美元"],
  ["Live updates: Bitcoin steady near $45,000 as tech sector stumbles",
    "滚动报道｜科技板块走弱，比特币在 4.5 万美元附近持稳"],
  ["Bitcoin tops $47,000 in 6% jump as crypto rally wipes out $313 millon in BTC, ETH shorts",
    "比特币涨 6% 突破 4.7 万美元，比特币和以太坊空头在反弹中遭遇平仓（原题金额单位拼写有误，数额待核）"],
  ["Live updates: Bitcoin pulls off worst levels as stocks edge higher",
    "滚动报道｜股市微升，比特币脱离低点"],
  ["Live updates: Bitcoin reclaims $45,000 as markets go to risk-on mode on Thursday",
    "滚动报道｜周四风险偏好回升，比特币重返 4.5 万美元"],
  ["Live updates: Bitcoin set to re-test lows as stocks and dollar surge",
    "滚动报道｜股市和美元大涨，比特币或再度下探低点"],
  ["Live updates: Bitcoin back on defense after snapping 9-week losing streak",
    "滚动报道｜比特币结束连续九周下跌后再度承压"],
])

// Questions for specific headlines are editorial reading aids. Keep them
// separate from the signed issue, even when opening a retained edition.
const questions=new Map([
  ['Japan’s biggest power company sold its bitcoin miner business. An onsen may give it a second life.',[
    'btc','查买方是否披露矿机重启时间、用电量和实际算力，再对照比特币价格。',
    '若只转让设备或试验余热供暖，不能算新增挖矿产能。']],
  ['Inside Venice, bitcoin pioneer Erik Voorhees’ $1 billion private AI company',[
    'nasdaq','核对 Venice 的估值口径和实际收入，再看纳指是否走高。',
    '若估值只来自单笔融资，且收入没有跟进，不能据此判断行业需求增长。']],
  ['It’s time to update the store-of-value definition in the age of AI and hacking',[
    'btc','把保值观点写成可检验的问题。下一次风险升温时，比特币跌幅能否小于黄金？',
    '同一窗口内，若黄金持平或上涨而比特币下跌，就不支持这次避险假设。']],
  ['The SEC is breaking down the barriers between Wall Street and crypto',[
    'btc','查美国证监会原文的适用对象和生效日，再看机构是否实际开放比特币交易。',
    '若仍在征求意见，或开放范围不含比特币，不能据此预期新增买盘。']],
  ['Sanctioned Russian banking giant Sberbank rolls out bitcoin trading to all clients',[
    'btc','核对银行提供现货还是衍生品，再查是否披露客户实际买入量。',
    '若客户只能交易现金结算合约，开户增加也不能证明比特币现货需求上升。']],
])

function prompts(source,raw) {
  if (source==='CoinDesk' && questions.has(raw)) return questions.get(raw)
  if (['联储讲话','美联储','欧洲央行','BLS','BEA'].includes(source))
    return ['us10y','先查原文与上次发布有何变化，再看美债十年期收益率是否在发布后持续上行。',
      '若措辞未变或收益率很快回落，不能据此判断紧缩预期升温。']
  if (/\b(?:ether|ethereum|eth)\b|以太坊/i.test(raw))
    return ['eth','核对原文涉及的时间和范围，再比较以太坊和比特币在同一时段的涨跌幅。',
      '若两者表现接近，仅凭价格不能认定以太坊受到了独立影响。']
  if (source==='CoinDesk' || /\b(?:bitcoin|btc)\b|比特币/i.test(raw))
    return ['btc','核对原文所述事项是否已发生，再比较比特币与以太坊同期涨跌幅。',
      '若消息发布前已有相同走势，或两者涨跌幅接近，应重新核对比特币独有的影响。']
  return ['spx','核对原文的时间与适用范围，再查下一交易日标普 500 是否下跌。',
    '若只影响个别公司，标普 500 并未走低，就不支持风险扩散的判断。']
}

// Use only the issuer and original title frozen in this row. Never resolve
// the URL against today's rolling feed or insert text into a report object.
export function reportReading(row) {
  if (row.kind!=='报道' || !row.title) return
  const source=row.body.split(' · ')[1] || ''
  const raw=row.body.split(' · 英文原题　')[1] || row.title
  const needsTranslation=/[a-z]/i.test(row.title) && !/\p{Script=Han}/u.test(row.title)
  const translation=needsTranslation ? translateHeadline(source,row.title) ||
    (source==='CoinDesk' ? archiveTitles.get(row.title) : undefined) : undefined
  const guide=needsTranslation && !translation ? headlineGuide(source,row.title) : ''
  const [metric,signal,counterexample]=prompts(source,raw)
  return {translation,guide,untranslated:needsTranslation && !translation,metric,signal,counterexample}
}

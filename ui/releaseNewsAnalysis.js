import {stamp} from './closed.js'

// RSS tags can match fragments of unrelated names (e.g. "mstr" in Armstrong).
// These are conditional checks, never facts or answers for a replay.
const cases=[
  ['美联储','federalreserve.gov',/^Federal Reserve issues FOMC statement\b/i,'联储利率决议',
    '若政策比预期更紧，核对短债基金净申购与股票基金净赎回是否同时出现。',
    '先查会前利率期货隐含路径，再看声明与记者会后两年期收益率是否分别跳升。',
    '若利率路径未上移，或记者会后收益率回落，撤回持续收紧的解读。'],
  ['美联储','federalreserve.gov',/release economic projections from .*FOMC meeting/i,'联储经济预测',
    '若利率预测上调，检查长债基金是否净赎回，另查短债基金有无承接。',
    '把同一年末的利率中位数与会前期货对照，单独核对同刻决议。',
    '若预测已在会前价格中体现，撤回新增紧缩冲击的判断。'],
  ['美联储','federalreserve.gov',/^Minutes of the Federal Open Market Committee\b/i,'联储会议纪要',
    '若纪要透露更多收紧倾向，核对公布后短债与股票基金的净申赎。',
    '先排除会议当天已知信息，再对照纪要发布前后的利率期货。',
    '若只是重述会后声明，或后续数据已改变政策条件，撤回新增信号判断。'],
  ['欧洲央行','ecb.europa.eu',/^Monetary policy decisions\b/i,'欧洲央行决议',
    '若欧元利率预期上调，查欧元区债券基金净申赎，汇率上涨本身不能确认流入。',
    '对比会前欧元隔夜指数掉期与会后隐含路径，分开观察决议和记者会。',
    '若欧元仅随美元普遍走弱而升值，撤回欧央行驱动的归因。'],
  ['BEA','bea.gov',/^U\.S\. International Trade in Goods and Services,/i,'美国进出口',
    '若实际出口走强，核对出口行业基金净申购及相对大盘表现。',
    '对照发布前的贸易差额预期，检查美元与出口板块是否已提前变动。',
    '若逆差缩小主要源于进口下滑或价格变化，撤回外需增强的判断。'],
  ['BEA','bea.gov',/^Personal Income and Outlays,/i,'消费与物价',
    '若核心物价超预期，核对长债和成长股基金净赎回，不能用价格下跌代替流量。',
    '核对同月核心 PCE 环比的事前预期，再比较公布前后两年期美债收益率。',
    '若仅整体物价走高，或前月下修抵消本月增幅，撤回通胀加速的判断。'],
  ['BEA','bea.gov',/^GDP,? \((?:Advance|Second|Third) Estimate\)/i,'美国经济增长',
    '若内需走强，检查周期行业基金相对防御行业的净申购。',
    '按同一季度和估算版本核对事前预期，再查利率与周期股是否已先行变动。',
    '若增长主要来自补库存或进口减少，撤回内需加速的判断。'],
  ['BLS','bls.gov',/^(?:Consumer|Producer) Price Index\b/i,'美国价格指标',
    '若价格压力扩散，核对通胀保值债券基金与普通国债基金净申赎。',
    '先核对同口径月率共识与修订，再看短债收益率在发布前后的变化。',
    '若涨幅集中在少数波动分项，撤回广泛通胀压力增强的判断。'],
  ['BLS','bls.gov',/^(?:The )?(?:Employment Situation|Job Openings and Labor Turnover)\b/i,'美国劳动力市场',
    '若用工需求转弱，查周期行业基金有无净赎回，并对照防御行业。',
    '将同一统计期的数据与事前预期比较，再核对利率期货是否提前反映降温。',
    '若下降只涉及局部地区或被前值上修抵消，撤回全国性降温判断。'],
  ['CoinDesk','coindesk.com',/\b(?:rate hikes?|rate cuts?|FOMC)\b/i,'媒体对利率的解读',
    '若怀疑资金撤出风险资产，核对现货主动卖出与相关基金净赎回。',
    '先找原始数据或政策首次公开时刻。若价格在报道前已变，区分早先消息和报道影响。',
    '若利率期货未同步变化，或报道早于所指数据公布，撤回利率冲击的归因。'],
  ['CoinDesk','coindesk.com',/\b(?:Coinbase|Armstrong)\b/i,'交易平台与行业观点',
    '核对多家平台的净充提和现货成交份额，区分平台间迁移与行业资金撤出。',
    '以原始发言时间对齐平台相关资产和大盘，检查相对走势是否早于报道。',
    '若只有高管评论，或转账属于平台内部调拨，撤回资金迁移判断。'],
  ['CoinDesk','coindesk.com',/\bETFs?\b/i,'基金资金变化',
    '按交易日汇总同类基金净申赎，核对单只基金流入是否被其他基金流出抵消。',
    '将基金披露时间与现货价格对齐，区分交易发生日、数据公开日与报道日。',
    '若只有二级市场放量、基金份额不变，撤回新增申购判断。'],
  ['CoinDesk','coindesk.com',/\b(?:open interest|liquidations?|funding rates?)\b/i,'合约与现货',
    '对照同一交易所的合约张数和现货主动成交，区分杠杆变化与现货资金进出。',
    '以统计区间起止为准，对照此前的费率与价格，避免用报道时间代替成交时间。',
    '若现货没有跟随，或美元持仓变化只因币价波动，撤回现货资金驱动的解释。']
]

const fallback=['标题线索',
  '先从原文确定涉及的资产，再查同一时段的净申赎或净转入。成交量不能说明净流向。',
  '以消息首次公开时间对照前后价格和同类资产，核对是否已有更早披露。',
  '若原文不支持标题解读，或同类资产在此前已同步变动，撤回单一消息驱动的判断。']

export function storyAnalysis(story,now) {
  if (![4,5].includes(story?.score) || story.id!=null || !Number.isFinite(now) ||
      !(stamp(story.iso)<=now) || typeof story.raw!=='string' || !story.raw.trim()) return null
  let host=''
  try {
    const url=new URL(story.url)
    if (url.protocol==='https:' && !url.username && !url.password && !url.port) host=url.hostname
  } catch { /* Unverified source: keep only general checks. */ }
  const row=cases.find(([source,domain,pattern])=>story.source===source &&
    (host===domain || host.endsWith('.'+domain)) && pattern.test(story.raw))
  const [label,flow,pricing,retract]=row ? row.slice(3) : fallback
  return {label,flow,pricing,retract}
}

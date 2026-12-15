// Editorial translations match the whole headline. Templates are scoped to
// the publisher and copy amounts and periods from the original, never a feed
// timestamp. Do not infer an outcome from a subject or a keyword.
const coindesk = new Map([
  ['Cayman Islands court strips BitMart board of power and hands control to provisional liquidators',
    '开曼群岛法院解除 BitMart 董事会职权，将控制权交给临时清盘人'],
  ['U.S. application window opens for stablecoin issuers, and OCC urges rapid action',
    '美国开放稳定币发行人申请，OCC 敦促尽快行动'],
  ['In the age of AI, cryptography cannot stand still', '人工智能时代，密码学不能停滞不前'],
  ['Crypto’s tough IPO market could push more firms to sell in 2027, investment bank Houlihan Lokey says',
    '投行 Houlihan Lokey 认为，加密企业上市遇冷可能促使更多公司在 2027 年寻求出售'],
  ["Twenty-four U.S. states sue CFTC over prediction markets 'public interest' rule",
    '美国 24 州就预测市场的“公共利益”规则起诉 CFTC'],
  ["Massachusetts' top court re-opens door for state to halt Kalshi sports betting",
    '马萨诸塞州最高法院裁决使该州有可能再次叫停 Kalshi 体育博彩'],
  ['Bitcoin has bounced from its lows, but history suggests the recovery could take months',
    '比特币自低位反弹，历史走势显示复苏可能需要数月'],
  ['The bond market is trying to tell us something. Risk assets may not like it',
    '债市传递的信号可能对风险资产不利'],
  ["Ethereum's Glamsterdam test, central bank rate decisions: Crypto Week Ahead",
    '加密市场一周前瞻｜以太坊 Glamsterdam 测试与央行利率决议'],
  ["Bitcoin's 'SHRINCS' quantum plan could actually shrink wallet security, one crypto CEO warns",
    '一位加密企业首席执行官警告，比特币的 SHRINCS 量子方案可能削弱钱包安全性'],
  ['Bitcoin’s security scare raises a question for Wall Street’s tokenized stocks',
    '比特币安全疑虑引发对华尔街代币化股票的质疑'],
  ['Zcash’s quantum-resistant payment upgrade goes live on official testnet',
    'Zcash 抗量子支付升级在官方测试网上线'],
  ['Goldman pulls the plug on its Bitcoin income ETF before it ever launches',
    '高盛在产品推出前取消比特币收益型 ETF 计划'],
  ['Live updates: Bitcoin remains under pressure as interest rate and cryptography fears grow',
    '滚动报道｜利率与密码学安全担忧升温，比特币仍承压'],
  ['Bitcoin nears record losing streak as quantum computing, AI selloff weigh on crypto',
    '量子计算担忧和 AI 板块抛售拖累加密市场，比特币连跌时长接近纪录'],
  ['KuCoin calls EU sanctions plan confusing, says it was never heard',
    'KuCoin 称欧盟制裁计划令人困惑，表示未获陈述意见的机会'],
])
const official = {
  '美联储':new Map([
    ['Federal Reserve issues FOMC statement','美联储发布联邦公开市场委员会声明'],
    ['Agencies issue final rules to modernize the regulatory capital framework and maintain the strength of the banking system',
      '美国监管机构发布最终规则，更新监管资本框架以维护银行体系稳健'],
  ]),
  '欧洲央行':new Map([
    ['ECB selects design for new euro banknotes','欧洲央行选定新版欧元纸币设计'],
    ['ECB adopts opinions on appointment of its future President and two Executive Board members',
      '欧洲央行通过有关下任行长和两名执行委员会委员任命的意见'],
    ['ECB publishes new digital euro progress report','欧洲央行发布数字欧元最新进展报告'],
    ['Frank Elderson: Bank resilience in the age of AI and emerging risks to cryptography',
      'Frank Elderson 谈 AI 时代的银行韧性和密码学面临的新风险'],
  ]),
  'SEC':new Map([
    ['SEC Publishes Staff Report on Capital-Raising Dynamics','美国证监会发布有关融资动态的工作人员报告'],
    ['SEC Proposes Amendments to Broker-Dealer Financial Responsibility Requirements for Crypto Assets',
      '美国证监会提议修订经纪自营商有关加密资产的财务责任要求'],
    ['SEC Seeks Candidates for Membership on the Investor Advisory Committee','美国证监会征集投资者咨询委员会委员人选'],
    ['SEC Announces Fiscal Year 2027 Examination Priorities','美国证监会公布 2027 财年检查重点'],
  ]),
}

const months='January February March April May June July August September October November December'.split(' ')
const releases = {
  BEA:new Map([
    ['Personal Income and Outlays','个人收入与支出'],
    ['U.S. International Trade in Goods and Services','商品与服务国际贸易'],
  ]),
  BLS:new Map([
    ['Consumer Price Index','消费者价格指数（CPI）'],
    ['Producer Price Index','生产者价格指数（PPI）'],
    ['The Employment Situation','就业形势'],
    ['Job Openings and Labor Turnover','职位空缺与劳动力流动'],
  ]),
}

export function translateHeadline(source,raw) {
  if (source==='CoinDesk') {
    let match=raw.match(/^Bitcoin slips below (\$(?:\d{1,3}(?:,\d{3})+|\d+)) as the dollar 'wrecking-ball' rally continues\. China adds to bad news$/)
    if (match) return '美元涨势持续，比特币跌破 '+match[1]+'，中国方面亦传来不利消息'
    match=raw.match(/^Live updates: Bitcoin slips to (\$(?:\d{1,3}(?:,\d{3})+|\d+)) as promising session for stocks turns ugly$/)
    if (match) return '滚动报道｜股市由强转弱，比特币跌至 '+match[1]
    match=raw.match(/^AI chip-backed debt climbs to \$(\d{1,6}) billion as tech stocks tumble$/)
    if (match) return '科技股大跌，AI 芯片抵押债务增至 '+(Number(match[1])*10)+' 亿美元'
    match=raw.match(/^Bitcoin block packs ((?:\d{1,3}(?:,\d{3})+|\d+)) transactions, most since (\d{4}), yet generates just (\$(?:\d{1,3}(?:,\d{3})+|\d+)) in fees$/)
    if (match) return '比特币单个区块包含 '+match[1]+' 笔交易，创 '+match[2]+' 年以来新高，手续费仅 '+match[3]
    return coindesk.get(raw)
  }
  if (Object.hasOwn(official,source) && official[source].has(raw)) return official[source].get(raw)
  if (source==='SEC') {
    const match=raw.match(/^SEC Approves (\d{4}) PCAOB Budget and Accounting Support Fee$/)
    if (match) return '美国证监会批准 PCAOB '+match[1]+' 年预算和会计支持费'
  }
  if (Object.hasOwn(releases,source)) {
    const match=raw.match(/^(.+?)(?:, | - | — )([A-Z][a-z]+) (\d{4})$/)
    if (!match) return
    const subject=releases[source].get(match[1])
    const month=months.indexOf(match[2])+1
    if (subject && month) return '美国 '+match[3]+' 年 '+month+' 月'+subject
  }
}

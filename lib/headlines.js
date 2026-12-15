// Editorial translations match the whole headline. Templates are scoped to
// the publisher and copy amounts and periods from the original, never a feed
// timestamp. Do not infer an outcome from a subject or a keyword.
const occApplication='U.S. application window opens for stablecoin issuers, and OCC urges rapid action'
const coindesk = new Map([
  ["Treasury's financial surveillance dragnet just hit a wall",
    '观点｜美国财政部的大范围金融监控遭遇阻力'],
  ['Kraken pulls backing from $345 million SPAC that relied on its crypto industry connections',
    'Kraken 撤回对一家 3.45 亿美元 SPAC 的支持，该公司此前依赖 Kraken 在加密行业的人脉'],
  ["Australia sold half its gold, and that makes bitcoin's future at central banks look shakier",
    '澳大利亚央行售出近一半黄金储备，CoinDesk 认为央行持有比特币的前景更不明朗'],
  ['Live updates: Bitcoin trading near $45,000, recovering from overnight plunge',
    '滚动报道｜比特币从隔夜暴跌中回升，在 $45,000 附近交易'],
  ['Bitcoin users warned to move funds from older Ledger wallets after reports of stolen coins',
    '有报道称比特币被盗，使用较旧 Ledger 钱包软件的部分用户收到转出资金的提醒'],
  ["Bessent's U.S. financial-stability council boosts AI, sees government itself as top threat",
    '贝森特主持的美国金融稳定监督委员会支持发展 AI，认为政府本身是最大威胁'],
  ["Saylor's Strategy acknowledges mistakes: 'We did over-issue STRC'",
    '塞勒的 Strategy 公司承认失误：“我们确实过量发行了 STRC”'],
  ['Live news: bitcoin rebounds to $45,000 as dollar eyes eighth weekly gain',
    '滚动报道｜比特币反弹至 $45,000，美元有望连续第八周上涨'],
  ['Nvidia gives Amazon nearly a year to pay for AI chips as shares hit new lows',
    '股价创新低之际，英伟达给亚马逊近一年的 AI 芯片付款期'],
  ['Quantum computers are prone to errors. Researchers may have a way to fix that.',
    '量子计算机容易出错，研究人员或已找到解决办法'],
  ["Kremlin-backed A7 took in $10.4 billion of Tether's USDT to pay for Russian imports",
    '克里姆林宫支持的 A7 收到价值 104 亿美元的 Tether 稳定币 USDT，用于支付俄罗斯进口货款'],
  ['Bitcoin’s forced selling is over, says analyst who called the crash from $126,000',
    '曾预测比特币会从 $126,000 暴跌的分析师称，比特币的被迫抛售已经结束'],
  ['Kalshi asks SCOTUS not to step in yet: State of Crypto',
    'State of Crypto 专栏｜Kalshi 请求美国最高法院暂勿介入'],
  ['Blockchain-based bank N3XT bets on full-reserve banking as AI threatens to speed up bank runs',
    'AI 或将加速银行挤兑，区块链银行 N3XT 押注全额准备金模式'],
  ['Rare bitcoin collectibles linked to $30 million in transfers amid quantum debate',
    '量子计算争论之际，稀有比特币收藏品与 3000 万美元转账有关'],
  ["Ethereum's 25-day staking wait has flipped from getting in to getting out",
    '以太坊质押的 25 天等待期，已从排队加入转为排队退出'],
  ['Bitcoin staking pioneer Babylon sees deposits plunge 92% in 17 days as Kraken exits',
    'Kraken 退出之际，比特币质押先行者 Babylon 的存款在 17 天内骤降 92%'],
  ['A bitcoin miner scoops up $1.1 million in misplaced BTC after apparent transfer error',
    '疑似发生转账失误，一名比特币矿工获得价值 110 万美元的 BTC'],
  ['DeFi protocol collected $2.68 million in fees as a hack wiped out $9.9 million in its deposits',
    '某 DeFi 协议遭攻击损失 990 万美元存款，期间收取 268 万美元费用'],
  ['Australian crypto app Bamboo freezes withdrawals, leaving $18.5 million of customer funds in limbo',
    '澳大利亚加密应用 Bamboo 冻结提款，1850 万美元客户资金悬而未决'],
  ["A 'Darwinian market' is coming, and Fed is the reason",
    '“达尔文式市场”即将到来，原因在于美联储'],
  ['Bitcoin rebounds toward $48,000 as it closes in on snapping nine-week slide',
    '比特币反弹逼近 $48,000，有望结束连续九周的跌势'],
  ['After AI ate the seed funding, crypto venture faces 2027 reckoning',
    'AI 吸走种子轮资金后，加密风投将在 2027 年面临考验'],
  ['AI agents went mainstream in 2026, but their use of crypto was mostly limited to micropayments. That might not change in 2027',
    'AI 智能体在 2026 年走向主流，但使用加密货币大多限于小额支付，2027 年可能仍是如此'],
  ['Kraken owner Payward offered to buy FalconX for around $2 billion last year',
    'Kraken 母公司 Payward 去年曾出价约 20 亿美元收购 FalconX'],
  ['AI is solving the math that once seemed impossible. What does that mean for Bitcoin in 2027?',
    'AI 正在解开一度看似无解的数学难题，这对 2027 年的比特币意味着什么？'],
  ['Onchain perps are bound for a 2027 boom — via Wall Street’s rails, and with liquidity risks included',
    '链上永续合约将借助华尔街的基础设施在 2027 年迎来繁荣，也伴随流动性风险'],
  ["Reports of bitcoin's death have always been greatly exaggerated",
    '有关比特币“已死”的报道向来言过其实'],
  ['Bitcoin trades at 33% below its long-term trend, other assets are faring worse',
    '比特币交易价格比长期趋势水平低 33%，其他资产表现更差'],
  ['No one is immune: New Zealand central bank pulls website offline, citing vulnerabilities',
    '谁也无法幸免｜新西兰央行称存在安全漏洞，已将网站下线'],
  ['Bitcoin drops nearly 5% to $46,700 as AI fears hammer Asian tech stocks',
    'AI 相关担忧重创亚洲科技股，比特币下跌近 5% 至 $46,700'],
  ["Japan's SBI faces $100 million paper loss on XRP treasury firm Evernorth",
    '日本 SBI 在 XRP 储备公司 Evernorth 的投资面临 1 亿美元账面亏损'],
  ['Wave of U.S. rules coming for crypto, prediction markets in 2027, despite legislative gap',
    '尽管立法仍有空白，美国将在 2027 年推出一系列加密货币和预测市场规则'],
  ['Crypto has more blockchains than it can pay for. 2027 might close more of them',
    '加密行业的区块链数量超出其负担能力，2027 年可能有更多区块链关闭'],
  ["How the Trump family's crypto venture became lender, borrower and depositor all at once",
    '特朗普家族的加密企业如何同时成为贷款人、借款人和存款人？'],
  ['Bitcoin’s 2026 treasury bust leaves Strategy below NAV and rivals heading for the exit',
    '2026 年比特币储备热潮破灭，Strategy 估值低于资产净值，同行准备退出'],
  ['Cayman Islands court strips BitMart board of power and hands control to provisional liquidators',
    '开曼群岛法院解除 BitMart 董事会职权，将控制权交给临时清盘人'],
  [occApplication,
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
  'BEA':new Map([
    ['Gross Domestic Product for Puerto Rico, 2023',
      '波多黎各 2023 年国内生产总值'],
    ['Gross Domestic Product for the Commonwealth of the Northern Mariana Islands, 2021 and 2022',
      '北马里亚纳群岛自由邦 2021 年和 2022 年国内生产总值'],
  ]),
  '联储讲话':new Map([
    ['Bowman, Introductory Remarks',
      '鲍曼（Bowman）致开场辞'],
    ['Cook, Continuous Improvement in Financial Stability Analysis',
      '库克（Cook）谈如何持续改进金融稳定分析'],
    ['Bowman, Modernizing Banking Supervision: A Shared Agenda for the Americas',
      '鲍曼（Bowman）谈银行监管现代化与美洲各国的共同议程'],
    ['Cook, The U.S. Economy in Global Context','库克（Cook）从全球视角谈美国经济'],
    ['Waller, Opening Remarks','沃勒（Waller）致开幕辞'],
    ['Jefferson, Monetary Policy amid Frequent and Complex Shocks',
      '杰斐逊（Jefferson）谈频繁而复杂的冲击下的货币政策'],
    ['Barr, Investing in America’s Underserved Communities',
      '巴尔（Barr）谈向美国服务不足的社区投资'],
    ['Waller, Considerations at the Intersection of Payments and Tokenized Markets',
      '沃勒（Waller）谈支付与代币化市场交汇处的考量'],
    ['Warsh, Opening Remarks','沃什（Warsh）致开幕辞'],
    ['Barr, Some Potential Financial Stability Implications of Artificial Intelligence',
      '巴尔（Barr）谈人工智能对金融稳定可能产生的影响'],
    ['Jefferson, New Technology, Old Questions: Productivity Puzzles and the Macroeconomy',
      '杰斐逊（Jefferson）谈新技术与老问题、生产率之谜和宏观经济'],
    ['Barr, American Inequality and the Future of AI',
      '巴尔（Barr）谈美国的不平等与 AI 的未来'],
    ['Bowman, The U.S. Economy and Considerations for Monetary Policy',
      '鲍曼（Bowman）谈美国经济与货币政策考量'],
    ['Waller, The Economic Outlook and Some Thoughts on Labor Market Dynamism',
      '沃勒（Waller）谈经济前景和劳动力市场活力'],
    ['Bowman, Supervisory Modernization After Silicon Valley Bank',
      '鲍曼（Bowman）谈硅谷银行事件后的监管现代化'],
    ['Waller, The Signaling Value of the Summary of Economic Projections',
      '沃勒（Waller）谈经济预测摘要传递的信号'],
  ]),
  '美联储':new Map([
    ['Federal Reserve Board announces approval of application by First Bancorp',
      '美联储理事会宣布批准 First Bancorp 的申请'],
    ['Federal Reserve Board finalizes rule that will allow U.S. banks and credit unions to use intermediaries to transfer funds through the FedNow® Service, the Federal Reserve’s instant payments infrastructure',
      '美联储理事会敲定新规，将允许美国银行和信用合作社通过中介机构使用美联储即时支付系统 FedNow® 转账'],
    ['Agencies announce dollar thresholds for applicability of truth in lending and consumer leasing rules for consumer credit and lease transactions',
      '美国监管机构公布消费信贷和租赁交易适用贷款信息披露及消费者租赁规则的金额门槛'],
    ['Agencies announce dollar thresholds for smaller loan exemption from appraisal requirements for higher-priced mortgage loans',
      '美国监管机构公布高利率抵押贷款适用小额贷款估价豁免的金额门槛'],
    ['Federal Reserve announces College Fed Challenge winners',
      '美联储公布高校美联储挑战赛获奖名单'],
    ['Federal Reserve Board releases results from survey of senior financial officers at banks about their strategies and practices for managing reserve balances',
      '美联储理事会发布针对银行高级财务主管的调查结果，内容涉及准备金余额管理策略与实践'],
    ['Federal Reserve Board issues enforcement action with former employee of First Security Bancorp',
      '美联储理事会对 First Security Bancorp 一名前雇员采取执法行动'],
    ['Federal Reserve Board announces pricing, effective January 1, 2027, for payment services the Federal Reserve Banks provide to banks and credit unions, and changes to streamline and adjust their check services',
      '美联储理事会公布联邦储备银行向银行和信用合作社提供支付服务的新费率（2027 年 1 月 1 日生效），并宣布简化和调整支票服务'],
    ['Federal Reserve Board issues enforcement action with former employee of United Community Bank',
      '美联储理事会对 United Community Bank 一名前雇员采取执法行动'],
    ['Federal Reserve Board announces approval of two applications by Mutual Federal Bancorp, MHC, and MFB Bancorp, Inc.',
      '美联储理事会宣布批准 Mutual Federal Bancorp, MHC 和 MFB Bancorp, Inc. 的两项申请'],
    ['Federal Reserve Board announces termination of enforcement action with Allegiant United Holdings, LLC, Nano Financial Holdings, Inc., and Nano Banc',
      '美联储理事会宣布终止对 Allegiant United Holdings, LLC、Nano Financial Holdings, Inc. 和 Nano Banc 的执法行动'],
    ['Federal Reserve Board announces approval of application by The Bank of Nova Scotia',
      '美联储理事会宣布批准 The Bank of Nova Scotia 的申请'],
    ['Federal Reserve Board issues enforcement actions with former employee of BancFirst, former employee of Bank of Hawaii, and former employee of Frost Bank',
      '美联储理事会对 BancFirst、Bank of Hawaii 和 Frost Bank 各一名前雇员采取执法行动'],
    ['Federal Reserve Board and Federal Open Market Committee release economic projections from the December 8-9 FOMC meeting',
      '美联储理事会和联邦公开市场委员会发布 12 月 8 至 9 日 FOMC 会议的经济预测'],
    ["Minutes of the Board's discount rate meetings on October 19 and October 28, 2026",
      '美联储理事会 2026 年 10 月 19 日和 28 日贴现率会议纪要'],
    ['Minutes of the Federal Open Market Committee, October 27-28, 2026',
      '联邦公开市场委员会（FOMC）2026 年 10 月 27 至 28 日会议纪要'],
    ['Agencies extend comment period for proposed third-party risk management guidance',
      '美国监管机构延长第三方风险管理指引草案的意见征集期'],
    ['Federal Reserve announces revised tentative schedule of Federal Open Market Committee meetings in 2027',
      '美联储公布修订后的 2027 年联邦公开市场委员会暂定会议日程'],
    ['Federal Reserve issues FOMC statement','美联储发布联邦公开市场委员会声明'],
    ['Agencies issue final rules to modernize the regulatory capital framework and maintain the strength of the banking system',
      '美国监管机构发布最终规则，更新监管资本框架以维护银行体系稳健'],
  ]),
  '欧洲央行':new Map([
    ['Philip R. Lane: The next decade of the EU’s economic governance framework: the role of independent fiscal institutions (IFIs)',
      'Philip R. Lane 谈欧盟经济治理框架的下一个十年：独立财政机构（IFIs）的作用'],
    ['Frank Elderson: Interview with Milano Finanza',
      'Frank Elderson 接受 Milano Finanza 采访'],
    ['Philip R. Lane: Interview with Le Monde',
      'Philip R. Lane 接受 Le Monde 采访'],
    ['Boris Vujčić: The AI opportunity for the euro area and the ECB',
      'Boris Vujčić 谈 AI 为欧元区和欧洲央行带来的机遇'],
    ['Boris Vujčić: Effective macroprudential policy in an uncertain world',
      'Boris Vujčić 谈如何在不确定的世界中实施有效的宏观审慎政策'],
    ['Philip R. Lane: Interview with Die Zeit',
      'Philip R. Lane 接受 Die Zeit 采访'],
    ['Philip R. Lane: The euro yield curve: 2026 versus 2019',
      'Philip R. Lane 比较 2026 年和 2019 年的欧元收益率曲线'],
    ['Christine Lagarde: Why financial literacy matters for Europe’s future',
      'Christine Lagarde 谈金融素养为何关乎欧洲的未来'],
    ['Piero Cipollone: Interview with The Banker',
      'Piero Cipollone 接受 The Banker 采访'],
    ['Christine Lagarde: Hearing of the Committee on Economic and Monetary Affairs of the European Parliament',
      'Christine Lagarde 出席欧洲议会经济与货币事务委员会听证会'],
    ['Piero Cipollone: Interview with The Asian Banker',
      'Piero Cipollone 接受 The Asian Banker 采访'],
    ['Boris Vujčić: Interview with Kurier','Boris Vujčić 接受 Kurier 采访'],
    ['Decisions taken by the Governing Council of the ECB (in addition to decisions setting interest rates)',
      '欧洲央行管理委员会作出的决定（不含利率决定）'],
    ['ECB selects design for new euro banknotes','欧洲央行选定新版欧元纸币设计'],
    ['ECB adopts opinions on appointment of its future President and two Executive Board members',
      '欧洲央行通过有关下任行长和两名执行委员会委员任命的意见'],
    ['ECB publishes new digital euro progress report','欧洲央行发布数字欧元最新进展报告'],
    ['Frank Elderson: Bank resilience in the age of AI and emerging risks to cryptography',
      'Frank Elderson 谈 AI 时代的银行韧性和密码学面临的新风险'],
  ]),
  'SEC':new Map([
    ['SEC Charges Recently Extradited Russian National in $40 Million Fake CD Investment Scheme',
      '美国证监会指控一名近期被引渡的俄罗斯公民涉嫌参与 4000 万美元的虚假存单投资骗局'],
    ['SEC Charges Co-Founders, Former CFO, and Tennessee-Based Whiskey Company Uncle Nearest for Fraudulently Inflating Millions of Dollars of Revenue to Attract Private Investors',
      '美国证监会指控田纳西州威士忌公司 Uncle Nearest、其联合创始人及前首席财务官为吸引私人投资者虚增数百万美元营收'],
    ['SEC Charges Indianapolis-Based Backward Hat Capital and Its Co-Founders With $560 Million Dollar Offering Fraud and Obtains Emergency Relief',
      '美国证监会指控印第安纳波利斯的 Backward Hat Capital 及其联合创始人涉嫌 5.6 亿美元证券发行欺诈，并获法院紧急救济'],
    ['SEC Adopts Amendments to Update Definitions of Small Entity for Investment Companies and Investment Advisers',
      '美国证监会通过修正案，更新适用于投资公司和投资顾问的小型实体定义'],
    ['SEC Issues Exemptive Relief from Treasury Clearing Requirements for Certain Inter-Affiliate and Non-U.S. Repo Transactions',
      '美国证监会对部分关联企业间回购及涉及非美国交易对手的部分回购给予美债清算豁免'],
    ['Two Entities Charged in $130 Million Fraud Scheme That Used False SEC Filings to Boost Investor Confidence',
      '两家实体被控参与 1.3 亿美元欺诈计划，涉嫌通过向美国证监会提交虚假文件增强投资者信心'],
    ['SEC and AMF Announce Supervisory MOU To Enhance Cooperation for Investment Advisers and Investment Service Providers',
      '美国证监会与法国金融市场管理局公布监管谅解备忘录，加强对投资顾问和投资服务提供商的监管合作'],
    ['SEC, FSA Hold Autumn Financial Regulatory Dialogue',
      '美国证监会与日本金融厅举行秋季金融监管对话'],
    ['SEC Proposes Amendments to Reduce Burdens and Streamline Reporting of Securities Loans, Short Positions',
      '美国证监会提议修订规则，减轻负担并简化证券借贷和空头头寸的报告要求'],
    ['SEC Appoints Steven D. Laughton to Second Term on PCAOB',
      '美国证监会任命 Steven D. Laughton 再任 PCAOB 委员（第二任期）'],
    ['SEC Proposes Amendments to Modernize Investment Adviser Recordkeeping Rule and Address Off-Channel Communications by Investment Advisers, Broker-Dealers, and Other Registrants',
      '美国证监会提议修订投资顾问记录保存规则，并处理投资顾问、经纪自营商等注册机构通过非指定渠道沟通的问题'],
    ['SEC Charges 26 Individuals and 8 Foreign and U.S.-based Entities in Ongoing Cross-Border Effort to Protect American Investors and Markets',
      '美国证监会在保护美国投资者和市场的跨境行动中指控 26 名个人和共计 8 家境内外实体'],
    ['SEC Charges Nasdaq for Failure to Comply With Listing Rule in Its Review of Microcap IPO Applications',
      '美国证监会指控纳斯达克在审核微型股公司 IPO 申请时未遵守上市规则'],
    ['SEC Charges Freedom Holding Corp. and CEO Timur Turlov with Fraud',
      '美国证监会指控 Freedom Holding Corp. 及其首席执行官 Timur Turlov 欺诈'],
    ['SEC Publishes Guidance Regarding Proxy Voting Responsibilities for Investment Advisers',
      '美国证监会发布关于投资顾问代理投票责任的指引'],
    ['SEC Charges Morgan Stanley Entities with Security-Based Swap Reporting Violations',
      '美国证监会指控摩根士丹利旗下实体违反证券型掉期报告规定'],
    ['SEC Investor Advisory Committee to Host Dec. 3 Virtual Meeting',
      '美国证监会投资者咨询委员会将于 12 月 3 日召开线上会议'],
    ['SEC Issues Proposal to Restructure the Consolidated Audit Trail',
      '美国证监会提出重组综合审计追踪系统的方案'],
    ['SEC: Eight Entities Used Fake Crypto Asset Trading Platforms to Steal More Than $37 Million From U.S. Investors',
      '美国证监会称，8 家实体利用虚假加密资产交易平台从美国投资者手中窃取逾 3700 万美元'],
    ['SEC Proposes Executive and Director Compensation Disclosure Reforms',
      '美国证监会提议改革高管和董事薪酬披露制度'],
    ['SEC Announces Enforcement Annual Results for Fiscal Year 2026',
      '美国证监会公布 2026 财年执法工作年度结果'],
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

// The reference period and the publication date often differ. Keep the
// breakdown and the scope of each statistic in the approved subject itself.
const annualBEA=new Map([
  ['Outdoor Recreation Economic Statistics, U.S. and States','全国及各州户外休闲经济统计'],
  ['Marine Economy Satellite Account','海洋经济卫星账户'],
  ['Arts and Cultural Production Satellite Account, U.S. and States','全国及各州艺术和文化生产卫星账户'],
  ['Outdoor Recreation Satellite Account, U.S. and States','全国及各州户外休闲卫星账户'],
  ['Real Personal Consumption Expenditures by State and Real Personal Income by State',
    '各州实际个人消费支出和实际个人收入'],
  ['Real Personal Consumption Expenditures by State and Real Personal Income by State and Metropolitan Area',
    '各州实际个人消费支出，以及各州和都市区实际个人收入'],
  ['GDP by County and Personal Income by County','各县 GDP 和个人收入'],
  ['Gross Domestic Product by County and Personal Income by County','各县 GDP 和个人收入'],
  ['Gross Domestic Product by County and Metropolitan Area','各县和都市区 GDP'],
  ['Personal Income by County and Metropolitan Area','各县和都市区个人收入'],
  ['Personal Consumption Expenditures by State','各州个人消费支出'],
  ['Activities of U.S. Multinational Enterprises','跨国企业活动'],
  ['Activities of U.S. Affiliates of Foreign Multinational Enterprises','境内外国跨国企业附属机构的活动'],
  ['Direct Investment by Country and Industry','按国家和行业划分的直接投资'],
  ['New Foreign Direct Investment in the United States','新增外商直接投资'],
])
const quarterlyBEA=new Map([
  ['GDP, (Second Estimate) and Corporate Profits','GDP（第二次估算）和企业利润'],
  ['Gross Domestic Product by State and Personal Income by State','各州 GDP 和个人收入'],
  ['U.S. International Transactions and Investment Position','国际交易和国际投资头寸'],
  ['U.S. International Investment Position','国际投资头寸'],
  ['U.S. International Transactions','国际交易'],
])

export function translateHeadline(source,raw) {
  if (typeof source!=='string' || typeof raw!=='string' || !raw || raw.length>256) return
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
  if (source==='BEA') {
    const quarter=raw.match(/^(.+), (1st|2nd|3rd|4th) Quarter ([12]\d{3})$/)
    if (quarter && quarterlyBEA.has(quarter[1])) {
      return '美国 '+quarter[3]+' 年第 '+quarter[2][0]+' 季度 '+quarterlyBEA.get(quarter[1])
    }
    const year=raw.match(/^(.+), ([12]\d{3})$/)
    if (year && annualBEA.has(year[1])) return '美国 '+year[2]+' 年'+annualBEA.get(year[1])
  }
  if (Object.hasOwn(releases,source)) {
    const match=raw.match(/^(.+?)(?:, | - | — )([A-Z][a-z]+) (\d{4})$/)
    if (!match) return
    const subject=releases[source].get(match[1])
    const month=months.indexOf(match[2])+1
    if (subject && month) return '美国 '+match[3]+' 年 '+month+' 月'+subject
  }
}

// Reading aids only. Match complete, case-sensitive tokens in the original,
// never a substring, ticker like $SEC, generated translation or article URL.
const glossary=new Map([
  ['CFTC','美国商品期货交易委员会'], ['SEC','美国证券交易委员会'],
  ['PCAOB','美国公众公司会计监督委员会'], ['SCOTUS','美国最高法院'],
  ['FOMC','联邦公开市场委员会'], ['ECB','欧洲央行'],
  ['IPO','首次公开募股'], ['ETF','交易所交易基金'], ['NAV','资产净值'],
  ['GDP','国内生产总值'], ['BTC','比特币'], ['USDT','泰达币'],
  ['DeFi','去中心化金融'], ['AI','人工智能'],
  ['SPAC','特殊目的收购公司'], ['CFO','首席财务官'], ['MOU','谅解备忘录'],
])

export function headlineTerms({raw,source,id}) {
  if (id || typeof raw!=='string') return ''
  const terms=[]
  for (const word of new Set(raw.match(/[\p{L}\p{M}\p{N}_$]+/gu))) {
    // OCC can also refer to the Options Clearing Corporation.
    if (word==='OCC' && source==='CoinDesk' && raw===occApplication) {
      terms.push('OCC 美国货币监理署')
    } else if (glossary.has(word)) terms.push(word+' '+glossary.get(word))
  }
  return terms.join(' · ')
}

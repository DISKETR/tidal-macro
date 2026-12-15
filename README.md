# 潮汐 Macro

宏观新闻与 BTC 研究工具。页面从当前项目子目录读取公开快照，浏览器另从 OKX 读取 BTC/USDT 和 ETH/USDT 现货报价。行情来源、日期、延迟及分析条件可在应用内查看。

GitHub Pages 的构建来源选择 GitHub Actions。首次启用后在 Actions 运行 Refresh and publish Macro，之后每小时第 7、22、37、52 分钟计划刷新。任务可能排队或错过，公开仓库连续 60 天没有活动后可能停用定时任务，请核对时间戳。缓存可能被平台回收，不能保证永久留存。公开环境默认只使用规则生成研报，不需要模型密钥。

发布工作流只发布 public 目录。个人笔记保留在当前设备的浏览器内，使用同一 github.io 域名的其他应用可能共享浏览器存储，勿填写敏感信息。项目只用于学习，行情可能有延迟。内嵌字体为 Noto Sans SC 修改子集，OFL 许可随网页分发。

## 本地开发与验证

页面入口是 `public/index.html`，支持直接打开本地快照。浏览器联调时，通过 HTTP 将 `public/` 挂在 `/tidal-macro/`，从 `/tidal-macro/#home` 进入。站内仍使用相对路径 `./store/`。现有 Pages 工作流继续在主分支发布 `public/`，Mac 分支仍只提供三个 JSON 文件。

前端的原始 React 和图表运行时仅保留在单文件页面中。事件元数据统一来自 `lib/events.ts`。新增视图位于 `ui/`，通过页面底部的 `TidalUI.createViews` 使用既有运行时、图表和内置事件。修改源码后，运行下列命令并提交更新后的单文件页面。构建只替换带 `TIDAL_UI` 和 `TIDAL_CSS` 标记的区域。发布时无需安装开发依赖。

```sh
# 与 Pages 一致的 Node 22.22.2，另需 Python 3
npm ci
npm run build:ui
npm test
npx playwright install chromium --only-shell
npm run test:browser
```

- `npm test` 检查内嵌代码是否与源码一致，运行 Node 和 Python 回归，并在临时目录调用日报生成与快照校验脚本。固定样本保留旧行情，出现行情延迟警告符合预期。
- `npm run test:browser` 用临时 HTTP 服务模拟 Pages 子路径，覆盖 1440、768、390、320 像素视口。OKX 的成功与过期响应由测试提供。可用 `CHROMIUM_PATH` 指定浏览器。设置 `TIDAL_SNAPSHOT` 为本地已有的完整 Mac 快照提交 SHA，可改用该快照的三个文件。选择含 BitMart 报道、历史和待发布日程的快照来复现回归。
- 日报生成和浏览器加载时都会重新检查标题，兼容旧快照的主题和星级。采集器共用 `lib/headline-rules.json`，独立采集副本缺少该文件时仍可生成原格式快照，由页面和日报重判。`lib/headlines.js` 依据发布机构和完整英文标题提供有限译题与固定句式，金额和统计月份来自原题。未匹配的标题沿用快照内容，详情可展开英文原题。已存档的旧规则推演在阅读和导出时过滤，磁盘中的历史文件保持原样。
- 联动图按所有可见资产的共同观测日绘制。相关系数单独按前两条可见序列计算。少于 20 对是界面提示阈值，不能据此判断统计显著性。链接保留天数、资产顺序、隐藏项、滚动窗口与领先期数。移除指标会保留其余隐藏项。若删除唯一可见项，只显示剩下的第一项。

## 首页观测口径

- 研判同时列出纳指、VIX、实际利率、ETF 申赎与下一项四星以上日程。来源表区分观测期、源端时刻与采集或计算时刻。缓存、缺测或日期不齐时，跳过依赖这些数据的自动判断。
- 美股和美债以纽约工作日 17 时切换比较日，纳指、标普的报价时刻须达到当地 16:00，[VIX 常规时段](https://cdn.cboe.com/resources/indices/governance/Volatility_Index_Methodology_Cboe_Volatility_Index.pdf#page=8)须达到 16:15。仅作筛查，未接入休市及提前收盘日历，可能漏报。ETF 按披露的交易日显示，距比较日超过两个工作日提示滞后。周度、月度分别按 14 天和两个统计月提示。BTC 和 ETH 日线快照按源端时刻计算，超过 45 分钟标记延迟，满 24 小时标记过期。
- 读取快照时同时检查 `series.cached` 和 `market.errors`。刷新失败后沿用的原始响应按来源标记缓存，正常刷新间隔内复用的记录仍按观测时刻判断。美债名义、实际收益率分别按 `treasYYYY`、`realYYYY` 核对起止两端的年份。失败年份涉及的区间不参与背离计数，其余年份仍可使用。
- 背离观察覆盖 10 年期美债收益率和纳指同跌、美元指数和 BTC 同跌、BTC 上涨而 OKX 美元名义持仓额下降。按共同截止日向前取 90 个自然日，分母只含两侧起止日一致的相邻观测区间。触发次数含本期，缺口会中断连续计数。美债与纳指要求连续工作日，含 BTC 时要求连续自然日，美元指数只比较工作日。排除当前 UTC 日及仍可变化的美元指数和 OKX 最后一期。不同市场日界有别，不能据此推断因果。
- 提醒链接用 `through=YYYY-MM-DD` 锁定比较图和相关性的观测截止日，可点“恢复最新”。图表按共同观测日绘制，可能跨越提醒统计已剔除的缺口。

### 宏观与市场观察

首页全球行情下方有六组独立观测。展开“依据与门槛”可查本期、基准、原始来源、采集时间、历史分位和缺口。日期按美国观测期显示，页面时刻用北京时间。各组可以跨日，组内只对照起止期相同的变化。分歧只描述两项变化的组合，不给指标加权或合成经济周期评分。

| 观测 | 变化窗口和升降门槛（含边界） | 分歧规则 |
| --- | --- | --- |
| 纳指、VIX | 7 个自然日，纳指 ±1%，VIX ±1 点 | 同升或同降 |
| 美国 10 年期名义与实际收益率 | 7 个自然日，各 ±5 基点 | 方向相反 |
| 有效联邦基金利率与同期目标上限 | 7 个自然日，各 ±5 基点 | 方向相反 |
| 联储总资产、财政部一般账户余额 | 4 周，各 ±100 亿美元 | 并列显示，不推算全球流动性 |
| 总体、核心 CPI 同比 | 3 个月前至本期，各 ±0.2 个百分点 | 方向相反 |
| 失业率、非农月增量 | 3 个月前至本期，分别为 ±0.1 个百分点、±5 万人 | 同升或同降 |

- 分位只用本期以前的有效观测，低于本期的每期计 1，同值计 0.5，合计除以有效期数。日、周、月分别看前 365 天、52 周、24 个月，至少需 180、40、18 期。≥80% 为相对高位，≤20% 为相对低位。样本不足或全相同不分档。每项单独计算，分位与升降相互独立。
- 变化看两端差值，纳指按百分比计算。纳指与 VIX 点位保留两位小数。纳指按涨跌幅绝对值四舍五入到 0.01% 后恢复符号，±0.995% 均达门槛。非农比较两个月的月增量，CPI 比较同比增速。起点或期间缺少任一工作日、周三或统计月，暂停相关变化和组合判读，不插值。展示门槛不表示统计显著性。
- 首页首次渲染即读取浏览器时间，随后每 30 秒更新。即使离线，也用浏览时间判断内嵌快照是否过期。状态卡要求来源、单位和频率符合快照定义，采集不晚于快照，快照不晚于浏览时刻。采集超过 48 小时或刷新失败的读数停用，美债按对应年份排除。美股、VIX 沿用首页的纽约收盘检查，美债须在观测日纽约 17:00 或以后采集。按[纽约联储常规排期](https://www.newyorkfed.org/markets/reference-rates/effr)，工作日 09:00 起核对前一工作日的生效值。[联储 H.4.1](https://www.federalreserve.gov/releases/h41/) 按周四 16:30 核对周三余额。均用纽约时间，排期只用于筛查，假日顺延或提前收市可能暂时缺测。
- BLS 月度数据要求统计月已结束、采集在其后且距今不超过两个统计月。只使用当前快照收录的版本，可能含修订。旧格式无法逐日核实历史收盘，也无法还原每次公布时可见的数值。采集时间与发布时间分开看，不把最新值投射到过去或构建历史信号。

## 美股行业对照

在首页或跨市场联动的“多资产联动”图上点“美股行业对照”，也可直达 `#cross/sectors`。支持存储芯片（MU、SNDK、SOXX、QQQ）、科技与算力（NVDA、XLK、QQQ）及加密相关（MSTR、IBIT、QQQ）。组合、窗口和比较设置可随链接恢复。图下可拖动日期、点前一日或后一日查看各标的当日收盘价、相对起点的累计收益。

### 两种独立数据范围

- `#cross/sectors?group=memory&basis=cpi26&sessions=20` 使用固定历史档案。沿用日历中 BLS 在纽约 08:30 发布的两次 CPI，`cpi26` 为 2026-11-10，`nov26` 为 2026-12-10。以前一交易日收盘为基准，公布日计第 1 个交易日。11 月案例可看第 1、5、20 日，绕过感恩节，计入 11 月 27 日的提前收盘。12 月案例在档案内只有 3 个交易日，仅可计算公布日。区间包含隔夜变动和其他消息，不能从日线分离公告的盘中影响。
- `#cross/sectors?group=tech&basis=snapshot&days=30` 使用当前快照。其余组合可用 `group=crypto` 或 `group=memory`。从各序列最近有效交易日中的最早一天起，按自然日回看所选范围。起点取范围内首个 QQQ 交易日。起点偏移、相邻交易日间隔或各标的末日差超过 4 天时暂停。区间内各标的实际日期须一致，拒绝重复、缺价和非正价格，不插值。不用固定档案修补快照。
- `feeds/market.py` 在原 Yahoo Finance 5 年日线清单加入可选 `mu`、`sndk`、`soxx`，沿用相同的请求、频率和系列结构。新标的核对美元、纽约时区、日线及品种类型，SNDK 从[独立上市日](https://investor.sandisk.com/news-releases/news-release-details/sandisk-celebrates-nasdaq-listing-after-completing-separation) 2025-02-24 开始。原有 Mac 采集副本不会自动获得这三条序列。旧快照可使用固定案例和已有组合，只有收到新增序列的完整快照时才计算存储芯片的滚动区间。无需新增文件、账户或浏览器取数。
- 快照按纽约当地时间判定，源端、采集、容器和浏览器时间均须达到 16:00 才使用当日。缓存、来源异常或无精确时间戳时不计算。未接入完整休市及提前收盘日历，可能保守排除短交易日。旧格式不能逐日证明已收盘，来源漏行时可能继承上次盘中尾值。
- 日线采用 Yahoo Finance 的 Close，按拆股调整，未计股息再投资。历史价可能按后来的股数口径重述。按相同起止日计算简单价格收益率和相对 QQQ、SOXX 的百分点差，不重复复权。窗口内列出截至档案核验日已查到的拆股。相邻价较大值达到较小值的 1.5 倍时暂停并提示核查，可能漏掉真实大行情，也不能检出所有口径异常。

### 核验固定行业档案

`content/sector-closes.json` 保存 2026-12-15 核验的 8 个标的各 25 个收盘价（2026-11-09 至 12-14）和已查到的拆股记录。来自项目原有的 [Yahoo Finance 日线接口](https://query1.finance.yahoo.com/v8/finance/chart/SNDK?interval=1d&range=5y&events=splits)，读取 `indicators.quote[0].close` 及 `events.splits`。SOXX 于 11 月 5 日、[SNDK](https://investor.sandisk.com/news-releases/news-release-details/sandisk-reports-fiscal-first-quarter-2027-financial-results) 于 11 月 20 日开始按拆股后口径交易。后续价格更正或新拆股可能导致最新响应与档案不一致，须重新核实。

将此地址中的 SNDK 换成上述各代码，保留 `events=splits`，将原始 JSON 分别保存在仓库外的 `MU.json`、`SNDK.json`、`SOXX.json`、`QQQ.json`、`NVDA.json`、`XLK.json`、`MSTR.json` 和 `IBIT.json`。运行 `python3 -B scripts/verify-sectors.py /path/to/responses` 离线核对品种、时区、交易日、价格和拆股。常规 `npm test` 与 `npm run test:browser` 使用仓库内的固定资料。

## 历史相似行情

从首页或跨市场联动的比较图下方、历史复盘的事件选择区进入 `#replay/similar`。默认显示最近满足全部输入要求的一天，页面标明实际观测日。用 `#replay/similar?date=2026-10-30` 固定 UTC 日，追加 `&mode=btc` 只比较 BTC。比较图的截止日会作为初次查询日，之后的匹配日期与图表设置独立。指定日期缺测时保留该日期，不自动换日或删减特征。

### 可用数据与时间边界

- 直接读已有 `market.json`。取 Yahoo Finance 的 [BTC-USD](https://finance.yahoo.com/quote/BTC-USD/history/)、[VIX](https://finance.yahoo.com/quote/%5EVIX/history/)、[纳斯达克综合](https://finance.yahoo.com/quote/%5EIXIC/history/) 日线。`feeds/market.py` 取行情响应中的 `indicators.quote[0].close`。核对来源、URL、频率和单位。来源刷新失败、沿用缓存或时间字段缺失时暂停对应模式。
- 以查询日的下一天 UTC 00:00（北京 08:00）为界，不能晚于浏览器时钟。每条序列还受源端 `asOf`、采集 `retrievedAt` 及快照 `asOf` 限制。[BTC 日界](https://support.coinmarketcap.com/hc/en-us/articles/360016193231-Market-Open-and-Close-Times)按 UTC，舍弃未完结日。美股按同名交易日对齐，纳指和 VIX 末端分别核对纽约 16:00 和 16:15（自动处理夏令时）。两者收盘早于 BTC 日界。未使用盘中同刻假设，休市及提前收盘时可能漏掉样本。
- 只以当日可观察的市场收盘价构造特征。快照保留当前历史价格，未存每个交易日首次入库的版本。旧格式无法逐日证明收盘，来源缺行时可能保留上次盘中尾值，供应商也可能事后纠错。因此适用于收盘行情对照，不能验证逐笔成交或当日实际数据延迟。未采用有修订风险的经济指标、缺逐日首次披露时点的美债收益率和 ETF 申赎、日界未核实的美元指数、历史过短的资金费率。无新增外部请求。
- BTC 每个特征日需连续 8 个唯一、有限、正数收盘价。跨市场模式另需当日 VIX、当日和前一工作日的纳指，周一对周五，前一工作日无记录就跳过。重复日期作缺测处理，不插值。相邻有效收盘的跳涨跳跌保留原幅度，另用原值差上限约束匹配。仅 BTC 模式独立计算，不能混用两种模式的排名。

### 匹配与后续表现

1. BTC 单日、7 日简单收益率和最近 7 个日收益率的总体标准差（未年化），跨市场再加 VIX 点位和纳指相对前一工作日的简单收益率。收益与波动均以百分数表示，原始差距按百分点，VIX 单独用点。绝对 BTC 价格不参与距离。
2. 对每个候选日 D 取 [D−365, D−1] 内特征完整的日期作为参照。跨市场至少 180 组，仅 BTC 至少 300 组，任一维恒定时跳过。候选与查询两组原值都放在这同一段过去数据上排名。百分位为 `100 × (严格小于的数量 + 等值数量 / 2) / 参照数`。不使用查询日附近的数据决定候选日的标准化尺度。
3. 每维差距取百分位差绝对值与 `40 × 原值差绝对值 / 上限` 的较大值，以区分落在参照范围外的极端值。五项上限按上面顺序依次是 3、6、2 个百分点、8 点、2 个百分点。相似度为 100 减各维差距均值。要求 BTC 单日涨跌方向一致、任一维差距至多 40、相似度至少 80。均为透明筛查规则，未按后续收益优化。
4. 与查询日和已保留案例至少隔 38 个自然日，让前 7 天到后 30 天的区间互不相交。按相似度降序逐一保留，平分时较早日期优先，到 10 例为止。标准化参照期可能重叠，案例不保证独立。
5. 完成选择后才计算 D 到 D+1、D+7、D+30 的 BTC/USD 收盘收益。各窗要求从起点到终点每天有价，缺一天仅从受影响窗口的分母剔除，不补选。每例最大回撤为含起点的收盘路径中相对先前最高收盘价的最大跌幅，取正值展示。汇总列示各窗有效数、收益分布、中位数、最小到最大区间、收益严格大于零的比例及所有有效案例中最大的回撤。小样本历史比例不能解释为未来概率。

`tests/analogs.test.mjs` 覆盖候选日之后的价格扰动、截断历史、分位并列、稀疏输入、缺失结局、时区和重叠区间。浏览器测试从实际子目录入口进入，核对切换模式、指定日期、刷新、历史联动和来源不可用时的提示。

## CPI 历史核验

从 `#calendar/us22` 进入 2022 年 9 月 13 日的历史日程，选择“传导图”或“行情复盘”。`#graph/cpi:us22` 和 `#replay/us22` 也可直达。链接可携带 `span`（分钟）和 `hypothesis=lower`（低于预期）。默认假设为高于预期，三个案例使用相同默认值。预判和所选信号保存在本机浏览器。切换事件、页面或刷新后需要重新揭晓，揭晓状态不写入链接。盲测控制页面展示，离线网页仍内含公开历史数据。

| 公布时间（北京） | 统计口径 | 事前预期快照 | 公布原文 |
| --- | --- | --- | --- |
| 2022-09-13 20:30 | 8 月 CPI-U 整体同比，未季调 | [Scotiabank Economics《The Global Week Ahead》，9 月 9 日第 5 页](https://www.scotiabank.com/content/dam/scotiabank/sub-brands/scotiabank-economics/english/documents/the-global-week-ahead/globalweekahead20220909.pdf#page=5) | [BLS](https://www.bls.gov/news.release/archives/cpi_09132022.htm) |
| 2026-11-10 21:30 | 10 月 CPI-U 整体环比，季调 | [TD Economics，11 月 6 日第 4 页](https://economics.td.com/domains/economics.td.com/documents/reports/bottom-line/USBottomLine_20261106.pdf#page=4) | [BLS](https://www.bls.gov/news.release/archives/cpi_11102026.htm) |
| 2026-12-10 21:30 | 11 月 CPI-U 整体环比，季调 | [First Trust，12 月 7 日第 1 页](https://www.ftportfolios.com/Commentary/Insights/2026/12/7/week-ended-december-4%2C-2026#page=1) | [BLS](https://www.bls.gov/news.release/archives/cpi_12102026.htm) |

- 2022 年预期取自周报第 5 页（页脚 A1）美国 09/13 08:30 的 CPI (y/y) Aug 行。Consensus 列为 8.1%，Latest 列为 8.5%。
- 预期采用当期周报记录的共识。周报有日期，未假定具体发布时间。方向比较分别核对实际值与事前预期、价格变化与所选假设。持平标为“待确认”。缺少来源、同窗基准、可核对的时间或完整端点时标为“数据不足”。
- 利率期货、美债 2 年期收益率、美元指数没有可比的盘中端点。三次发布均为美东 08:30，早于[纳斯达克常规交易时段](https://www.nasdaq.com/market-activity/stock-market-holiday-schedule)。不使用日线、当前行情或其他合约填补。BTC 与 ETH 同向也不能证明传导路径。
- 行情取 Binance 现货。若事件时间为 T、窗口为 N 分钟，事件前收益使用 T−N 和 T 两个截止时刻，事件后收益使用 T 和 T+N。各取截止前最后完整一分钟的收盘价。2022 年案例另有 ETH/USDT 同场对照。2026 年 12 月案例未收录 7 天后端点。

### 离线核对行情档案

`content/cpi-evidence.json` 保存原始档案的 SHA-256 和核验过的分钟时间与收盘价。`scripts/verify-cpi.py` 从本地档案逐一核对事件时间、所有已收录的 BTC 端点和 581 根聚合 K 线。脚本不联网，不写入 Mac 快照。常规 `npm test` 使用仓库固定证据，无需下载。

按 [Binance 公开数据说明](https://github.com/binance/binance-public-data) 取得以下现货 1 分钟档案及同名 `.zip.CHECKSUM`，放入同一目录。以清单中的文件名为准。2022 年时间戳用毫秒，2026 年用微秒。

- [BTCUSDT 月档](https://data.binance.vision/?prefix=data/spot/monthly/klines/BTCUSDT/1m/) 的 2022-09、2026-11 和 [ETHUSDT 月档](https://data.binance.vision/?prefix=data/spot/monthly/klines/ETHUSDT/1m/) 的 2022-09。
- [BTCUSDT 日档](https://data.binance.vision/?prefix=data/spot/daily/klines/BTCUSDT/1m/) 的 2026-12-03 至 2026-12-11。

```sh
python3 -B scripts/verify-cpi.py /path/to/archives
```

默认只校验。需要重新生成证据清单时才加 `--write`，再运行 `npm run build:ui` 和回归测试。

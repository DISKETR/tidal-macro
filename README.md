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

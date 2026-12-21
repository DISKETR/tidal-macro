# Mac 行情服务与 GitHub Pages 个股图

[股市目录](https://disketr.github.io/tidal-macro/#stocks)默认打开美股行情榜，支持名称搜索、分类、关注与排序。在详情内按列表顺序换股，保留周期、图形和均线设置。星标保存在当前浏览器。进入 [NVDA 详情](https://disketr.github.io/tidal-macro/#market-stock?symbol=NVDA)后，价格页默认使用全时段互动图。选择「盘中」可查看 IEX 盘中历史。可切回 SIP 图片，图片也支持放大、横拖和恢复到右端。000660.KS 只有资料，不能用美国挂牌的 SKHY 替代。

- 本地 Mac 是行情服务器。它通过已有的回环服务读取报价和历史。账户、自选股、上游密钥与写入接口留在 Mac。线上列表与详情按需读取精简目录，详情另按当前标的读取公开行情文件。
- IEX 只覆盖一个交易场所。最新成交可能在盘前或盘后，日涨跌以同源上一交易日常规收盘价为基准。IEX 盘中单日图使用一个交易日的常规时段未复权分钟数据。5 分、15 分、1 小时和 4 小时从常规开盘起算，末段可较短。股数和收盘均线按可核实的连续分钟计算。分时与 1 分 K 线共享数据。
- Mac 登录且唤醒时，LaunchAgent 每 120 秒启动一次。美东周一至周五 04:00 至 20:15 内尝试采集。行情无变化时跳过提交。GitHub Pages 的可见行情榜或个股价格页每分钟尝试读取一次报价或当日数据。传输和缓存会增加延迟。私有版的逐笔推送只在[本机服务](watchlist-mac.md)可用。
- 公开分支 `public-iex-v1` 独立于 `main` 和宏观快照分支 `mac-snapshots`。页面以 `content/stock-iex-start.json` 的带时间快照启动。文件读取失败时保留上次图表并提示，明确撤销时清空对应通道。以标注的成交时间、交易日为准。离线 HTML 默认打开 SIP，切到 IEX 可查看内置记录。
- 切换标的、离开价格页、页面隐藏或切到 SIP 时停止相关请求。公开页面无需连接 Mac 或登录。逐笔交互的本机回放见[滚动图说明](rolling-chart.md)。

## 多日行情

长历史走独立分支 `public-history-v1`，固定 29 个美股代码，每股一个主档和 12 个独立分页。选择盘中近 7 天、常规日 K、周 K 或月 K 时才读取当前股票，切换周期共用文件。可见时每 15 分钟复查。单日图与报价保持原有更新频率。离线文件不向外请求长历史，可从提示打开公开站。具体范围见[工作台周期表](market-workbench.md#周期与回看)。

Mac 从本机服务的 `stocks/{symbol}/bars` 读取四种范围。1W 提供已验证的常规时段 5 分钟数据，1Y、5Y、ALL 分别提供日、周、月原生 K 线。按美东日历排除未结束的日、周和月。月线从 2016 年起请求，真实起点以各股票返回值为准。IEX 数据均未复权，遇到拆股可能出现明显跳变。

发布器对每组独立校验。超时允许保留最近核实的历史，明确拒绝、冲突或撤销会屏蔽对应数据。受影响日期会联动屏蔽所在周和月。空窗撤销时间由 `withdrawnAt` 记录，逐日待核时间由 `affectedAt` 记录。每日记录另核对当日凭据，更新时间更晚的文件仍可能带过旧的行。不要把文件提交时间用作成交时间。

### 盘中历史分页

历史分支由 29 个 `SYMBOL.json` 主档和 348 个 `SYMBOL.w1.json` 到 `SYMBOL.w12.json` 组成。迁移时只读接受完整的旧版 29 份主档或 116 份含三页的文件集。新版必须一次发布 377 份白名单文件，所有文件的 `generatedAt` 相同。保留原主档的四个独立窗口，不扩大原有单窗容量。

Mac 复用已有只读客户端，按 Alpaca 日历和 IEX 的未复权 5 分钟数据构造更早的常规交易时段，逐次取完供应商分页。每一页截止较新一窗起始日之前的最近交易日，向前回看含当日的七个自然日。前后端都校验 2021 至 2028 年交易日和收盘时间。续期时同步更新 `scripts/weekly_history.py` 和 `ui/stockResearch/usTradingDates.js`，运行日历一致性测试。无证明、明确拒权或不能核实的页不能继续向前展开，窗口用 null 表示。主档拒绝、时段变化或更正时同步复核关联日期。

小时图首屏会按可见柱数补读旧页，用户也可按「加载更早」或拖至左端继续读取，以代码、主档交易日、编号和同一生成时间核对。按标的和交易日保留观察时刻、撤销截止和内容校验值，避免周界变动后旧价覆盖新价。同批数据跨 5 分、15 分、1 小时和 4 小时共用。不会把盘前、盘后或夜盘混入。

### 五年静态归档

独立分支 `public-chart-archive-v1` 保存 2021-12-01 至 2026-12-18 的 IEX 未复权历史。本批共 495 个文件，包括 29 个 `SYMBOL.json` 清单和 466 个 `SYMBOL.YYYY-MM.json` 季度文件，月份为季度首月。29 个标的中 20 个可回看约五年，其余 9 个以实际上市日及成交记录为准。交易日内仍可能缺柱。按纽约日期过滤旧证券的同名代码，[SPCX 从 2026-06-12 起](https://www.nasdaq.com/newsroom/spacex-ipo-rocket-company-launches-historic-ipo)，[RAM 从 2026-06-24 起](https://www.roundhillinvestments.com/etf/ram/)。

本批起点晚于 2021-12-01 的 9 个标的，原生日线和盘中记录的首日一致。

| 代码 | 首日 | 代码 | 首日 | 代码 | 首日 |
| --- | --- | --- | --- | --- | --- |
| TEM | 2024-06-14 | SNDK | 2025-02-13 | CRWV | 2025-03-28 |
| CRCL | 2025-06-05 | FRVO | 2026-05-13 | SPCX | 2026-06-12 |
| RAM | 2026-06-24 | SKHY | 2026-07-10 | ANT | 2026-11-19 |

常规盘中 5 分、15 分、1 小时和 4 小时在「近7天」或多周范围可点「5年历史」，按季度查看常规时段的 5 分钟柱及其聚合。日 K 在「1年」范围点「5年历史」读取清单内的原生日线。点「返回近期」恢复滚动窗口。重叠部分以已核验的滚动窗口为准，撤销记录继续生效。缺失交易日不补价，不从日线反推分钟。周 K 和月 K 仍取主档原生数据。

## 当前时段和价格面板

美股标的下方每秒按纽约时间核对一次交易时段，切回页面时重新核对。使用 [Alpaca 交易日历](https://docs.alpaca.markets/us/reference/legacycalendar) 的 2021 至 2028 年交易日期，2026 至 2028 年节假日及半日市另与 [NYSE 日历](https://www.nyse.com/markets/hours-calendars) 核对。日历外显示「时段待核实」。延长时段按下表的行情服务时间判断。这个标识不判断个股临停、是否有成交或最后一笔的时效。更新日历时一并复查日线指标的交易日连续性。

点「最新价格」打开价格面板。美股沿用该行情来源的最新成交。标记价格和指数价格属于合约数据，缺少已确认的标的映射和对应数据源时保持禁用。不能用前收、买卖中间价或股票成交价代替。

## 小时图和分时段行情

公开站的美股详情默认显示全时段图，合并夜盘 BOATS 和盘前、盘中、盘后 SIP 的已核实成交。价格栏和右轴标记仍按[公开报价规则](market-workbench.md#盘后报价与图表)更新。对照「图至」和报价时间，可判断两边成交记录相差多久。报价更新不会改写已发布的蜡烛。

普通交易日按美东前一晚 20:00 到当日 20:00 计算。1 小时图最多 24 根，4 小时图最多 6 根。09:00 至 10:00 的小时柱合并开盘前后各半小时的成交。全时段日 K 用首个有成交分钟的开盘价、最后一个有成交分钟的收盘价、期间最高价和最低价，成交量逐分钟累加。日 K 的日期取所属交易日。缺少整段数据时提示实际覆盖范围，整根没有成交时留空。交易日尚未结束时，图上注明预计结束时间。

在[特斯拉详情](https://disketr.github.io/tidal-macro/#market-stock?symbol=TSLA)点「盘中历史」或在「图表时段与来源」选择「盘中」，再选择 15 分、1 小时或 4 小时，公开站的常规盘中图默认近 7 天。5 分可手选近 7 天。一个完整常规交易日有 390 分钟，1 小时和 4 小时分别最多 7 根和 2 根，最后一根分别为 30 分钟和 2 小时 30 分钟。多日盘中图只显示已核实结束的柱。单日有更新或多日数据暂不可用时，点「单日」可以查看独立的分钟聚合。全图首次向右拖打开局部，继续拖过左端或按 Shift + ← 加载之前一周，最多 12 页，含主档约 13 周。点「回到最新」回到已加载范围的右端。

「图表时段与来源」还可单看夜盘、盘前或盘后。单独时段按该段起点聚合，分时和 1 分看单日，5 分至 4 小时可看单日或近 5 个交易日。「全部时段」的 5 分、15 分、1 小时、4 小时及日 K 还可看[最长五年历史](#全时段历史归档)。周线和月线使用常规历史。SIP 历史图片另有入口。

`public-sessions-v1` 为每个代码提供一份最新交易日文件与一份前四日文件。前四日暂不可用时，全时段图仍可显示最新交易日。若全时段文件与当前交易日不符或没有可画的柱，默认模式提示并切至 IEX 盘中图。手选全时段时保留选择，显示具体原因。

IEX 盘中或盘前报价也按需读取同代码最新交易日文件，为[两字参考价](market-workbench.md#最新价格下的两字参考价)核对盘前或夜盘成交。盘后按需核对当日 SIP 日线和延迟交易分钟。没有当日 SIP 日线时，IEX 盘后报价使用已核对的常规时段历史作参考。单独查看「夜盘」单日图时，只有在最新成交属于夜盘时，才为上一交易日盘后参考价补读前四日文件。该文件失败不影响当日图。分时段数据只使用截至生成时刻至少 16 分钟前已经结束的分钟，且数据截止时间必须覆盖整个参考时段。日涨跌按主报价对应的上一交易日常规收盘计算，独立于图窗加载。「收盘」行展示当日参考价，点击可看来源。

| 图中时段 | 普通交易日的美东时间 | 成交来源 |
| --- | --- | --- |
| 夜盘 | 前一自然日 20:00 至当天 04:00 | BOATS |
| 盘前 | 04:00 至 09:30 | SIP |
| 盘中（全部时段图内） | 09:30 至 16:00 | SIP |
| 盘后 | 16:00 至 20:00 | SIP |

以美东交易日历为准。周日晚的成交归周一交易日，遇休市按交易日历处理。13:00 提前收盘时，盘后在 17:00 截止。发布器只接收截止线之前已结束的分钟，截止线取生成时间减 16 分钟再向下取整。Mac 和正在查看的页面各约 5 分钟检查一次，缓存和传输还会增加延迟。显示的价格和成交量来自已发布的成交，各时段的主涨跌均按所属交易日的上一交易日 SIP 常规收盘价计算。缺前收或聚合柱缺分钟时不推算该柱涨跌。[Alpaca 夜盘](https://docs.alpaca.markets/us/docs/245-trading-for-trading-api)指示买卖价按其自身时间标注，仅作参考，不计入 K 线、涨跌或成交量。

当文件中某时段为 `[]`，该段没有可发布的成交。为 `null` 则数据不可用。若整源撤销，同一标签页会按股票和来源保留撤销时间。即使当日恢复也须等对应四日档更新，旧档中的该来源继续隐藏。无成交的分钟不补价。

### 全时段历史归档

独立分支 `public-session-archive-v1` 提供美股全时段历史。首批从 2021-12-01 至 2026-12-18，沿用上表的时段边界和前述 9 只较晚上市标的的首日。2024-09-16 以前本批查询没有可核实的 BOATS 夜盘记录。此后各股票的实际夜盘首日见清单的 `overnightFrom`。日期较早时图中只有 SIP 的盘前、盘中和盘后。夜间只用 BOATS，避免重复计算不同来源的成交量。

已核实一处共同缺口。按美东交易日 2025-02-26 查询前一晚 20:00 至当天 04:00，29 只股票在 BOATS、SIP 的 1 分及 5 分请求中均未返回夜盘成交。当天日线仅汇总可核实的 SIP 成交。历史中其他个股也可能遇到无记录的时段。

- 点「全时段历史」或在近五日图向右拖过左端时，按需请求股票清单 `SYMBOL.json`。日 K 用清单内的逐日汇总。分钟和小时图只再读所选季度的 `SYMBOL.YYYY-MM.json`，月份是该季度首月。只在验证清单、季度文件 SHA-256、时间顺序、量价和逐日汇总后换图。
- 历史按已结束的未复权 5 分钟成交聚合。无成交量的记录不入图。季度文件中每行首项为距交易日前晚 20:00 的分钟数，之后为开、高、低、收及股数。夜盘 `null` 代表早于本批夜盘覆盖，空数组代表查询无有效记录。日线收盘取该交易日最后一根有成交的柱，不替代常规收盘。
- 近期 1 分钟数据与历史重叠时，按整个交易日替换。当前来源被整段撤回时暂停历史入口。历史读取失败不会用 IEX 填充。归档仅用于回看，不驱动报价。

在 Mac 上用独立的私有缓存和全新的输出目录生成归档。仅首次采集或续档需要 `--collect`。将 `JOB` 设为私有工作目录，按实际已结束的美东交易日设置 `LAST`，至少等盘后结束 16 分钟。

```sh
LAST=2026-12-18
python3.12 -I -B scripts/sessionArchive.py "$JOB/cache" "$JOB/public-$LAST" --last "$LAST" --collect
python3.12 -I -B scripts/sessionArchive.py "$JOB/cache" "$JOB/check-$LAST" --last "$LAST"
diff -qr "$JOB/public-$LAST" "$JOB/check-$LAST"
```

归档需在近五日窗口与历史断开前手动续接。推进 `LAST` 会重取未完成的月份并复用已缓存的完整月份。遇到历史更正或撤销，先隔离受影响月份的缓存再重新采集。复验上市边界、逐日汇总、缺口与来源后，将导出的清单和季度文件作为同一提交更新到归档分支。只发布核验过的 JSON，保留旧提交以便回退。缓存、日志和凭据保留在 Mac。

## 行情目录升级

列表按需读取 IEX 与 SIP 的分钟汇总目录，盘后及休市时还会读取 SIP 日线，夜盘时与详情共用 BOATS 成交摘要。进入详情后按当前标的读取分时数据。最新价标记跟随主报价，不覆盖图中的历史数据。具体口径见[工作台验收说明](market-workbench.md#盘后报价与图表)。

| 分支 | 目录与内容 | 更新 |
| --- | --- | --- |
| public-iex-v1 | 29 份个股文件与旧版 `directory.json` 保留。`directory-v2.json` 增加经过核实的同日常规收盘分钟、收盘价和成交量，共 31 份 | 列表每分钟检查，常规走势最多 40 个真实采样点 |
| public-sessions-v1 | 29 对当日与前四日文件，另有 `directory.json` 第二版汇总盘后量价、同源当日收盘和上一交易日收盘，加上独立的 SIP 日线 `daily.json` 和夜盘摘要 `night.json` 共 61 份 | 列表按需取用，按五分钟批次缓存 |

分钟汇总目录由该分支同一提交的个股文件生成。两分支独立更新。盘后交易时段有当日 SIP 日线时，在同日有效的 IEX 盘后成交与 SIP 盘后分钟价中选较新者，同一分钟优先 IEX，参考行显示当日 SIP 常规收盘。休市或盘后尚无有效成交时，主价优先使用 SIP 日线收盘。主价下方的「盘后」行显示同日最后一个已核实的 SIP 盘后分钟价，缺失时显示横线。该行涨跌幅比较当日收盘，主价日涨跌比较上个交易日的常规收盘。跨日、来源不符、数据被撤销、没有实际成交或延迟不足时不能补入盘后报价。SIP 日线缺失且 IEX 已有盘后成交时保留 IEX。

先核对旧分支与本机目录状态，备份当前发布器，部署两个兼容新旧格式的发布器。先发布可读取两版目录的页面，再升级 SIP 目录。旧版 SIP 目录缺少上一交易日收盘价，读取旧缓存时该项日涨跌可能暂缺。回退网页时保留兼容新目录的发布器，旧脚本会拒绝含新增文件的分支。

升级已经运行的 Mac 时，先分别用两个发布器的 `--build-directory DIR` 检查已发布分支导出的平铺文件，标准输出即预期目录。将 `publish-stock-feed.py` 同步到 `public-feed` 和 `public-sessions` 两处，后者还需同步 `publish-stock-extended.py`。保留原有导出器、授权配置和定时任务。

如需在休市期间立即补齐目录，可在对应安装目录下执行下列命令。每条命令会锁定本机任务，复验远端文件后只补充缺少的目录或升级已核对的旧版 SIP 目录。再次执行时已存在的目录会经过校验，无需重新采集行情。

```sh
base="$HOME/Library/Application Support/tidal-macro"
python3.12 -I -B "$base/public-sessions/publish-stock-extended.py" --directory-only &&
  python3.12 -I -B "$base/public-feed/publish-stock-feed.py" --directory-only
```

逐分支核对提交差异。除了上表中新增或升级的目录，原文件的 Git 对象 ID 均应不变。对照离线输出和网页请求的公开目录，检查文件内容与交易日期。

### 夜盘成交摘要

`night.json` 由同一批次的 29 对会话文件生成。每个标的的 `overnight` 只汇总本交易日已通过延迟校验、成交量大于零的 BOATS 分钟。开盘取第一根成交分钟的开价，最新价和时间取最后一根成交分钟的收价和分钟起点。最高价、最低价和成交量只统计实际成交，缺分钟不补价。没有可用成交时该项为 `null`。指示买卖价不写入摘要。

`previousClose` 沿用当日文件中的 SIP 前收。只有前四日档最后一天等于 `previousDate` 且已覆盖完整盘后时段，才提取上一交易日最后一根正成交量 SIP 盘后分钟的时间、收价和该分钟成交量作为 `previousPost`。缺失时对应字段为空。撤回 BOATS 后不保留夜盘成交，撤回 SIP 后不保留前收和盘后参考。

现有 58、59、60 份文件的旧版快照均可核验。升级 `public-sessions` 中的 `publish-stock-extended.py` 后，下次正常采集会自动加入夜盘摘要，不需要另行补发或修改定时任务。发布前从暂存的会话文件重新计算并逐项比对夜盘摘要。回退页面时保留能读取 61 份文件的发布器。

### 补发 SIP 收盘日线

`daily.json` 独立读取 Alpaca SIP 的未复权美元日线（`1Day`、`raw`）。按纽约交易日历核实常规收盘和上一个交易日，提前收盘按当地 13 时计算。常规收盘后未满 16 分钟时 29 项均为 `null`，其余时段只提供最近已收盘交易日的开高低收、成交量和前收。个股缺失或交易撤销时该项为空，缺少前收时 `previousClose` 为空。日线不会填充分钟线或盘后成交。

先在 Mac 的 `public-sessions` 安装新版发布器，保留已部署的传输模块、交易日模型和任务。确认上述 59 份文件已核验，执行一次补发。该命令核对最新已收盘日期，只读交易日历和两日 SIP 日线，保留原 59 份文件及收市标记。已有日线时只复验。若远端交易日落后或授权被拒，停止补发，检查权限及正常同步任务。

```sh
sessions="$HOME/Library/Application Support/tidal-macro/public-sessions"
install -m 600 scripts/publish-stock-extended.py "$sessions/"
python3.12 -I -B "$sessions/publish-stock-extended.py" --daily-only
```

后续正常采集将日线与各时段文件放进同一提交。若任一 SIP 请求明确拒绝授权，正常批次会一并撤下日线和其他 SIP 数据。旧版脚本无法读取新增日线的分支，页面回退时须保留兼容版本。

## 部署与维护

使用经过审核的脚本、Python 3.12、系统 Git 和已登录目标仓库的 GitHub CLI。在 Mac 启用原行情服务后，从项目根目录执行。重复部署时先停止本组件，保留数据目录和原配置备份。生成器不会覆盖已有 plist。脚本与 gh 独立复制到运行目录，主分支自动同步不会直接执行新脚本。

```sh
umask 077
FEED="$HOME/Library/Application Support/tidal-macro/public-feed"
LABEL=io.github.disketr.tidal-macro.iex
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
mkdir -p "$FEED"
install -m 600 scripts/export-stock-feed.py scripts/publish-stock-feed.py "$FEED/"
install -m 700 "$(command -v gh)" "$FEED/gh"
python3.12 -I -B "$FEED/publish-stock-feed.py" --once
python3.12 -I -B scripts/stock-feed-launcher.py
plutil -lint "$PLIST"
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl print "gui/$(id -u)/$LABEL"
```

首次新建数据分支时，可以将一次完整导出放入运行目录下的 seed 目录，用 `--seed` 替代 `--once`。它会复核每个文件，远端分支存在时拒绝覆盖。正常采集用 `--once` 可在计划时段外立即检查，行情变化会直接发布。检查错误请查看运行目录下的 publish-errors.log。暂停同步使用 `launchctl bootout "gui/$(id -u)/$LABEL"`，已发布的快照会留在 GitHub 上。Mac 原有采集、个人自选服务和网页同步分别运行。

导出器仅允许固定代码、指定来源、交易日及已校验字段。整个本机服务不可达时停止发布。局部缺失不填零。旧服务收盘缓存缺少逐分钟校验信息时，仅在同交易日、行情行和校验时钟均与前批完全一致且已完成收盘核对时，允许保留原有历史。更正与撤销需重新验证。

## 安装历史发布任务

先用 `bash scripts/watchlist/status.sh` 核对实际运行的本机后端。需要具有逐行凭据恢复能力的版本，已验证的版本为 [0d31e94](https://github.com/DISKETR/tidal-macro/commit/0d31e946cb8f50c81c1109d6188aaf9d3b76d329)。旧版 6cfe4fc 在增量采集时可能只验证最后两根 5 分钟线。遇到此情况，按[私有服务更新与备份说明](watchlist-mac.md)升级，重新采集。不要把旧批次的核验时间改成最新时间。

先按上节部署当日行情。历史发布器单独安装在用户目录，复用当日行情的本机读取及 Git 传输模块。首次执行会检查并发布历史数据分支，确认首批可用后再启动定时任务。以下命令用于首次安装。

```sh
set -eu
umask 077
HIST="$HOME/Library/Application Support/tidal-macro/public-history"
HLAB=io.github.disketr.tidal-macro.history
HP="$HOME/Library/LaunchAgents/$HLAB.plist"
mkdir -m 700 "$HIST"
install -m 600 scripts/export-stock-feed.py scripts/publish-stock-feed.py scripts/export-stock-history.py scripts/weekly_history.py scripts/venue_model.py scripts/publish-stock-extended.py scripts/publish-stock-history.py "$HIST/"
install -m 700 "$HOME/Library/Application Support/tidal-macro/public-feed/gh" "$HIST/gh"
python3.12 -I -B scripts/stock-history-launcher.py
plutil -lint "$HP"
python3.12 -I -B "$HIST/publish-stock-history.py" --once
launchctl bootstrap "gui/$(id -u)" "$HP"
launchctl print "gui/$(id -u)/$HLAB"
```

升级已有任务时，先备份历史任务脚本，保持同一把 history.lock，对照已有启动项装入上述七个脚本，最后替换历史发布器。不要重复注册启动项。回滚方法见[开发规划](stock-roadmap.md)。

上线前核对全部 29 个主档的四组窗口及 348 个分页，抽查起止日期、根数及首尾价格。遇到空窗须查明是实际没有历史、明确撤销，还是采集失败。不要仅依靠 HTTP 状态或提交成功判断数据齐全。

登录且 Mac 唤醒时每 30 分钟检查一次，美东每天 00:30 起执行一次，周一至周五另在 12:30、16:45 后各执行一次。睡眠后只补当前时段。失败时查看历史目录的 publish-errors.log。暂停历史任务用 `launchctl bootout "gui/$(id -u)/$HLAB"`，不影响当日报价和已发布历史。

## 采集、导出与复验五年归档

这是独立的手动任务。先完成历史任务部署，确认本机历史分支与已审核的公开版本一致。从项目根目录执行，工作目录位于本机用户目录，保留 `JOB` 的路径以便中断后续采。导出时显式传入同一提交的历史文件快照，避免将 Git 元数据或运行中的文件混入输入。

```sh
set -eu
umask 077
HIST="$HOME/Library/Application Support/tidal-macro/public-history"
JOB="$(mktemp -d "$HOME/tidal-chart-archive.XXXXXXXX")"
echo "$JOB"
python3.12 -I -B scripts/collect-stock-archive.py "$JOB/raw"
python3.12 -I -B scripts/collect-stock-archive.py "$JOB/raw" --verify-only
REV="$(git -C "$HIST/snapshot" rev-parse refs/heads/public-history-v1)"
mkdir "$JOB/history"
git -C "$HIST/snapshot" archive --format=tar --output="$JOB/history.tar" "$REV"
tar -xf "$JOB/history.tar" -C "$JOB/history"
python3.12 -I -B scripts/export-stock-archive.py "$JOB/raw" "$JOB/public" --history "$JOB/history"
python3.12 -I -B -m unittest discover -s tests -p 'test_*stock_archive.py'
node --test tests/archiveSeries.test.mjs tests/historyPages.test.mjs
```

采集器使用已有只读客户端。固定输入为 `days.json`、2021 至 2026 年的 6 份 `1Day` 年文件和 2021 年 12 月至 2026 年 12 月的 61 份 `5Min` 月文件，截止 12 月 18 日。每次请求最多 9,600 条，每个分区最多 45 页。拒权、游标未走完、未经独立核实的整日缺失或校验异常会停止。中断后用同一个 `JOB` 重跑采集命令，已通过复验的文件不会被覆盖。修订已有分区时在新工作目录重采，保留原始批次以便对照。

`--verify-only` 要求全部 68 个文件已经存在，逐份复核，不补写。唯一已知整日缺档为 2025-03-10，日线有记录，但 29 股都缺盘中数据。采集和复验时，若仅该日 5 分钟记录全空，程序都会重新向 IEX 分别请求当日 5 分和 1 分数据，两次均须明确返回空数据且没有后续游标，报告才会出现 `"verifiedGap":"2025-03-10"`。两次查询中的任一次出现新记录、错误或异常字段都要停下核查。该日保留日线，不生成盘中柱。复验失败时不要跳过采集校验直接导出。

导出要求完整的 68 份输入和 116 或 377 份同批历史文件，扫描主档及所有附页的屏蔽日期。输出目录必须为空或尚未创建。以下命令用网页实际读取逻辑检查每个清单和季度文件，核对代码、时间、季别与文件集合。

```sh
node --input-type=module - "$JOB/public" <<'JS'
import {readdirSync,readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {readArchive,readQuarter} from './ui/stockResearch/archiveSeries.js'
const dir=process.argv[2], names=readdirSync(dir)
const load=name=>JSON.parse(readFileSync(dir+'/'+name,'utf8'))
const manifests=names.filter(n=>/^[A-Z]+[.]json$/.test(n))
const expected=new Set(manifests), times=new Set()
assert.equal(manifests.length,29)
for(const name of manifests){
  const m=readArchive(name.slice(0,-5),load(name))
  times.add(m.asOf)
  for(const quarter of m.quarters){
    const file=m.symbol+'.'+quarter+'.json'
    expected.add(file)
    assert.equal(readQuarter(m,load(file)).quarter,quarter)
  }
  console.log(m.symbol,m.daily.at(0)?.[0],m.daily.at(-1)?.[0],m.quarters.length)
}
assert.equal(times.size,1)
assert.deepEqual(expected,new Set(names))
console.log('files',names.length)
JS
```

采集和导出脚本不会推送到 GitHub。发布时仅将复验通过的 `$JOB/public` 内容作为 `public-chart-archive-v1` 分支根目录。发布后用同一命令对该提交的干净文件副本复验，并与本机输出逐文件比对。本批的 495 份仅作对照，后续不得为了满足数量而补空季度。

定时任务只更新滚动历史。静态归档不会随日期自动延长。应在滚动窗口最早一天越过归档截止日之前续接，并在出现更正、撤销时及时重核。续接需同步调整采集器与导出器的日期、分区数量、`ui/stockResearch/archiveSeries.js` 的日期及季度数校验和相关测试，核对交易日历。用新批次验证交叠日期、缺口、上市边界及撤销记录，协调更新网页及归档，避免新旧清单与季度文件混用。

## 安装分时段发布任务

独立任务由本机读取已有 Alpaca 设置，只查询日历、股票历史和快照，直接通过 HTTPS 发往对应官方主机。仅向 GitHub 推送校验好的行情。先完成当日任务部署，确认本机配置为当前用户私有、上游权限有效，再按以下步骤首次安装。

```sh
set -eu
umask 077
ROOT="$HOME/Library/Application Support/tidal-macro/public-sessions"
LABEL=io.github.disketr.tidal-macro.sessions
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
mkdir -m 700 "$ROOT"
install -m 600 scripts/export-stock-feed.py scripts/publish-stock-feed.py scripts/venue_model.py scripts/publish-stock-extended.py "$ROOT/"
install -m 700 "$HOME/Library/Application Support/tidal-macro/public-feed/gh" "$ROOT/gh"
python3.12 -I -B scripts/stock-extended-launcher.py
plutil -lint "$PLIST"
python3.12 -I -B "$ROOT/publish-stock-extended.py" --once
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl print "gui/$(id -u)/$LABEL"
```

首次发布后将 29 对 `SYMBOL.json` 与 `SYMBOL.previous.json` 从公开分支读回，比对本机 snapshot 目录的内容。抽查交易日衔接、实际成交时间、前收和空窗。任务在登录且 Mac 唤醒时运行，已完整发布的休市日跳过重复发布。日历或权限变化会触发重核，手动执行上述 `--once` 命令可强制重读前四日。错误见任务目录下的 `publish-errors.log`。暂停用 `launchctl bootout "gui/$(id -u)/$LABEL"`。

## 验收

```sh
python3.12 -I -B tests/test_export_stock_feed.py
python3.12 -I -B tests/test_publish_stock_feed.py
node scripts/build-ui.mjs --check
python3.12 -I -B tests/test_export_stock_history.py
python3.12 -I -B tests/test_publish_stock_history.py
python3.12 -I -B tests/test_stock_history_launcher.py
node --test tests/historyFeed.test.mjs tests/longPeriods.test.mjs tests/terminalChart.test.mjs
python3.12 -I -B tests/test_publish_stock_extended.py
python3.12 -I -B tests/test_venue_model.py
python3.12 -I -B tests/test_stock_extended_launcher.py
node --test tests/sessionModel.test.mjs tests/sessionFeed.test.mjs
node --test tests/marketClock.test.mjs tests/chartIndicators.test.mjs tests/watchChartWindow.test.mjs tests/terminalChart.test.mjs
node tests/marketClock.browser.mjs
node tests/stockCursor.browser.mjs
node tests/stockCandleInfo.browser.mjs
node tests/stockIndicators.browser.mjs
node tests/stockSessions.browser.mjs
python3.12 -I -B tests/test_weekly_history.py
node --test tests/historyFeed.test.mjs tests/historyPages.test.mjs
node tests/stockPaging.browser.mjs
node tests/longHistory.browser.mjs
node tests/marketBoard.browser.mjs
node tests/publicDesk.browser.mjs
node tests/publicIex.browser.mjs
node tests/stockArchiveGestures.browser.mjs
```

浏览器回归在本地模拟正式域名，覆盖行情追加、历史窗口、撤销、断网、来源切换及窄屏手势。发布后还需用正式链接核对文件时间、行情源、分钟线及回到最新。周末的回放只验证交互和同步逻辑。

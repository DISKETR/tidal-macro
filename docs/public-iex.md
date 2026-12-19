# Mac 行情服务与 GitHub Pages 个股图

[股市目录](https://disketr.github.io/tidal-macro/#stocks)默认打开 IEX 行情榜，支持名称搜索、分类、关注与排序。在详情内按列表顺序换股，保留周期、图形和均线设置。星标保存在当前浏览器。进入 [NVDA 详情](https://disketr.github.io/tidal-macro/#market-stock?symbol=NVDA)后，价格页默认使用 IEX 互动图。可切回 SIP 图片，图片也支持放大、横拖和恢复到右端。000660.KS 只有资料，不能用美国挂牌的 SKHY 替代。

- 本地 Mac 是行情服务器。它通过已有的回环服务读取报价和历史。账户、自选股、上游密钥与写入接口留在 Mac。线上列表只读取一份精简目录，详情只读取当前标的的公开文件。
- IEX 只覆盖一个交易场所。最新成交可能在盘前或盘后，涨跌幅以同源前收为基准。单日图使用一个交易日的常规时段未复权分钟数据。5 分、15 分、1 小时和 4 小时从常规开盘起算，末段可较短。股数和收盘均线按可核实的连续分钟计算。分时与 1 分 K 线共享数据。
- Mac 登录且唤醒时，LaunchAgent 每 120 秒启动一次。美东周一至周五 04:00 至 20:15 内尝试采集。行情无变化时跳过提交。GitHub Pages 的可见行情榜或个股价格页每分钟尝试读取一次报价或当日数据。传输和缓存会增加延迟。私有版的逐笔推送只在[本机服务](watchlist-mac.md)可用。
- 公开分支 `public-iex-v1` 独立于 `main` 和宏观快照分支 `mac-snapshots`。页面以 `content/stock-iex-start.json` 的带时间快照启动。文件读取失败时保留上次图表并提示，明确撤销时清空对应通道。以标注的成交时间、交易日为准。离线 HTML 默认打开 SIP，切到 IEX 可查看内置记录。
- 切换标的、离开价格页、页面隐藏或切到 SIP 时停止相关请求。公开页面无需连接 Mac 或登录。逐笔交互的本机回放见[滚动图说明](rolling-chart.md)。

## 多日行情

长历史走独立分支 `public-history-v1`，固定 29 个美股代码，每股一个主档和三个独立分页。选择近 7 天或日、周、月 K 时才读取当前股票，切换周期共用文件。可见时每 15 分钟复查。单日图与报价保持原有更新频率。离线文件不向外请求长历史，可从提示打开公开站。具体范围见[工作台周期表](market-workbench.md#周期与回看)。

Mac 从本机服务的 `stocks/{symbol}/bars` 读取四种范围。1W 提供已验证的常规时段 5 分钟数据，1Y、5Y、ALL 分别提供日、周、月原生 K 线。按美东日历排除未结束的日、周和月。月线从 2016 年起请求，真实起点以各股票返回值为准。IEX 数据均未复权，遇到拆股可能出现明显跳变。

发布器对每组独立校验。超时允许保留最近核实的历史，明确拒绝、冲突或撤销会屏蔽对应数据。受影响日期会联动屏蔽所在周和月。空窗撤销时间由 `withdrawnAt` 记录，逐日待核时间由 `affectedAt` 记录。每日记录另核对当日凭据，更新时间更晚的文件仍可能带过旧的行。不要把文件提交时间用作成交时间。

### 盘中历史分页

历史分支由 29 个 `SYMBOL.json` 主档和 87 个 `SYMBOL.w1.json` 到 `SYMBOL.w3.json` 组成。首次旧树允许只含 29 个主档。新树要求 116 个白名单文件全部到齐。保留原主档的四个独立窗口，不扩大原有单窗容量。

Mac 复用已有只读客户端，按 Alpaca 日历和 IEX 的未复权 5 分钟数据构造更早的常规交易时段，逐次取完供应商分页。每一页截止前一窗起始日之前的最近交易日，向前回看含当日的七个自然日。前后端都校验 2025 至 2028 年交易日和收盘时间。续期时同步更新 `scripts/weekly_history.py` 和 `ui/stockResearch/usTradingDates.js`，运行日历一致性测试。无证明、明确拒权或不能核实的页不能继续向前展开，窗口用 null 表示。主档拒绝、时段变化或更正时同步复核关联日期。

网页只在用户触发后请求旧页，以代码、主档交易日、编号和同一生成时间核对。按标的和交易日保留观察时刻、撤销截止和内容校验值，避免周界变动后旧价覆盖新价。同批数据跨 5 分、15 分、1 小时和 4 小时共用。不会把盘前、盘后或夜盘混入。

## 当前时段和价格面板

美股标的下方每秒按纽约时间核对一次交易时段，切回页面时重新核对。使用 [Alpaca 交易日历](https://docs.alpaca.markets/us/reference/legacycalendar) 的 2025 至 2028 年交易日期，2026 至 2028 年节假日及半日市另与 [NYSE 日历](https://www.nyse.com/markets/hours-calendars) 核对。日历外显示「时段待核实」。延长时段按下表的行情服务时间判断。这个标识不判断个股临停、是否有成交或最后一笔的时效。更新日历时一并复查日线指标的交易日连续性。

点「最新价格」打开价格面板。美股沿用该行情来源的最新成交。标记价格和指数价格属于合约数据，缺少已确认的标的映射和对应数据源时保持禁用。不能用前收、买卖中间价或股票成交价代替。

## 小时图和分时段行情

在[特斯拉详情](https://disketr.github.io/tidal-macro/#market-stock?symbol=TSLA)选择 1 小时或 4 小时，盘中图默认近 7 天。一个完整常规交易日有 390 分钟，分别最多 7 根和 2 根，最后一根分别为 30 分钟和 2 小时 30 分钟。周图只显示已核实结束的柱。单日有更新或多日数据暂不可用时，点「单日」可以查看独立的分钟聚合。全图首次向右拖打开局部，继续拖过左端或按 Shift + ← 加载之前一周，最多三次。点「回到最新」回到已加载范围的右端。

从周期栏的「图表时段与来源」按钮点击「夜盘」「盘前」「盘后」或「全部时段」读取 `public-sessions-v1`。每个代码一份最新交易日文件，选择近 5 个交易日才另读前四日文件。分时和 1 分仅支持单日。5 分至 4 小时的分时段图按每段起点分桶，遇到缺口或换时段不连线。五日图顶部的汇总只对应最新交易日，选中较早的柱时用该交易日的前收。切回「盘中」或选择日、周、月回到 IEX。SIP 历史图片另有入口。

| 图中时段 | 普通交易日的美东时间 | 成交来源 |
| --- | --- | --- |
| 夜盘 | 前一自然日 20:00 至当天 04:00 | BOATS |
| 盘前 | 04:00 至 09:30 | SIP |
| 盘中（全部时段图内） | 09:30 至 16:00 | SIP |
| 盘后 | 16:00 至 20:00 | SIP |

以美东交易日历为准。周日晚的成交归周一交易日，遇休市按交易日历处理。13:00 提前收盘时，盘后在 17:00 截止。发布器只接收截止线之前已结束的分钟，截止线取生成时间减 16 分钟再向下取整。Mac 和正在查看的页面各约 5 分钟检查一次，缓存和传输还会增加延迟。显示的价格和成交量来自已发布的成交，涨跌以上一交易日 SIP 常规时段收盘为基准。缺前收或聚合柱缺分钟时不推算该柱涨跌。[Alpaca 夜盘](https://docs.alpaca.markets/us/docs/245-trading-for-trading-api)指示买卖价按其自身时间标注，仅作参考，不计入 K 线、涨跌或成交量。

当文件中某时段为 `[]`，该段没有可发布的成交。为 `null` 则数据不可用。若整源撤销，同一标签页会按股票和来源保留撤销时间。即使当日恢复也须等对应四日档更新，旧档中的该来源继续隐藏。无成交的分钟不补价。

## 从独立个股文件升级

首次使用新版发布器时，程序先逐份核对原分支的 29 个个股文件。验证通过后，即使行情未变，也会在同一个新提交中补齐 `directory.json`。以后的提交固定含 30 个文件。每行的报价与对应个股文件一致，图形最多取 40 个已核实的收盘样本，首末点保留。缩略线显示常规时段的首末差异，颜色可与基于前收的涨幅不同。切换页面时共用已核实的报价与撤销记录，图表只读完整分钟文件。

先部署新版发布器，确认公开目录可读后再部署网页。回退网页时保留兼容 30 个文件的发布器。旧发布器只接受 29 个文件。不要直接删除目录文件或覆盖远端历史。详见[工作台需求与验收](market-workbench.md)。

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

上线前核对全部 29 个主档的四组窗口及 87 个分页，抽查起止日期、根数及首尾价格。遇到空窗须查明是实际没有历史、明确撤销，还是采集失败。不要仅依靠 HTTP 状态或提交成功判断数据齐全。

登录且 Mac 唤醒时每 30 分钟检查一次，美东每天 00:30 起执行一次，周一至周五另在 12:30、16:45 后各执行一次。睡眠后只补当前时段。失败时查看历史目录的 publish-errors.log。暂停历史任务用 `launchctl bootout "gui/$(id -u)/$HLAB"`，不影响当日报价和已发布历史。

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

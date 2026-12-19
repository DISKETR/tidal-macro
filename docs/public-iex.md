# Mac 行情服务与 GitHub Pages 个股图

[股市目录](https://disketr.github.io/tidal-macro/#stocks)默认打开 IEX 行情榜，支持名称搜索、分类、关注与排序。在详情内按列表顺序换股，保留周期、图形和均线设置。星标保存在当前浏览器。进入 [NVDA 详情](https://disketr.github.io/tidal-macro/#market-stock?symbol=NVDA)后，价格页默认使用 IEX 互动图。可切回 SIP 图片，图片也支持放大、横拖和恢复到右端。000660.KS 只有资料，不能用美国挂牌的 SKHY 替代。

- 本地 Mac 是行情服务器。它通过已有的回环服务读取报价和历史。账户、自选股、上游密钥与写入接口留在 Mac。线上列表只读取一份精简目录，详情只读取当前标的的公开文件。
- IEX 只覆盖一个交易场所。最新成交可能在盘前或盘后，涨跌幅以同源前收为基准。单日图使用一个交易日的常规时段未复权分钟数据。5 分、15 分、1 小时和 4 小时从常规开盘起算，末段可较短。股数和收盘均线按可核实的连续分钟计算。分时与 1 分 K 线共享数据。
- Mac 登录且唤醒时，LaunchAgent 每 120 秒启动一次。美东周一至周五 04:00 至 20:15 内尝试采集。行情无变化时跳过提交。GitHub Pages 的可见行情榜或个股价格页每分钟尝试读取一次报价或当日数据。传输和缓存会增加延迟。私有版的逐笔推送只在[本机服务](watchlist-mac.md)可用。
- 公开分支 `public-iex-v1` 独立于 `main` 和宏观快照分支 `mac-snapshots`。页面以 `content/stock-iex-start.json` 的带时间快照启动。文件读取失败时保留上次图表并提示，明确撤销时清空对应通道。以标注的成交时间、交易日为准。离线 HTML 默认打开 SIP，切到 IEX 可查看内置记录。
- 切换标的、离开价格页、页面隐藏或切到 SIP 时停止相关请求。公开页面无需连接 Mac 或登录。逐笔交互的本机回放见[滚动图说明](rolling-chart.md)。

## 多日行情

长历史走独立分支 `public-history-v1`，固定 29 个美股代码，各一个 JSON。选择近 7 天或日、周、月 K 时才读取当前股票，切换周期共用文件。可见时每 15 分钟复查。单日图与报价保持原有更新频率。离线文件不向外请求长历史，可从提示打开公开站。具体范围见[工作台周期表](market-workbench.md#周期与回看)。

Mac 从本机服务的 `stocks/{symbol}/bars` 读取四种范围。1W 提供已验证的常规时段 5 分钟数据，1Y、5Y、ALL 分别提供日、周、月原生 K 线。按美东日历排除未结束的日、周和月。月线从 2016 年起请求，真实起点以各股票返回值为准。IEX 数据均未复权，遇到拆股可能出现明显跳变。

发布器对每组独立校验。超时允许保留最近核实的历史，明确拒绝、冲突或撤销会屏蔽对应数据。受影响日期会联动屏蔽所在周和月。空窗撤销时间由 `withdrawnAt` 记录，逐日待核时间由 `affectedAt` 记录。每日记录另核对当日凭据，更新时间更晚的文件仍可能带过旧的行。不要把文件提交时间用作成交时间。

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
install -m 600 scripts/export-stock-feed.py scripts/publish-stock-feed.py scripts/export-stock-history.py scripts/publish-stock-history.py "$HIST/"
install -m 700 "$HOME/Library/Application Support/tidal-macro/public-feed/gh" "$HIST/gh"
python3.12 -I -B scripts/stock-history-launcher.py
plutil -lint "$HP"
python3.12 -I -B "$HIST/publish-stock-history.py" --once
launchctl bootstrap "gui/$(id -u)" "$HP"
launchctl print "gui/$(id -u)/$HLAB"
```

上线前核对全部 29 个文件的四组窗口，抽查起止日期、根数及首尾价格。遇到空窗须查明是实际没有历史、明确撤销，还是采集失败。不要仅依靠 HTTP 状态或提交成功判断数据齐全。

登录且 Mac 唤醒时每 30 分钟检查一次，美东每天 00:30 起执行一次，周一至周五另在 12:30、16:45 后各执行一次。睡眠后只补当前时段。失败时查看历史目录的 publish-errors.log。暂停历史任务用 `launchctl bootout "gui/$(id -u)/$HLAB"`，不影响当日报价和已发布历史。

## 验收

```sh
python3.12 -I -B tests/test_export_stock_feed.py
python3.12 -I -B tests/test_publish_stock_feed.py
node scripts/build-ui.mjs --check
python3.12 -I -B tests/test_export_stock_history.py
python3.12 -I -B tests/test_publish_stock_history.py
python3.12 -I -B tests/test_stock_history_launcher.py
node --test tests/historyFeed.test.mjs tests/longPeriods.test.mjs tests/terminalChart.test.mjs
node tests/longHistory.browser.mjs
node tests/marketBoard.browser.mjs
node tests/publicDesk.browser.mjs
node tests/publicIex.browser.mjs
node tests/stockArchiveGestures.browser.mjs
```

浏览器回归在本地模拟正式域名，覆盖行情追加、历史窗口、撤销、断网、来源切换及窄屏手势。发布后还需用正式链接核对文件时间、行情源、分钟线及回到最新。周末的回放只验证交互和同步逻辑。

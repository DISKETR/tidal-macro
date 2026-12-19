# Mac 行情服务与 GitHub Pages 个股图

[股市目录](https://disketr.github.io/tidal-macro/#stocks)展示延迟 SIP 价格。进入 [NVDA 详情](https://disketr.github.io/tidal-macro/#market-stock?symbol=NVDA)后，价格页默认使用 IEX 互动图。可切回 SIP 图片，图片也支持放大、横拖和恢复到右端。000660.KS 只有资料，不能用美国挂牌的 SKHY 替代。

- 本地 Mac 是行情服务器。它通过已有的回环服务读取报价和历史。账户、自选股、上游密钥与写入接口留在 Mac。线上页面只会读取固定目录 29 只美股中当前标的的公开行情文件。
- IEX 只覆盖一个交易场所。最新成交可能在盘前或盘后，涨跌幅以同源前收为基准。图表使用一个交易日的常规时段未复权分钟数据。15 分、1 小时和 4 小时从常规开盘起算，末段可较短。股数和收盘均线按可核实的连续分钟计算。分时与 1 分 K 线共享数据。
- Mac 登录且唤醒时，LaunchAgent 每 120 秒启动一次。美东周一至周五 04:00 至 20:15 内尝试采集。行情无变化时跳过提交。GitHub Pages 个股价格页每分钟尝试读取一次新文件。传输和缓存会增加延迟。私有版的逐笔推送只在[本机服务](watchlist-mac.md)可用。
- 公开分支 `public-iex-v1` 独立于 `main` 和宏观快照分支 `mac-snapshots`。页面以 `content/stock-iex-start.json` 的带时间快照启动。文件读取失败时保留上次图表并提示，明确撤销时清空对应通道。以标注的成交时间、交易日为准。离线 HTML 默认打开 SIP，切到 IEX 可查看内置记录。
- 切换标的、离开价格页、页面隐藏或切到 SIP 时停止相关请求。公开页面无需连接 Mac 或登录。逐笔交互的本机回放见[滚动图说明](rolling-chart.md)。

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

## 验收

```sh
python3.12 -I -B tests/test_export_stock_feed.py
python3.12 -I -B tests/test_publish_stock_feed.py
node scripts/build-ui.mjs --check
node tests/publicIex.browser.mjs
node tests/stockArchiveGestures.browser.mjs
```

浏览器回归在本地模拟正式域名，覆盖行情追加、历史窗口、撤销、断网、来源切换及窄屏手势。发布后还需用正式链接核对文件时间、行情源、分钟线及回到最新。周末的回放只验证交互和同步逻辑。

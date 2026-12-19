# 私有个股滚动图

## 在这台 Mac 上预览

双击项目根目录的「启动个股模拟回放.command」。脚本使用临时回环端口，自动打开 NVDA 详情。黄色条标明模拟回放。每约 5 秒走完一个模拟分钟，可切到蜡烛图查看末根变化。关闭预览时，在启动窗口按 Control+C。约 17 分钟后模拟数据走到尾端，需要重新启动回放。

预览使用确定性合成数据。临时 SQLite、前端、FastAPI 和浏览器 WebSocket 按本机私有版真实路径工作。行情上游由本地测试提供，页面仅允许本机数据连接，不会读已有账户、覆盖已安装版本或发布。模拟股票只有 NVDA、AAPL、TSLA，演示聚焦盘中分钟线，未提供公司资料与长期历史。

新工作副本可使用 Node 22.22.2 和 Python 3.12。从项目根目录执行以下命令。仅预览时可使用系统默认浏览器。

```sh
npm ci
python3.12 -m venv .runtime/venv
.runtime/venv/bin/python3 -m pip install -r backend/requirements.txt
npm run build:ui
PYTHONPATH=. .runtime/venv/bin/python3 -B tests/rolling_preview.py --open
```

## 读图

- 私有版从「自选股 → 个股详情」进入。分时页面切换蜡烛图即为 1 分钟 K 线。单交易日的 15 分、1 小时和 4 小时周期从美东常规开盘起聚合。范围切至多日时使用历史查询结果。
- 第一笔有效推送先显示临时点，后续成交形成临时开高低收。暂记只覆盖浏览器实际收到的成交。股数等待分钟线核对，缺失和零股分开显示。已核均线和区间涨跌依据可核实的历史读取，末端可能比最新成交晚。
- 滚轮、双指或加减按钮可缩放。至少保留 5 个观测点。横拖回看历史时保持当前时间范围，点击「回到最新」继续跟随。悬停或长按可查看时间与价格，键盘方向键选点，Escape 取消。
- 连接状态、报价补查、历史补查独立显示。出现撤权时停用当前会话，恢复访问后点击「重新同步」。缓存丢失逐分钟校验依据时，前台请求可按交易日历重新读取完整窗口，失败时保留未核限制。

## 开发验收

首次运行浏览器测试前执行 `npx playwright install chromium --only-shell`。如本机已安装其他版本的 Playwright Chromium，可将 `CHROMIUM_PATH` 设为对应无头浏览器绝对路径。

```sh
export PATH="$PWD/.runtime/venv/bin:$PATH"
node scripts/build-ui.mjs --check
python3 -B -m unittest discover -s backend/tests
node --experimental-strip-types --test tests/watch*.test.mjs
node tests/rollingPreview.browser.mjs
node tests/watchMultiSymbol.browser.mjs
node --experimental-strip-types tests/watchLiveSession.browser.mjs
node --experimental-strip-types tests/watchChartPan.browser.mjs
node --experimental-strip-types tests/stockDirectory.browser.mjs
```

设置 `ROLLING_PROOF` 为输出目录可保存回放截图。多标的测试默认在 1440 像素下运行 12 轮，结果写入 `.runtime/` 下的新目录。窄屏示例可运行 `node tests/watchMultiSymbol.browser.mjs .runtime/mobile-$(date +%s) 12 390`。测试用合成值核对开高低收和股数，交替注入迟到响应、重复分钟、断线、前后台切换与重新进入。

## 验收边界

| 场景 | 必须核对的现象 |
| --- | --- |
| 盘中合成回放 | 临时点形成 K 线，跨分钟后价格与股数对齐，同一分钟只计一次 |
| 回看与恢复 | 历史视窗原位不动，回到最新后继续跟随。断网恢复后重新核对历史和报价 |
| 公开页面 | 离线检查公开路由，不访问私有接口或 WebSocket |
| 真实盘中与手机 | 独立记录真实成交、跨分钟核对和 iPhone Safari 真机手势。自动回放与触控模拟只验证合成场景 |

开市实测须使用经确认的私有服务与授权行情。核对同一交易日的标的、IEX 来源和交易场所，记录成交源端、后端接收、浏览器绘制三个时刻，观察至少一次新分钟及其权威分钟线到达。不要把回放时间写成实盘延迟。真实行情仅覆盖所订阅的市场。部署与凭证管理另见[私有服务说明](watchlist-mac.md)。

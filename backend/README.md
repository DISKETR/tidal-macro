# 自选股私有 API（v1）

此目录是独立的 Python 3.11+ 后端，不写宏观快照、不接订单。代码本身不启动任何服务；公共 Pages 不应请求私有 API。只绑定 `127.0.0.1`，单 Uvicorn worker，不使用 `--reload`、代理头或访问日志。生产部署说明由独立的 Mac 打包部分提供。

```sh
python3 -m pip install -r backend/requirements.txt
python3 -m unittest discover -s backend/tests -v   # 不读密钥，不调用上游
python3 -m uvicorn backend.main:create_app --factory --host 127.0.0.1 --port 8765 --no-proxy-headers --no-access-log --ws-max-size 16384
```

**私有访问**：本机模式接受精确 `http://127.0.0.1:端口` 和回环连接。远程模式只支持 Tailscale Serve 提供的单一私有 `https://…ts.net` origin，必须设置 `WATCHLIST_TAILSCALE_USER`、按本人身份限制 tailnet ACL。HTTP 变更和 WS 必须匹配 Origin。所有请求核验 Host 和真实 socket 端点；远程身份只信任本机 Serve 的 `Tailscale-User-Login`。本机用户、进程及配置是信任边界，不能向不受信的本机用户开放；绝不能配置公网反代、Funnel 或通配 CORS。不要直接以生产凭证在第三方工作区运行。无账号信息时不发明价格，返回明确缺失/失败。

| 设置 | 说明 |
|---|---|
| WATCHLIST_DB_PATH | 必填；仓库外 SQLite 绝对路径；父目录须 0700，数据文件 0600 |
| WATCHLIST_PUBLIC_DIR | 可选；发行版本的 public 绝对路径。仅允许 index.html 和固定宏观 JSON 名称，不挂仓库根 |
| WATCHLIST_ORIGIN | 本机默认 http://127.0.0.1:8765；远程开私有域名后须替换 |
| WATCHLIST_TAILSCALE_USER | 私有域名模式要求本人登录名。不得用共享/公共反代 |
| WATCHLIST_NETWORK | 默认为 direct，适合无代理的个人 Mac；只有管理员已确认系统代理可信时显式设 system，经系统代理访问相同固定官方 HTTPS/WSS 主机，始终验证 TLS 且不跟随重定向。不要输入代理 URL。|
| ALPACA_API_KEY / ALPACA_SECRET_KEY | 市场数据和 Paper 资产目录/日历。仅 IEX 行情，不读买卖、资金或订单 |
| FINNHUB_API_KEY | 可选的公司资料/新闻。不会用另一数据源拼接 IEX 历史 |
| WATCHLIST_STREAM_LIMIT | 1–30，默认 30，多个标签共用一条连接 |

**接口**：`GET /api/v1/health`、`GET/PUT /api/v1/watchlist`（`{version,symbols}`，过期版本 409，请保留未保存改动）、`GET /api/v1/search?q=…`、`GET /api/v1/quotes?symbols=…`、`GET /api/v1/stocks/{symbol}/{bars,profile,news}`。bars 使用 `?range=1D|1W|1M|3M|6M|YTD|1Y|5Y|ALL`。百分比是百分数；来源固定 Alpaca IEX，复权方式 raw，缺失不填零。ALL 自 2016 年请求供应商实际可得区间；不是上市以来完整的承诺。1D/1W 用供应商交易日历截取常规时段；不可验证的时段标 unknown。一个标的的快照失败不会清空其他标的和缓存。

收到撤单或纠正后，重取时间更新不等于 K 线已校正。能确定原成交分钟和价格时，若对应分钟、当日或包含该交易日的周/月聚合的开、高、低、收仍出现该价格，只暂时隐藏对应 K 线。其他有效成交恰好同价时也可能继续隐藏。原成交分钟或价格无法核实时，受影响交易日和与它重叠的桶保持未核实；不影响其他标的和不重叠的日期。该保守价格检查不证明供应商重算了每笔成交量。

`WS /ws/v1/quotes` 的请求是 `{type:"subscribe"|"unsubscribe",requestId,symbols}`；snapshot、ack（含 active、pending、snapshotOnly）、trade、bar、status、heartbeat、reset 带每连接的 epoch/seq。active 只有上游已确认的代码；reset 或连接中断须重新请求快照、重新订阅。确认订阅不代表已收到成交。当前不永久保存逐笔成交，也不承诺延迟上限。无需将真实自选或数据提交到 GitHub。

**可选授权联调**：先在云端独立审查同一 commit 的后端及 `backend/tests/smoke_local.py`，由负责凭证的操作者私下启动该版本，然后从仓库根运行 `python3 -m backend.tests.smoke_local --loopback-port 8765 --mode rest-only`。只有明确允许真实订阅时再用 `market-hours`。输出只有 HTTP 状态、条数和固定结果类别。脚本本身无凭证、没有交易操作、不可指定外部 URL；仅检查本机已启动的后端。空新闻可通过；无成交不能证明实时链路通过。云测不能代替 Mac、Safari、蜂窝网络、Tailscale、重启/休眠的实机验收。

协议参考：[Alpaca 连接/订阅](https://docs.alpaca.markets/us/docs/streaming-market-data)、[历史行情](https://docs.alpaca.markets/us/reference/stockbars)、[交易日历](https://docs.alpaca.markets/us/reference/getcalendar-1)、[Finnhub](https://finnhub.io/docs/api/company-profile2)。数据权限和公开展示权须另行确认。

连接状态 stream、事件所属 session、当前市场时段 marketNow、成交事件年龄 eventAgeSeconds 以及本地缓存 isCached 分列；120 秒仅是成交新鲜度观察窗，不代表流已断开，尤其不能以休市时的旧成交推断故障。

### 私有历史缓存与时段

SQLite v2 以标的、来源、feed、周期、复权、时段及 UTC 区间隔离历史。分页完整结束才记录覆盖并事务提交；失败复用原有记录/API 标记为 cached_on_error，原请求无可用缓存则返回错误。coverageStatus、fetchedThrough、asOf、isPartial 与 sparse 分别表示来源、最近成功请求范围、抓取时间、缓存区间缺口与缺交易的稀疏点；缺失点不插值，成功分页也不代表每分钟必有成交。重新打开服务会补请求最新遗漏区间；默认后台分批检查当前与最近三个已收盘交易日，收盘后至少 20 分钟才作整段校正，重复唤醒不累计成交量。不会补采最近三日以外的分钟历史，长期/早期历史按所选周期调用上游。

休市时单独输出 regularClose 及 regularCloseBasis（IEX 最后一根常规分钟线或最后已知常规成交），regularClosePriceTime 是实际观测的分钟起点或成交时点，regularCloseAsOf 是核对的常规闭市时间，两者不同。保留 latest trade 字段供盘前盘后展示，IEX 数据不等于官方收盘集合竞价价格，不混用其他来源，不把上一次市场的普通价格误称当前一笔。价格使用 raw 历史口径；没有对拆合股或分红进行总收益调整。
时间准入：REST 和 WebSocket 均拒收超过服务 UTC 时钟的观测，避免其压住后续真实成交。领先不超过 2 秒只诊断为轻微时钟偏差（不提前展示或落库）；大于 2 秒或时钟无法解析均记无效。已有同类错误时间的报价不参与排序，可由下一条有效观测替换。

收盘校正返回空行时不永久封存为空，回显 empty_correction_retained，并在有界冷却后允许重新查询。对于常规参考时间，未校正旧分钟和可核对的较新常规成交按实际时间分开显示；只对覆盖该笔成交的已校正分钟使用分钟收盘值。

### 常规、盘前与盘后（可选字段）

`/api/v1/quotes` 另带 `sessionDate`、`sessionDateBasis`、`sessionQuotes.{regular,pre,post}` 和各项 `sessionQuoteStatus`。保留每股顶层最新成交与通用涨跌字段的既有行为；各时段是不同时间观察，不会拿同一笔填三栏。新增 SQLite v3 表只留各股各日各时段最后一笔；只从同一固定 Alpaca IEX 数据源已有快照或单上游实时通道取数，不增加供应商请求、订阅或密钥权限。成交需有 IEX 市场代码 V、明确 UTC 时间，匹配新鲜交易日历和纽约时间。NYSE/Nasdaq 是上市交易所，不是这里核对的成交渠道。不支持 OTC 或提供全美综合行情；盘前后无可核对成交不证明供应商无权限或没有市场成交。

常规交易由供应商日历核对，正常时段额外依据 [IEX equities 时刻](https://www.iex.io/resources/trading/trading-hours-holidays)（正常 08:00 开盘前、17:00 盘后结束）及 [IEX 市场标识](https://www.utpplan.com/DOC/UtpBinaryOutputSpec_3.0.pdf#page=43)。遇提前收盘或特殊开市安排，未核对到该日的延长时段时不推断；节假日显示最近交易日，同时带原日期。所有计算保持原数据源。常规和盘前比较前一个经日历核实的交易日，盘后比较同日常规。可比较值只用已经成功校正、距离正常闭市不超过五分钟的同源最后常规分钟价，明确不是官方集合竞价。仅有未经校正的末笔可以列出为参考，但 `change`、`changePercent` 为空并指明原因，也不会将分组缺失填为 0。跨拆并股或分红不能将未复权变化称为总收益。

分时值仅供私人同源界面，当前运行保留已有行情接口、权限与连接状态；离线冷启动若未复核当日交易日历，则留空各时段并标原因，不宣称实时或重新标记旧交易日期。验证新库前须备份现有 SQLite，v3 只增加表，不需要触碰 Mac 上既有宏观采集。
#### 成交撤销与更正

及早处理 [Alpaca 快照的成交状态](https://docs.alpaca.markets/us/reference/stocksnapshotsingle) 和[自动附送的 WebSocket 更正、撤销/错误通道](https://docs.alpaca.markets/us/docs/real-time-stock-pricing-data#trade-corrections)。快照原始成交及明确 corrected 可读，canceled、incorrect 和不认识的状态不能作为有效价格。实时修订以标的、交易所、纽约交易日及原成交 ID 做精确关联；修订通知不是新成交，绝不以通知时间或价格替换行情。跨天同 ID 不自动关联；无法验证的相同 ID 替换保持隔离。已证实的旧成交撤销不会移除更新的其他成交。找不到可靠替代时立即撤下最新价格，在现有同源请求预算内合并重查。不同成交 ID 的授权数据可以确认替代，不按撤销的旧成交价填补。被拒身份和撤下版本存私有 SQLite；进程重启不回灌，旧响应不能盖过新版本。

给网页的字段是 `invalidateQuote`、`quoteRevision` 和恢复有效价格的 `quoteIntegrity:"verified"`，不输出内部原成交标识。变更版本在撤下与恢复时各递增。发生撤销的已聚合历史 bar 由供应商独立校正，不根据一条成交通知反推或重算整根 K 线；分时持久视图需独立消费撤销身份才可启用。

历史收盘保护：收到可归属的撤销或更正时记录独立历史复核门。同日既有分钟和收盘参考在新的供应商查询完成前不能回灌；如果该次查询仍报告同一受撤销价（不能证实已排除）则继续缺失。有记录的更可信新分钟由供应商完整校正后才能恢复已闭市参考。无原时间的通知不以通知时间猜成交分钟；其他交易日与其他来源不受波及。

Alpaca 成交 ID 按 uint64 精确保存在服务端；SQLite 高半区以可逆有符号编码存放（不迁移既有低半区），从不以 JavaScript 浮点数、浏览器持久化值或 UI 字段匹配撤销。
历史复核控制用 `regularCloseUnavailableReason` 与 `regularCloseIntegrityAt`（UTC）。恢复出具明确 null 原因、较新的复核时间及新确认的常规参考；缺历史参考的推送不能自动复原旧浏览器缓存。

处于盘中的历史复核另外推送 `history-invalidate`：限定原股票、纽约受影响交易日、固定 IEX 来源以及持久化的 UTC 复核锚点 `historyIntegrityAt`，不携带任何价格或前日收盘指令。图表只对重叠交易日主动重查；即使乱序收到旧查询，也不能在 `asOf` 晚于本锚点且 `historyIntegrityPending=false` 前恢复这一已受影响区间。

若通知未提供可核实的原执行分钟与成交价，整个受影响交易日（以及覆盖它的汇总桶）暂停显示并返回 `history_original_minute_unverified`，不因请求成功、尾栏变化或同范围价格恰好更新而自动解除。其他交易日可继续读取；`historyPendingTradingDates` 单独列出现仍待定的日期。不会针对这种无法由行情棒证明的情况在 1D 循环重试。仅在官方原成交的同日、同场所、同 ID 执行证据成立后，再重取完整受影响窗口；若相关分钟仍含被撤销价格，继续隐藏而非猜测。最近有限的认证成交身份只留内存用于关联，不额外采集或提交逐笔数据。

### Private 52-week reference

`GET /api/v1/stocks/{symbol}/52-week` uses the same private origin and existing
Finnhub token/budget as company profile and news. Only the exact requested symbol's
verified positive high/low and both occurrence dates survive the fixed
[Basic Financials GET](https://finnhub.io/docs/api#company-basic-financials).
The provider does not supply a whole-window as-of date or verified denomination
for these prices; `queriedAt` records this service's observation, not the provider's
as-of. These values are never IEX chart points or an Alpaca quote comparator.
The cleaned object is memory-only, fresh for 15 minutes. Temporary source failure
or throttling can retain a clearly labeled previous result for at most six hours
from successful query. Only upstream timeouts, rate limits and 5xx qualify.
A Finnhub 401 revokes that token's cached results and invalidates older in-flight
responses. A 403 invalidates the whole requested endpoint's cache and older
responses without affecting separately scoped endpoints. Redirects, missing
endpoints, malformed or incomplete payloads and a different symbol do not fall back. No raw fundamentals set, EPS,
market cap, or credential is returned.

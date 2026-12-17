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

`WS /ws/v1/quotes` 的请求是 `{type:"subscribe"|"unsubscribe",requestId,symbols}`；snapshot、ack（含 active、pending、snapshotOnly）、trade、bar、status、heartbeat、reset 带每连接的 epoch/seq。active 只有上游已确认的代码；reset 或连接中断须重新请求快照、重新订阅。确认订阅不代表已收到成交。当前不永久保存逐笔成交，也不承诺延迟上限。无需将真实自选或数据提交到 GitHub。

**可选授权联调**：先在云端独立审查同一 commit 的后端及 `backend/tests/smoke_local.py`，由负责凭证的操作者私下启动该版本，然后从仓库根运行 `python3 -m backend.tests.smoke_local --loopback-port 8765 --mode rest-only`。只有明确允许真实订阅时再用 `market-hours`。输出只有 HTTP 状态、条数和固定结果类别。脚本本身无凭证、没有交易操作、不可指定外部 URL；仅检查本机已启动的后端。空新闻可通过；无成交不能证明实时链路通过。云测不能代替 Mac、Safari、蜂窝网络、Tailscale、重启/休眠的实机验收。

协议参考：[Alpaca 连接/订阅](https://docs.alpaca.markets/us/docs/streaming-market-data)、[历史行情](https://docs.alpaca.markets/us/reference/stockbars)、[交易日历](https://docs.alpaca.markets/us/reference/getcalendar-1)、[Finnhub](https://finnhub.io/docs/api/company-profile2)。数据权限和公开展示权须另行确认。

连接状态 stream、事件所属 session、当前市场时段 marketNow、成交事件年龄 eventAgeSeconds 以及本地缓存 isCached 分列；120 秒仅是成交新鲜度观察窗，不代表流已断开，尤其不能以休市时的旧成交推断故障。

### 私有历史缓存与时段

SQLite v2 以标的、来源、feed、周期、复权、时段及 UTC 区间隔离历史。分页完整结束才记录覆盖并事务提交；失败复用原有记录/API 标记为 cached_on_error，原请求无可用缓存则返回错误。coverageStatus、fetchedThrough、asOf、isPartial 与 sparse 分别表示来源、最近成功请求范围、抓取时间、缓存区间缺口与缺交易的稀疏点；缺失点不插值，成功分页也不代表每分钟必有成交。重新打开服务会补请求最新遗漏区间；默认后台分批检查当前与最近三个已收盘交易日，收盘后至少 20 分钟才作整段校正，重复唤醒不累计成交量。不会补采最近三日以外的分钟历史，长期/早期历史按所选周期调用上游。

休市时单独输出 regularClose 及 regularCloseBasis（IEX 最后一根常规分钟线或最后已知常规成交），regularClosePriceTime 是实际观测的分钟起点或成交时点，regularCloseAsOf 是核对的常规闭市时间，两者不同。保留 latest trade 字段供盘前盘后展示，IEX 数据不等于官方收盘集合竞价价格，不混用其他来源，不把上一次市场的普通价格误称当前一笔。价格使用 raw 历史口径；没有对拆合股或分红进行总收益调整。
时间准入：REST 和 WebSocket 均拒收超过服务 UTC 时钟的观测，避免其压住后续真实成交。领先不超过 2 秒只诊断为轻微时钟偏差（不提前展示或落库）；大于 2 秒或时钟无法解析均记无效。已有同类错误时间的报价不参与排序，可由下一条有效观测替换。

收盘校正返回空行时不永久封存为空，回显 empty_correction_retained，并在有界冷却后允许重新查询。对于常规参考时间，未校正旧分钟和可核对的较新常规成交按实际时间分开显示；只对覆盖该笔成交的已校正分钟使用分钟收盘值。

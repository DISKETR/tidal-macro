# 私有自选股：在自己的 Mac 一键安装

公共潮汐网页照常使用。这套服务只在本人 Mac 的回环端口（127.0.0.1:8765）提供自选股网页与行情，不接管原有采集、Git 定时推送或现有 LaunchAgent。股价不写回 GitHub。**没有独立验收通过、包含后端和前端的 main 完整 SHA 时，请不要安装**。脚本不会把 PR、标签、分支名或“最新”自动当作审过的版本。

## 1. 首次运行

需要以普通用户登录的 macOS、可在终端运行的 Python 3.11+ 和 Apple Git（/usr/bin/git）。安装需要联网从官方仓库获取代码并从 PyPI 获取所选版本的二进制 wheel；不执行其他工作树中的构建命令，不需要 npm、GitHub 写权限或 sudo。首次使用前，先检查原有采集仍运行、8765 未被占用、磁盘能容纳新旧程序及数据库副本。不会杀掉占用端口的进程。

从项目经理给出的**已审核、完成合并**的 40 位 SHA 开始。在单独的干净检出目录运行，不要清理/切换已有 Mac 采集项目。下例中新目录必须原先不存在；已有则另取名。

```sh
SHA='把这里替换为已审核的完整提交 SHA'
git clone --branch main --single-branch https://github.com/DISKETR/tidal-macro.git tidal-watchlist-installer
cd tidal-watchlist-installer
git switch --detach "$SHA"
git rev-parse HEAD                 # 核对与收到的 SHA 完全一致
bash scripts/watchlist/setup.sh "$SHA"
```

最后一条是安装入口：验证所选 SHA 属于官方 main → 准备独立 Python 环境、已构建前端 → 无密钥启动临时服务，逐字核对私有页面等于受审页面加唯一私有标记，实际检查数据库、自选 API 和同源 WebSocket 首帧（不订阅任何标的） → 首次在交互终端隐藏录入行情密钥 → 注册并启动用户级 LaunchAgent。默认本地模式另行检查 HTTP 健康；私有域名模式只确认注册，需在授权设备检查真实 HTTPS 服务。可选 Finnhub 项可直接回车。**不把密钥写在命令、聊天、PR、网页代码或 launchd plist 中**。初始化时只创建本人可读写（0600）的文件；已有非空配置不会被改写。终端无安全输入能力或你希望手工配置时，用下述分步方式。依赖缺失、网络失败或预检不通过不会改动当前激活版本。

希望先安装、不自启：
```sh
bash scripts/watchlist/install.sh "$SHA"
nano "$HOME/Library/Application Support/tidal-macro/watchlist/config/backend.env"
bash scripts/watchlist/doctor.sh
bash scripts/watchlist/start.sh     # 前台，终端 Ctrl+C 停止
# 确定前台已停，再注册自动启动：
bash scripts/watchlist/install-launchd.sh
bash scripts/watchlist/status.sh
```

配置仅接受 `ALPACA_API_KEY`、`ALPACA_SECRET_KEY`、`FINNHUB_API_KEY`、`WATCHLIST_ORIGIN`、`WATCHLIST_TAILSCALE_USER`。每行 `KEY=value`，不要写 export、引号、转义或 shell 命令。运行路径和回环端口由打包器固定；配置不是脚本。启动不导入 shell 的其余环境变量。私有配置文件和备份不得交给网页同步工具。

## 2. Mac 和 iPhone 分别打开哪里

- Mac 本地默认：`http://127.0.0.1:8765/tidal-macro/#watchlist`。状态：`http://127.0.0.1:8765/api/v1/health`。可以先添加一个标的，检查列表显示来源、时间和连接状态，再打开行情详情。若数据权限不足，应明确显示限制，而不是把测试值当作成交价。
- **iPhone 不能访问自己的 127.0.0.1 来找到 Mac。** 确认手机和 Mac 同属本人私有 tailnet、访问策略只允许本人设备、已启用私有 HTTPS。由本人先查看 `tailscale serve status`：已有 Serve 监听/路由时不要覆盖现有服务，先规划独立地址。仅在确认无冲突且确实想新增私有代理时，按 [Tailscale Serve 官方文档](https://tailscale.com/docs/features/tailscale-serve) 配置转发到 `http://127.0.0.1:8765`（独立入口通常为 `tailscale serve --bg http://127.0.0.1:8765`）。**不要使用 Funnel、共享公网反代、端口转发或监听 0.0.0.0。** 脚本不运行 Tailscale，也不更改任何网络、ACL 或路由。
- 在私有配置中将 `WATCHLIST_ORIGIN` 改成本人确切的 `https://<主机>.<tailnet>.ts.net`（不带尾斜线、路径、端口），设置 `WATCHLIST_TAILSCALE_USER` 为本人的实际 Tailscale 登录名。修改后先执行 stop.sh，再执行 install-launchd.sh。此模式要求本人身份，由 Tailscale Serve 注入并清除远端伪造的身份标头。不得把其他来源的流量原样代理到本服务。启用该模式后，本地不带身份的访问被拒绝是预期行为。
- 在手机 Safari 打开 `https://<同一私有域名>/tidal-macro/#watchlist`；退出 Wi-Fi、恢复前台、切换详情/返回、同时打开电脑页，核对列表、行情时间及重连。Mac 休眠或离线时私有网址可能打不开；公开宏观页仍可用。用户级 LaunchAgent 要求 Mac 解锁并登录，不能代替系统唤醒。

## 3. 数据位置与宏观快照

| 位置（均在 Git 树外） | 内容 |
|---|---|
| ~/Library/Application Support/tidal-macro/watchlist/config/backend.env | 0600 私密配置；更新或卸载不覆盖 |
| …/generations/、…/current、…/previous | 每次部署独立代码/虚拟环境/已构建 public/ 的版本与原子切换指针 |
| …/data/、…/backups/ | 每代独立私有 SQLite；首次切换前创建并验证真实 SQLite；更新前用 SQLite 在线备份 API 保留一致副本（不只复制主文件） |
| ~/Library/LaunchAgents/com.tidalmacro.watchlist.plist | 仅本模块的后台任务；不写密钥、关闭请求日志 |

默认带有该 SHA 已提交的 `public/store`。它可能比 online Pages 或 Mac 正在采集的快照旧，**不能把它当成实时宏观采集**。status.sh 显示实际市场时间。安装并不建立自动宏观镜像，不将仓库根目录、私有股票数据或 backend.env 当成静态目录。

如需导入另一份公开宏观快照，先从受信任的**同一次完整发布**取得独立目录；恰好包含 calendar.json、market.json、news.json、report.json、version.json。不要从不同时间拼凑，也不要使用私人股票库。version.json 需有对应的合法 source snapshot SHA、marketAt、newsAt。用数据提供侧/已验证交付记录算出并通过另一可信方式核对 digest；仅对收到的目录自身算 digest 并不证明来源可信。下面的第一条供供给侧计算；第二条中的哈希必须来自已核对的交付。

```sh
bash scripts/watchlist/snapshot-digest.sh "/path/to/complete-public-store"
bash scripts/watchlist/update.sh "$SHA" --public-store "/path/to/complete-public-store" --store-sha256 '<已验证的64位哈希>'
```

算法固定为按 calendar/market/news/report/version 顺序，对每个文件的 UTF-8 basename、NUL 和文件原始字节的二进制 SHA-256 连续计算 SHA-256。脚本先做整套暂存、格式/时间/哈希核验，再切换。拒绝把市场、新闻或日历时间回退的快照部署成新版本。没有可信快照时可继续使用旧版本；不会修改原有云发布或 Mac 抓取。

## 4. 更新、回滚和卸载

```sh
bash scripts/watchlist/stop.sh           # 前台运行则去该终端 Ctrl+C；不会擅自杀进程
bash scripts/watchlist/update.sh "$NEXT_REVIEWED_SHA"
bash scripts/watchlist/doctor.sh
bash scripts/watchlist/install-launchd.sh # 此处才重新启动
bash scripts/watchlist/status.sh
```

代码切换与数据写入互斥。更新准备完成前旧指针不变。每次只拉官方 main 上的指定 SHA；不会重置现有 Git 仓库，不追着任意新版本自动升级。若快照比当前已部署版本旧，改为提供验证过的完整新快照。停机直到本人检查并重启是有意设计，供应商临时故障不会不断触发重部署。更新时用无密钥空库辨认目标程序真正支持的数据库版本，并用一致性备份的副本进行升级预检。已有库含目标不识别的迁移版本，或升级后的结构与目标不符，`update.sh` 同样拒绝并保留当前、上一代和备份；不要试图用 `update.sh` 指向更老的受审代码绕过降版保护。

**回滚**：先 stop.sh，然后运行 rollback.sh、doctor.sh、install-launchd.sh。脚本直接复用已安装的上一版受审代码及原虚拟环境，完全离线，不重新下载依赖；把**当前最新个人数据库**复制到新一代，不用旧数据库覆盖你刚添加的股票；公开行情快照同样保持当前这一代。空库的旧 schema 与当前数据库版本/结构不一致时，拒绝自动回滚，保留所有副本，需先做离线迁移兼容性核验。保留的上一代在本机缺失或损坏时也停止，不假装回滚成功。若已安装代的数据库意外缺失、为空或损坏，更新、回滚和启动均不得把它当成首次安装：指针保留。先停止服务，保留当前 data/、backups/、所有 WAL/SHM 和配置，在独立临时目录复制候选一致性备份，离线检查 SQLite integrity_check 和自选内容/版本；确定正确的备份后由本人手工恢复到当前代，不能直接覆盖有新写入的数据库。不确定时保持停止并求助。失败的未激活目录会留下供排查；没有自动删除或重用未知目录。

**卸载**：运行 uninstall.sh 只注销并移除本模块且内容匹配的 LaunchAgent，保留私有配置、数据库、备份和所有版本。不会注销或删除其他任务，也不会改 Serve 路由。不要直接删除 SQLite 主文件或历史版本。备份包含个人自选，仅保存于本人受控位置。

## 5. 自检与剩余真机验收

`doctor.sh` 检查配置权限、必填项、快照和数据库完整性，不会打印凭证、请求上游或验证账户套餐。后台日志默认不记录；先用 doctor/status 获得无敏感信息的诊断。端口占用、服务锁、未知同名 plist、已更改配置、低空间或预检失败时，不要强删或强杀；先核对版本、现有任务、目录权限和数据备份。

云端可复现：`python3 -B -m unittest discover -v -s tests/watchlist_ops`。含 WAL 正在写入时的备份、保留升级后的新增自选、不同 schema 的回滚拒绝、旧版更新入口的降版拒绝及已迁移库结构失配拒绝、错误快照/权限、无密钥回环预检、旧网页或残缺私有服务拒绝激活及 Linux 防误装。带 FastAPI/Uvicorn/websockets 时会额外实际启动本地合成服务，否则该项标为跳过。Linux 上测试 plist 序列化和管理逻辑，不等于验证 launchctl、macOS 二进制 wheel 或 Apple Silicon。

交付时另记：精确代码 SHA、实际运行的后端/前端组合、云测权限和结果、在本人 Mac 上的安装和自启、真实 iPhone Safari、蜂窝/休眠恢复及长时间更新。未做的项标“未执行”，不得把合成预检、接口认证或 HTTP 成功等同于实盘推送与真机验收。

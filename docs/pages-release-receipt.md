# 日报：独立公开发布见证（V01/V02 的证据子项）

这个观察任务不发布或恢复日报，不决定“最新”，不向历史目录追加正文。采集、Mac、原 Refresh and publish Macro 工作流及其触发、权限、队列和 Pages 动作均不变。观察任务仅在原工作流的 main 完成事件后启动，不占用原 macro-pages 并发组。它仍使用 GitHub 的公共运行容量，不能保证绝对调度时延。

## 两级证据

1. **原部署动作及制品已核对**：检查本仓、固定原 workflow ID 453623303、原工作流字节指纹、源 run 和准确的 deploy attempt。以当次实际解析的官方 action 提交、原 job 的确切 action 步骤边界、该动作成功与所选制品 ID 为依据。用实际构建 attempt 中的上传日志校验 ID、ZIP 摘要和大小，再与官方精确制品元数据和取得的 ZIP 原始字节交叉。归档只读取数据，不解压成员路径、不执行；标记聚合摘要按原行情、新闻、日历、日报四份文件逐字核检。附带的逐件摘要也逐件检查。第一级不声称线上可读；仅在独立任务的摘要诊断，不发正回执。
2. **这份原文在固定地址可读**：固定同源的 version.json、report.json、再读 version.json 均与上述确切制品逐字一致才上传小型结构化摘要。不含日报正文、日志、令牌或下载链接。不写仓库、Pages、原缓存或任何采集文件。如果原部署成功但读到旧边缘、混批或请求超时，止于第一级。

日报历史条目的 `created` 可用严格公历 `YYYY-MM-DDTHH:MM:SS`，可接 1–6 位小数，最后必须是 `Z` 或 `±HH:MM`（偏移小时 00–23，分钟 00–59）。先换算成 UTC，再按北京时间核对条目的归属日，并比较到微秒：不得晚于制品的 `built`。非法日期、超出可表示公历范围、超精度或缺失时区均不采信。只换算用于校验，不重写日报、标记或摘要；`built` 仍必须以 `Z` 结尾，GitHub 时间、日志、部署及采样时钟维持原规则。

工作流定义名与 GitHub 单次运行展示名不是同一个字段。原工作流定义须仍为固定 ID、路径及名称；运行展示可能为 schedule、workflow_dispatch 或 mac- 加输入快照 SHA，不用于单独识别运行。接受的展示名必须与确切触发事件一致，不允许 webhook、尝试或任务证据互相矛盾。Mac 快照 SHA 还须与被原部署动作选中的制品 version.json 中的 snapshot 字段逐字匹配；普通调度或无快照手动发布须为空。

缺证、跳过原部署、仅构建、继承的旧部署、过期制品、原步骤或 action 更换及版本错配均不算阳性。失败/超时不等于从未上线。原部署真成功但其他步骤失败时，仅按其实际证据判断。最多检查八次明确尝试；仅当实际部署步骤成功并能绑定实际构建 attempt 才可观察。重复回执不覆盖，重跑不补写历史。制品、正回执可能过期或受配额约束；上传失败只影响当次回执，不影响原发布。

观察任务只申请 actions:read。原工作流文件来自固定公共路径的无认证 GET，只比较 SHA-256，不 checkout、不执行。对 API 返回的预签名地址，仅发单次无 bearer 的 HTTPS GET，限已知 Actions 存储域。日志只在解析内存中使用，不上传原始日志或授权元数据。原动作或证明合同有变，要重新审核官方版本及验证证据；未核时保守停下，不发正回执。

## 离线消费合同（未接入现有生产链）

K2 为下列十行 ASCII 连结后的 SHA-256（64 位小写十六进制）：每行后加一个 LF，包括末行。不加空格、行号或 BOM。顺序固定：

1. 域隔离字面值 `tidal-pages-edge-locator-v2`。
2. 源仓库数字 ID 1496372932。
3. 源工作流数字 ID 453623303。
4. 固定原点地址 https://disketr.github.io/tidal-macro/。
5. 源 run ID（十进制无前导零）。
6. **实际**构建 attempt（十进制无前导零）。
7. 源提交 SHA（40 位小写十六进制）。
8. 原四文件聚合 SHA-256（64 位小写十六进制）。
9. 实际取得原日报文件的原字节 SHA-256（64 位小写十六进制）。
10. 确切制品中 `store/version.json` 的原字节 SHA-256（64 位小写十六进制），即 `payload.versionSha256`。在第 9 行所指的日报采样前后，公开标记都须与该文件逐字相同。

阳性制品名为 `tidal-pages-edge-v2-` 加 K2。K2 只定义定位名，正回执仍是一份不超过 2048 字节的 `receipt.json`，沿用 `tidal-pages-edge-witness-v1` 结构和原字段。观察到一致仅代表该次采样，成功上传后才有可查制品。

不能回退到旧的九行 v1 名称：同一构建身份、四文件摘要和日报摘要下，改动标记的 `built` 甚至只改空白，旧名都不变。读取端必须使用标记原字节计算第 10 行，不能取解析再序列化的 JSON 或以第 8 行代替。须确知实际构建身份，且仍有原始报告及标记字节；时间、同一源码提交、相同缓存、旧边缘及文件时间不能替代。现有 .previous.json 不包含可信构建身份，也是语义 JSON 重写而非原标记字节，不能独立推出可信 locator。

一个预先固定了观察工作流 ID、路径及审核过的观察代码提交的独立读取端，理论上可以两跳获得“这一内容曾被观测”的正证：读取该 observer workflow 的 run list，取确切同仓/默认分支、workflow_run、审核版本及完成成功的有界候选；再按该 run 查询精确 artifact name，查完整分页、活动 artifact、归属仓库和确切观察 run。实际 attempt、审核版本、成功上传步骤或同名归属有歧义时，需更多只读证据，否则不采信。相同内容可有多次真实观察；不等于同一次确切新部署，不以最大 ID 断言“最新”。无候选、老边缘、自洽缓存、404、403、429、过期、仅上一份正证或观察延迟，都不表示没发、不证明全历史，也不能覆盖较近未知版。

本批**没有生产消费者、历史保存、发布前守卫或额外网络同步**，也不延长原始制品有效期。网页仍只读已有档案；缺档不换正文。保存所有应存原文需要独立保留已获准的原件及连续证据，摘要无法替代。

依据：[Actions 完成事件](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run)、[源尝试任务](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run-attempt)、[确切任务日志](https://docs.github.com/en/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run)、[精确制品](https://docs.github.com/en/rest/actions/artifacts#get-an-artifact)、[run 制品按名字读取](https://docs.github.com/en/rest/actions/artifacts#list-workflow-run-artifacts)、[只读缓存约束](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#cache-access-for-low-trust-workflow-triggers)。

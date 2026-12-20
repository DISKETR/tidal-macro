# DOT-001｜首页同一时刻的重要日程

本报告记录本地签核阶段，早于本 Draft PR。后续交接只更新独立分支，不合入 main，不上线。

## 版本与执行边界

- 公共基线：DISKETR/tidal-macro main，55af450cefe1c650f5061411859a24e8636eaa13。启动时经 GitHub 只读核实，与任务书一致。
- 云端本地分支：dot/001-home-simultaneous-events；提交 d650bedaf9ecee3f63e1c33d74ce951e040731e1。
- 仅 Dot 云端 Linux。用了实际原生子智能体，未新建、打开或调用 Codex / ChatGPT Work / 外部智能体任务，未连接用户的 Mac，未安排定时任务、读取密钥、刷新真实行情、推送、合并、打开 PR 或部署。未查看模型用量，不作零消耗声明。
- 三个原生任务的启动配置均为 gpt-6.2-astra / ultra，启动时三路并发，实际均回传实现或验收结果。

| 任务标识 | 负责与结果 |
| --- | --- |
| dot001_data | A 分组与数据测试。精确 Node 版本先红测，修复后专项绿测；未负责独立放行。 |
| dot001_ui | B 首页布局、来源、逐项跳转与保留的返回机制。交付独立实现补丁；未负责独立放行。 |
| dot001_review | C 独立复现、专项浏览器断言、截图和签核。仅新增专项测试。 |

## 结果与改动范围

C-001 在原构建实际复现：冻结在 2026-12-20T02:00:00Z 时，2026-12-23 21:30 北京时间的 GDP 被归到下一项，PCE 错列到后续。修复后两项完整同组，只显示一次时间、同一已核验 BEA 来源；两个按钮各进自己的详情，Back 恢复精确按钮和阅读位置。到 UTC 13:30:00.000 时两项一起退出未来列表。下一个时段是美联储；随后同刻的 1 月 GDP、PCE 仍不拆组。

- ui/insights.js：新增纯分组函数；nextEvent 不变。同 ID 的归属与原日历详情首个有效记录一致。
- ui/home.jsx、ui/desk.css：首页 Event 和本地样式；先完整显示首组，累计至少三项后不截断最后一组；机构或链接不同则分别标注。单项保留既有呈现，空时保留日历入口。
- tests/homeEventGroups.test.mjs、tests/homeEventGroups.browser.mjs：新增数据测试和独立浏览器测试。现有测试断言未改。
- public/index.html：项目构建命令生成。剔除 UI/CSS 生成区后与基线逐字节相同；内嵌字体、手写接线、快照和工作流未动。构建 SHA-256 ca5cf2975c8b72732223df018be28a9b7a0e21e1b887583d849dcbe873c44fce。

## 如何应用与回滚

在干净基线的新分支执行 git apply --check --index DOT-001.patch，再执行 git apply --index DOT-001.patch。已用基线的新克隆实际应用，两棵 Git 树完全相同；应用后的 build-ui --check 也通过。若要撤销已提交的修改，在自己的分支使用 git revert 对应提交；未应用时直接保留基线。

补丁 SHA-256：140da8c71751c75cc39c0fff9449fe7b52ac2450b9aeb9d7aaebb31f256372e9。

## 验收环境和限制

Node 22.22.2、npm 10.9.4、Python 3.12.16、Playwright 1.56.1、Chromium Headless Shell 141.0.7390.37。浏览器按仓库快照离线回放，测试用边界数据仅在测试响应注入。Playwright 首个下载镜像返回 403，自动从其后备镜像安装成功。
390×844 首屏两条标题和未公布状态完整可见，320×640 不横溢，768×1024 与 1440×900 不遮主图。手机触点返回与桌面键盘返回共四次通过，其中桌面验证非零滚位保持 180px。普通系统浅色偏好下首页仍遵循站点原深色设计；另实际运行系统强制高对比度浅色。没有把浅色截图称为新增站内主题。
未验证 iPhone 真机、Safari、公开部署或实时行情。本次两项原有 Node 跳过均要求另给 TIDAL_NAV_STORE 档案快照，基线同样跳过。

## 命令与退出状态

| 命令／检查 | 退出码及结果 |
| --- | --- |
| npm ci | 0，按仓库锁文件安装依赖 |
| npx playwright install chromium --only-shell | 0，后备镜像成功 |
| npm run build:ui | 0 |
| node scripts/build-ui.mjs --check | 0，候选和新克隆应用补丁后均通过 |
| node --experimental-strip-types --test tests/homeEventGroups.test.mjs tests/daily.test.mjs tests/eventContext.test.mjs | 0，30 通过、0 跳过 |
| node --experimental-strip-types tests/homeEventGroups.browser.mjs | 0，C 独立 17 个场景通过，0 跳过 |
| node --experimental-strip-types tests/events.browser.mjs | 0，原版和候选都跑过原断言，包含移动与桌面 |
| npm test | 0，候选 Node 1398 通过、2 跳过、0 失败，Python 227 通过；基线 Node 1394 通过、2 跳过，Python 227 通过 |
| npm run test:browser | 0，基线与候选全站 Chromium 回归均通过 |
| git diff --check | 0，含已暂存新增测试和最终提交差异 |
| git apply --check --index / git apply --index | 0，干净基线实际应用后树与最终提交一致 |
| 先行红测（非候选失败） | A 新导出缺失时 exit 1；C 的新断言在原版 exit 1，捕捉到 PCE 被错列为后续 |
 
“列够三条”按整张卡片计数，包含首组。这与题图的两项 BEA 加一个美联储、到点切换的例子以及保留的原浏览器断言一致；末组不会按条拆开。

截图见本目录下 `screenshots/`，复现细节见 [独立验收](./independent-acceptance.md)。截图为真实浏览器生成，非合成效果图；指定边界样本只在测试响应内出现。

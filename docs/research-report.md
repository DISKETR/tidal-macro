# 用自己的模型研读日报

在[日报](https://disketr.github.io/tidal-macro/#report)选好日期，展开「AI 研究」。可以直接复制研究任务交给自选模型，也可以在本机运行下面的命令。网页不会调用模型。命令只读日报，不改动签发稿或发布流程。

## 先对齐版本

在项目根目录使用 Node.js 22.22.2。以下命令离线打印任务，默认读取仓库的 `public/store/report.json`。仓库留样可能比线上旧。

```sh
node --experimental-strip-types scripts/research-report.mjs
```

要研读线上版本，在同一终端把[公开日报存档](https://disketr.github.io/tidal-macro/store/report.json)下载到临时文件，再预览任务。下面以 2026 年 12 月 13 日为例，可把日期换成网页所选日期。

```sh
archive="$(mktemp)"
day=2026-12-13
curl --fail --silent --show-error --max-time 30 \
  https://disketr.github.io/tidal-macro/store/report.json --output "$archive" &&
node --experimental-strip-types scripts/research-report.mjs --archive "$archive" --day "$day"
```

核对末行的 `day` 和 `id`。网页「本期事实」显示任务编号的前十二位，「查看提示词与证据」内有完整编号。同日重新签发也会改变编号。若不一致，先确认日期和版本，必要时刷新网页并重新下载。不要手动替换编号。

省略 `--day` 会选择文件中日期最新的一期。`--archive` 只接受本地文件路径，可用整份公开存档，也可用单份历史日报原件，如 `content/report-editions/136.json`。请只使用可信的公开文件。程序检查格式与版本，无法单凭文件确认发布者身份。

## 运行模型

先确认服务支持 Chat Completions。把 `REPORT_BASE_URL` 设为服务的基础地址，脚本会追加 `/chat/completions`。将 `REPORT_MODEL` 换成已可用的模型名称。以下示例假定本机服务监听 8000 端口且无需密钥，沿用上一步的文件和日期。

```sh
env -u REPORT_API_KEY REPORT_BASE_URL=http://127.0.0.1:8000/v1 REPORT_MODEL=local-reader \
  node --experimental-strip-types scripts/research-report.mjs --archive "$archive" --day "$day" --run
```

只有加上 `--run` 才会向指定服务发送请求。HTTP 仅允许 `127.0.0.1`、`[::1]` 和 `localhost`。HTTP 下 `localhost` 固定连接 `127.0.0.1`。若希望全程离线，还需确认本机服务自身不会转发请求。

远程服务需要 HTTPS。请先核对服务域名、费用与数据保留规则，通过可信的环境变量管理工具设置 `REPORT_BASE_URL`、`REPORT_MODEL` 和 `REPORT_API_KEY`，再运行下面的命令。脚本不加载 `.env`。若提供了密钥，会在请求头中发给指定服务。不要将密钥写入地址、提示词、网页或命令行参数。

```sh
node --experimental-strip-types scripts/research-report.mjs --archive "$archive" --day "$day" --run
```

模型收到的消息仅包含预览的任务，即提示词、版本信息和经校验的当期公开行情。日报正文、新闻标题、来源网址、个人笔记与自选列表均不随任务发送。

## 把结果带回网页

成功后复制终端输出的整行 JSON，粘贴到同一版日报的「粘贴模型 JSON」，点「校验并研读」。逐条检查事实、推断、验证条件、反例和局限。通过校验只说明格式、版本和引用符合要求。需要保留时请点「导出研读」，切换版本或离开页面后会清空输入。

脚本只请求一次，拒绝重定向。请求超时为 40 秒，整个响应上限为 64 KiB，研读 JSON 最多 12000 个字符。日期缺失、存档有重复日期、可用指标少于两项、模型返回半截或内容未通过网页校验时，命令会向标准错误输出简短原因并以非零状态退出。先核对文件和服务配置，再决定是否重新请求。

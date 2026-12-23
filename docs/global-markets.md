# 全球市场

从[市场总览](https://disketr.github.io/tidal-macro/#home)选择一组市场，或从桌面侧栏、手机菜单进入「全球市场」。原有的单项行情页和指定版本的快照依据仍有各自的地址。

| 市场 | 可以查看 | 怎样读变化 |
| --- | --- | --- |
| [美债](https://disketr.github.io/tidal-macro/#asset/desk-us10y) | 2 年、10 年名义收益率，10 年实际收益率，[10 年减 2 年利差](https://disketr.github.io/tidal-macro/#asset/desk-curve) | 收益率上升 0.01 个百分点记为 +1 bp。利差从 15 bp 降到 14 bp 记为 −1 bp，负利差表示倒挂 |
| [美元](https://disketr.github.io/tidal-macro/#asset/desk-usd) | 美元指数 DXY、美元兑日元、美元兑人民币 | DXY 用指数点。两种汇率分别表示 1 美元能兑换的日元和人民币数量 |
| [金属](https://disketr.github.io/tidal-macro/#asset/desk-gold) | 黄金、白银、铜期货 | 黄金和白银按美元每金衡盎司计，铜按美元每磅计。同日对照使用各自的变动百分比 |
| [原油](https://disketr.github.io/tidal-macro/#asset/desk-oil) | WTI、布伦特期货 | 使用每桶美元报价。布伦特采用 [BZ=F](https://finance.yahoo.com/quote/BZ%3DF/) 对应的 [NYMEX 金融结算合约](https://www.cmegroup.com/markets/energy/crude-oil/brent-crude-oil-last-day/specs) |

## 核对某一天

1. 选品种和区间。顶部变化以该品种的前一次观测为基准。相邻两次观测可能跨越周末或假日。
2. 在趋势图点击、横拖或用左右方向键逐日查看。也可用图下方的前后按钮。图按观测顺序排列，点与点之间的距离不代表自然日间隔。
3. 「同日对照」从当前图窗首个有效观察日算起，到选中的日期为止。未点选时用该品种的最新观测日。对照项必须在这两个日期都有可核实的读数，缺少端点时显示原因，不会自动借用相邻日期。
4. 复制地址可保留品种、区间和选中的日期。「复位」回到窗口末端。链接重新打开时使用届时可用的快照，历史修订或滚动窗口可能改变读数。需要核对原始快照时，从首页的观测链接进入带版本的依据。

## 来源和时效

[美国财政部](https://home.treasury.gov/policy-issues/treasury-borrowing/interest-rate-statistics/treasury-yield-curve-methodology)按交易日发布收益率曲线。名义收益率取样与发布有时间差。[实际收益率](https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics)来自通胀保值国债曲线。利差要与同一观测日的两项名义收益率核对。

美元指数、外汇和商品期货来自 Yahoo Finance 日线。每个品种的页面提供对应来源和时段说明。[DXY](https://developer.ice.com/fixed-income-data-services/catalog/ice-data-indices-currency-indices)反映美元相对一篮子货币的表现。交叉时区的报价按采集序列的观测日对照，日期相同仍可能相隔数小时。最新一根日线可能继续变化。连续期货换月时可能跳空，不能用其日线快照代替官方结算价。

源端时间、采集标记和整批快照时间分开显示。源端只有日期时，不补写具体时刻。时序异常、来源不符、过期或沿用缓存时，按页面说明暂停相应的计算。历史可以核实时仍可查阅。

「完整序列」会核对全部历史。若标的、单位、来源或某一条记录未通过核验，页面会说明原因并暂停原始序列导出。趋势图在无效记录处断开。进入跨市场联动后，只有能同时核实的日期才参与计算，所以共同观测日可能少于单品种图上的点数。

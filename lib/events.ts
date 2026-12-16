export type EventItem={id:string,topic:string,title:string,iso:string,score:number,source:string,url:string,before:string,forecast?:string,result?:string,delta?:string,actual?:string,forecastUrl?:string,phase?:string}
// Dated publications available before each release. These are survey
// snapshots, not official BLS projections or estimates of the last market tick.
export const cpiProfiles: Record<string, {
  iso:string, period:string, measure:string, prior:string, priorIso:string, priorUrl:string,
  survey:string, date:string, surveyUrl:string
}> = {
  us22: {
    iso:'2022-09-13T12:30Z', period:'2022-08', measure:'美国 CPI-U · 整体同比 · 未季调', prior:'8.5%',
    priorIso:'2022-08-10T12:30Z',
    priorUrl:'https://www.bls.gov/news.release/archives/cpi_08102022.htm',
    survey:'Scotiabank Economics · The Global Week Ahead · 第 5 页',date:'2022-09-09',
    surveyUrl:'https://www.scotiabank.com/content/dam/scotiabank/sub-brands/scotiabank-economics/english/documents/the-global-week-ahead/globalweekahead20220909.pdf#page=5',
  },
  cpi26: {
    iso:'2026-11-10T13:30Z', period:'2026-10', measure:'美国 CPI-U · 整体环比 · 季调', prior:'+0.6%',
    priorIso:'2026-10-14T12:30Z',
    priorUrl:'https://www.bls.gov/news.release/archives/cpi_10142026.htm',
    survey:'TD Economics 周报 · 第 4 页',date:'2026-11-06',
    surveyUrl:'https://economics.td.com/domains/economics.td.com/documents/reports/bottom-line/USBottomLine_20261106.pdf#page=4',
  },
  nov26: {
    iso:'2026-12-10T13:30Z', period:'2026-11', measure:'美国 CPI-U · 整体环比 · 季调', prior:'+0.4%',
    priorIso:'2026-11-10T13:30Z',
    priorUrl:'https://www.bls.gov/news.release/archives/cpi_11102026.htm',
    survey:'First Trust 周报 · 第 1 页',date:'2026-12-07',
    surveyUrl:'https://www.ftportfolios.com/Commentary/Insights/2026/12/7/week-ended-december-4%2C-2026#page=1',
  },
}
const bls='https://www.bls.gov/schedule/2026/12_sched_list.htm'
const fed=(date:string)=>'https://www.federalreserve.gov/newsevents/pressreleases/monetary'+date+'a.htm'
export const events:EventItem[]=[
{id:'us22',topic:'cpi',score:5,title:'美国 8 月 CPI 同比',iso:'2022-09-13T12:30Z',source:'BLS',url:'https://www.bls.gov/news.release/archives/cpi_09132022.htm',forecast:'8.1%',forecastUrl:cpiProfiles.us22.surveyUrl,before:'7 月同比 8.5%。通胀放缓能否让联储减慢加息？',result:'8.3%',delta:'+0.2 个百分点',actual:'美国整体 CPI-U 同比从 8.5% 回落至 8.3%（未季调）。'},
{id:'etp24',topic:'etf',score:5,title:'美国现货比特币 ETP 首日开盘',iso:'2024-01-11T14:30Z',source:'SEC',url:'https://www.sec.gov/newsroom/speeches-statements/gensler-statement-spot-bitcoin-011023',before:'SEC 前一天同意相关产品上市，观察新增资金能否抵消已有产品的赎回。',result:'开始交易',actual:'开盘只是观察锚点。份额在二级市场转手不等于新钱，等日终净申购数据。'},
{id:'cut24',topic:'fed',score:5,title:'美联储 9 月议息',iso:'2024-09-18T18:00Z',source:'美联储',url:fed('20240918'),before:'目标区间 5.25%–5.50%。关注首次降息力度及对经济风险的表述。',result:'降息 50 bp',actual:'新目标 4.75%–5.00%。债券先反映利率变化，风险资产还要判断增长。'},
{id:'tariff',topic:'oil',score:5,title:'关税冲击与加密市场去杠杆',iso:'2025-10-10T21:00Z',source:'Reuters 报道',url:'https://www.marketscreener.com/news/trump-hits-beijing-with-additional-100-tariffs-in-new-rift-ce7d5adbda8ef324',before:'美股盘后观察整点，贸易摩擦已在盘中升温。这个整点并非消息首次发布时间。',result:'拟额外加征 100%',actual:'关税威胁先冲击风险偏好，随后清算放大波动。名义清算金额不能当作本金损失。'},
{id:'hike26',topic:'fed',score:5,title:'美联储 9 月利率决议',iso:'2026-09-16T18:00Z',source:'美联储',url:fed('20260916'),before:'前值 3.50%–3.75%。市场需要重新评估资金成本。',result:'加息 25 bp',actual:'利率上调至 3.75%–4.00%。如果行情未跌，需要重新评估先前定价。'},
{id:'cpi26',topic:'cpi',score:5,title:'美国 10 月 CPI 月率',iso:'2026-11-10T13:30Z',source:'BLS',url:'https://www.bls.gov/news.release/archives/cpi_11102026.htm',before:'前值 +0.6%。市场关注能源通胀能否缓和。',forecast:'+0.3%',forecastUrl:cpiProfiles.cpi26.surveyUrl,result:'+0.4%',delta:'+0.1 个百分点',actual:'BLS 公布整体 CPI 季调环比上涨 0.4%，核心 CPI 季调环比上涨 0.3%。'},
{id:'dec26',topic:'fed',score:5,title:'美联储 12 月利率决议',iso:'2026-12-09T19:00Z',source:'美联储',url:fed('20261209'),before:'前值 3.75%–4.00%。11 月 CPI 尚未发布，不能据此解释本次投票。',result:'加息 25 bp',actual:'目标升至 4.00%–4.25%。投票结果与后续路径应分开判断。'},
{id:'nov26',topic:'cpi',score:5,title:'美国 11 月 CPI 月率',iso:'2026-12-10T13:30Z',source:'BLS',url:'https://www.bls.gov/news.release/archives/cpi_12102026.htm',before:'前值 +0.4%。关注汽油和服务项的差异。',forecast:'−0.1%',forecastUrl:cpiProfiles.nov26.surveyUrl,result:'−0.1%',delta:'符合预期',actual:'BLS 公布整体 CPI 同比上涨 3.7%（未季调）。季调环比下行主要受能源价格影响。'},
{id:'ppi12',topic:'ppi',title:'美国 11 月 PPI',iso:'2026-12-15T13:30Z',score:4,before:'观察生产成本是否继续传向终端。',source:'BLS',url:bls},
{id:'ecec',topic:'jobs',title:'美国三季度雇主薪酬成本',iso:'2026-12-16T15:00Z',score:3,before:'区分工资与福利成本，关注服务通胀黏性。',source:'BLS',url:bls},
{id:'ecb26',topic:'ecb',title:'欧洲央行利率决议',iso:'2026-12-17T13:15Z',score:5,before:'观察欧元、美元与欧债利差的共同反应。',source:'ECB',url:'https://www.ecb.europa.eu/press/calendars/weekly/html/index.en.html'},
{id:'xm',topic:'cpi',title:'美国进出口价格指数',iso:'2026-12-17T13:30Z',score:3,before:'拆开能源、进口商品与汇率变动。',source:'BLS',url:bls},
{id:'jobs12',topic:'jobs',title:'美国各州就业与失业报告',iso:'2026-12-18T15:00Z',score:2,before:'观察就业转弱是否集中于少数地区。',source:'BLS',url:bls},
]
export const bj=(t:string|number,seconds=false)=>new Date(new Date(t).getTime()+28800000).toISOString().slice(0,seconds?19:16).replace('T',' ')
export function countdown(t:string,now:number){const secs=Math.ceil((Date.parse(t)-now)/1000);return secs<=0?'已到期':(secs>=86400?Math.floor(secs/86400)+'天 ':'')+[Math.floor(secs/3600)%24,Math.floor(secs/60)%60,secs%60].map(s=>('0'+s).slice(-2)).join(':')}

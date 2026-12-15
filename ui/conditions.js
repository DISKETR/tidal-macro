import {day, freshness, newYork, previousWeekday, researchDate, utcDate, validDay, weekday} from './freshness.js'
import {cachedAt} from './market.js'
import {stamp} from './closed.js'

const treasury='https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type='
const overnight='https://www.newyorkfed.org/markets/reference-rates/effr'
const h41='https://www.federalreserve.gov/releases/h41/current/'
const bls=code=>({source:'BLS · '+code,url:'https://data.bls.gov/timeseries/'+code,frequency:'月度',unit:'%'})
const index=symbol=>({source:'Yahoo Finance · '+symbol,url:'https://finance.yahoo.com/quote/'+encodeURIComponent(symbol)+'/',frequency:'日线',unit:'点'})
const rate={unit:'%',frequency:'交易日',step:5,changeUnit:'基点'}
const balance={source:'美联储 H.4.1',url:h41,frequency:'周度',unit:'十亿美元',step:10,changeUnit:'十亿美元'}
const metrics={
  nasdaq:{label:'纳指',...index('^IXIC'),step:1,changeUnit:'%'},
  vix:{label:'VIX',...index('^VIX'),step:1,changeUnit:'点'},
  us10y:{name:'美国10年期国债收益率',label:'名义收益率',source:'美国财政部',url:treasury+'daily_treasury_yield_curve',...rate},
  real:{name:'美国10年期实际收益率',label:'实际收益率',source:'美国财政部',url:treasury+'daily_treasury_real_yield_curve',...rate},
  effr:{name:'有效联邦基金利率',label:'有效利率',source:'纽约联储',url:overnight,...rate},
  fed:{name:'联邦基金利率目标上限',label:'目标上限',source:'纽约联储',url:overnight,...rate},
  walcl:{name:'美联储总资产',label:'联储总资产',...balance},
  tga:{name:'财政部一般账户 TGA',label:'财政部账户',...balance},
  cpi:{label:'CPI 同比',...bls('CUUR0000SA0'),step:0.2,changeUnit:'个百分点'},
  corecpi:{label:'核心 CPI 同比',...bls('CUUR0000SA0L1E'),step:0.2,changeUnit:'个百分点'},
  unemployment:{label:'失业率',...bls('LNS14000000'),step:0.1,changeUnit:'个百分点'},
  jobs:{label:'非农月增量',...bls('CES0000000001'),unit:'千人',step:50,changeUnit:'千人'},
}

const daily={window:'7 天',span:'365 天',minimum:180,steps:7}
const weekly={window:'4 周',span:'52 周',minimum:40,steps:4}
const monthly={window:'3 个月',span:'24 个月',minimum:18,steps:3}
const groups=[
  {id:'equity',title:'美股与波动率',keys:['nasdaq','vix'],...daily,inverse:true,
    note:'同升或同降记为分歧。纳指与 VIX 跟踪的股票范围不同，不能据此判断市场情绪。纽约工作日 17:00 切日，源端时刻须分别达到 16:00、16:15。旧快照无法逐日核实历史收盘。'},
  {id:'bonds',title:'美国 10 年期国债',keys:['us10y','real'],...daily,
    note:'名义与实际收益率反向变化记为分歧。美国财政部日值，按纽约工作日 17:00 切日，采集也须达到该时点。两者之差还受风险溢价等影响。'},
  {id:'funds',title:'联邦基金利率',keys:['effr','fed'],...daily,
    note:'有效利率与同期目标上限反向变化记为分歧。按生效日列示，纽约工作日约 09:00 更新前一工作日数据。这里只对照已披露利率，不推测下一次议息结果。'},
  {id:'balance',title:'联储资产与财政存款',keys:['walcl','tga'],...weekly,
    note:'H.4.1 周三余额，按纽约周四 16:30 常规排期核对采集和更新。仅并列总资产和财政部一般账户（TGA），不推算全球流动性。若遇假期顺延，先等待新一周数据。'},
  {id:'prices',title:'美国消费价格',keys:['cpi','corecpi'],...monthly,
    note:'总体与核心 CPI 同比反向变化记为分歧。用未季调指数与上年同月相比，保留一位小数。比较的是同比增速，增速回落时价格仍可能上涨。'},
  {id:'labor',title:'美国就业',keys:['unemployment','jobs'],...monthly,inverse:true,
    note:'失业率与非农月增量同升或同降记为分歧。两者分别来自家庭和机构调查。月增量是季调非农人数的月差，增量变小不一定代表就业减少。不能据此判断 GDP 增速。'},
]

const months=(date,n)=>utcDate(Date.UTC(Number(date.slice(0,4)),Number(date.slice(5,7))-1-n,1))
const days=(date,n)=>utcDate(Date.parse(date)-n*day)
const display=(date,metric)=>metric.frequency==='月度' ? date.slice(0,7) : date
function effectiveDate(time) {
  const {date,minutes}=newYork(time)
  const publication=weekday(date) && minutes>=9*60 ? date : previousWeekday(date)
  return previousWeekday(publication)
}

function h41Due(wednesday,time) {
  const {date,minutes}=newYork(time)
  const thursday=days(wednesday,-1)
  return date>thursday || (date===thursday && minutes>=16*60+30)
}

// Compare the latest snapshot only. A date in points is an observation
// period, never a publication timestamp or a historical data vintage.
function checkTime(key,s,date,now) {
  const collected=stamp(s.retrievedAt), snapshot=stamp(s.snapshotAt)
  if (!(collected<=snapshot && snapshot<=now)) return '采集或快照时点待核实'
  if (now-collected>2*day) return '采集已过期'
  if (s.frequency==='日线') {
    if (!(stamp(s.asOf)<=collected)) return '报价时点待核实'
    const status=freshness(key,s,now)
    if (!status.usable) return status.label
    return
  }
  if (s.asOf!==date) return '观测期待核实'
  const today=newYork(now).date, fetched=newYork(collected).date
  if (s.frequency==='月度') {
    if (!date.endsWith('-01') || date.slice(0,7)>=fetched.slice(0,7)) return '统计月待核实'
    if (date<months(today,2)) return '统计月已过期'
  } else if (s.frequency==='周度') {
    if (!h41Due(date,collected)) return '周度时点待核实'
    if (h41Due(days(date,-7),now)) return '周度已过期 · 待更新'
  } else {
    const cutoff=s.url===overnight ? effectiveDate : researchDate
    if (date<cutoff(now)) return '较早观测 · 待更新'
    if (date!==cutoff(now) || date>cutoff(collected)) return '披露时点待核实'
  }
}

function usable(key,date,value) {
  if (!Number.isFinite(value)) return false
  switch (metrics[key].frequency) {
    case '周度': return new Date(date).getUTCDay()===3 && value>=0
    case '月度': return date.endsWith('-01') && (key!=='unemployment' || (value>=0 && value<=100))
    case '日线': return weekday(date) && value>0
    default: return weekday(date)
  }
}

function level(history,value,minimum) {
  const n=history.length
  if (n<minimum) return {n,band:'样本不足'}
  if (new Set(history).size===1) return {n,band:'历史值相同'}
  const count=history.reduce((a,v)=>a+(v<value ? 1 : v===value ? 0.5 : 0),0)
  const percentile=100*count/n
  const band=percentile>=80 ? '相对高位' : percentile<=20 ? '相对低位' : '中间区间'
  return {n,band,percentile}
}

// Quotes are already normalized to hundredths of an index point. Compute
// the absolute return in basis points so ±0.995% rounds to ±1.00% equally.
function indexReturn(prior,value) {
  const start=Math.round(prior*100)
  const change=Math.round(value*100)-start
  return Math.sign(change)*Math.round(Math.abs(change)*10000/start)/100
}

// Require the exact comparison period and all intervening observations.
// A holiday can suppress a comparison. Never substitute the prior available row.
function movement(group,row,s,points) {
  const {date,key,value,changeUnit,step}=row
  const previous=n=>row.frequency==='月度' ? months(date,n) : days(date,row.frequency==='周度' ? n*7 : n)
  const start=previous(group.steps)
  const baseline={start:display(start,row),prior:points.get(start)}
  for (let n=group.steps;n>0;n--) {
    const d=previous(n)
    if (row.frequency!=='月度' && !weekday(d)) continue
    if (cachedAt(s,d)) return {...baseline,gap:display(d,row)+' 缓存'}
    if (!points.has(d)) return {...baseline,gap:display(d,row)+' 缺测'}
  }
  const change=key==='nasdaq' ? indexReturn(baseline.prior,value)
    : Number(((value-baseline.prior)*(changeUnit==='基点'?100:1)).toFixed(8))
  if (!Number.isFinite(change)) return {...baseline,gap:'变化量待核实'}
  return {...baseline,change,direction:Math.abs(change)>=step ? Math.sign(change) : 0}
}

function observe(key,s,group,now) {
  const metric=metrics[key]
  const last=Array.isArray(s?.points) && s.points.at(-1)
  const row={key,...metric,period:'日期缺失'}
  if (!Array.isArray(last) || typeof last[0]!=='string' || !validDay(last[0])) return {...row,issue:'观测缺失'}
  const [date,value]=last
  row.date=date
  row.period=display(date,metric)
  // Several feeds share a URL, frequency and unit (e.g. 2Y vs 10Y).
  if (s.derived || (metric.name && s.name!==metric.name) ||
      ['url','source','unit','frequency'].some(k=>s[k]!==metric[k])) return {...row,issue:'来源或口径待核实'}
  row.retrieved=s.retrievedAt
  if (metric.frequency==='日线') row.quote=s.asOf
  if (cachedAt(s,date)) return {...row,issue:'沿用缓存'}
  if (!usable(key,date,value)) return {...row,issue:'观测无效'}
  const issue=checkTime(key,s,date,now)
  if (issue) return {...row,issue}

  const from=metric.frequency==='月度' ? months(date,24) : days(date,metric.frequency==='周度' ? 364 : 365)
  const points=new Map()
  // Yahoo index points contain floating point tails. Use the quoted precision
  // consistently for ranks, endpoint differences and display.
  const normalize=v=>metric.frequency==='日线' ? Number(v.toFixed(2)) : v
  let previous=''
  for (const point of s.points) {
    if (!Array.isArray(point) || typeof point[0]!=='string' || point[0]<=previous ||
        (point[0]>=from && !validDay(point[0]))) return {...row,issue:'日期顺序待核实'}
    const [d,v]=point
    previous=d
    if (d>=from && d<date && !cachedAt(s,d) && usable(key,d,v)) points.set(d,normalize(v))
  }
  row.value=normalize(value)
  return {...row,from:display(from,row),...level([...points.values()],row.value,group.minimum),
    ...movement(group,row,s,points)}
}

function compare(group,[a,b]) {
  if (a.date && b.date && a.date!==b.date) return '观测期不同 · 分开看'
  if ([a,b].some(r=>r.issue || r.gap)) return '方向待确认'
  if (!a.direction && !b.direction) return '两项均未达门槛'
  if (!a.direction || !b.direction) return (a.direction ? b : a).label+'未达门槛'
  const same=a.direction===b.direction
  const split=group.id!=='balance' && same===!!group.inverse
  const move=same ? (a.direction>0 ? '同升' : '同降') : a.label+(a.direction>0 ? '升' : '降')+'、'+b.label+(b.direction>0 ? '升' : '降')
  return (split ? '分歧 · ' : '')+move
}

export function conditions(series,now) {
  return groups.map(group=>{
    const rows=group.keys.map(key=>observe(key,series[key],group,now))
    return {...group,rows,status:compare(group,rows)}
  })
}

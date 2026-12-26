export type Point=[string,number]
export type Series={name:string,unit:string,source:string,url:string,frequency:string,delay:string,asOf:string,points:Point[],note?:string,retrievedAt?:string,snapshotAt?:string,cached?:boolean}
export type SeriesMap=Record<string,Series>
export type Story={title:string,raw?:string,url:string,iso:string,score:number,source:string,topic:string,actual?:string,before?:string,forecast?:string,result?:string,delta?:string,forecastUrl?:string,id?:string}
export const names:Record<string,string>={btc:'比特币',eth:'以太坊',nasdaq:'纳斯达克',spx:'标普 500',gold:'黄金',usd:'美元指数',us10y:'美国 10Y',vix:'恐慌指数',us2y:'美国 2Y',real:'实际利率',globalm2:'全球 M2',etf:'BTC ETF 净流量',liquidity:'美联储净流动性',m2:'美国 M2',oi:'BTC 未平仓量',stable:'稳定币',funding:'资金费率'}
export const tickers:Record<string,string>={btc:'BTC',eth:'ETH',nasdaq:'IXIC',spx:'SPX',gold:'GC',usd:'DXY',us10y:'US10Y',vix:'VIX'}
export const palette=['#38d5b3','#f4bd66','#809bff','#c79bff','#7dd3fc','#ed7895']
export const fmt=(v:number|undefined|null,d=2)=>v==null||!Number.isFinite(v)?'—':v.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})
export function signed(n:number,d=2,unit='%'){return Number.isFinite(n)?(n>0?'+':'')+fmt(n,d)+unit:'—'}
export function pct(a:number,b:number){return !Number.isFinite(a)||!Number.isFinite(b)||!a?NaN:100*(b-a)/Math.abs(a)}
export function last(s:Series,k=0){return s?.points.at(-1-k)?.[1]??NaN}
export function diff(s:Series){return pct(last(s,1),last(s))}
export function change(s:Series){
 const d=last(s)-last(s,1)
 if(s?.unit==='%' || s?.unit==='bp')return signed(s.unit==='%'?d*100:d,2,' bp')
 return signed(diff(s))
}
export function common(series:Series[],days:number) {
 if(!series.length||series.some(s=>!s?.points.length))return {dates:[] as string[],values:[] as number[][]}
 const maps=series.map(s=>new Map(s.points.filter(([,value])=>Number.isFinite(value))))
 const end=series.map(s=>s.points.at(-1)![0]).sort()[0]
 const min=Date.parse(end)-days*86400000
 const dates=[...maps[0].keys()].filter(d=>Date.parse(d)>=min&&maps.every(m=>m.has(d)))
 return {dates,values:maps.map(m=>dates.map(d=>m.get(d)!))}
}
// Pearson is unchanged by a translation and positive rescaling of each
// leg. Subtract an actual sample first to preserve one-ULP changes around a
// large offset, then scale before centering so squares cannot over/underflow.
function centered(row:number[]) {
 const origin=row[0], values=new Array<number>(row.length)
 let peak=0
 for(let i=0;i<row.length;i++){
  if(!Number.isFinite(row[i]))return null
  const offset=values[i]=row[i]-origin
  peak=Math.max(peak,Math.abs(offset))
 }
 if(!Number.isFinite(peak)){
  // Opposite-sign finite numbers can overflow when first subtracted.
  // Divide both operands only in this case, not for genuinely tiny rows.
  const half=origin/2
  peak=0
  for(let i=0;i<row.length;i++){
   const offset=values[i]=row[i]/2-half
   peak=Math.max(peak,Math.abs(offset))
  }
 }
 if(peak===0)return null // Exactly constant, never an epsilon test.
 // A power of two avoids an extra mantissa rounding on each division,
 // including cancellation cases whose true correlation is zero.
 const scale=2**Math.max(-1074,Math.min(1023,Math.floor(Math.log2(peak))))
 let sum=0
 for(let i=0;i<values.length;i++)sum+=(values[i]/=scale)
 return {values,mean:sum/values.length}
}
export function corr(a:number[],b:number[]){
 if(a.length!==b.length||a.length<3)return NaN
 const left=centered(a),right=centered(b)
 if(!left||!right)return NaN
 let xx=0,yy=0,xy=0
 for(let i=0;i<a.length;i++){
  const x=left.values[i]-left.mean,y=right.values[i]-right.mean
  xx+=x*x;yy+=y*y;xy+=x*y
 }
 // Inputs are bounded and each varying leg includes zero and a nonzero
 // reference after translation. Only clamp floating overrun of the true range.
 return xx>0&&yy>0?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):NaN
}
export function association(a:number[],b:number[],window:number,lag:number,mode='ret',firstMode='ret',withPositions=false){
 const transform=(row:number[],kind:string)=>row.slice(1).map((v,i)=>
  kind==='level'?v:kind==='diff'?v-row[i]:pct(row[i],v))
 const x=transform(a,firstMode),y=transform(b,mode)
 const u:number[]=[],v:number[]=[],rolling:(number|null)[]=a.map(()=>null)
 const positions:[number,number][]=[]
 for(let i=0;i<x.length;i++){
  const j=i-lag;if(j<0||j>=y.length||!Number.isFinite(x[i])||!Number.isFinite(y[j]))continue
  u.push(x[i]);v.push(y[j]);if(withPositions)positions.push([i,j])
  if(u.length>=window){const r=corr(u.slice(-window),v.slice(-window));if(Number.isFinite(r))rolling[Math.max(i,j)+1]=r}
 }
 return {value:corr(u,v),rolling,count:u.length,positions}
}
// The BTC observation anchors the direction screen. Background series are
// shown with their own dates but never contribute to the score.
const basis={
 fed:['real','usd','nasdaq'],etf:['etf'],stable:['stable'],
 oi:['oi','liquidations','longliq','shortliq'],fear:['fear']
}
const maxWeight={fed:3,etf:2,stable:1,oi:3,fear:1}
const threshold=2
function observed(s:Series){
 const row=s?.points.at(-1),date=row?.[0]
 return date&&/^\d{4}-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date))&&
  new Date(date).toISOString().slice(0,10)===date&&Number.isFinite(row[1])?date:null
}
// The local Next preview bundles lib without ui. Public readers inject their
// shared clock and market-calendar policy, keeping the one-argument API intact.
type Check=(m:SeriesMap,k:string,now:number)=>string
export function diagnose(m:SeriesMap,now=Date.now(),check?:Check) {
 const issue=(k:string)=>{
  const date=observed(m[k])
  if(!date)return '观测缺失'
  if(check)return check(m,k,now)
  if(date!==observed(m.btc))return '与 BTC 跨日'
  if(!['etf','longliq','shortliq','liquidations'].includes(k)&&!Number.isFinite(diff(m[k])))return '前值缺失'
  return ''
 }
 const btc=diff(m.btc), y=last(m.real)-last(m.real,1),usd=diff(m.usd),nas=diff(m.nasdaq),oi=diff(m.oi),etf=last(m.etf),stable=diff(m.stable)
 const long=last(m.longliq),short=last(m.shortliq),dir=Math.sign(btc)
 const match=(n:number)=>Number.isFinite(n)&&dir!==0&&Math.sign(n)===dir
 const btcIssue=issue('btc')
 const groups=[
 {id:'fed',name:'宏观环境',items:['real','usd','us10y','nasdaq','globalm2','m2','liquidity'],weight:[match(-y),match(-usd),match(nas)].filter(Boolean).length,obs:'实际利率 '+change(m.real)+'，美元 '+signed(usd)+'，纳指 '+signed(nas)+'。',why:'实际利率与美元同步上行时，持有无息资产的机会成本通常上升。',reject:'若利率回落而 BTC 继续走弱，查现货需求和去杠杆。'},
 {id:'etf',name:'机构资金',items:['etf','ibitFlow','fbtcFlow','mstrbtc','mstr','spotvol'],weight:match(etf)?2:0,obs:'美国现货 ETF 最近披露日净额 '+signed(etf,1,' 百万美元')+'。',why:'净申购可带来配置需求，但场外交易、赎回和矿工卖盘可能抵消买入。',reject:'若连续流入而现货量价背离，查大户转账和期现套利。'},
 {id:'stable',name:'链上资金',items:['stable','netflow','inflow','outflow','mvrv','addresses','exchange','issuance','fees'],weight:+match(stable),obs:'稳定币流通量变化 '+signed(stable)+'，交易所相关净流量 '+signed(last(m.netflow),0,' BTC')+'。',why:'供应扩张反映潜在购买力，转入交易所只说明筹码可交易。',reject:'若余额变化来自内部归集，或增发后没有现货买盘，撤销资金驱动假设。'},
 {id:'oi',name:'杠杆清算',items:['oi','funding','lsr','liquidations','longliq','shortliq','totaloi','dvol','futurevol'],weight:(oi<0?1:0)+(match(short-long)?1:0)+(oi<0&&match(short-long)?1:0),obs:'OKX 未平仓额 '+signed(oi)+'，滚动 24 小时多头 / 空头清算 '+fmt(long,1)+' / '+fmt(short,1)+' 百万美元。',why:'持仓下降且逆向仓位被平掉，才更支持挤仓解释。美元持仓额也会随币价机械变化。',reject:'若持仓量回升且现货成交持续放大，单靠强平无法解释趋势。'},
 {id:'fear',name:'市场情绪',items:['fear','vix','dvol'],weight:+match(diff(m.fear)),obs:'恐惧与贪婪指数 '+fmt(last(m.fear),0)+' / 100，VIX '+fmt(last(m.vix))+'。',why:'拥挤程度会放大波动。恐惧既可能是下跌的结果，也可能出现在卖压尾声。',reject:'情绪若未得到成交或资金流验证，不据此定方向。'}
 ]
 const evidence=groups.map(group=>{
  const candidates=basis[group.id as keyof typeof basis]
  const dates=[...new Set([observed(m.btc),...group.items.map(k=>observed(m[k]))])]
  const aligned=dates.length===1&&dates[0]!==null
  const inputs=candidates.map(id=>({id,issue:issue(id)}))
  const problem=inputs.find(input=>input.issue)?.issue||btcIssue
  const used=problem?[]:candidates
  const status=problem?(group.id==='etf'?'ETF '+problem+'，不作为当期判断。':problem+'，本组仅作背景参考。'):''
  const maximum=maxWeight[group.id as keyof typeof basis]
  return {...group,aligned,dates,used,status,weight:problem?0:group.weight,inputs,maximum,ceiling:problem?0:maximum}
 })
 const rank=evidence.filter(e=>e.weight>=threshold).sort((a,b)=>b.weight-a.weight)
 const best=rank[0]&&rank[0].weight!==rank[1]?.weight?rank[0]:null
 return {btc,btcIssue,evidence,best,threshold,summary:btcIssue?'BTC 最新观测待核实':best?'先核查'+best.name+'的作用':'证据未形成明确方向，主因待确认',reason:btcIssue?'BTC '+btcIssue+'，暂停方向判断。':best?best.obs+best.why:'同日、同方向的独立证据不足。先分开看美股收盘、ETF 申赎日与全天交易的比特币。'}
}
export function rankNews(items:Story[],now:number){
 return items.filter(n=>Date.parse(n.iso)<=now&&Date.parse(n.iso)>now-7*864e5).sort((a,b)=>b.score-a.score||Date.parse(b.iso)-Date.parse(a.iso))
}

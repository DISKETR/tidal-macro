// Only the seasonally adjusted BEA levels admitted by feeds/market.py.
const levels={
  pce:['PCEPI','个人消费支出价格指数（季调）'],
  corepce:['PCEPILFE','核心个人消费支出价格指数（季调）'],
  gdp:['GDPC1','实际 GDP（季调年率）']
}
export const hasAtlasGrowth=id=>Object.hasOwn(levels,id)

function periodLabel(month,quarterly){
  const year=Math.floor(month/12)
  return year+'年'+(quarterly?'第'+(month%12/3+1)+'季度':(month%12+1)+'月')
}

// Thousandths are exact at the source. Round half away from zero just once,
// after annualization, to a hundredth of a percentage point.
function growthPercent(value,previous,power){
  const scaled=n=>BigInt(Math.round(n*1000))**BigInt(power)
  const denominator=scaled(previous)
  const delta=scaled(value)-denominator
  const magnitude=delta<0n?-delta:delta
  const rounded=(magnitude*10000n+denominator/2n)/denominator
  return Number(delta<0n?-rounded:rounded)/100
}

export function atlasGrowth(id,item,now=Date.now()){
  if(!hasAtlasGrowth(id)||!item||!Number.isFinite(now))return null
  const [code,name]=levels[id],quarterly=id==='gdp',step=quarterly?3:1
  const {points,asOf,retrievedAt}=item
  if(item.name!==name||item.source!=='美国经济分析局 · FRED '+code||
    item.url!=='https://fred.stlouisfed.org/series/'+code||
    item.unit!==(quarterly?'十亿链式2017年美元':'指数（2017=100）')||
    item.frequency!==(quarterly?'季度':'月度')||
    item.delay!==(quarterly?'季初代表统计季。实际 GDP 季调年率水平，非公告日或季环比折年增速，含后续修订':
      '月初代表统计月。季调价格指数水平，非公告日或环比、同比增速，含后续修订')||
    item.derived||('cached' in item&&typeof item.cached!=='boolean')||
    !Array.isArray(points)||!points.length||typeof retrievedAt!=='string'||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(retrievedAt))return null
  const at=Date.parse(retrievedAt)
  if(!Number.isFinite(at)||at>now||new Date(at).toISOString()!==retrievedAt.replace('Z','.000Z'))return null
  const collected=new Date(at)
  const cutoff=collected.getUTCFullYear()*12+collected.getUTCMonth()
  const observations=new Map()
  let current=-1
  for(const point of points){
    if(!Array.isArray(point)||point.length!==2)return null
    const [date,value]=point
    if(typeof date!=='string'||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(date)||
      !Number.isFinite(value)||value<=0||value>=1e9||Number(value.toFixed(3))!==value)return null
    const month=Number(date.slice(0,4))*12+Number(date.slice(5,7))-1
    // The period must already have ended at collection, even for an old cache.
    if(month<12||month%step||month<=current||month+step>cutoff)return null
    current=month
    observations.set(month,value)
  }
  if(asOf!==points.at(-1)[0])return null
  const value=observations.get(current)
  function comparison(month,power){
    const previous=observations.get(month)
    const rate=previous===undefined?null:growthPercent(value,previous,power)
    return {label:periodLabel(month,quarterly),previous,rate}
  }
  return {label:periodLabel(current,quarterly),value,quarterly,
    period:comparison(current-step,quarterly?4:1),year:comparison(current-12,1)}
}

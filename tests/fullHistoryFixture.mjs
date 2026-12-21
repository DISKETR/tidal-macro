import {createHash} from 'node:crypto'
export const site='https://disketr.github.io/tidal-macro/'
export const branch='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-session-archive-v1/'
export function sampleArchive(symbol='NVDA'){
  const header={version:1,symbol,source:'alpaca',adjustment:'raw',currency:'USD',timeframe:'5Min'}
  const map=new Map(),daily=[],quarters=[]
  const quartersWithTrades=[
    ['2021-10',['01','02','03','06','07','08','09'].map(d=>'2021-12-'+d)],
    ['2024-07',[16,17,18,19,20].map(d=>'2024-09-'+d)],
    ['2026-10',['2026-12-11','2026-12-18']]
  ]
  for(const [quarter,dates] of quartersWithTrades){
    const days=dates.map(tradeDate=>{
      const early=tradeDate<'2024-09-16'
      const row=i=>[i*5,10,12,9,11,1]
      const overnight=early?null:Array.from({length:96},(_,i)=>row(i))
      const sip=Array.from({length:192},(_,i)=>row(96+i))
      daily.push([tradeDate,10,12,9,11,early?192:288,early?0:1])
      return {tradeDate,overnight,sip}
    })
    const file=JSON.stringify({...header,quarter,days})
    map.set(branch+symbol+'.'+quarter+'.json',file)
    quarters.unshift([quarter,createHash('sha256').update(file).digest('hex')])
  }
  map.set(branch+symbol+'.json',JSON.stringify({...header,first:daily[0][0],last:daily.at(-1)[0],
    overnightFrom:'2024-09-16',quarters,daily}))
  return map
}

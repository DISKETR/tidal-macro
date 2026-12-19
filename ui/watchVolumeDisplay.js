import {completeOHLC} from './watchChartModel.js'

// A display convention based on the two price endpoints, not trade direction.
// Missing price evidence is explicitly unclassified even if volume is known.
export function volumeDirection(bar){
  return !completeOHLC(bar)?'unclassified':bar.close>=bar.open?'up':'down'
}

const steps=[10,9,8,7.5,6,5,4,3.5,3,2.5,2,1.75,1.5,1.25,1]
export function volumeAxisTicks(max,observed,minHalfRatio=0){
  if(!Number.isFinite(max)||!(max>0))return observed?[0]:[]
  if(max<1)return [0]
  if(max<2)return [1,0]
  const half=Math.floor(max/2)
  let power=10**Math.floor(Math.log10(half))
  if(power>half)power/=10
  const step=steps.map(n=>Math.floor(n*power)).find(n=>n<=half&&n>0)??1
  return step/max>=minHalfRatio?[2*step,step,0]:[2*step,0]
}

const intFmt=new Intl.NumberFormat('en-US',{maximumFractionDigits:0})
export function volumeAxisLabel(value,options){
  // Unusually large input still has bounded label width. Nice ticks have up
  // to two meaningful digits; report an integer mantissa, not fractional shares.
  if(value>=1e15){
    const [mantissa,power]=value.toExponential(2).split('e')
    const digits=mantissa.replace('.','').replace(/0+$/,'')
    return digits+'e'+(Number(power)+1-digits.length)
  }
  for(const [scale,unit] of [[1e12,'T'],[1e9,'B'],[1e6,'M'],[1e3,'K']]){
    // A terminal tick can use e.g. 12.5M without rounding away any shares.
    if(options?.terminal&&value>=scale&&value%(scale/100)===0)return (value/scale)+unit
    if(value>=scale&&value%scale===0)return intFmt.format(value/scale)+unit
  }
  return intFmt.format(value)
}

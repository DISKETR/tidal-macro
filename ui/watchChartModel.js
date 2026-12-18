import {num} from './watchlist.js'
const minute=60000,day=minute*1440
// A break only means no line is drawn over a span without observations;
// it does not imply the exchange was trading or the connection failed.
const limits={'1D':minute*2,'1W':minute*10,'1M':day*5,'3M':day*5,'6M':day*5,YTD:day*5,'1Y':day*5,'5Y':day*14,ALL:day*65}
export const chartGap=(a,b,range)=>b-a>(limits[range]||2*minute)
export function completeOHLC(b){
  return [b.open,b.high,b.low,b.close].every(n=>num(n)&&n>0)&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)
}
export function compactBars(xs,range,limit=350){
  if(!xs.length)return []
  const size=Math.max(1,Math.ceil(xs.length/limit)),out=[];let batch=[],start=null
  const send=()=>{
    if(!batch.length)return
    const first=batch[0],last=batch.at(-1),ok=batch.every(completeOHLC)
    out.push({...last,open:ok?first.open:null,high:ok?Math.max(...batch.map(b=>b.high)):null,low:ok?Math.min(...batch.map(b=>b.low)):null,
      volume:batch.every(b=>num(b.volume)&&b.volume>=0)?batch.reduce((v,b)=>v+b.volume,0):null,gapBefore:start,timeStart:first.time});batch=[];start=false
  }
  xs.forEach((b,i)=>{
    const gap=i>0&&chartGap(Date.parse(xs[i-1].time),Date.parse(b.time),range)
    if(gap||batch.length>=size){send();start=gap}
    // Preserve the actual first close: the range line and coloring share the same anchor.
    batch.push(b);if(i===0)send()
  });send();return out
}
export function quoteChartBaseline(history,quote) {
  return history?.range==='1D'&&quote?.source==='alpaca'&&quote.feed==='iex'&&history.source===quote.source&&history.feed===quote.feed&&
    /^\d{4}-\d{2}-\d{2}$/.test(history.tradingDate||'')&&history.tradingDate===quote.tradingDate&&
    /^\d{4}-\d{2}-\d{2}$/.test(quote.baselineDate||'')&&quote.baselineDate<history.tradingDate&&num(quote.previousClose)&&quote.previousClose>0?quote.previousClose:null
}
export function lineBasis(range,previous,first){return range==='1D'&&num(previous)&&previous>0?previous:first}

export function chartSelection(b,symbol,range,kind){
  if(!b)return null
  return {symbol,range,kind,first:Date.parse(b.timeStart||b.time),last:Date.parse(b.time)}
}
export function checkedChartSelection(samples,pick,symbol,range,kind){
  const same=pick?.symbol===symbol&&pick?.range===range&&pick?.kind===kind
  const acceptable=b=>kind==='candles'?completeOHLC(b):kind!=='volume'||(num(b.volume)&&b.volume>=0)
  const eligible=samples.filter(acceptable)
  const index=same&&!pick.unavailable?eligible.findIndex(b=>Date.parse(b.time)===pick.last&&Date.parse(b.timeStart||b.time)===pick.first):-1
  return {same,index,eligible,bar:eligible[index]||null}
}

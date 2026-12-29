// A trailing calendar window. Clamp month ends before dropping the boundary day.
export function chartWindow(rows,index,months) {
  if (!rows[index]) return []
  const end=new Date(rows[index].date+'T00:00:00Z')
  const boundary=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-months+1,0))
  boundary.setUTCDate(Math.min(end.getUTCDate(),boundary.getUTCDate()))
  const cutoff=boundary.toISOString().slice(0,10)
  let first=index
  while (first>0 && rows[first-1].date>cutoff) first--

  function mean(i,n) {
    if (i+1<n) return null
    let total=0
    for (let j=i-n+1;j<=i;j++) total+=rows[j].close
    return total/n
  }
  return rows.slice(first,index+1).map((row,k)=>({
    ...row,index:first+k,ma5:mean(first+k,5),ma20:mean(first+k,20)
  }))
}

export function chartScale(points,width) {
  const values=points.flatMap(p=>[p.low,p.high,p.ma5,p.ma20]).filter(Number.isFinite)
  const lo=Math.min(...values),hi=Math.max(...values)
  const pad=Math.max((hi-lo)*.06,.02)
  const min=lo-pad,max=hi+pad
  const ticks=Array.from({length:5},(_,i)=>max-(max-min)*i/4)
  const volume=Math.max(1,...points.map(p=>p.volume))
  const right=width-56
  const step=Math.min(24,right/points.length)
  const start=right-step*points.length
  return {
    ticks,right,step,volume,
    x:i=>start+(i+.5)*step,
    y:value=>14+180*(max-value)/(max-min),
    hit:px=>Math.min(points.length-1,Math.max(0,Math.floor((px-start)/step)))
  }
}

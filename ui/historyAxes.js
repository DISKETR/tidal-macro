// The chart renderer computes its numeric ticks after laying out its axis.
// Formatting the shortest round-trippable decimal of EACH tick retains the
// precision of the actual step (including very small or very large domains)
// rather than collapsing different ticks into the same "20.1M" or "35k".
export function numericTick(value) {
  if (!Number.isFinite(value)) return '—'
  const text=String(value)
  if (text.includes('e')) return text
  const [integer,fraction]=text.split('.')
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(fraction ? '.'+fraction : '')
}

const iso=/^\d{4}-\d\d-\d\d$/

export function historyDateLabel(dates) {
  if (dates.length<2 || !dates.every(d=>iso.test(d))) return date=>date
  const crossesYear=dates[0].slice(0,4)!==dates.at(-1).slice(0,4)
  if (!crossesYear) return date=>date.slice(5).replace('-','/')
  const monthly=dates.every(d=>d.endsWith('-01'))
  return monthly ? date=>date.slice(0,7) : date=>date
}

// A category axis spaces actual observations equally. Use the middle actual
// sample of each calendar year so a truncated first/last year is not omitted
// just because ECharts' usual fixed interval steps over it. Never fill absent years.
export function historyYearMarks(dates) {
  if (dates.length<2 || !dates.every(d=>iso.test(d))) return []
  const marks=[]
  for(let start=0; start<dates.length;){
    const year=dates[start].slice(0,4)
    let end=start+1
    while(end<dates.length && dates[end].startsWith(year+'-')) end++
    marks.push({year,index:Math.floor((start+end-1)/2)})
    start=end
  }
  return marks.length>1 ? marks : []
}

// Exceptionally sparse or unbalanced years may be adjacent even on a large
// plot. Give these cases a year index even if label collision avoidance activates.
export function closelySpacedYears(marks,count) {
  const fraction=marks.length>3 ? .1 : .25
  return marks.some(({index},i)=>i>0 && (index-marks[i-1].index)/(count-1)<fraction)
}

export function historyAxes(xAxis,yAxis) {
  const marks=historyYearMarks(xAxis.data)
  const major=new Set(marks.map(({index})=>index))
  // Keep year and month together at wide spacing. Stacking them for four or
  // more years fits their natural width into mobile charts as well.
  const format=marks.length>3 ? date=>date.slice(0,4)+'\n'+date.slice(5,7) : historyDateLabel(xAxis.data)
  return {
    grid:{top:16,right:20,bottom:10,left:8,containLabel:true},
    xAxis:{...xAxis,axisLabel:{...xAxis.axisLabel,fontSize:12,margin:14,hideOverlap:true,
      // Keep all three ISO dates on one line. At 320px the system UI face
      // can need 72px per label where the centres are only 70px apart.
      ...(marks.length===3 ? {fontFamily:'Arial, sans-serif'} : {}),
      ...(marks.length ? {interval:index=>major.has(index)} : {}), formatter:format}},
    yAxis:{...yAxis,axisLabel:{...yAxis.axisLabel,fontSize:12,hideOverlap:true,formatter:numericTick}},
  }
}

const periods=[30,90,365,1800]
export function availablePeriods(count) {
  const groups=new Map()
  for (const requested of periods) {
    const size=Math.min(count,requested)
    if (!groups.has(size)) groups.set(size,[])
    groups.get(size).push(requested)
  }
  return [...groups].map(([size,requests])=>({size,requests}))
}

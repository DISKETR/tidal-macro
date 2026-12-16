export function expandFrozenMarket(payload) {
  const bad=()=>{throw new TypeError('Invalid embedded market package')}
  const own=Object.hasOwn,integer=Number.isSafeInteger
  const obj=v=>v && typeof v==='object' && !Array.isArray(v)
  if (!Array.isArray(payload) || payload.length!==5 ||
      payload[0]!=='tidal-market-date-ref' || payload[1]!==2) bad()
  const [,,dates,keys,market]=payload
  if (!Array.isArray(dates) || dates.length>65536 ||
      !Array.isArray(keys) || keys.length>1024 ||
      !obj(market) || !own(market,'series') || !obj(market.series)) bad()
  for (let i=0;i<dates.length;i++) {
    const date=dates[i]
    if (typeof date!=='string' || !/^\d{4}-\d\d-\d\d$/.test(date) || (i && date<=dates[i-1])) bad()
    const t=Date.parse(date)
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0,10)!==date) bad()
  }
  const seen=new Set(),seriesById={...market.series}
  let total=0
  for (const id of keys) {
    if (typeof id!=='string' || seen.has(id) || !own(market.series,id)) bad()
    seen.add(id)
    const series=market.series[id]
    if (!obj(series) || !own(series,'points')) bad()
    const chunk=series.points
    if (!Array.isArray(chunk) || chunk.length!==2) bad()
    const [runs,rows]=chunk
    if (!Array.isArray(runs) || !Array.isArray(rows) || (total+=rows.length)>2000000 ||
        runs.length%2 || runs.length>2*rows.length) bad()
    const points=new Array(rows.length)
    let pos=0,converted=0
    for (let i=0;i<runs.length;i+=2) {
      const first=runs[i],length=runs[i+1]
      if (!integer(first) || !integer(length) || first< -1 || length<1 ||
          length>rows.length-pos || (first>=0 && (first>=dates.length || length>dates.length-first))) bad()
      // Adjacent dictionary indexes need not be adjacent calendar days.
      if (first===-1) {
        for (let j=0;j<length;j++,pos++) points[pos]=rows[pos]
      } else {
        for (let j=0;j<length;j++,pos++) points[pos]=[dates[first+j],rows[pos]]
        converted+=length
      }
    }
    if (pos!==rows.length || !converted) bad()
    seriesById[id]={...series,points}
  }
  // The key list and the point-slot encoding are a two-way contract.
  // An unlisted array could be an orphaned compressed [runs, rows] or two
  // unusual legacy rows; do not guess. Literal slots are marked explicitly,
  // even for null or an empty array. Only actual absence needs no marker.
  for (const [id,series] of Object.entries(market.series)) {
    if (seen.has(id) || !obj(series) || !own(series,'points')) continue
    const slot=series.points
    if (!obj(slot) || Object.keys(slot).length!==1 || !own(slot,'literal')) bad()
    seriesById[id]={...series,points:slot.literal}
  }
  return {...market,series:seriesById}
}

// Public close review only. Match NVDA_Reserach 3428ead horizonReview and
// environmentReview without feeding any outcome back into the close signal.
const periods=[1,3,5]
const regimes=['上涨趋势','下跌趋势','震荡','恐慌','未分类']
const directions=['偏多','偏空']
const counts=()=>({total:0,hit:0,flat:0,failed:0})
const percent=(hit,total)=>total ? 100*hit/total : null

function count(target,h,origin) {
  target.total++
  if (h.verdict==='同向') target.hit++
  if (h.verdict==='持平') target.flat++
  // A recovered close can be both a hit and a breach at this horizon.
  if (h.breach>origin && h.breach<=h.date) target.failed++
}

function checkpoint(entry,n,asOf) {
  const h=entry.horizons.find(item=>item.n===n)
  if (!Number.isFinite(h?.ret) || !(h.date>entry.date && h.date<=asOf)) return null
  if (entry.side==='中性') return h.verdict==='不判定'?h:null
  return ['同向','反向','持平'].includes(h.verdict)?h:null
}

export function nvdaStats(journal,{mode='common',side='全部',regime='全部',n=5}={}) {
  const summary=periods.map(n=>({n,...counts()}))
  const records=[]
  const byRegime=new Map(regimes.map(regime=>[regime,directions.map(side=>({
    side,regime,...counts(),baseTotal:0,baseHit:0,segments:0
  }))]))
  const selected=periods.indexOf(n)
  let previous
  const seen=new Set()
  for (const entry of journal.entries) {
    if (entry.date>journal.asOf) break
    // Observe transitions before filtering: neutral days can continue a
    // segment, and an intervening regime can split two like-sided signals.
    const state=byRegime.has(entry.regime)?entry.regime:'未分类'
    if (state!==previous) seen.clear()
    previous=state
    const windows=periods.map(days=>checkpoint(entry,days,journal.asOf))
    const complete=windows.every(Boolean)
    const current=windows[selected]
    const directional=directions.includes(entry.side)
    if (complete && current) {
      const groups=byRegime.get(state)
      // Unknown labels stay in the signal sample but have no identifiable
      // market episode or comparable population in the original study.
      if (state!=='未分类') {
        for (const group of groups) {
          group.baseTotal++
          if (group.side==='偏多'?current.ret>0:current.ret<0) group.baseHit++
        }
      }
      if (directional) {
        const group=groups.find(g=>g.side===entry.side)
        count(group,current,entry.date)
        if (state!=='未分类' && !seen.has(entry.side)) {
          group.segments++
          seen.add(entry.side)
        }
      }
    }
    if (!directional || (mode!=='each' && !complete) ||
        (side!=='全部' && entry.side!==side) || (regime!=='全部' && state!==regime)) continue
    windows.forEach((h,i)=>{if (h) count(summary[i],h,entry.date)})
    if (current) records.push(entry)
  }
  const groups=[...byRegime.values()].flat()
  for (const group of groups) group.baseRate=percent(group.baseHit,group.baseTotal)
  for (const row of [...summary,...groups]) row.rate=percent(row.hit,row.total)
  return {summary,records:records.reverse(),groups}
}

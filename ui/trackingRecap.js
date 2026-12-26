export const outcomes=Object.freeze({confirmed:'符合判断',missed:'判断失误',unclear:'证据不足'})
export const mistakes=Object.freeze({
  signal:'信号识别',mechanism:'传导逻辑',timing:'时间窗口',
  counterexample:'忽略反例',data:'数据口径',other:'其他'
})

const exercises={
  signal:'写下信号成立的阈值，再对照当时的读数。',
  mechanism:'把判断拆成因果步骤，找出第一处缺少证据的推断。',
  timing:'对照原定期限和实际观测时间，重新估计信号的滞后。',
  counterexample:'找出当时可以核实的一条反例，写清何时应放弃判断。',
  data:'核对来源、单位与观测日期，用同一口径重算变化。',
  other:'对照原判断与复查结论，写下一条下次可执行的检查。'
}

// Read validated tracking rows only. Each continuation sets its own deadline.
// An unclassified note never replaces an earlier classified review.
export function recap(judgments,now) {
  const counts=Object.fromEntries(Object.keys(mistakes).map(key=>[key,0]))
  const summary={total:0,confirmed:0,missed:0,unclear:0,counts,priority:null,reason:'',exercise:''}
  const latest=new Map()
  let firstDue=Infinity
  for (const row of judgments) {
    let due=row.reviewAt,last
    for (const review of row.reviews) {
      if (review.createdAt>now) break
      if (review.audit && review.createdAt>=due) last=review
      due=review.nextAt
    }
    if (due!==null && due<=now && due<firstDue) {
      firstDue=due
      summary.priority=row
    }
    if (!last) continue
    const {outcome,mistake}=last.audit
    summary.total++
    summary[outcome]++
    if (outcome==='confirmed') continue
    if (outcome==='missed') counts[mistake]++
    const key=outcome==='missed' ? mistake : 'unclear'
    if (!latest.has(key) || latest.get(key).at<last.createdAt)
      latest.set(key,{row,at:last.createdAt})
  }
  if (summary.priority) {
    summary.reason='这条判断最早到期，建议先核对。'
    summary.exercise='对照事前证据和失效条件，检查到期后的实际变化。'
  } else if (summary.missed) {
    const highest=Math.max(...Object.values(counts))
    let recent=-Infinity
    for (const [key,item] of latest) {
      if (counts[key]!==highest || item.at<=recent) continue
      recent=item.at
      summary.priority=item.row
      summary.reason='「'+mistakes[key]+'」有 '+highest+' 条误判，建议复习最近一例。'
      summary.exercise=exercises[key]
    }
  } else if (summary.unclear) {
    summary.priority=latest.get('unclear').row
    summary.reason='上次核对这条判断时证据不足。'
    summary.exercise='列出缺少的观测日期和来源，确认是否已有新数据。'
  }
  return summary
}

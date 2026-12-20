// The news subscription status belongs to the saved batch. Historical
// events added to the list independently cannot prove a successful fetch.
export function newsCoverage(feed,batchState,source='全部来源') {
  if (batchState==='pending') return '正在核对新闻来源，当前显示保留快照。'
  const failed=Object.entries(feed?.sources??{})
    .filter(([name,record])=>(source==='全部来源'||source===name)&&record?.ok===false)
    .map(([name])=>name)
  const local=batchState!=='synced'
  if (!failed.length) return local?'正在显示保留的新闻快照，尚未确认最新更新。':''
  const label=local?'保留快照中，'+failed.join('、')+' 未更新':failed.join('、')+' 本批未更新'
  return label+'。相关条目为历史收录，不代表最新消息。'
}

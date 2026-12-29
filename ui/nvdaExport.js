// Keep the public journal schema explicit. Never serialize arbitrary entry fields.
function quote(value) {
  let text=String(value??'').replace(/[\t\r\n]+/g,' ')
  if (typeof value==='string' && /^\s*[=@+−＋－＝＠-]/u.test(text)) text="'"+text
  return '"'+text.replaceAll('"','""')+'"'
}

const periods=[1,3,5]
const labels=['日期','NVDA涨跌(%)','方向验证','首次收盘失效日']
function outcome(h) {
  return [h.date,h.ret,h.verdict,h.breach]
}

function nvdaCsv(records,{asOf,n,mode,side,regime,groups,filterLabel}) {
  const filter=groups?'全部':filterLabel || '全部'
  const filterPeriod=filter==='全部'?'':'T+'+(regime==='全部'?5:n)
  const rows=[['研判日','验证截止日','收盘价(USD)','方向','研判日市场环境','研判主因','参与条件','失效条件','失效价(USD)',
    '统计口径','筛选方向','筛选环境',...periods.flatMap(d=>labels.map(label=>'T+'+d+' '+label)),
    '所选周期',...labels.map(label=>'所选周期'+label),'截至所选周期收盘失效']]
  if (groups) rows[0].push('分组样本数','分组同向数','分组同向率(%)','分组收盘失效数','行情段数','基准样本数','基准同向数','基准同向率(%)')
  rows[0].push('筛选结果','筛选周期')
  for (const entry of records) {
    const {date,close,side:direction,regime:market,reason,condition,invalid,stop,horizons}=entry
    const checkpoints=periods.map(d=>horizons.find(h=>h.n===d))
    const selected=checkpoints[periods.indexOf(n)]
    if (!date || date>asOf || checkpoints.some(h=>!h || h.date>asOf || h.breach>asOf) ||
        !Number.isFinite(selected.ret)) throw new Error('验证日期或周期无效')
    const row=[date,asOf,close,direction,market,reason,condition,invalid,stop,
      !groups && mode==='each'?'各自到期':'同批起点',groups?'全部':side,groups?'全部':regime,
      ...checkpoints.flatMap(outcome),'T+'+n,...outcome(selected),
      selected.breach?'已触发':Number.isFinite(stop)?'未触发':'缺数据']
    if (groups) {
      const g=groups.find(item=>item.side===direction && item.regime===market)
      row.push(g.total,g.hit,g.rate,g.failed,...(market==='未分类'?[null,null,null,null]:[g.segments,g.baseTotal,g.baseHit,g.baseRate]))
    }
    row.push(filter,filterPeriod)
    rows.push(row)
  }
  return '\uFEFF'+rows.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n'
}

export function downloadNvda(records,options) {
  if (!records?.length || !options?.asOf || !periods.includes(options.n)) return false
  try {
    const csv=nvdaCsv(records,options)
    const link=document.createElement('a')
    const href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
    try {
      link.href=href
      link.download='NVDA-'+(options.groups?'全部分组':'逐日验证')+'-'+options.asOf+'-T+'+options.n+'.csv'
      link.click()
      return true
    } finally {
      setTimeout(()=>URL.revokeObjectURL(href),1000)
    }
  } catch {
    return false
  }
}

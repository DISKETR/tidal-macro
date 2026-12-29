import {nvdaJournal} from './nvdaJournal.js'
import {nvdaStats} from './nvdaStats.js'
import {createNvdaEnvironment} from './nvdaEnvironment.jsx'
import {downloadNvda} from './nvdaExport.js'

const pageSize=8
const results=[
  ['all','全部'],['breached','期间收盘失效'],['regained','失效后期末同向'],['intact','未失效且同向'],
  ['faded','T+1 同向，T+5 反向'],['reversed','T+1 反向，T+5 同向']
]
function matches(entry,path,period) {
  const end=entry.horizons.find(h=>h.n===period)
  if (!end) return false
  const same=end.verdict==='同向'
  if (path==='faded') return entry.horizons[0].verdict==='同向' && end.verdict==='反向'
  if (path==='reversed') return entry.horizons[0].verdict==='反向' && same
  if (!Number.isFinite(entry.stop)) return false
  if (path==='breached') return !!end.breach
  return same && (path==='regained'?!!end.breach:!end.breach)
}
const percent=value=>Number.isFinite(value)?value.toFixed(1)+'%':'—'
const price=value=>Number.isFinite(value)?'$'+value.toFixed(2):'缺测'
const move=value=>Number.isFinite(value)?(value>0?'+':'')+
  (value!==0 && Math.abs(value)<.005?value.toPrecision(2):value.toFixed(2))+'%':'—'

export function createNvdaJournal(React) {
  const Environment=createNvdaEnvironment(React)

  function Record({entry,n,onReview}) {
    const result=entry.horizons.find(h=>h.n===n)
    return <article className="njRecord" data-date={entry.date}>
      <div className="njOrigin">
        <b>{entry.date}</b><strong>{entry.side}</strong><span>{entry.regime}</span>
        <small>收盘 {price(entry.close)} · 固定失效位 {price(entry.stop)}</small>
      </div>
      <div className="njOutcomes">
        {entry.horizons.map(h=><div key={h.n} data-n={h.n} data-selected={n===h.n}>
          <small>T+{h.n} {h.verdict}</small>
          <b>{move(h.ret)}</b>
          <small>{h.date || '—'}</small>
        </div>)}
      </div>
      <div className="njBreach">
        <span>T+{n} 内{result?.breach?'首次收盘失效 '+result.breach:
          Number.isFinite(entry.stop)?'未触发失效':'失效位缺测'}</span>
        <button type="button" onClick={()=>onReview(entry.date)}>回看研判日</button>
      </div>
      <details>
        <summary>研判依据</summary>
        <p>{entry.reason}</p>
        <p>确认条件 · {entry.condition}</p>
        <p>失效条件 · {entry.invalid}</p>
        {entry.horizons.map(h=><p key={h.n}>T+{h.n} · {h.date || h.verdict} · {h.breach?'首次收盘失效 '+h.breach:
          Number.isFinite(h.ret) && Number.isFinite(entry.stop)?'未触发失效':'无法核对'}</p>)}
      </details>
    </article>
  }

  return function Journal({rows,date,pending,status,onReview}) {
    const [market,setMarket]=React.useState(false)
    const [scope,setScope]=React.useState('common')
    const [direction,setDirection]=React.useState('全部')
    const [picked,setPicked]=React.useState(null)
    const [path,setPath]=React.useState('all')
    const switchView=next=>{if (market!==next) {setMarket(next);setPath('all')}}
    const switchScope=next=>{if (scope!==next) {setScope(next);setPath('all')}}
    const [n,setN]=React.useState(5)
    const [cursor,setCursor]=React.useState(null)
    const [message,setMessage]=React.useState(null)
    const heading=React.useRef(null)
    const journal=React.useMemo(()=>nvdaJournal(rows,date),[rows,date])
    const common=React.useMemo(()=>market?nvdaStats(journal,{mode:'common',n}):null,[journal,market,n])
    const recent=common?.records.find(r=>r.regime!=='未分类') || common?.records[0]
    const active=common?.groups.find(g=>g.total && g.side===picked?.side && g.regime===picked?.regime)
    const group=market?(active || recent):null
    const side=market?(group?.side || '全部'):direction
    const regime=group?.regime || '全部'
    const mode=market?'common':scope
    const stats=React.useMemo(()=>nvdaStats(journal,{mode,side,regime,n}),[journal,mode,side,regime,n])
    const {summary}=stats
    const period=market?n:5
    const records=React.useMemo(()=>path==='all'?stats.records:
      stats.records.filter(entry=>matches(entry,path,period)),[stats,path,period])
    const resultLabel=results.find(([id])=>id===path)?.[1] || '全部'
    const count=Math.ceil(records.length/pageSize)
    const page=cursor?.records===records?cursor.page:0
    const start=page*pageSize
    const changePage=next=>{
      setCursor({records,page:next})
      heading.current?.focus({preventScroll:true})
      heading.current?.scrollIntoView({block:'start'})
    }
    const exportCsv=all=>{
      const filterLabel=all?'全部':resultLabel
      const options={asOf:journal.asOf,n,mode,side,regime,filterLabel}
      const ok=all?downloadNvda(common.records,{...options,side:'全部',regime:'全部',groups:common.groups})
        :downloadNvda(records,options)
      setMessage({records,text:ok?'已发起 CSV 下载。':'下载未启动，请检查浏览器设置后重试。'})
    }
    const toggle=(value,label,current,choose)=><button key={value} type="button" aria-pressed={current===value}
      onClick={()=>choose(value)}>{label}</button>
    return <section className="nvJournal" aria-label="逐日验证">
      <div className="njBar">
        <div className="njChoice" role="group" aria-label="验证视图">
          {toggle(false,'逐日记录',market,switchView)}
          {toggle(true,'市场环境',market,switchView)}
        </div>
        {status || <small>{journal.asOf?'验证截至 '+journal.asOf:'暂无可验证日线'} · 美东收盘</small>}
      </div>
      {date && journal.asOf && date!==journal.asOf &&
        <p className="njWarning">{date} 收盘缺档，仅核对至 {journal.asOf}。</p>}
      <div className="njPanel">
        {market?<p>市场环境固定使用同批起点。选择环境组可核对下方记录。</p>:
          <div className="njBar">
            <div className="njChoice" role="group" aria-label="到期口径">
              {toggle('common','同批起点',scope,switchScope)}
              {toggle('each','各自到期',scope,switchScope)}
            </div>
            <div className="njChoice" role="group" aria-label="研判方向">
              {['全部','偏多','偏空'].map(d=>toggle(d,d,direction,setDirection))}
            </div>
          </div>}
        <div className="njSummary" role="group" aria-label="验证周期">
          {summary.map(s=><button type="button" key={s.n} aria-label={'T+'+s.n} aria-describedby={'nj-stats-'+s.n} aria-pressed={n===s.n}
            onClick={()=>setN(s.n)}>
            <span>T+{s.n}</span><strong>{percent(s.rate)}</strong>
            <span id={'nj-stats-'+s.n}>同向 {s.hit} / {s.total}</span><small><span>持平 {s.flat}</span> <span>失效 {s.failed}</span></small>
          </button>)}
        </div>
        <p className="njCaption">{market && group && group.side+' · '+group.regime+' · '}
          {mode==='common'?'统计基于 '+stats.records.length+' 条 · 三个周期均已到期':'各周期独立统计到期记录，分母可能不同。'}</p>
      </div>
      {market && <Environment groups={common.groups} n={n} side={side} regime={regime}
        onPick={(side,regime)=>setPicked({side,regime})}/>}
      <section className="njPanel njRecords">
        <div className="njBar">
          <h2 ref={heading} tabIndex={-1}>研判明细 · T+{n}</h2>
          {mode==='common' && <label className="njFilter">筛选结果 · T+{period}
            <select aria-label="筛选结果" value={path} onChange={e=>setPath(e.target.value)}>
              {results.slice(0,market?4:6).map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </select>
          </label>}
          <div className="njExports">
            <button type="button" aria-describedby="nj-export-scope" disabled={!records.length} onClick={()=>exportCsv(false)}>导出列表</button>
            {market && <button type="button" disabled={!common.records.length} onClick={()=>exportCsv(true)}>导出全部分组</button>}
          </div>
        </div>
        <div className="njCaption njScope">
          <span role="status">{side==='全部'?'方向不限':side} · {market?regime+' · ':''}
            {mode==='common' && path!=='all' && 'T+'+period+' '+resultLabel+' · '}
            {records.length}{mode==='common' && '/'+stats.records.length} 条
            {count>0 && ' · 第 '+(page+1)+'/'+count+' 页'}
            {message?.records===records && ' · '+message.text}</span>
          <span id="nj-export-scope">导出{path==='all'?'当前列表':'筛选结果'}，含全部分页</span>
        </div>
        {records.length?records.slice(start,start+pageSize).map(entry=>
          <Record key={entry.date} entry={entry} n={n} onReview={onReview}/>):
          <p>{pending?'正在核对日线…':!journal.asOf?'缺少可验证的日线，请重试。':'当前筛选暂无符合条件的到期样本。'}</p>}
        {count>1 && <div className="njPager">
          <button type="button" disabled={!page} onClick={()=>changePage(page-1)}>上一页</button>
          <span>{page+1} / {count}</span>
          <button type="button" disabled={page+1>=count} onClick={()=>changePage(page+1)}>下一页</button>
        </div>}
      </section>
      <p className="njCaption">按当前公开日线回算，前 20 个交易日用于预热。偏多后收涨、偏空后收跌记同向。
        持平计入分母，不算同向。未到期、缺数据和中性判断不纳入同向率。
        失效位固定在研判日，仅收盘严格越线记失效，期末仍按原方向核对。历史修订与样本重叠会影响结果。
        这里只验证量价方向，不含个人判断，不代表真实盈亏。</p>
    </section>
  }
}

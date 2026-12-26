import {fmt,names} from '../lib/research.ts'
import {sourceUrl} from './evidence.js'
import {revealFocus} from './focus.js'
import {storyObservation} from './eventContext.js'
import {newsWindow} from './newsWindow.js'

const name=(id,market)=>market?.[id]?.name || names[id] || id

export function createStoryMarket({React,Chart,Source}) {
  function Interval({kind,title,row}) {
    const change=row && (Number(row.change.toFixed(2)) || 0)
    return <div data-interval={kind}>
      <div className="newsIntervalHead">
        <b>{title}</b>
        {row ? <strong>{change>0?'+':''}{fmt(change)}{row.unit==='bp'?' bp':'%'}</strong> : <span>暂缺</span>}
      </div>
      {row && <div className="newsEndpoints">
        <span><time dateTime={row.from}>{row.from}</time>{fmt(row.start)}</span>
        <span aria-hidden="true">→</span>
        <span><time dateTime={row.to}>{row.to}</time>{fmt(row.end)}</span>
      </div>}
    </div>
  }

  return function StoryMarket({m,story,context,now}) {
    const id=context.asset
    const s=m?.[id]
    const {date,points,hasDate,status,gapDays,cutGap}=React.useMemo(()=>storyObservation(id,s,story.iso,now),[id,s,story.iso,now])
    const comparison=React.useMemo(()=>newsWindow(id,s,story.iso,now),[id,s,story.iso,now])
    if (!comparison.date) return null
    return <section className="panel storyMarket" onFocus={e=>revealFocus(e.target)}>
      <div className="head row">
        <h2>相关行情 · 日线</h2>
        <select aria-label="相关资产" value={id} onChange={e=>context.change({asset:e.target.value})}>
          {context.assets.map(key=><option key={key} value={key}>{name(key,m)}</option>)}
        </select>
      </div>
      <div className="newsWindow" data-news-window={id} aria-live="polite" aria-atomic="true">
        <div className="newsWindowTitle">
          <b>{id==='us2y'?'收益率':'收盘'}对照{s?.unit && '（'+s.unit+'）'}</b>
          <span>报道日 {comparison.date} UTC</span>
        </div>
        <div className="newsIntervals">
          <Interval kind="before" title="报道日前" row={comparison.before}/>
          <Interval kind="across" title="跨报道日" row={comparison.across}/>
        </div>
        <small>两段均排除报道日，涨跌不代表因果。{id==='us2y' && ' bp 为基点。'}</small>
        {comparison.notice && <small>{comparison.notice}</small>}
      </div>
      <p role="status">
        {date ? <>新闻发布时间所在 UTC 日期 <time dateTime={date}>{date}</time>。日线不能确定消息与交易顺序。</>
          : '新闻发布时间待核实，暂不能对照日线。'}
        {!points.length ? <> {name(id,m)} 缺少该事件附近可核实的日线。可切换相关资产，或等待同步恢复。</>
          : !hasDate ? ' 同日观测未收录。' : ''}
        {points.length===1 && <> 仅 1 个邻近观测：{points[0][0]}，{fmt(points[0][1])} {s?.unit}。样本不足，不连线。</>}
        {points.length>1 && <> 图中日期 {points[0][0]} 至 {points.at(-1)[0]}，共 {points.length} 个观测，
          最大间隔 {gapDays} 个自然日（含非交易日）。</>}
        {cutGap && ' 已断开超过 7 天的空窗，不用其他时期的数据补线。'}
      </p>
      {status && <small>当前来源快照状态：{status}。</small>}
      {points.length>1 && <div data-story-plot=""><Chart dates={points.map(p=>p[0])} values={[points.map(p=>p[1])]}
        labels={[name(id,m)]} h={190}/></div>}
      {points.length>0 && (sourceUrl(s?.url) ? <Source m={m} id={id}/> : <small>来源链接待核实</small>)}
    </section>
  }
}

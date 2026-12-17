import {fmt} from '../lib/research.ts'
import {bjTime,validDay} from './freshness.js'
import {signedReadingClass} from './signedInk.js'

export function createObservationView(React) {
  function Times({record:r}) {
    return <small className="observationTimes">
      {r.asOf && !validDay(r.asOf) && <>源端 {bjTime(r.asOf)} · </>}
      采集标记 {bjTime(r.retrievedAt)} · 行情批次 {bjTime(r.snapshotAt)}（北京时间）
    </small>
  }

  function IndexNote({record}) {
    return record.key==='vix' && <small className="observationTimes">
      VIX 为 Yahoo Finance 快照，不代表 Cboe 官方逐日收盘。
    </small>
  }

  function Reading({record:r,item}) {
    const value=item.points.at(-1)?.[1]
    const move=r.cached || r.previous ? '缓存历史变化'
      : r.usable ? r.provisional ? '盘中相邻变化' : '相邻变化' : '历史变化'
    const cutoff=r.points.at(-1)?.[0]
    return <div className="assetReading" data-observation={r.key}>
      <div className="quoteCondition">
        <span>观测 · {r.period}</span>
        <b className={!r.usable ? 'trustWarning' : ''}>{r.label}</b>
      </div>
      <strong className="big">{r.issue ? '—' : fmt(value,r.key==='funding'?6:2)} {item.unit}</strong>
      {r.reason ? <p>变化 — · {r.reason}</p> : <p>
        {move} <b className={signedReadingClass(r.delta)}>{r.delta}</b>
        {' · '}{r.from} → {r.date}
      </p>}
      {cutoff && cutoff!==r.date && <p className="trustWarning">仅展示截至 {cutoff} 的历史序列。</p>}
      {!cutoff && <p className="trustWarning">没有可核对的历史读数。</p>}
      <Times record={r}/>
      <IndexNote record={r}/>
      {r.points.length!==item.points.length && <small>图表只列可核对的观测；CSV 保留来源的原始记录。</small>}
    </div>
  }

  function Provenance({record:r}) {
    return <div className="quoteProvenance" data-observation={r.key}>
      <span>{r.name} · 观测 {r.period} · <b className={!r.usable?'trustWarning':''}>{r.label}</b></span>
      <Times record={r}/>
      <IndexNote record={r}/>
    </div>
  }
  return {Times,Reading,Provenance}
}

import {fmt,signed} from '../lib/research.ts'
import {bjTime} from './freshness.js'
import {conditions} from './conditions.js'

const digits=row=>row.frequency==='周度' ? 3 : row.unit==='千人' ? 0 : row.frequency==='月度' ? 1 : 2
const reading=(row,value)=>fmt(value,digits(row))+row.unit
const delta=row=>signed(row.change,row.changeUnit==='基点' ? 0 : digits(row),row.changeUnit)

export function createConditions(React) {
  function Evidence({row,group}) {
    return <div className="conditionEvidence" data-metric={row.key}>
      <b>{row.label} · {row.period}</b>
      {row.issue ? <p>{row.issue}，暂停判读。</p> : <>
        <p>本期 {reading(row,row.value)}。{row.start} 基准
          {row.prior==null ? '缺失' : ' '+reading(row,row.prior)}。
          {row.gap ? row.gap+'，暂停比较。' : '变化 '+delta(row)+'。'}
          升降门槛 ±{row.step}{row.changeUnit}（含边界）。</p>
        <p>从 {row.from} 起至本期前，{group.span} 内有效 {row.n} 期，至少需 {group.minimum} 期。
          {row.percentile==null ? row.band+'，不分档。' : '历史分位 '+fmt(row.percentile,2)+'%。'}</p>
      </>}
      <span>{row.quote && <>源端 {bjTime(row.quote)}<br/></>}采集 {bjTime(row.retrieved)}（北京）</span>
      <a className="textlink" target="_blank" rel="noreferrer" href={row.url}>{row.source} ↗</a>
    </div>
  }

  function Group({group}) {
    const {id,title,status,rows,note,window}=group
    const aligned=rows[0].period===rows[1].period
    const period=id==='funds' ? '生效日 ' : rows[0].frequency==='月度' ? '统计月 ' : ''
    const warn=rows.some(r=>r.issue||r.gap) || status.startsWith('分歧')
    return <details className="condition" data-condition={id}>
      <summary>
        <span className="conditionHeader">
          <b>{title}</b><span>{aligned ? period+rows[0].period : '跨期参考'}</span>
        </span>
        <span className={'conditionState'+(warn?' caution':'')}>近 {window} · {status}</span>
        {rows.map(row=><span key={row.key} className="conditionLine" data-metric={row.key}>
          <span>{row.label}{!aligned && ' · '+row.period}</span>
          {row.issue ? <span className="caution">{row.issue}</span> : <>
            <b>{reading(row,row.value)}</b>
            <span>{row.band}</span>
            <span className={row.gap?'caution':''}>{row.gap || delta(row)}</span>
          </>}
        </span>)}
        <span className="conditionToggle">依据与门槛 <span aria-hidden="true">⌄</span></span>
      </summary>
      <div className="conditionBody">
        <p>{note}</p>
        {rows[0].frequency==='月度' && <p>按统计月列示，采集须在次月或之后。距今超过两个统计月暂停。数据可能修订。</p>}
        {rows.map(row=><Evidence key={row.key} row={row} group={group}/>)}
      </div>
    </details>
  }

  return function Conditions({m,now}) {
    const groups=React.useMemo(()=>conditions(m,now),[m,now])
    return <section className="panel conditions" aria-labelledby="conditionHeading">
      <div className="head row">
        <h2 id="conditionHeading">宏观与市场观察</h2>
        <small>快照 {bjTime(Object.values(m).find(s=>s?.snapshotAt)?.snapshotAt)} 北京时间</small>
      </div>
      <p className="desc">水平看各自的历史分位，升降看标明区间的净变化。各组跨日参考，不合成经济周期评分。</p>
      <div className="conditionGrid">
        {groups.map(g=><Group key={g.id} group={g}/>)}
      </div>
      <details className="conditionMethod">
        <summary>如何读分位、变化和缺口</summary>
        <p>历史分位 =（低于本期的期数 + 同值期数的一半）÷ 有效期数。排除本期、缓存和无效值。
          ≥80% 为相对高位，≤20% 为相对低位，其余在中间区间。样本不足或历史值全相同只列读数和可核对的变化。</p>
        <p>变化以区间起点为基准。纳指和 VIX 点位保留两位小数。纳指涨跌幅按两位小数判定，其余看差值，1 基点等于 0.01 个百分点。门槛是展示规则，不代表统计显著。
          只比较同组同起止期，工作日、周三或月份缺测均暂停方向判断。未接入节假日日历，休市也可能显示缺测。</p>
        <p>日期按美国观测期标注，时刻均为北京时间，纽约切日规则另注。采集距今超过 48 小时、刷新失败或时点无法核实，受影响的读数暂停使用。
          采集时刻不等于发布时间。这里用本次快照收录的版本，无法还原各期当时可知的数据。</p>
      </details>
    </section>
  }
}

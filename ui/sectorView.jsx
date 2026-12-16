import {backTo} from './visit.js'
import {fmt,signed,palette} from '../lib/research.ts'
import {bj} from '../lib/events.ts'
import {createObservationView} from './observationView.jsx'
import {stocks} from './market.js'
import {ranges} from './state.js'
import {sectorComparison,industryGroups,stockNames,releases,horizons,checked} from './sectors.js'

const tone=n=>n>0?'pos':n<0?'neg':''
const gap=n=>signed(n,2,' 个百分点')

export function createSectors({React,Chart}) {
  const {Provenance}=createObservationView(React)
  function Evidence({result}) {
    const {inputs,fixed}=result
    return <details className="sectorSources" open={!!result.issue}>
      <summary>数据来源、交易日覆盖与拆股口径</summary>
      <p>{fixed ? '独立历史档案 · '+checked+' 核验，截止 2026-12-14，不随快照更新。'
        : '行情快照的历史序列。覆盖日期按纽约交易日。末次报价、采集、快照时间和当前时刻均须达到纽约收盘时点才纳入当日（通常 16:00，按已核验的提前收盘日调整）。'}
        只比较美元日线，来源为 Yahoo Finance 的 Close，已按拆股调整，不重复折算，不含分红再投资。</p>
      <ul>{inputs.map(s=><li key={s.key}>
        <a href={s.url+'history/'} className="textlink" target="_blank" rel="noreferrer">{s.symbol} 历史日线 ↗</a>
        <span>{s.issue || (s.dates.length ? s.first+' 至 '+s.last+' · '+s.dates.length+' 日' : '暂无完整日线')}</span>
        {!fixed && <Provenance record={s.status}/>}
      </li>)}</ul>
      <p>以 QQQ 为基准，列出的是区间收益率之差。两项收益率相减得到百分点，无法单独识别个股、行业或事件的影响。
        相邻价格较大值达到较小值的 1.5 倍时暂停，可能排除真实大幅波动。拆股提示按截至核验日已查到的记录列示。
        {inputs.some(s=>s.key==='sndk') && <> SNDK 从<a className="textlink" href="https://investor.sandisk.com/news-releases/news-release-details/sandisk-celebrates-nasdaq-listing-after-completing-separation" target="_blank" rel="noreferrer">独立上市日 2025-02-24</a>起纳入。</>}</p>
      {!fixed && <p>范围以共同末日向前的自然日计，起点取范围内首个 QQQ 交易日。各标的区间内日期必须相同。
        末日错开、起点偏移或相邻交易日间隔超过 4 个自然日时暂停。未接入完整休市日历，可能漏掉提前收盘。
        旧格式无法逐日证明收盘，来源缺行时可能沿用上次盘中尾值。</p>}
    </details>
  }

  function Moves({rows,dates}) {
    const [index,setIndex]=React.useState(dates.length-1)
    const i=Math.min(index,dates.length-1)
    return <>
      <div className="sectorRows">
        {rows.map((r,j)=><article key={r.key} data-symbol={r.symbol}>
          <b><i style={{background:palette[j]}}/>{r.symbol} <small>{stockNames[r.key]}</small></b>
          <strong className={tone(r.change)}>{signed(r.change)}</strong>
          <span>{fmt(r.prices[0])} → {fmt(r.prices.at(-1))} USD</span>
          <span>{r.key==='qqq'?'纳指 100 基准':'较 QQQ '+gap(r.relative)}</span>
          {r.industry!=null && ['mu','sndk'].includes(r.key) && <span>较 SOXX {gap(r.industry)}</span>}
          {r.splits.map(([date,ratio])=><small key={date} className="sectorWarning">{date} 拆股 {ratio} · 已调整</small>)}
        </article>)}
      </div>
      <div className="row"><b>累计涨跌幅 · %</b><small>起点归零，按共同交易日绘制</small></div>
      <Chart dates={dates} values={rows.map(r=>r.values.map(v=>+v.toFixed(4)))}
        labels={rows.map(r=>r.symbol)} colors={palette.slice(0,rows.length)} unit="%" h={270} marks={false}/>
      <div className="sectorCursor">
        <div className="row">
          <label htmlFor="sector-day">逐日核对 · {dates[i]}</label>
          <div className="wrap">
            <button onClick={()=>setIndex(i-1)} disabled={!i}>前一日</button>
            <button onClick={()=>setIndex(i+1)} disabled={i===dates.length-1}>后一日</button>
          </div>
        </div>
        <input id="sector-day" type="range" min="0" max={dates.length-1} value={i}
          aria-valuetext={dates[i]} onChange={e=>setIndex(Number(e.target.value))}/>
        <div aria-live="polite">{rows.map((r,j)=><span key={r.key}>
          <b style={{color:palette[j]}}>{r.symbol}</b> {fmt(r.prices[i])} · {signed(r.values[i])}
        </span>)}</div>
      </div>
    </>
  }

  return function Sectors({m,now,selection,update,go,syncMarket}) {
    const {group,basis,sessions,through}=selection
    const days=selection.sectorDays ?? selection.days
    const result=React.useMemo(()=>sectorComparison(m,now,{...selection,days}),[m,now,group,basis,sessions,days,through])
    const {fixed,issue,dates,rows,event,baseline}=result
    return <section className="panel sectors">
      <div className="row head">
        <h2>美股行业对照</h2>
        <button className="textlink" onClick={()=>backTo('cross') || go('cross')}>返回多资产联动 ↗</button>
        {!fixed && days!==selection.days && <button className="textlink" onClick={()=>go('cross','',{days})}>
          以本区间（{ranges.get(days)}）打开联动 ↗</button>}
      </div>
      <div className="sectorGroups">
        {Object.entries(industryGroups).map(([key,item])=>
          <button key={key} aria-pressed={group===key} onClick={()=>update({group:key})}>
            <b>{item.title}</b><span>{item.keys.map(k=>stocks[k]).join(' / ')}</span>
          </button>)}
      </div>
      <div className="sectorChoices">
        <div className="seg">
          {releases.map(e=><button key={e.id} aria-pressed={basis===e.id} onClick={()=>update({basis:e.id})}>
            {e.iso.slice(0,10)} CPI</button>)}
          <button aria-pressed={!fixed} onClick={()=>update({basis:'snapshot'})}>快照区间</button>
        </div>
        <div className="seg">
          {fixed ? horizons.map(n=><button key={n} aria-pressed={sessions===n} onClick={()=>update({sessions:n})}>
            {n===1?'公布日':'第 '+n+' 日'}</button>) :
            [...ranges].map(([n,label])=><button key={n} aria-pressed={n===days} onClick={()=>update({sectorDays:n})}>{label}</button>)}
        </div>
      </div>
      {through && <div className="wrap">联动截止日 {through}
        <button className="textlink" onClick={()=>update({through:null})}>清除截止日</button></div>}
      {event ? <div className="sectorNote">
        <b>固定历史档案 · {event.title}</b>　<a className="textlink" href={event.url} target="_blank" rel="noreferrer">BLS 公布原文 ↗</a>
        <p>纽约 08:30 公布（北京 {bj(event.iso)}）。以 {baseline} 收盘为基准，公布日计第 1 个交易日。
          区间含隔夜和其他消息，不能据此归因于 CPI。档案截至 2026-12-14。</p>
      </div> : <p className="sectorNote">行情快照 · 仅比较已结束的纽约交易日。旧快照可能缺少新增标的，不用历史档案补价。</p>}
      {!fixed && result.historyOnly && <div className="trustNote">
        <b>{result.cached?'缓存历史':'历史观测'}{dates && ' · 截止 '+dates.at(-1)}</b> · 当前比较暂停。
        {result.inputs.filter(s=>!s.status.usable).map(s=>s.symbol+' '+s.status.label).join('，')}。
        仅展示符合收盘筛查的历史价格，不代表本次更新。
      </div>}
      {issue ? <div className="sectorWarning" role="status">
        <b>暂无可比区间</b><p>{issue}</p>
        {fixed && sessions!==1 && <button className="textlink" onClick={()=>update({sessions:1})}>查看公布日</button>}
        {!fixed && <div className="wrap">
          <button className="textlink" onClick={syncMarket}>重新同步行情</button>
          <button className="textlink" onClick={()=>update({basis:'cpi26',sessions:5})}>查看固定 CPI 档案</button>
        </div>}
      </div> : <>
        <div className="row sectorPeriod">
          <b>{!fixed && result.historyOnly && '历史 · '}{dates[0]} → {dates.at(-1)}</b><small>纽约收盘 · {dates.length} 个共同交易日（含基准日） · 已调整拆股，未计股息</small>
        </div>
        {result.staggered && <p className="sectorWarning">各标的末日不同，统一截到 {dates.at(-1)}。</p>}
        {result.older && <p className="sectorWarning">较早观测 · 距截止日已超过 4 天。</p>}
        <Moves key={group+basis+dates[0]+dates.at(-1)} rows={rows} dates={dates}/>
      </>}
      <Evidence result={result}/>
    </section>
  }
}

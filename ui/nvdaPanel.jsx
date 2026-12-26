import {nvdaDaily} from './nvdaDaily.js'
import {newYork} from './freshness.js'
import {tradingCalendar} from './stockResearch/usTradingDates.js'
import {reportSourceClock} from './reportClock.js'
import {trackingTime} from './tracking.js'
import {stockSeed} from './trackingSource.js'

function session(now,end) {
  const {date,minutes}=newYork(now)
  if (date===end) return '美股已收盘'
  if (!tradingCalendar.dates.includes(date)) return '美股休市'
  return minutes<570 ? '美股盘前' : '美股盘中'
}

function change(value,unit='%') {
  if (!Number.isFinite(value)) return '缺测'
  const magnitude=Math.abs(value)
  const digits=magnitude>0 && magnitude<0.005 ? magnitude.toPrecision(2) : magnitude.toFixed(2)
  return (value>0?'+':value<0?'-':'')+digits+unit
}

function evidence(row) {
  return {...stockSeed('NVDA'),benchmark:row.from+' 至 '+row.date+' · SOXX、纳斯达克综合指数',
    evidence:row.date+' 美股日线 · Yahoo Finance\nNVDA '+change(row.nvda)+'，SOXX '+change(row.soxx)+
      '，纳指 '+change(row.nasdaq)+'。相对 SOXX '+change(row.vsSoxx,' 个百分点')+
      '，相对纳指 '+change(row.vsNasdaq,' 个百分点')+'。'}
}

export function createNvdaPanel(React) {
  function Trend({rows,row}) {
    const days=rows.slice().reverse()
    const values=days.map(d=>d.close).filter(Number.isFinite)
    if (!values.length) return null
    const high=Math.max(...values),low=Math.min(...values)
    const x=i=>days.length===1?140:6+i*268/(days.length-1)
    const y=v=>high===low?35:62-54*(v-low)/(high-low)
    const selected=x(days.indexOf(row))
    return <div className="nvdaTrend">
      <small>收盘价 · 美元</small> <b>{row.close?.toFixed(2)??'缺测'}</b>
      <svg viewBox="0 0 280 70" role="img" aria-label={'英伟达近 '+days.length+' 个交易日收盘价（美元）'}>
        <path d="M6 8H274M6 35H274M6 62H274" stroke="var(--line)" strokeDasharray="3 3"/>
        <path d={'M'+selected+' 2V68'} stroke="currentColor" strokeDasharray="3 2"/>
        {days.map(({date,close},i)=>Number.isFinite(close) && <g key={date}>
          <title>{date+' · '+close.toFixed(2)+' 美元'}</title>
          {Number.isFinite(days[i-1]?.close) && Number.isFinite(days[i].nvda) &&
            <line x1={x(i-1)} y1={y(days[i-1].close)} x2={x(i)} y2={y(close)} stroke="currentColor" strokeWidth="2"/>}
          <circle cx={x(i)} cy={y(close)} r={date===row.date?5:2.5} fill="currentColor"/>
        </g>)}
      </svg>
      <small>{days[0].date.slice(5)}<span>{days.length} 个交易日</span>{days.at(-1).date.slice(5)}</small>
    </div>
  }

  return function NvdaPanel({m,now,day,selectDay,stock,record,disabled}) {
    const {rows,end,sources,issue}=React.useMemo(()=>nvdaDaily(m,now),[m,now])
    const row=rows.find(r=>r.date===day) || rows[0]
    const title=<h2>英伟达 <small>NVDA · 每日判断</small></h2>
    if (!rows.some(r=>Number.isFinite(r.nvda))) return <section className="nvdaPanel nvdaEmpty" aria-label="英伟达每日判断">
      {title}<small className="nvdaVerdict">{end && '美股 '+end+' · '}证据不足</small>
      <details><summary>查看原因</summary>{issue || row?.reason || '缺少可核实的日线。'}</details>
    </section>
    return <section className="nvdaPanel" aria-label="英伟达每日判断">
      <div className="nvdaHead">
        <div>{title}<small>{session(now,end)} · 截至 {end}</small></div>
        <label>查看日期
          <select aria-label="美股交易日" value={row.date} onChange={e=>selectDay(e.target.value)}>
            {rows.map(r=><option value={r.date} key={r.date}>{r.date} · {r.verdict}</option>)}
          </select>
        </label>
      </div>
      {issue && row.reason!==issue && <small className="trackingNotice">最新日线 · {issue}</small>}
      <div className="nvdaBody">
        <Trend rows={rows} row={row}/>
        <div className="nvdaRead" aria-live="polite" aria-atomic="true">
          <div className="nvdaSummary">
            {row.date!==end && <small>历史回看</small>}
            <strong className="nvdaVerdict" data-state={row.verdict}>{row.verdict}</strong>
            <span>{row.reason}</span>
          </div>
          <dl className="nvdaFacts">
            {[['NVDA 日涨跌',row.nvda],['相对 SOXX',row.vsSoxx],['相对纳指',row.vsNasdaq]].map(([key,v],i)=>
              <div key={key}><dt>{key}</dt><dd>{change(v,i?'':'%')}{i>0 && Number.isFinite(v) && <small> 个百分点</small>}</dd></div>)}
          </dl>
          <small>相反证据 · {row.counter}</small>
        </div>
      </div>
      <div className="nvdaFoot">
        <small>仅反映价格强弱，不作消息归因或预测</small>
        <div className="nvdaControls">
          <button className="trackingLink" data-return="tracking:nvda" onClick={stock}>个股详情</button>
          <button className="trackingLink" disabled={disabled || !!row.issue}
            onClick={e=>record(e,evidence(row))}>记录 NVDA 判断</button>
        </div>
        <details>
          <summary>方法与来源</summary>
          <p>{row.from} 至 {row.date} 美股收盘价变化，不计盘中报价。SOXX（半导体 ETF）{change(row.soxx)}，纳斯达克综合指数 {change(row.nasdaq)}。相对差为英伟达涨跌幅减去对应基准涨跌幅，单位为百分点。</p>
          <p>上涨且跑赢两项为利多，下跌且跑输两项为利空。方向相反为分歧，其余为中性。按舍入前数值判断。缺测不跨日补算，过期数据仅供历史对照。</p>
          {Object.entries(sources).map(([key,s])=><p key={key}>
            <a href={s.url} target="_blank" rel="noopener noreferrer">{s.source} ↗</a>
            {s.retrievedAt && ' · 采集于 '+trackingTime(reportSourceClock(s.retrievedAt).millis).replace('T',' ')+' 北京时间'}{s.issue && ' · '+s.issue}
          </p>)}
        </details>
      </div>
    </section>
  }
}

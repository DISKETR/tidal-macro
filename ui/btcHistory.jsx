import {fmt} from '../lib/research.ts'
import {btcHistory} from './btcHistory.js'
import {btcHistoryDate,btcHistoryDirection,btcHistoryStats} from './btcHistoryStats.js'
import {useEntryState} from './visit.js'

const factors={
  real:['实际利率','bp'],usd:['美元指数','%'],nasdaq:['纳指','%'],
  etf:['ETF 净额','百万美元','ETF'],etfTftc:['TFTC 净额','百万美元','TFTC'],
  stable:['稳定币流通量','%','稳定币'],netflow:['交易所净流入','BTC','净流入'],
  oi:['合约持仓额','%','持仓额'],fear:['恐惧与贪婪','点','情绪']
}
const ids=Object.keys(factors)
const directions={same:'同向',opposite:'反向',flat:'持平',missing:'缺档'}
const usable=cell=>!cell.issue && Number.isFinite(cell.value)

// Preserve the sign of tiny changes. Rounding must not create a flat day.
function number(value) {
  const magnitude=Math.abs(value)
  if (!magnitude) return '0'
  const digits=Math.max(2,1-Math.floor(Math.log10(magnitude)))
  return (value>0?'+':'-')+(digits>6?magnitude.toExponential(2):fmt(magnitude,digits))
}
function reading(row,key) {
  const cell=row[key]
  if (!usable(cell)) return cell.issue?.replace('末点未确认完结','末点未定') || '缺档'
  const unit=key==='btc'?'%':factors[key][1]
  return number(cell.value)+(unit==='%'?'':' ')+unit
}

export function createBtcHistory(React) {
  function Value({row,id}) {
    const text=reading(row,id)
    if (!usable(row[id]) || !text.includes(' ')) return text
    const [value,unit]=text.split(' ')
    return <>{value} <span className="bhUnit">{unit}</span></>
  }

  function Trend({rows,date,id,pick}) {
    const days=rows.slice().reverse()
    const peak=key=>Math.max(...rows.map(row=>usable(row[key])?Math.abs(row[key].value):0)) || 1
    const scale={btc:peak('btc'),[id]:peak(id)}
    const width=days.length*10
    function select(event) {
      const box=event.currentTarget.getBoundingClientRect()
      const day=days[Math.floor((event.clientX-box.left)*days.length/box.width)]
      if (day) pick(day.date)
    }
    return <div className="bhTrend">
      <svg role="img" data-history-chart="" viewBox={'0 0 '+width+' 100'} preserveAspectRatio="none"
        aria-label={'上排 BTC 日涨跌，下排'+factors[id][0]+'。可用对照日期逐日查看。'} onClick={select}>
        {[25,75].map(y=><path key={y} d={'M0 '+y+'H'+width} stroke="var(--control-edge)" vectorEffect="non-scaling-stroke"/>)}
        {days.map((row,index)=><g key={row.date} data-history-day={row.date} data-selected={row.date===date}
          transform={'translate('+(index*10)+' 0)'}>
          <title>{row.date+' UTC · BTC '+reading(row,'btc')+' · '+factors[id][0]+' '+reading(row,id)}</title>
          <rect className="bhSlot" width="10" height="100"/>
          {['btc',id].map((key,i)=>{
            const cell=row[key],y=i?75:25
            if (!usable(cell)) return <path key={key} d={'M3 '+(y-3)+'l4 6m0 -6l-4 6'}
              stroke="var(--mt)" fill="none" vectorEffect="non-scaling-stroke"/>
            const height=Math.max(2,20*Math.abs(cell.value)/scale[key])
            return <rect key={key} x="2" width="6" height={height}
              y={cell.value>0?y-height:cell.value<0?y:y-1}
              fill={cell.value>0?'var(--teal)':cell.value<0?'var(--red)':'var(--text)'}/>
          })}
        </g>)}
      </svg>
      <div className="bhAxis">
        <span>{days[0].date.slice(5)}</span><span>点柱选日 · 各自缩放 · × 缺档</span><span>{days.at(-1).date.slice(5)}</span>
      </div>
    </div>
  }

  function Totals({stats}) {
    return <div data-history-stats="" className="bhTotals">
      <span>配对 <b data-stat="available">{stats.available}</b> / <b data-stat="total">{stats.total}</b> 天</span>
      {Object.entries(directions).map(([key,name])=><span key={key}>{name} <b data-stat={key}>{stats[key]}</b></span>)}
      {!stats.available && <span className="bhUnavailable">本期无可配对数据，无法比较方向。</span>}
    </div>
  }

  function DailyTable({row,rows,id}) {
    return <table aria-label={row.date+' 九项对照'}>
      <thead><tr><th scope="col">指标</th><th scope="col">当日数值</th><th scope="col">方向</th><th scope="col">配对</th></tr></thead>
      <tbody>{ids.map(key=>{
        const direction=btcHistoryDirection(row,key)
        const {available,total}=btcHistoryStats(rows,key)
        return <tr key={key} data-history-item={key} data-selected={key===id}>
          <th scope="row" aria-label={factors[key][0]}>
            <span className="bhLong">{factors[key][0]}</span>
            <span className="bhShort">{factors[key][2] || factors[key][0]}</span>
          </th>
          <td data-history-value="" data-missing={!usable(row[key])}><Value row={row} id={key}/></td>
          <td data-history-direction={direction}>{directions[direction]}</td>
          <td>{available}/{total}</td>
        </tr>
      })}</tbody>
    </table>
  }

  function Notes() {
    return <div className="bhNotes">
      <div>按 UTC 自然日核对，最晚截至昨天。BTC、美元指数和持仓额各自排除最后一条观测。涨跌幅、基点和点数均与前一自然日比较，缺测或休市不向前补值。净额和净流入直接用当日数值。</div>
      <div>同向和反向仅比较数值正负，任一项为零记持平。配对天数要求两项都可用，其余为缺档。图中两排各自缩放，柱高不可跨排比较。</div>
      <div>BTC、美元指数与纳指取自 Yahoo Finance。美国财政部 10 年期实际利率按基点变化。交易日收盘和日终发布可能延迟。</div>
      <div>稳定币为 DefiLlama 的美元稳定币流通量。交易所净流入为 Coin Metrics 流入减流出，转账不代表买卖。持仓额仅统计 OKX 的 BTC 合约美元金额，情绪指数来自 Alternative.me。</div>
      <div>ETF 净额来自 Farside · Bitcoin Almanack。TFTC 净额独立列示，两者均为美国现货 BTC ETF 日终合计，互不补值。</div>
      <div><a href="https://www.tftc.io/bitcoin-etf-flows" target="_blank" rel="noreferrer">The Commoner Bitcoin ETF Tracker by TFTC</a>
        {' · '}Data provided by SoSoValue。仅摘取近期合计，美元换算为百万美元并四舍五入，按{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a> 授权。</div>
    </div>
  }

  return function BtcHistory({m,now}) {
    const [saved,save]=useEntryState(React,'btcHistory',{})
    const days=saved.days===30?30:7
    const id=ids.includes(saved.factor)?saved.factor:'stable'
    const {rows,end,issue}=React.useMemo(()=>btcHistory(m,now,days),[m,now,days])
    const date=btcHistoryDate(rows,saved.date)
    const row=rows.find(item=>item.date===date)
    const pick=date=>save({...saved,date})
    const expanded=saved.table ?? globalThis.matchMedia?.('(min-width: 960px)').matches ?? false
    return <section className="panel bh" aria-label="BTC 逐日对照" data-btc-history=""
      data-days={days} data-factor={id} data-end={end} data-date={date}>
      <div className="bhHeading">
        <div><h2>逐日对照</h2>{end && <small>截至 {end} UTC</small>}</div>
        <div className="seg">{[7,30].map(n=><button key={n} type="button" data-days={n}
          aria-pressed={n===days} onClick={()=>save({...saved,days:n,date:btcHistoryDate(rows.slice(0,n),date)})}>
          {n} 天</button>)}</div>
      </div>
      {issue && <div data-history-issue="" role="status">{issue}</div>}
      {row && <>
        <div className="bhLayout">
          <div className="bhOverview">
            <div className="bhPickers">
              <label>对照日期<select data-history-date="" value={date} onChange={e=>pick(e.target.value)}>
                {rows.map(day=><option key={day.date}>{day.date}</option>)}
              </select></label>
              <label>对照指标<select data-history-factor="" value={id} onChange={e=>save({...saved,factor:e.target.value})}>
                {ids.map(key=><option key={key} value={key}>{factors[key][0]}</option>)}
              </select></label>
            </div>
            <div className="bhReadings" aria-live="polite" aria-atomic="true">
              <div data-history-btc=""><span>上排 · BTC 日涨跌</span><strong>{reading(row,'btc')}</strong></div>
              <div data-history-selected=""><span>下排 · {factors[id][2] || factors[id][0]} · {directions[btcHistoryDirection(row,id)]}</span>
                <strong><Value row={row} id={id}/></strong></div>
            </div>
            <Trend {...{rows,date,id,pick}}/>
          </div>
          <Totals stats={btcHistoryStats(rows,id)}/>
          <details data-history-table="" open={expanded}
            onToggle={e=>{if(e.currentTarget.open!==expanded) save({...saved,table:e.currentTarget.open})}}>
            <summary>{date} · 九项明细</summary>
            <DailyTable {...{row,rows,id}}/>
          </details>
          <div className="bhFooter">
            <small>同日不等于同刻。历史可修订，不代表当时已知，不证明因果，不参与评分。</small>
            <details data-history-sources="" open={saved.sources===true}
              onToggle={e=>{if(e.currentTarget.open!==(saved.sources===true)) save({...saved,sources:e.currentTarget.open})}}>
              <summary>口径与来源</summary>
              <Notes/>
            </details>
          </div>
        </div>
      </>}
    </section>
  }
}

import {diagnose,fmt,last,signed} from '../lib/research.ts'
import {bjTime,validDay,btcEvidenceIssue} from './freshness.js'
import {cachedAt,marketSeriesName} from './market.js'
import {etfComparison} from './etfComparison.js'
import {createBtcHistory} from './btcHistory.jsx'

const missing=['whales','lth','miners','sopr','heatmap','social','trends']
const checks={
  fed:['实际利率、美元与 BTC 反向，纳指与 BTC 同向，各得 1 分。','美东交易日 17:00 后，核对三项收盘或日终值与 BTC 观测日。'],
  etf:['总净流量与 BTC 同向得 2 分。IBIT 和 FBTC 已在总额中，不重复计分。','美东交易日 17:00 后，等完整日终净额披露，再核对采集时刻与 BTC 日期。'],
  stable:['稳定币流通量与 BTC 同向得 1 分，不能单独确立主因。','下一次日度余额更新后，对照同日现货成交和交易所净流入。'],
  oi:['持仓额下降得 1 分。上涨时空头清算更多、下跌时多头清算更多得 1 分。两者同时成立再得 1 分。','等 OKX 同日持仓更新，再查近 45 分钟内的同一批多头、空头和总清算额。'],
  fear:['恐惧与贪婪指数变化与 BTC 同向得 1 分，不能单独确立主因。','下次日度指数更新后，核对现货成交和资金净流向。'],
}

export function scoreExplanation({btcIssue,evidence,best,threshold}) {
  if (btcIssue) return '先等 BTC 日线、前值和近 45 分钟报价通过核验。'
  if (best) return best.name+'以 '+best.weight+' 分单独领先，仍需核对反证。'
  const cap=Math.max(...evidence.map(group=>group.ceiling))
  if (cap<threshold) return '本批各组最高只能得 '+cap+' 分，即使方向吻合也达不到门槛。'
  const top=Math.max(...evidence.map(group=>group.weight))
  if (top>=threshold) return evidence.filter(group=>group.weight===top).map(group=>group.name).join('、')+'并列 '+top+' 分，无法区分主次。'
  return '本批最高得分为 '+top+' 分，已入选的信号未满足方向条件。'
}

export function createBtcEvidence({React,indicators}){
  const BtcHistory=createBtcHistory(React)
  function FlowSource({id,label,flow}) {
    return <div data-etf-source={id} data-state={flow.status}>
      <strong>{label}</strong>
      {flow.date && <span>截至 {flow.date}</span>}
      {flow.value!==null && <b>{fmt(flow.value,id==='etfTftc'?1:2)} 百万美元</b>}
      <small>{flow.issue || '已核对交易日'}</small>
      {flow.retrievedAt && <small>采集于 {bjTime(flow.retrievedAt)} 北京时间</small>}
    </div>
  }

  function EtfComparison({m,now}) {
    const {primary,reference,rows,gap,cutoff}=etfComparison(m,now)
    const days=gap===null ? null : Math.abs(Date.parse(reference.date)-Date.parse(primary.date))/86400000
    return <aside data-etf-comparison="" aria-label="ETF 净流量独立对照">
      <h3>ETF 净流量对照 <span>不计入归因</span></h3>
      <div className="etf-sources">
        <FlowSource id="etf" label="Farside · Bitcoin Almanack" flow={primary}/>
        <FlowSource id="etfTftc" label="TFTC 合计" flow={reference}/>
      </div>
      <p>{gap===null ? '缺少可比日期。' : gap===0 ? '两项截至同一交易日。'
        : 'TFTC 比原来源'+(gap>0?'晚 ':'早 ')+Math.abs(gap)+' 个交易日（'+days+' 个自然日）。'}
        不补原来源缺口，也不推算 IBIT 或 FBTC。</p>
      {reference.date && rows.length>0 && <details>
        <summary>近期交易日对照 · 百万美元</summary>
        <table>
          <caption>截至 {cutoff} · 美东交易日，— 表示缺测</caption>
          <thead><tr><th scope="col">日期</th><th scope="col">Farside</th><th scope="col">TFTC</th></tr></thead>
          <tbody>{rows.map(row=><tr key={row.date}>
            <th scope="row">{row.date}</th><td>{fmt(row.primary)}</td><td>{fmt(row.reference,1)}</td>
          </tr>)}</tbody>
        </table>
      </details>}
      <div className="etf-credit">
        <a href="https://www.tftc.io/bitcoin-etf-flows" target="_blank" rel="noreferrer">The Commoner Bitcoin ETF Tracker by TFTC</a>
        <span>Data provided by SoSoValue</span>
        <span>仅使用 TFTC 自算合计，按 <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a> 授权。
          截取近期交易日，将美元换算为百万美元并四舍五入。数据可能修订，无法确认首次披露时刻。</span>
      </div>
    </aside>
  }

  function Reading({m,id,group,go}){
    const s=m[id],date=s?.points.at(-1)?.[0],key='btc-card:'+group.id+':'+id
    const used=group.used.includes(id)
    const input=group.inputs.find(item=>item.id===id)
    const frequency=s?.frequency==='滚动 24h'?'滚动 24 小时':s?.frequency
    const clock=validDay(date)?frequency==='月度'?date.slice(0,7):date:'日期未收录'
    return <button data-return={key} data-evidence={used?'basis':'background'} disabled={!s}
      onClick={()=>go('asset',id,undefined,key)}>
      <small>{s?.name||marketSeriesName(id)}{s&&' ↗'}</small>
      <b>{fmt(last(s),id==='funding'?5:2)}</b>
      <small>{s?.unit&&s.unit+' · '}<span style={{whiteSpace:'nowrap'}}>{clock}</span></small>
      <small style={{display:'block'}}>{frequency}{cachedAt(s,date)&&' · 缓存'}</small>
      <small style={{display:'block'}} className={used?'pos':input?.issue?'warn':undefined}>
        {used?'用于本次判断':input?.issue|| (input?'本项可用 · 本组暂停':'背景参考')}
      </small>
    </button>
  }

  return function BtcEvidence({m,go,now,loading}){
    if(loading)return <section className="panel hero"><h2>BTC 归因观察</h2><p role="status">正在加载最新数据</p></section>
    const result=diagnose(m,now,btcEvidenceIssue)
    return <>
      <section className="panel hero">
        <div className="row head"><h2>BTC 归因观察</h2><span className="tag">假设 · 待验证</span></div>
        <strong className="big">{result.summary}</strong>
        <p>BTC 最新观测较前一期 {signed(result.btc)}。{result.reason}</p>
        <div className="btcScore">
          <b>{scoreExplanation(result)}</b>
          <p>单组至少 {result.threshold} 分且独占最高才列为候选。组间不相加，必需项缺一则整组暂停。</p>
          <div className="btcScoreRows" aria-label="五组评分和本批上限">
            {result.evidence.map(group=><button key={group.id} type="button" data-score={group.id}
              onClick={()=>document.querySelector('[data-btc-group="'+group.id+'"] h2')?.focus()}>
              <span>{group.name}</span>
              <span>{group.used.length?'参评 '+group.used.length+' 项':'暂停'}</span>
              <span>{group.weight} 分 · 上限 {group.ceiling} ↘</span>
            </button>)}
          </div>
        </div>
        <small>BTC-USD 日线 · 观测日 {m.btc?.points.at(-1)?.[0]||'未收录'} · 北京时间 {bjTime(m.btc?.asOf)}。
          当前日线可能尚未收盘。同日数据的时刻和统计窗口可能不同，方向一致仅作初筛。</small>
      </section>
      <BtcHistory m={m} now={now}/>
      {result.evidence.map((group,i)=><section className="panel" data-btc-group={group.id} key={group.id}>
        <div className="head row">
          <h2 tabIndex={-1}><em>0{i+1}</em>{group.name}</h2>
          <span className="tag">{group.aligned?'同一观测日':group.dates.includes(null)?'日期不全':'跨日参考'}</span>
        </div>
        {group.status&&<p className="warn">{group.status}</p>}
        <p className="btcRule"><b>得分 {group.weight} · 本批上限 {group.ceiling} · 满分 {group.maximum}</b>
          {'　'}{checks[group.id][0]}</p>
        {group.id==='oi'&&<p className="desc">OKX 单所持仓与上期比较，CoinGlass 清算额统计滚动 24 小时，和 BTC 日线窗口不同。</p>}
        <div className="statGrid">
          {group.items.map(id=><Reading key={id} {...{id,group,m,go}}/>)}
        </div>
        <p><span className="pos">观测　</span>{group.obs}</p>
        <p>推断　{group.why}</p>
        <p><span className="warn">反证　</span>{group.reject}</p>
        <p>复查　{checks[group.id][1]}</p>
        {group.id==='etf'&&<a className="textlink btcFlowLink" href="https://farside.co.uk/bitcoin-etf-flow-all-data/"
          target="_blank" rel="noreferrer">对照 Farside 原表（未核验行不计分） ↗</a>}
        <button className="textlink" data-return={'condition:'+group.id}
          onClick={()=>go('graph',group.id,undefined,'condition:'+group.id)}>查看传导条件 →</button>
        {group.id==='etf' && <EtfComparison m={m} now={now}/>}
      </section>)}
      <section className="panel">
        <h2>尚缺直接观测</h2>
        <p>链上转账不能识别交易对手。巨鲸身份、长期持有人、矿工卖盘、SOPR、全市场清算热力图、社交热度和搜索趋势需另查。</p>
        <div className="wrap pills">{missing.map(id=><button key={id} data-return={'missing:'+id}
          onClick={()=>go('atlas',id,undefined,'missing:'+id)}>{indicators.find(a=>a.id===id)?.name||id}</button>)}</div>
        <p className="desc">这七项未参与本次判断。点击上方名称可查核对方法与出处。</p>
      </section>
    </>
  }
}

import {diagnose,fmt,last,signed} from '../lib/research.ts'
import {bjTime,validDay,btcEvidenceIssue} from './freshness.js'
import {cachedAt,marketSeriesName} from './market.js'

const missing=['whales','lth','miners','sopr','heatmap','social','trends']

export function createBtcEvidence({React,indicators}){
  function Reading({m,id,group,go}){
    const s=m[id],date=s?.points.at(-1)?.[0],key='btc-card:'+group.id+':'+id
    const used=group.used.includes(id)
    const frequency=s?.frequency==='滚动 24h'?'滚动 24 小时':s?.frequency
    const clock=validDay(date)?frequency==='月度'?date.slice(0,7):date:'日期未收录'
    return <button data-return={key} data-evidence={used?'basis':'background'} disabled={!s}
      onClick={()=>go('asset',id,undefined,key)}>
      <small>{s?.name||marketSeriesName(id)}{s&&' ↗'}</small>
      <b>{fmt(last(s),id==='funding'?5:2)}</b>
      <small>{s?.unit&&s.unit+' · '}<span style={{whiteSpace:'nowrap'}}>{clock}</span></small>
      <small style={{display:'block'}}>{frequency}{cachedAt(s,date)&&' · 缓存'}</small>
      <small style={{display:'block'}} className={used?'pos':undefined}>{used?'用于本次判断':'背景参考'}</small>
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
        <small>BTC-USD 日线 · 观测日 {m.btc?.points.at(-1)?.[0]||'未收录'} · 北京时间 {bjTime(m.btc?.asOf)}。
          当前日线可能尚未收盘。同日数据的时刻和统计窗口可能不同，方向一致仅作初筛。</small>
      </section>
      {result.evidence.map((group,i)=><section className="panel" data-btc-group={group.id} key={group.id}>
        <div className="head row">
          <h2><em>0{i+1}</em>{group.name}</h2>
          <span className="tag">{group.aligned?'同一观测日':group.dates.includes(null)?'日期不全':'跨日参考'}</span>
        </div>
        {group.status&&<p className="warn">{group.status}</p>}
        {group.id==='oi'&&<p className="desc">OKX 单所持仓与上期比较，CoinGlass 清算额统计滚动 24 小时，和 BTC 日线窗口不同。</p>}
        <div className="statGrid">
          {group.items.map(id=><Reading key={id} {...{id,group,m,go}}/>)}
        </div>
        <p><span className="pos">观测　</span>{group.obs}</p>
        <p>推断　{group.why}</p>
        <p><span className="warn">反证　</span>{group.reject}</p>
        <button className="textlink" data-return={'condition:'+group.id}
          onClick={()=>go('graph',group.id,undefined,'condition:'+group.id)}>查看传导条件 →</button>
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

import {bj} from '../lib/events.ts'
import {fmt, last, signed, change, names, tickers} from '../lib/research.ts'
import {dailyQuote} from './state.js'
import {freshness,bjTime} from './freshness.js'
import {createConditions} from './conditionCards.jsx'
import {observations, riskContext, nextEvent} from './insights.js'

const labels={nasdaq:'纳指',vix:'VIX',us10y:'10Y 美债',real:'10Y 实际利率',
  oi:'OKX 名义持仓额',etf:'BTC ETF 净流量',usd:'美元指数',btc:'BTC'}
const keyName = key => labels[key] || names[key] || key
const evidenceKeys = ['nasdaq','vix','real','etf','us10y','btc','eth','usd','gold','spx',
  'oi','longliq','fear','liquidity','m2','cpi']

export function createHome({React, events, Sparkline, BitcoinIcon, LogicIcon}) {
  const Conditions=createConditions(React)

  function Provenance({m,now}) {
    return <details className="provenance">
      <summary>查看数据来源、观测期与采集时间</summary>
      <p className="desc">时刻均为北京时间。没有时刻的日期只标记观测期。周度和月度数据按统计期列示，
        ETF 标记已披露的交易日。重新采集不代表有新数据。来源刷新失败或快照标明沿用旧值时，相关观测标记为缓存并跳过判断。</p>
      <div className="sourceLedger">
        {evidenceKeys.map(key=>{
          const s=m[key]
          if (!s) return null
          const status=freshness(key,s,now)
          return <div key={key} data-series={key}>
            <div>
              <b>{s.name}</b>
              <a className="textlink" href={s.url} rel="noreferrer" target="_blank">{s.source} ↗</a>
            </div>
            <div>
              <span>{status.period} · {status.label}</span>
              <small>{s.frequency} · {s.delay}</small>
            </div>
            <div>
              {s.asOf?.includes('T') && <small>源端时刻　{bjTime(s.asOf)}</small>}
              <small>{s.derived ? '计算' : '采集'}时刻　{bjTime(s.retrievedAt)}</small>
            </div>
          </div>
        })}
      </div>
      <p className="desc">美股和美债按纽约工作日 17 时切换比较日。纳指和标普报价须达到纽约时间 16:00，VIX 须达到 16:15。未接入节假日日历。
        周度超过 14 天、月度超过两个统计月会提示复核。BTC 和 ETH 日线快照超过 45 分钟标记延迟，
        满 24 小时标记过期。上述阈值用于筛查，具体发布时间以各来源为准。</p>
    </details>
  }

  function Brief({m, now, calendar, go}) {
    const next=nextEvent([...events,...calendar],now)
    const {summary,check}=riskContext(m,now)
    const dates=new Set(['nasdaq','vix','real','etf'].map(key=>m[key]?.points.at(-1)?.[0]).filter(Boolean))
    const fact=key=>{
      const s=m[key]
      const status=freshness(key,s,now)
      const value=key==='etf' ? signed(last(s),1,' 百万美元') : change(s)
      if(!s?.points.length) return <small>{keyName(key)} · 缺测</small>
      return <button className="observation" data-series={key} onClick={()=>go('asset',key)}>
        <span>{keyName(key)}　<b>{value}</b> ↗</span>
        <small>{status.period} · {status.label}</small>
      </button>
    }
    return <section className="panel brief">
      <div className="head row">
        <h2><LogicIcon/>今日市场研判</h2>
        <small>{bj(now).slice(0,10)} 北京时间{dates.size>1 && ' · 跨日参考'}</small>
      </div>
      <div className="briefGrid">
        <div>
          <h3>{summary}</h3>
          {fact('nasdaq')}{fact('vix')}
        </div>
        <div>
          <h3>资金成本与现货申赎</h3>
          {fact('real')}{fact('etf')}
        </div>
        <div className="nextEvent">
          <h3>{next && bj(next.iso).slice(0,10)===bj(now).slice(0,10) ? '今日重要日程' : '下一项重要日程'}</h3>
          <button className="observation" onClick={()=>go('calendar')}>
            {next ? <><b>{next.title} ↗</b><small>{bj(next.iso)} 北京时间</small></> : '暂无已收录日程 · 查看日历 ↗'}
          </button>
          {next?.before && <small>{next.before}</small>}
          {next && <a href={next.url} className="textlink" target="_blank" rel="noreferrer">{next.source} 排期 ↗</a>}
        </div>
      </div>
      <p className="assessment"><b>核验重点</b>　{check} ETF 申赎仅作日终参考，不能推断盘中流向。</p>
      <Provenance m={m} now={now}/>
    </section>
  }

  function Cards({m,go,now}) {
    return <><div className="marketCards">
      {Object.entries(tickers).map(([key,symbol],index)=>{
        const s=m[key]
        if (!s?.points.length) return <div className="tile" key={key}>{names[key]}　暂无</div>
        const coin=['btc','eth'].includes(key)
        const quote=coin && dailyQuote(s)
        const status=freshness(key,s,now)
        const color=last(s)>=last(s,1) ? '#35d4a7' : '#f16f82'
        return <button className="tile" key={key} onClick={()=>go('asset',key)}
          title={[s.source, s.asOf, s.delay].join(' · ')}>
          <span className="tileName">
            <i className={'coin c'+index}>{key==='btc' ? <BitcoinIcon size={15}/> : ['','♦','N','S','Au','$','10','V'][index]}</i>
            {coin ? symbol+'/'+s.unit : names[key]}
          </span>
          <strong>{fmt(last(s))}{key==='us10y' && '%'}</strong>
          <span className="num" style={{color}}>{change(s)}</span>
          <Sparkline color={color} values={s.points.slice(-32).map(p=>p[1])}/>
          <small>{status.period}{coin && ' UTC'}</small>
          <small className={status.usable ? '' : 'delayed'}>{status.label}</small>
          {coin && <span className="quoteMeta">
            <small>{s.source.split(' · ')[0]} · 日线快照</small>
            <small>{quote.time}</small>
            <small>{quote.status}</small>
            <small>{quote.prior ? '较 '+quote.prior+' 日线' : '无前次观测'}</small>
          </span>}
        </button>
      })}
    </div>
    <Conditions m={m} now={now}/></>
  }

  function Signals({m,go,now}) {
    const checks=React.useMemo(()=>observations(m,now),[m,now])
    const alerts=checks.filter(rule=>rule.hit)
    return <div className="signals">
      <h3>背离观察 · {alerts.length} 项触发</h3>
      {alerts.map(({keys,start,end,title,detail,matches,valid,streak,moves,session})=>
        <div className="divergence" key={title}>
          <h3>{title}</h3>
          <small>{start} → {end} · 连续 {streak} 期</small>
          <p>{keyName(keys[0])} {signed(moves[0],2,session?' bp':'%')}，{keyName(keys[1])} {signed(moves[1])}。
            近 90 日共 {valid} 个可比区间，触发 {matches} 次（含本期）。</p>
          <small>{detail}</small>
          <button className="textlink" onClick={()=>go('cross','',{assets:keys,days:90,through:end,hidden:[],lag:0})}>
            查看同期比较图 ↗</button>
        </div>)}
      <details>
        <summary>查看筛选规则与未触发原因</summary>
        {checks.map(rule=><div className="signalState" key={rule.title}>
          <span>{rule.title}</span>
          <small>{rule.reason || (rule.end+' · '+(rule.hit?'已触发':'未达到条件'))}</small>
        </div>)}
        <p className="desc">仅统计起止日都相同的相邻观测。美债和纳指要求连续工作日，跨市场含 BTC 的比较要求连续自然日，
          并排除当前 UTC 日。美元指数和 OKX 持仓额均须有下一日观测。OKX 最新一期数值仍可能变化，取前一期与 BTC 对齐。不同市场的日线边界可能不同。</p>
      </details>
    </div>
  }

  function Factors({m,go,now}) {
    const rows=[
      ['宏观利率','10Y 美债',change(m.us10y),'us10y'],
      ['风险偏好','VIX',fmt(last(m.vix)),'vix'],
      ['机构资金','ETF 净流量',signed(last(m.etf),1,'M'),'etf'],
      ['市场情绪','恐惧与贪婪',fmt(last(m.fear),0)+' / 100','fear']
    ]
    return <section className="panel logic">
      <div className="head row"><h2><LogicIcon/>核心驱动与反证</h2></div>
      {rows.map(([group,label,value,key])=>{
        const status=freshness(key,m[key],now)
        return <button key={key} className="factor" disabled={!m[key]} onClick={()=>go('asset',key)}>
          <span>{group}</span><small>{label}</small>
          <b className={value.startsWith('-')?'neg':value.startsWith('+')?'pos':''}>{value}</b>
          <small>{status.period} · {status.label}</small>
        </button>
      })}
      <Signals m={m} go={go} now={now}/>
      <button className="textlink" aria-label="比特币详细分析" onClick={()=>go('btc')}>查看五维归因与反证 ↗</button>
    </section>
  }

  return {Brief,Cards,Factors}
}

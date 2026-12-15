import {evidenceHref,snapshotRecord,sourceUrl} from './evidence.js'
import {rememberLink,useReturnFocus} from './evidenceView.jsx'
import {revealFocus} from './focus.js'
import {bj} from '../lib/events.ts'
import {fmt, last, signed, change, names} from '../lib/research.ts'
import {createDashboard} from './dashboardView.jsx'
import {createGoldView} from './goldView.jsx'
import {freshness,bjTime} from './freshness.js'
import {createConditions} from './conditionCards.jsx'
import {observations, riskContext, nextEvent} from './insights.js'

const labels={nasdaq:'纳指',vix:'VIX',us10y:'10Y 美债',real:'10Y 实际利率',
  oi:'OKX 名义持仓额',etf:'BTC ETF 净流量',usd:'美元指数',btc:'BTC'}
const keyName = key => labels[key] || names[key] || key
const evidenceKeys = ['nasdaq','vix','real','etf','us10y','btc','eth','usd','gold','spx',
  'oi','longliq','fear','liquidity','m2','cpi']

export function createHome({React, events, Sparkline, BitcoinIcon, LogicIcon}) {
  const GoldPair=createGoldView(React)
  const Conditions=createConditions(React)
  const Dashboard=createDashboard({React,Sparkline,BitcoinIcon})

  function Provenance({m,now}) {
    return <details className="provenance">
      <summary>查看数据来源、观测期与采集时间</summary>
      <p className="desc">时刻均为北京时间。没有时刻的日期只标记观测期。周度和月度数据按统计期列示，
        ETF 按交易日列示，日终披露无法确认时标为待核实。重新采集不代表有新数据。来源刷新失败或快照标明沿用旧值时，相关观测标记为缓存并跳过判断。</p>
      <div className="sourceLedger">
        {evidenceKeys.map(key=>{
          const s=m[key]
          if (!s) return null
          const status=freshness(key,s,now)
          return <div key={key} data-series={key}>
            <div>
              <b>{s.name}</b>
              {s.source && sourceUrl(s.url)
                ? <a className="textlink" href={s.url} rel="noreferrer" target="_blank">{s.source} ↗</a>
                : <small>{s.source || '来源未收录'} · 暂无可靠链接</small>}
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
      <p className="desc">美股和美债按纽约工作日 17 时切换比较日。纳指和标普报价须达到纽约时间 16:00，VIX 须达到 16:15。ETF 日终依据另排除 2024–2028 年已核实的整日休市，采集须达到交易日纽约 17:00。其他市场未接入完整假日日历。
        周度超过 14 天、月度超过两个统计月会提示复核。BTC 和 ETH 日线快照超过 45 分钟标记延迟，
        满 24 小时标记过期。上述阈值用于筛查，具体发布时间以各来源为准。</p>
    </details>
  }

  function HomeLoading() {
    return <section className="panel conditions" aria-labelledby="conditionHeading">
      <div className="head row"><h2 id="conditionHeading">宏观与市场观察</h2></div>
      <p role="status"><strong>正在加载最新数据</strong></p>
      <p className="desc">正在核对快照。若读取失败或超时，将显示本地快照并标明数据时效。</p>
    </section>
  }

  function Brief({m, now, calendar, go, selection}) {
    useReturnFocus(React,true)
    const next=nextEvent([...events,...calendar],now)
    const keys=['nasdaq','vix','real','etf']
    const pins=new Map(keys.map(key=>[key,snapshotRecord(key,m[key],now)]))
    const verified=keys.filter(key=>pins.get(key))
    const {summary,check}=riskContext(Object.fromEntries(verified.map(key=>[key,m[key]])),now)
    const dates=new Set(verified.map(key=>pins.get(key).observed))
    const fact=key=>{
      const s=m[key]
      const status=freshness(key,s,now)
      const value=key==='etf' ? signed(last(s),1,' 百万美元') : change(s)
      if(!s?.points.length) return <small>{keyName(key)} · 缺测</small>
      const record=pins.get(key)
      const body=<><span>{keyName(key)}　<b>{record ? value : '待核实'}</b>{record && ' ↗'}</span>
        <small>{status.period} · {status.label}</small></>
      if (!record) return <div className="observation" data-series={key}>{body}<small>缺少可回溯依据</small></div>
      return <a className="observation" data-series={key} id={'brief-'+key} data-evidence=""
        href={evidenceHref('asset',key,selection,record)} onClick={e=>rememberLink(e)}>{body}</a>
    }
    return <section className="panel brief" onFocus={e=>revealFocus(e.target)}>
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
      <div className="briefSources">
        <small>以上为当前快照自动整理，点选指标可核对观测与来源。</small>
        <a className="textlink" id="brief-archive" data-evidence="" onClick={e=>rememberLink(e)} href={evidenceHref('report','',selection)}>另查日报存档 ↗</a>
      </div>
      <Provenance m={m} now={now}/>
    </section>
  }

  function Cards({m,go,now}) {
    return <><Dashboard m={m} go={go} now={now}/><Conditions m={m} now={now}/></>
  }

  function Signals({m,go,now,goldWindow:pair}) {
    const checks=React.useMemo(()=>observations(m,now),[m,now])
    const alerts=checks.filter(rule=>rule.hit)
    return <div className="signals" onFocus={e=>revealFocus(e.target)}>
      <h3>背离观察 · {alerts.length+(pair.hit?1:0)} 项触发</h3>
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
        <summary>查看日线筛选规则与未触发原因</summary>
        {checks.map(rule=><div className="signalState" key={rule.title}>
          <span>{rule.title}</span>
          <small>{rule.reason || (rule.end+' · '+(rule.hit?'已触发':'未达到条件'))}</small>
        </div>)}
        <p className="desc">仅统计起止日都相同的相邻观测。美债和纳指要求连续工作日，跨市场含 BTC 的比较要求连续自然日，
          并排除当前 UTC 日。美元指数和 OKX 持仓额均须有下一日观测。OKX 最新一期数值仍可能变化，取前一期与 BTC 对齐。不同市场的日线边界可能不同。</p>
      </details>
      <GoldPair pair={pair}/>
    </div>
  }

  function Factors({m,go,now,goldWindow}) {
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
      <Signals m={m} go={go} now={now} goldWindow={goldWindow}/>
      <button className="textlink" aria-label="比特币详细分析" onClick={()=>go('btc')}>查看五维归因与反证 ↗</button>
    </section>
  }

  return {HomeLoading,Brief,Cards,Factors}
}

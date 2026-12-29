import {useEntryState} from './visit.js'
import {loadNvdaSeries} from './nvdaSeries.js'
import {nvdaClose} from './nvdaClose.js'
import {nvdaEvidence} from './nvdaEvidence.js'
import {newYork} from './freshness.js'
import {createNvdaChart} from './nvdaChart.jsx'
import {createNvdaJournal} from './nvdaJournal.jsx'
import {createNvdaPeers} from './nvdaPeers.jsx'

const pages=['研究总览','每日研判','新闻与事件','同业比较','逐日验证']
const sources={nvidia:'英伟达投资者关系',blog:'英伟达博客',media:'Yahoo Finance',wire:'Google 新闻',
  policy:'美国联邦公报',micron:'美光投资者关系',sk:'SK 海力士',arm:'Arm 新闻室'}
const categories={company:'公司动态',earnings:'财报与指引',policy:'政策监管',supply:'产业链'}
const number=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}):'—'
const change=n=>Number.isFinite(n)?(n>0?'+':'')+(n && Math.abs(n)<.005?n.toPrecision(2):n.toFixed(2))+'%':'—'
const et=iso=>{
  const {date,minutes}=newYork(Date.parse(iso))
  return date+' '+[Math.floor(minutes/60),minutes%60,new Date(iso).getUTCSeconds()].map(v=>String(v).padStart(2,'0')).join(':')
}
const priceChange=(rows,i)=>i>0?100*(rows[i].close/rows[i-1].close-1):null

export function createNvdaResearch(React) {
  const Chart=createNvdaChart(React),Peers=createNvdaPeers(React),Journal=createNvdaJournal(React)

  function Story({item}) {
    const facts=item.facts
    return <article className="nrStory">
      <small>{categories[item.category] && categories[item.category]+' · '}{sources[item.source]} · <time dateTime={item.iso} title={item.iso}>{et(item.iso)} 美东</time></small>
      <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title} ↗</a>
      {facts && <p>营收 {number(facts.revenueM/100)} 亿美元 · 同比 {change(facts.yoyPct)}
        {facts.outlookM!=null && <> · 下季营收指引中点 {number(facts.outlookM/100)} 亿美元</>}</p>}
      {item.reason && <p>{item.reason}</p>}
    </article>
  }

  function News({row,full=false,live=false,onOpen}) {
    return <section className="nrBlock">
      <h2>{live?'收盘后至今 · 暂评':'消息研判'}{onOpen && <button type="button" onClick={onOpen}>查原文 →</button>}<strong>{row?.verdict || '未覆盖'}</strong></h2>
      {row ? <>
        <small><time dateTime={row.from}>{et(row.from)}</time> 至 <time dateTime={row.to}>{et(row.to)}</time> 美东 · {row.events.length} 条</small>
        <p>{row.reason}</p>
        {row.counter && <p className="nrNote">反证与缺口 · {row.counter}</p>}
        {full && row.events.map(item=><Story key={item.url} item={item}/>)}
      </> : <p>近十个收盘窗口之外或消息资料不足，无法还原该日事件。</p>}
    </section>
  }

  function View({analysis,full,onOpen}) {
    return <section className="nrBlock">
      <h2>量价研判 · 1–5 日{onOpen && <button type="button" onClick={onOpen}>看详情 →</button>}<strong>{analysis?.verdict || '暂不判断'}</strong></h2>
      {analysis ? <>
        <small>纳指环境 · {analysis.regime || '缺测'}</small>
        <p>{analysis.reason}</p>
        <p className="nrNote">确认条件 · {analysis.condition}</p>
        <p className="nrNote">失效条件 · {analysis.invalid}</p>
        {full && <div className="nrMetrics">
          <span>5 日均线 <b>{number(analysis.ma5)}</b></span>
          <span>20 日均线 <b>{number(analysis.ma20)}</b></span>
          <span>量比 <b>{Number.isFinite(analysis.volumeRatio)?number(analysis.volumeRatio)+'×':'—'}</b></span>
        </div>}
      </> : <p>需要当日收盘及足够的历史日线，资料不足时不外推。</p>}
    </section>
  }

  function Relative({analysis}) {
    return <section className="nrBlock">
      <h2>相对表现</h2>
      <small>截至所选日的累计涨跌幅 · 费半为费城半导体指数（SOX），纳指为纳斯达克综合指数（IXIC）。缺测以 — 表示。</small>
      {analysis ? <table><thead><tr><th>交易日</th><th>NVDA</th><th>费半</th><th>纳指</th></tr></thead>
        <tbody>{analysis.comparisons.map(r=><tr key={r.days}><th>{r.days} 日</th>
          <td>{change(r.nvda)}</td><td>{change(r.sox)}</td><td>{change(r.ixic)}</td></tr>)}</tbody></table>
        : <p>暂无可核对的相对表现。</p>}
    </section>
  }

  return function NvdaResearch({m,feed,batchState,now=Date.now(),onRecord,recordStatus,clearRecordStatus,returnButton}) {
    const [tab,setTab]=useEntryState(React,'nvdaResearchTab',0)
    const [selected,setDay]=useEntryState(React,'nvdaResearchDate','')
    const page=Number.isInteger(tab) && pages[tab]?tab:0
    const [data,setData]=React.useState({rows:[],pending:true})
    const [attempt,retry]=React.useState(0)
    React.useEffect(()=>{
      const controller=new AbortController()
      const {signal}=controller
      setData(old=>({...old,pending:true}))
      loadNvdaSeries({signal,now:Date.now()}).then(result=>{
        if (!signal.aborted) setData(result)
      }).catch(()=>{
        if (!signal.aborted) setData(old=>({...old,pending:false,stale:true,issue:'日线读取失败，请重试。'}))
      })
      return ()=>controller.abort()
    },[attempt])
    const evidence=React.useMemo(()=>nvdaEvidence(feed,now),[feed,now])
    const {rows}=data
    const days=React.useMemo(()=>[...new Set([...rows.map(r=>r.date),...evidence.rows.map(r=>r.date)])].sort().reverse(),[rows,evidence])
    const latest=days[0] || ''
    const date=typeof selected==='string' && /^\d{4}-\d{2}-\d{2}$/.test(selected) && selected<=latest ? selected : latest
    React.useLayoutEffect(()=>{clearRecordStatus?.()},[date,page,clearRecordStatus])
    const historical=date!==latest
    const choose=d=>setDay(d===latest?'':d)
    const index=rows.findIndex(r=>r.date===date)
    const quote=rows[index]
    const chartEnd=index>=0?index:rows.findLastIndex(r=>r.date<date)
    const news=evidence.rows.find(r=>r.date===date)
    const analysis=React.useMemo(()=>index>=0?nvdaClose(rows,index):null,[rows,index])
    const select=i=>{if(rows[i]) choose(rows[i].date)}
    const prev=days.indexOf(date)
    const delta=priceChange(rows,index)
    const tabs=React.useRef(null)
    const open=i=>{
      setTab(i)
      const button=tabs.current?.children[i]
      button?.focus({preventScroll:true})
      button?.scrollIntoView({block:'nearest'})
    }
    const financial=<section className="nrBlock">
      <h2>财报背景</h2>
      {news?.financial?<Story item={news.financial}/>:<p>所选窗口未覆盖可核实的财报，不引用此后披露。</p>}
    </section>
    const limits=<div className="nrNote nrCoverage">
      {batchState==='pending'?'新闻快照核对中。':batchState==='local'?'新闻使用保留快照。':''}
      {Number.isFinite(Date.parse(feed?.checked)) && Date.parse(feed.checked)<=now &&
        <span>新闻快照核对至 {et(feed.checked)} 美东</span>}
      {evidence.issues.map(issue=><span key={issue}>{issue}</span>)}
      <span>按美东前收后至当收（含）归档。消息和量价独立研判，不能证明因果或预测次日涨跌。</span>
    </div>
    const compactStatus=page===4 && !historical && !data.pending && !data.issue && !data.stale && rows.length>0
    const status=<div className="nrStatus" role="status" data-warning={!data.pending && (data.issue || data.stale || !rows.length) ? '' : undefined}>
      {compactStatus?<span>美东收盘<br/>{date}</span>:
        <span>{historical?'历史回看':'美东收盘'} · {data.pending?'日线加载中…':rows.length?'独立站截至 '+rows.at(-1).date:'日线暂缺'}
          {data.issue && ' · '+data.issue}</span>}
      <button type="button" disabled={data.pending} onClick={()=>retry(n=>n+1)}>{data.pending?'核对中':data.issue || data.stale || !rows.length?'重试':'刷新日线'}</button>
    </div>
    return <div className="nvResearch" data-journal={page===4 || undefined}>
      <div className="nrNavigation">
        {returnButton}
        <nav ref={tabs} aria-label="研究台分区">
          {pages.map((label,i)=><button type="button" key={label} aria-pressed={page===i}
            onClick={()=>setTab(i)}>{label}</button>)}
        </nav>
      </div>
      <section className="nrBar">
        <div className="nrIdentity"><strong>NVDA</strong>
          <small>英伟达 · 美东交易日</small>
          {page===0 && <div className="nrQuick">
            <span>量价 1–5 日 <b>{analysis?.verdict || (data.pending?'核对中':'暂不判断')}</b></span>
            <span>消息 <b>{news?.verdict || '未覆盖'}</b></span>
          </div>}
        </div>
        <div className="nrPicker">
          <button type="button" aria-label="上一交易日" disabled={prev<0 || prev>=days.length-1} onClick={()=>choose(days[prev+1])}>‹</button>
          <select aria-label="研究日期" value={date} disabled={!days.length} onChange={e=>choose(e.target.value)}>
            {prev<0 && <option value={date}>{date || '待核对'}</option>}
            {days.map(d=><option key={d} value={d}>{d}</option>)}
          </select>
          <button type="button" aria-label="下一交易日" disabled={prev<=0} onClick={()=>choose(days[prev-1])}>›</button>
          <button type="button" className="nrLatest" aria-pressed={!historical} onClick={()=>setDay('')}>最新</button>
        </div>
        {!compactStatus && status}
      </section>
      {page<2 && <>
        {quote ? <div className="nrQuotes">
          <div><small>收盘 · 美元</small><strong>{number(quote.close)}</strong>
            <b data-sign={Math.sign(delta)}>{change(delta)}</b></div>
          {['open','high','low','volume'].map((k,i)=><div key={k}><small>{['开盘','最高','最低','成交量 · 股'][i]}</small>
            <strong>{number(quote[k],i===3?0:2)}</strong></div>)}
        </div> : !data.pending && <div className="nrGap">{date} 收盘暂缺，未使用其他交易日替代。
          {chartEnd>=0 && <button type="button" onClick={()=>select(chartEnd)}>查看 {rows[chartEnd].date} 收盘 →</button>}</div>}
      </>}
      {page===0 && <>
        <div className="nrOverview">
          <div className="nrPlot">
            {chartEnd>=0 ? <>
              {!quote && <p>以下仅为截至 {rows[chartEnd].date} 的历史走势</p>}
              <Chart rows={rows} index={chartEnd} onSelect={select}/>
            </> : <p>{data.pending?'正在核对历史日线…':'暂无可展示的历史走势，可继续查阅新闻与事件。'}</p>}
          </div>
          <div className="nrStack">
            <View analysis={analysis} onOpen={()=>open(1)}/>
            <News row={news} onOpen={()=>open(2)}/>
          </div>
        </div>
        {financial}
        {limits}
      </>}
      {page===1 && <>
        <div className="nrActions">
          <button type="button" onClick={()=>open(4)}>查看逐日验证</button>
          <button type="button" disabled={!quote || typeof onRecord!=='function'}
            onClick={e=>{e.currentTarget.focus({preventScroll:true});onRecord({date,analysis,quote})}}>记录我的判断</button>
          <small role="status">{recordStatus}</small>
          <small>个人判断单独保存，不计入量价验证。</small>
        </div>
        <div className="nrPair"><View analysis={analysis} full/><News row={news}/></div>
        <div className="nrPair"><Relative analysis={analysis}/>
          <section className="nrBlock"><h2>逐日回看</h2>
            <div className="nrDays">{days.filter(d=>d<=date).slice(0,10).map(d=>
              <button type="button" key={d} aria-label={d} aria-pressed={d===date} onClick={()=>choose(d)}>{d.slice(5)}</button>)}</div>
            <small>仅使用截至所选日的量价数据。均线单位为美元，量比为倍数。</small>
          </section>
        </div>
        {limits}
      </>}
      {page===2 && <>
        {!historical && evidence.live && <News row={evidence.live} live full/>}
        <News row={news} full/>
        {financial}
        {limits}
      </>}
      {page===3 && <>
        <div className="nrNote">同业采用主站统一日线，与独立站的收盘及复权口径可能不同。</div>
        <Peers date={date} m={m} rows={rows} index={index} now={now}/>
      </>}
      {page===4 && <Journal rows={rows} date={date} pending={data.pending} status={compactStatus && status}
        onReview={day=>{choose(day);open(1)}}/>}
      <footer>{page===3?'同业行情 · 主站 Yahoo Finance 日线':<>量价来源 · <a href="https://disketr.github.io/nvda/" target="_blank" rel="noopener noreferrer">英伟达独立站 ↗</a></>}
        <span>美元计价 · 非实时行情</span>
        {!historical && <a href="https://disketr.github.io/nvda/#journal" target="_blank" rel="noopener noreferrer">逐日验证 · 独立站 ↗</a>}
      </footer>
    </div>
  }
}

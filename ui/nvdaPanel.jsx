import {trackingAnchor} from './nvdaRoute.js'
import {nvdaDaily} from './nvdaDaily.js'
import {newYork} from './freshness.js'
import {nvdaEvidence} from './nvdaEvidence.js'
import {reportSourceClock} from './reportClock.js'
import {stockSeed} from './trackingSource.js'

function change(value,unit='%') {
  if (!Number.isFinite(value)) return '缺测'
  const magnitude=Math.abs(value)
  const digits=magnitude>0 && magnitude<0.005 ? magnitude.toPrecision(2) : magnitude.toFixed(2)
  return (value>0?'+':value<0?'-':'')+digits+unit
}

const categories={company:'公司动态',earnings:'财报与指引',policy:'政策监管',supply:'产业链'}
const sources={nvidia:'英伟达投资者关系',blog:'英伟达博客',media:'Yahoo Finance',wire:'Google 新闻',
  policy:'美国联邦公报',micron:'美光投资者关系',sk:'SK 海力士',arm:'Arm 新闻室'}

function eastern(iso) {
  const ms=reportSourceClock(iso)?.millis
  if (!Number.isFinite(ms)) return ''
  const {date,minutes}=newYork(ms)
  const two=n=>String(n).padStart(2,'0')
  return date+' '+two(Math.floor(minutes/60))+':'+two(minutes%60)+':'+two(new Date(ms).getUTCSeconds())
}
const direction=event=>event.direction===1?'利多':event.direction===-1?'利空':
  event.topic==='mixed'?'分歧':event.topic==='results' && event.facts?.yoyPct===0?'中性':'待核实'
function categoryLabel(events) {
  const states=new Set(events.map(direction))
  if (states.has('分歧') || (states.has('利多') && states.has('利空'))) return '分歧'
  return ['利多','利空','中性','待核实'].find(label=>states.has(label))
}

const ordered=events=>[...events].sort((a,b)=>Math.abs(b.direction)-Math.abs(a.direction))
const range=row=>eastern(row.from)+' 至 '+eastern(row.to)
function financialFacts({title,facts}) {
  if (!facts) return ''
  const {revenueM,yoyPct,outlookM}=facts
  const actual='营收 '+revenueM/100+' 亿美元，同比'+change(yoyPct)
  if (outlookM==null) return actual
  const interval=title==='NVIDIA Announces Financial Results for Third Quarter Fiscal 2027' &&
    outlookM===130000 ? '（上下浮动 ±3%，即 1,261 至 1,339 亿美元）' : ''
  return actual+'。下季营收指引中点 '+outlookM/100+' 亿美元'+interval
}

// Only the event window is captured. The user's judgment and invalidation stay blank.
function evidence(row) {
  let text=row.date+' · 消息研判（美东） · '+row.verdict+'\n按发布时间回看，可能包含后收录的资料。'
  const summary=row.reason+(row.counter?'\n反证与缺口 · '+row.counter:'')
  if (summary.length<=360) text+='\n'+summary
  // Fit complete titles into the existing editor, keeping both sides first.
  const all=ordered(row.events)
  const events=[...new Set([all[0],all.find(e=>e.direction===-all[0].direction),...all].filter(Boolean))]
  for (const [i,event] of events.entries()) {
    const fact='\n'+eastern(event.iso)+' · '+sources[event.source]+' · '+categories[event.category]+
      ' · '+direction(event)+'\n'+event.title+'\n'+(financialFacts(event)||event.reason)
    if ((text+fact).length>1460) {
      text+='\n另有 '+(events.length-i)+' 条请回面板核对。'
      break
    }
    text+=fact
  }
  return {...stockSeed('NVDA'),benchmark:'美东 '+range(row)+' · 前收后至当收（含）',
    evidence:text,notice:'已带入所选交易日的事件资料。请核对后填写个人判断，不会自动保存。'}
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

  function Publication({event,feed}) {
    const status=event.category && feed?.nvda?.sources?.[event.source]
    return <>
      <small>{sources[event.source]} · 发布于 <time dateTime={event.iso}>{eastern(event.iso)}</time> 美东</small>
      <a href={event.url} target="_blank" rel="noopener noreferrer">{event.title} ↗</a>
      {event.facts && <p>{financialFacts(event)}</p>}
      {status?.at && <small>{status.ok?'来源更新':'来源缓存'} · {eastern(status.at)} 美东</small>}
    </>
  }

  function Evidence({row,feed}) {
    return <>
      <div className="nvdaDimensions">
        {Object.entries(categories).map(([id,name])=>{
          const events=ordered(row.events.filter(event=>event.category===id))
          const label=categoryLabel(events)
          return <details key={id} className="nvdaCategory" data-category={id}>
            <summary>{name}<span className="nvdaCount">
              {label && <b data-state={label}>{label}</b>}
              {events.length ? events.length+' 条' : '未收录'}
            </span></summary>
            {!events.length && <p>此时段未收录可核对的{name}材料，不代表没有新消息。</p>}
            {events.map(event=><article key={event.url} className="nvdaEvent" data-source={event.source}>
              <p className="nvdaImpact"><b data-state={direction(event)}>{direction(event)}</b> · {event.reason}</p>
              <Publication event={event} feed={feed}/>
            </article>)}
          </details>
        })}
      </div>
      {row.financial && <details className="nvdaFinancial">
        <summary>最近官方财报 · {eastern(row.financial.iso).slice(0,10)} <small>仅作背景</small></summary>
        <Publication event={row.financial} feed={feed}/>
      </details>}
    </>
  }

  function Window({row,feed}) {
    return <>
      <small className="nvdaWindow">美东 <time dateTime={row.from}>{eastern(row.from)}</time> 后至 <time dateTime={row.to}>{eastern(row.to)}</time>（含）</small>
      <p className="nvdaReason">{row.reason}</p>
      {row.counter && <p className="nvdaCounter">反证与缺口 · {row.counter}</p>}
      <Evidence row={row} feed={feed}/>
    </>
  }

  function Market({market,date}) {
    const row=market.rows.find(item=>item.date===date)
    return <section className="nvdaMarket" aria-label="市场表现">
      <h3>市场表现 <small>单独对照，不参与消息判断</small></h3>
      {!row ? <small>所选交易日无行情对照。</small> : <>
        <div className="nvdaBody">
          <Trend rows={market.rows} row={row}/>
          <div className="nvdaRead">
            <small>{row.date} 美股收盘 · <b className="nvdaStrength">{row.verdict}</b></small>
            <dl className="nvdaFacts">
              {[['NVDA 日涨跌',row.nvda],['相对 SOXX',row.vsSoxx],['相对纳指',row.vsNasdaq]].map(([key,v],i)=>
                <div key={key}><dt>{key}</dt><dd>{change(v,i?'':'%')}{i>0 && Number.isFinite(v) && <small> 个百分点</small>}</dd></div>)}
            </dl>
            <small className={row.issue?'trackingNotice':undefined}>{row.reason}</small>
            <small>相反证据 · {row.counter}</small>
            {market.issue && !row.issue && <small className="trackingNotice">最新行情 · {market.issue}</small>}
          </div>
        </div>
        <details>
          <summary>行情方法与来源</summary>
          <p>{row.from} 至 {row.date}，英伟达收盘涨跌幅分别减去 SOXX（半导体 ETF）{change(row.soxx)} 和纳斯达克综合指数 {change(row.nasdaq)}，相对差以百分点计。缺测不跨日补算。</p>
          {Object.entries(market.sources).map(([key,s])=><p key={key}>
            <a href={s.url} target="_blank" rel="noopener noreferrer">{s.source} ↗</a>
            {s.retrievedAt && ' · 采集于 '+eastern(s.retrievedAt)+' 美东'}{s.issue && ' · '+s.issue}
          </p>)}
        </details>
      </>}
    </section>
  }

  return function NvdaPanel({m,feed,batchState,now,day,selectDay,research,stock,record,disabled,showNvda,setShowNvda}) {
    const {rows,live,issues}=React.useMemo(()=>nvdaEvidence(feed,now),[feed,now])
    const market=React.useMemo(()=>nvdaDaily(m,now),[m,now])
    const row=rows.find(r=>r.date===day) || rows[0]
    const dayPicker=React.useRef(null)
    const pending=batchState==='pending'
    const recent=rows.find(r=>r.verdict==='利多' || r.verdict==='利空')
    const allowed=!pending && row?.events.length>0 && ['利多','利空','中性','分歧'].includes(row.verdict)
    const checked=reportSourceClock(feed?.checked)?.millis<=now && eastern(feed.checked)
    return <section className="nvdaPanel" aria-label="英伟达每日判断">
      <div className="nvdaEntry">
        <button type="button" aria-expanded={showNvda} aria-controls="nvda-message"
          onClick={()=>setShowNvda(!showNvda)} className="nvdaToggle">
          <span aria-hidden="true">{showNvda?'▾':'▸'}</span>
          <b>NVDA</b>
          {row && <time dateTime={row.date}>{row.date.slice(0,4)===rows[0].date.slice(0,4)
            ? row.date.slice(5).replace('-','/') : row.date}</time>}
          <span>{pending?'消息核对中':row?.verdict?'消息 · '+row.verdict:'暂无消息'}</span>
        </button>
        <button type="button" className="trackingLink" data-return={trackingAnchor}
          onClick={()=>research(row && row!==rows[0] ? row.date : undefined)}>
          英伟达研究台 <span aria-hidden="true">→</span>
        </button>
      </div>
      <div id="nvda-message" hidden={!showNvda}>
        <div className="nvdaHead">
          <h2>英伟达 <small>NVDA · 消息研判</small></h2>
          {row && <label>美股交易日
            <select ref={dayPicker} aria-label="美股交易日" value={row.date} onChange={e=>selectDay(e.target.value)}>
              {rows.map(r=><option value={r.date} key={r.date}>{r.date} · {r.verdict} · {r.events.length} 条</option>)}
            </select>
          </label>}
          {!pending && recent && recent!==rows[0] && recent!==row &&
            <button type="button" className="nvdaGuide" onClick={e=>{
              if (document.activeElement===e.currentTarget) dayPicker.current?.focus({preventScroll:true})
              selectDay(recent.date)
            }}>
              最近有明确影响 · <time dateTime={recent.date}>{recent.date.slice(0,4)===rows[0].date.slice(0,4)
                ? recent.date.slice(5).replace('-','/') : recent.date}</time> {recent.verdict} →
            </button>}
        </div>
        {live ? <details className="nvdaLive">
          <summary>收盘后至今 <b className="nvdaLiveVerdict" data-state={live.verdict}>{live.verdict}</b>
            <small>暂评 · {live.events.length?live.events.length+' 条':'未收录'}</small></summary>
          <Window row={live} feed={feed}/>
        </details> : <small>暂无收盘后观察时段</small>}
        {row && <section className="nvdaDay" data-date={row.date}>
          <div className="nvdaSummary" aria-live="polite" aria-atomic="true">
            <strong className="nvdaVerdict" data-state={row.verdict}>{row.verdict}</strong>
            <small>{row.date} · {row===rows[0]?'最近收盘':'历史回看'} · {row.events.length ? row.events.length+' 条材料' : '未收录材料'}</small>
          </div>
          <Window row={row} feed={feed}/>
        </section>}
        <div className="nvdaIssues">
          {pending ? '正在核对新闻快照…' : <>
            {batchState==='local' && '保留快照 · '}
            {issues.map((issue,i)=><span key={i}>{issue}</span>)}
            {checked && <small>新闻核对至 {checked} 美东</small>}
          </>}
        </div>
        <small className="nvdaLimit">标题不能证明股价因果，也不能预测次日涨跌。</small>
        <div className="nvdaFoot">
          <div className="nvdaControls">
            <button className="trackingLink" data-return="tracking:nvda" onClick={stock}>个股详情</button>
            <button className="trackingLink" disabled={disabled || !allowed}
              onClick={e=>record(e,evidence(row))}>记录 NVDA 判断</button>
          </div>
          <details className="nvdaMethod">
            <summary>研判方法与来源</summary>
            <p>美东前次收盘后至当次收盘，含当次收盘时刻。盘后及休市新消息暂列，待下次收盘再归日。历史按发布时间回看，收录可能滞后。</p>
            <p>按事件核对影响，重复报道不增加权重。传闻、待核条款和未确认的订单不作多空依据。未收录不代表没有消息。</p>
          </details>
        </div>
        <Market market={market} date={row?.date}/>
      </div>
    </section>
  }
}

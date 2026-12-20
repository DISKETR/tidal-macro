import {newsCoverage} from './newsCoverage.js'
import {bjTime,newYork} from './freshness.js'
import {dayValue,fedOfficial,fedMirror,fedDistribution,legacyReportReference,marketSource,netflowInputs,netflowReconciliation,safeSource,snapshotWatch,sourceCategory,sourceHost,sourceIsoUTC} from '../lib/sourceRecords.js'

const rateBand=bp=>(bp/100).toFixed(2)+'% 至 '+((bp+25)/100).toFixed(2)+'%'

// Classify this saved selection by US Eastern calendar day, not by the
// snapshot's trade date or by assuming an intraday meeting outcome.
function watchForView(snapshot,now=Date.now()) {
  const watch=snapshotWatch(snapshot,now)
  if (!watch) return watch
  const nyDay=Number.isFinite(now) && Number.isFinite(new Date(now).getTime()) ? newYork(now).date : null
  return {...watch,viewNyDay:nyDay}
}
function watchHorizon(meeting,nyDay) {
  if (!dayValue(nyDay)) return ['unknown','当前会期时点未能核对 · 保留采集时快照']
  if (meeting<nyDay) return ['historical','已过会期 · 历史预期']
  if (meeting===nyDay) return ['today','美国东部今日会期 · 快照不区分会前与会后']
  return ['later','快照中的后续会期']
}

export function createSources(React) {
  function External({url,children,...props}) {
    const href=safeSource(url)
    return href?<a {...props} href={href} rel="noreferrer" target="_blank">{children} ↗</a>:null
  }

  function FlowClock({at,name}) {
    const utc=sourceIsoUTC(at)
    return utc ? <time data-flow-clock={name} dateTime={utc}>{utc.slice(0,-1).replace('T',' ')} UTC</time> :
      <>有效时刻未收录</>
  }

  function MarketSource({m,id}) {
    const s=m[id]
    if (!s) return null
    const guide=marketSource(id,s)
    if (!guide && !safeSource(s.url)) return <small>{s.source || '来源未收录'} · 暂无可核验外链</small>
    if (!guide) return <External className="source" title={s.delay} url={s.url}>
      {s.name} · {s.source} · {s.frequency} · {s.asOf} · {s.delay} · {sourceCategory(s.url)}
    </External>
    const basis=id==='netflow'?netflowInputs(m,guide.raw):null
    return <div className="sourceProof" data-source-key={id}>
      <small>{s.source} · {s.frequency} · {guide.raw ? <>UTC 观测日 <time dateTime={guide.raw[0]}>{guide.raw[0]}</time>
        {' · 快照原值 '+guide.raw[1]+' '+guide.unit}</>:'缺少可核实读数'}{s.cached && ' · 缓存'}
        {basis?.cached && ' · 使用缓存输入计算'}{id==='netflow' && guide.raw && !basis && ' · 同日净额待核验'}</small>
      <External className="source" url={guide.url}>{guide.title}</External>
      <details>
        <summary>口径与来源</summary>
        <p>{guide.note}</p>
        {basis && <>
          <p>{netflowReconciliation(guide.raw[1],basis.inflow,basis.outflow)}</p>
          <p data-flow-leg="inflow">流入采集标记：<FlowClock at={basis.inflowAt} name="inflow"/>
            {m.inflow.cached===true?' · 沿用缓存':''}</p>
          <p data-flow-leg="outflow">流出采集标记：<FlowClock at={basis.outflowAt} name="outflow"/>
            {m.outflow.cached===true?' · 沿用缓存':''}</p>
        </>}
        {id==='netflow' && !basis && <p>当前快照的同日输入、采集时点或净额比对未通过核验，未重算。</p>}
        <p>来源观测：{dayValue(s.asOf)?s.asOf+' UTC（未收录时分秒）':bjTime(s.asOf)+' 北京时间'} ·
          {id==='netflow'?<>{s.derived?'净额计算标记':'净额采集标记'}：<FlowClock at={s.retrievedAt} name="netflow"/>。</>:
            <>{s.derived?'计算':'采集'}标记：{bjTime(s.retrievedAt)} 北京时间。</>}</p>
        {s.delay && <p>{s.delay}</p>}
        {guide.alternatives.map(({url,label})=><External key={url} className="source" url={url}>{label}</External>)}
      </details>
    </div>
  }

  function MarketBatch({time,state}) {
    const iso=sourceIsoUTC(time)
    const label=state==='pending'?'等待本轮核验，仍展示当前快照。':
      state==='local'?'当前为保留快照，未确认本轮联网更新。':'当前已读取的行情快照。'
    return <p className="desc" data-market-batch="" data-state={state}>
      <strong>当前行情快照的批次时间：</strong>{iso?<time dateTime={iso}>{iso} UTC</time>:'未收录有效时刻'}
      <span>　{label} 这不是单个指标的观测日或现货报价时间。</span>
    </p>
  }

  function NewsStatus({feed,batchState,source,empty,filtered,clear}) {
    const note=newsCoverage(feed,batchState,source)
    const waiting=batchState==='pending'
    return <>
      {note&&<p className="coverage-note" data-news-coverage="" role="status">{note}</p>}
      {empty&&!waiting&&<div className="empty news-empty" data-news-empty="">
        <span>{filtered?'暂无匹配消息。':'当前快照暂无可展示的新闻。'}</span>
        {filtered&&<button type="button" className="textlink" onClick={event=>{
          const input=event.currentTarget.closest('.feed')?.querySelector('.filters input')
          clear()
          input?.focus()
        }}>清空筛选</button>}
      </div>}
    </>
  }

  function SourceTiles({items,kind,batchState}) {
    const calendar=kind==='calendar'
    return <>
      <div className="sourceTiles">
        {Object.entries(items || {}).map(([name,s])=>{
          const url=safeSource(s.url)
          const state=batchState==='pending'?'正在核对':
            (batchState==='local'?'保留快照 · ':'')+(s.ok===true?'已'+(calendar?'同步':'采集'):
              s.ok===false?(batchState==='local'?'未更新':'本批未更新'):'状态未收录')
          if (!url) return <span key={name}>{name} · 无可核实的订阅地址</span>
          return <a href={url} key={name} rel="noreferrer" target="_blank">
            <b>{name} ↗</b>
            <span className={s.ok?'pos':'warn'}>{state}{batchState!=='pending'&&s.ok===true&&Number.isInteger(s.count)?' · '+s.count+' 条':''}</span>
            <small>{sourceCategory(url,kind)} · {sourceHost(url)}</small>
            {s.at && <small>上次成功：{bjTime(s.at)} 北京时间</small>}
          </a>
        })}
      </div>
      {!calendar && <p className="desc">
        订阅地址用于阅读器，打开可能看到 XML。若抓取失败，不能只凭采集状态认定原站下线。BLS 也可直接查
        {' '}<External className="textlink" url="https://www.bls.gov/newsroom/">官方公告</External>。
      </p>}
      {calendar && <p className="desc">.ics 是可订阅的日历文件，不是公告正文；实际下载由浏览器处理。</p>}
    </>
  }

  function ProviderDirectory({links}) {
    return <>
      <div className="wrap pills">{Object.entries(links).map(([name,url])=>
        <External key={name} url={name==='CME FedWatch'?fedOfficial:url}>
          {name} · {name==='CME FedWatch'?'官方当前窗口':sourceCategory(url,'directory')}
        </External>)}</div>
      <p className="desc">
        站内快照不随外站实时变化。访问受限（如 403）、限流（如 429）、超时、登录、维护和页面不存在是不同情况；
        此处没有实时检测外站可用性，标题正常也不代表正文可读。
      </p>
    </>
  }

  function WatchEvidence({watch,selected,fedOrigin=false}) {
    const current=watch && selected && {...watch,...selected}
    const [scope,status]=watchHorizon(selected?.meeting,watch?.viewNyDay)
    return <div className="watchEvidence">
      {fedDistribution(current)?<>
        <small>{current.date} 交易日 · 美国会议日 {current.meeting}{watch.cached && ' · 沿用缓存'}
          {' · '}<span data-watch-horizon={scope}>{status}</span></small>
        {/* Remember only the full Fed origin panel in the existing history-entry return receipt. */}
        <details data-panel={fedOrigin?'fed-watch-evidence':undefined}>
          <summary>站内同步快照与来源</summary>
          <p>降息 {current.cut}% · 持平 {current.hold}% · 加息 {current.hike}%。这是期货定价，不是联储承诺。</p>
          {Number.isSafeInteger(watch.base) && <p>相对交易日政策区间 {rateBand(watch.base)}。</p>}
          {selected.dist?.length ? <ul className="watchBands" aria-label="目标区间分档概率">
            {selected.dist.map(([bp,p])=><li key={bp}>{rateBand(bp)} · {p}%</li>)}
          </ul> : <p>本会议没有可复核的目标区间细分，仅显示三档汇总。</p>}
          <p>{watch.source} · 同步生成 {bjTime(watch.asOf)} · 采集标记 {bjTime(watch.retrievedAt)}，均为北京时间。</p>
          {watch.url===fedMirror && <External className="source" url={fedMirror}>第三方同步来源 · 可能超时或受限</External>}
        </details>
      </>:<small>暂无通过来源、时点和概率核验的站内快照。</small>}
      <External className="source" url={fedOfficial}>CME FedWatch · 官方当前窗口，不等于本期快照</External>
    </div>
  }

  function StorySource({story}) {
    const url=safeSource(story.url)
    const when=bjTime(story.iso)
    const [state,setState]=React.useState('')
    const manual=React.useRef(null)
    async function copy() {
      try {
        await navigator.clipboard.writeText(url)
        setState('copied')
      } catch {
        setState('manual')
      }
    }
    React.useEffect(()=>{
      if (state==='manual') {
        manual.current?.focus()
        manual.current?.select()
      }
    },[state])
    // Returning to another story must not share any copy status or address.
    React.useEffect(()=>{setState('')},[url])
    return <div className="storySource" data-story-source="">
      <div className="storySourceRow">
        {url && <External className="textlink" url={url}>{story.source || sourceHost(url)} 原文</External>}
        {url && <span>{sourceHost(url)}</span>}
        <span>发布日期：{when==='时刻未收录'?when:<time dateTime={story.iso}>{when.slice(0,16)} 北京时间</time>}</span>
        {url && <button type="button" className="textlink" onClick={copy}>复制原文地址</button>}
      </div>
      <small className="desc">站内记录与外部全文分开；原站可能需要登录、受到网络限制，或更新原文。</small>
      {state==='copied' && <small role="status">已复制原文地址</small>}
      {state==='manual' && <label className="storySourceManual">浏览器未允许自动复制，请手动复制原文地址
        <input ref={manual} readOnly value={url}/></label>}
    </div>
  }

  return {NewsStatus,MarketBatch,MarketSource,SourceTiles,ProviderDirectory,WatchEvidence,StorySource,snapshotWatch:watchForView,legacyReportReference}
}

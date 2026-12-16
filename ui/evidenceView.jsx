import {change,fmt,last,signed} from '../lib/research.ts'
import {bjTime,freshness,validDay} from './freshness.js'
import {evidenceHref,hasPin,matchesRecord,snapshotRecord} from './evidence.js'
import {revealFocus} from './focus.js'
import {observation} from './observation.js'
import {createObservationView} from './observationView.jsx'
import {stocks} from './market.js'

export function openAtTop(event) {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  window.scrollTo(0,0)
  return true
}

// Keep only the trigger id with the history entry for keyboard Back.
export function rememberLink(event,origin) {
  if (!openAtTop(event)) return
  try {
    history.replaceState({...history.state,evidenceLink:event.currentTarget.id},'',origin || location.href)
  } catch { /* The link still works if the offline browser denies history writes. */ }
}

// Explicit return links also work on direct entry without a previous page.
let pendingReturn
export function useReturnFocus(React,ready) {
  React.useLayoutEffect(()=>{
    if (!ready) return
    const id=pendingReturn?.hash===location.hash ? pendingReturn.id : history.state?.evidenceLink
    pendingReturn=null
    const target=id && document.getElementById(id)
    if (!target?.hasAttribute('data-evidence')) return
    target.focus({preventScroll:true})
    target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
  },[ready])
}

export function createEvidence({React,OriginalAsset}) {
  const {Reading}=createObservationView(React)
  function Evidence({title,children,back,label,returnId}) {
    const heading=React.useRef(null)
    React.useLayoutEffect(()=>{
      heading.current.focus({preventScroll:true})
      heading.current.scrollIntoView({block:'start',behavior:'instant'})
    },[title])
    return <section className="panel evidence" onFocus={e=>revealFocus(e.target)}>
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      {children}
      <a className="textlink" href={back} onClick={e=>{
        if (openAtTop(e) && returnId) pendingReturn={hash:back,id:returnId}
      }}>← {label}</a>
    </section>
  }

  function Origin({item}) {
    return <>
      <dt>来源</dt><dd>{item.source} · {item.frequency}</dd>
      <dt>源端时刻</dt><dd>{validDay(item.asOf) ? '只记录观测日，具体时刻未收录' : bjTime(item.asOf)}</dd>
    </>
  }
  function Provider({item}) {
    return <>
      {item.delay && <p className="desc">{item.delay}</p>}
      <a className="textlink" href={item.url} target="_blank" rel="noreferrer">来源页（内容可能已更新） ↗</a>
    </>
  }
  function ArchiveEvidence({report,metric,back}) {
    return <Evidence title={metric.name+' · 日报存档'} back={back}
      returnId={'quote-'+report.metrics.indexOf(metric)} label={'返回 '+report.day+' 日报'}>
      <p>{report.day} 期 · {report.mode} · 以下时刻均为北京时间</p>
      <dl>
        <dt>观测日</dt><dd>{metric.date}</dd>
        <dt>存档读数</dt><dd><strong>{metric.value} {metric.unit==='%'?'':metric.unit}</strong></dd>
        <dt>存档变动</dt><dd>{metric.move && metric.move!=='—' ? metric.move+' · 相对前一观测' : '未收录'}</dd>
        <Origin item={metric}/>
        <dt>行情批次</dt><dd>{bjTime(report.asOf)}</dd>
        <dt>日报生成</dt><dd>{bjTime(report.created)}</dd>
      </dl>
      <p>沿用日报保存的数字。行情批次标记在采集开始时，不能据此认定当时已经收盘或拿到这些读数。
        原始逐笔行情和前值采集时刻未存档。</p>
      <Provider item={metric}/>
    </Evidence>
  }
  function Asset(props) {
    const {m,focus:key,now,query,selection}=props
    const params=new URLSearchParams(query)
    const item=Object.hasOwn(m,key) && m[key]
    if (!hasPin(query) && (item || Object.hasOwn(stocks,key))) {
      if (!Array.isArray(item?.points)) return <section className="panel">
        <h2>{stocks[key] || item?.name || key} · 快照暂缺</h2>
        <p>本批未收录此标的，暂无可核对的读数或变化。</p>
        <button className="textlink" onClick={props.syncMarket}>重新同步行情</button>
      </section>
      const record=observation(key,item,now)
      return <OriginalAsset {...props} historyPoints={record.points}
        reading={<Reading record={record} item={item}/>}/>
    }
    const back=evidenceHref('home','',selection)
    const record=snapshotRecord(key,item,now)
    if (!matchesRecord(query,record)) {
      const date=params.get('observed')
      return <Evidence title="这条快照依据不可用" back={back} label="返回首页研判">
        <p role="status">{validDay(date) && '请求的观测日为 '+date+'。'}未找到匹配的观测内容。快照仍在加载、缺少版本标识或原始读数已修订时，请回首页核对。</p>
      </Evidence>
    }
    const status=freshness(key,item,now)
    const flow=key==='etf'
    const reading=n=>fmt(last(item,n),flow?1:2)+' '+item.unit
    return <Evidence title={item.name+' · 首页快照'} back={back} returnId={'brief-'+key} label="返回首页研判">
      <p>当前快照的自动描述 · {status.label} · 以下时刻均为北京时间</p>
      <dl>
        <dt>{flow?'已披露交易日':'观测日'}</dt><dd>{record.observed}</dd>
        <dt>{flow?'日终净流量':'本期读数'}</dt><dd><strong>{flow?signed(last(item),1,' '+item.unit):reading(0)}</strong></dd>
        {!flow && <>
          <dt>前一观测</dt><dd>{item.points.at(-2)[0]} · {reading(1)}</dd>
          <dt>相邻变动</dt><dd>{change(item)}{key==='real' && '（基点）'}</dd>
        </>}
        <Origin item={item}/>
        <dt>采集标记</dt><dd>{bjTime(item.retrievedAt)}</dd>
        <dt>行情批次</dt><dd>{bjTime(record.snapshot)}</dd>
      </dl>
      <p>{flow?'披露日期可能晚于交易日，不能据此推断盘中流向。':'按相邻观测计算，展示值经过舍入。不同市场收盘时刻可能不同。'}</p>
      <Provider item={item}/>
      <a className="textlink" href={evidenceHref('asset',key,selection)} onClick={openAtTop}>查看当前行情与完整序列 ↗</a>
    </Evidence>
  }
  return {Evidence,ArchiveEvidence,Asset}
}

import {bj} from '../lib/events.ts'
import {calendarValues} from './state.js'

export function createCalendar({React, events, replay, Countdown, CalendarIcon, ReleaseTable}) {
  return function Calendar({now, go, calendar, compact}) {
    const [future, setFuture] = React.useState(true)
    const [minScore, setMinScore] = React.useState(0)
    const rows = [...events,...calendar]
      .filter(event => event.score >= minScore && (Date.parse(event.iso) > now) === future)
      .sort((a,b) => (future ? 1 : -1) * (Date.parse(a.iso)-Date.parse(b.iso)))
    return <>
      {!compact && <ReleaseTable go={go}/>}
      <section className="panel agenda">
        <div className="head row">
          <h2><CalendarIcon/>{compact ? '重要日历' : '事件时间表'}</h2>
          {compact ? <button className="textlink" onClick={()=>go('calendar')}>全部 ↗</button>
            : <div className="seg">
              <button onClick={()=>setFuture(true)} aria-pressed={future}>即将公布</button>
              <button onClick={()=>setFuture(false)} aria-pressed={!future}>历史回放</button>
            </div>}
        </div>
        {!compact && <div className="row">
          <small>北京时间 · 未公布指尚未到计划时间，未收录指缺少记录。没有可比预期时，预期差不适用。</small>
          <select aria-label="重要程度" value={minScore} onChange={event=>setMinScore(+event.target.value)}>
            {[0,3,4,5].map(score=><option key={score} value={score}>{score ? score+' 星及以上' : '全部等级'}</option>)}
          </select>
        </div>}
        {rows.slice(0,compact ? 3 : rows.length).map((event,index)=>{
          const date = bj(event.iso)
          const year = date.slice(0,4)
          const yearBreak = index===0 || bj(rows[index-1].iso).slice(0,4)!==year
          const hasReplay = Object.hasOwn(replay,event.id) && !future
          const open = () => hasReplay ? go('replay',event.id) : go('graph',event.topic)
          const {forecast,result,delta} = calendarValues(event, now)
          return <React.Fragment key={event.id}>
            {!compact && yearBreak && <h3 className="year">{year} 年</h3>}
            <article>
              <div className="row">
                <time className="agendaDate" dateTime={event.iso}>{date.slice(0,10)}<small>{date.slice(11)}</small></time>
                <button className="wide" onClick={open}>
                  <b>{event.title}</b>
                  <small className="stars">{'★'.repeat(event.score)}<span>{event.source}</span></small>
                </button>
                <button className="num" onClick={open}>{hasReplay ? '行情复盘 ↗'
                  : future ? <Countdown iso={event.iso} initial={now}/> : '查看情景 ↗'}</button>
              </div>
              {!compact && <>
                <p>{event.before}</p>
                <div className="wrap">
                  <small>预期　{forecast}</small><small>实际　{result}</small><small>预期差　{delta}</small>
                  <a className="textlink" href={event.url} target="_blank" rel="noreferrer">发布机构 ↗</a>
                  {event.forecastUrl && <a className="textlink" href={event.forecastUrl} target="_blank" rel="noreferrer">预期来源 ↗</a>}
                  {hasReplay && event.topic==='cpi' && <button className="textlink"
                    onClick={()=>go('graph',event.id==='nov26' ? 'cool' : 'cpi:'+event.id)}>传导图 ↗</button>}
                </div>
              </>}
            </article>
          </React.Fragment>
        })}
        {!rows.length && <p>本地日历暂无匹配事件，请核对 <a className="textlink" href="https://www.bls.gov/schedule/" target="_blank" rel="noreferrer">BLS 日程 ↗</a></p>}
      </section>
    </>
  }
}

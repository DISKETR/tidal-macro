import {quarterText} from './archiveWindow.js'
import {supportsFullHistory} from './fullHistory.js'

export function fullHistoryViews(React){
  function FullHistorySource({view,data,delayed,wrongDay}){
    const {mode}=view
    const first=data.rows[0]?.tradingDate,last=data.rows.at(-1)?.tradingDate
    const hasNight=data.rows.some(row=>row.sourceSessions?.includes('overnight'))
    return <div className="iex-meta venue-meta" data-full-source="">
      <span>{mode==='1Day'?'全时段日K · 区别于常规收盘价':'全时段 · '+quarterText(view.quarter)}{first&&' · '+first+' – '+last}</span>
      <span>{hasNight?'BOATS 夜盘 + SIP 盘前、盘中、盘后':'仅 SIP 盘前、盘中、盘后'}</span>
      <span>{data.overnightFrom?'夜盘最早成交 '+data.overnightFrom:'归档无夜盘成交记录'}</span>
      {(wrongDay||!delayed.days)&&<span role="status">{wrongDay?'近期交易日不符，仅显示归档':
        delayed.state==='loading'?'正在核对近期成交':'近期数据不全，保留已核实记录'}</span>}
      {last&&last===delayed.data?.tradeDate&&<span>近期成交延迟至少 15 分钟，可能与最新价格不同</span>}
      {data.affectedDates?.length>0&&<span role="status">记录不全 {data.affectedDates.length} 日 · {data.affectedDates.slice(0,3).join('、')}{data.affectedDates.length>3?' 等':''}</span>}
    </div>
  }
  function FullHistoryControls({mode,history,back}){
    const {current:view,status,load}=history
    const direct=supportsFullHistory(mode)
    const index=view?.options.indexOf(view.quarter)
    return <>
      {!view?<button type="button" data-full-history="" disabled={status?.loading}
        onClick={()=>load(direct?mode:'5Min')}>{status?.loading?'读取全时段历史…':direct?'全时段历史 · 最长5年':'全时段历史 · 最长5年（切至5分）'}</button>:
        <button type="button" data-full-history="" onClick={back}>返回近5日</button>}
      {view&&mode!=='1Day'&&index!==view.options.length-1&&<button type="button"
        data-full-earliest="" disabled={status?.loading} onClick={()=>load(mode,view.options.at(-1),{time:0,fraction:.25})}>
        最早 {view.manifest.first.slice(0,4)}</button>}
      {view&&mode!=='1Day'&&<div className="quarter-picker" style={{display:'flex',alignItems:'center',flexWrap:'wrap'}} role="group" aria-label="全时段历史季度">
        <button type="button" disabled={index===view.options.length-1||status?.loading}
          onClick={()=>load(mode,view.options[index+1])}>上一季</button>
        <select aria-label="全时段跳转季度" value={view.quarter} onChange={e=>load(mode,e.target.value)}>
          {view.options.map(id=><option key={id} value={id}>{quarterText(id)}</option>)}
        </select>
        <button type="button" disabled={index===0||status?.loading}
          onClick={()=>load(mode,view.options[index-1])}>下一季</button>
      </div>}
      {view&&status?.loading&&<span role="status">读取全时段历史…</span>}
      {status?.error&&<span role="status">全时段历史暂不可用，保留原图
        <button type="button" onClick={()=>load(status.mode,status.quarter,status.pan)}>重试历史</button></span>}
    </>
  }
  return {FullHistorySource,FullHistoryControls}
}

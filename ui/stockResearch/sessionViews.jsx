import {money} from '../watchlist.js'
import {quoteControls} from './stockQuote.jsx'
import {quoteReference} from './quoteReference.js'
import {marketStamp} from '../watchMarketDetailModel.js'

const venues=[
  ['all','全部时段','BOATS + SIP'],['overnight','夜盘','BOATS'],['pre','盘前','SIP'],
  ['regular','盘中','IEX'],['post','盘后','SIP']
]
const label=id=>venues.find(([key])=>key===id)?.[1]
const missingSessions=(day,session)=>venues.slice(1)
  .filter(([id])=>(session==='all'||session===id)&&day.sessions[id]===null)
  .map(([id])=>label(id))
const time=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const clock=t=>time.format(Date.parse(t))
function hours(id,data){
  const start={overnight:'前日 20:00',pre:'04:00',regular:'09:30',post:data?clock(data.close):'16:00',all:'前日 20:00'}
  const end={overnight:'04:00',pre:'09:30',regular:data?clock(data.close):'16:00',post:data?clock(data.end):'20:00'}
  return start[id]+'–'+(end[id]??end.post)
}

export function sessionViews(React){
  const {Choices,Quote}=quoteControls(React)
  function Picker({session,change,snapshot}){
    return <Choices name="chart-source" active={session!=='regular'} title={
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M2 5h20M2 12h9M2 19h7m6-9 5 3v6l-5 3-5-3v-6Z"/><circle cx="15" cy="16" r="1.5"/>
      </svg>}>
      <strong>图表时段</strong>
      <div role="group" aria-label="图表时段">
        {venues.map(([id,name,source])=><button key={id} type="button" data-session={id} aria-pressed={id===session}
          onClick={()=>change(id)}>{name}<span>{source}</span></button>)}
      </div>
      <button type="button" onClick={snapshot}>SIP 快照</button>
    </Choices>
  }

  function Summary({symbol,session,data,days,summary:s,wide,week}){
    const q=data?.reference,night=session==='overnight'||session==='all'
    const start={overnight:'nightStart',pre:'preStart',post:'close',all:'nightStart'}[session]
    const waiting=data&&data.through<=data[start]
    const missing=data&&missingSessions(data,session)
    const empty=!data?'等待行情':missing?.length?'该时段数据暂不可用':waiting?'尚无可发布的成交':'该时段暂无成交记录'
    const source=venues.find(([id])=>session===id)[2]
    return <div data-session-summary="" className="venue-summary">
      <Quote {...{symbol,wide}} values={s} reference={quoteReference({symbol,session,data,days,summary:s})} delayed night={session==='overnight'} post={session==='post'}/>
      {!s&&<div className="venue-empty">{empty}</div>}
      {night&&q&&<div className="venue-reference" data-session-reference="">
        <span>夜盘参考</span><span>买 <b>{money(q.bid)}</b></span><span>卖 <b>{money(q.ask)}</b></span>
        <small>{marketStamp(q.time)} · 指示报价，非成交</small>
      </div>}
      <div className="iex-meta venue-meta"><span title={data?(week?'最新交易日 ':'交易日 ')+data.tradeDate+' · '+hours(session,data):undefined}>{s?marketStamp(s.time).replace(':00 美东',' 美东')+' 分钟收盘':data?.tradeDate||label(session)}</span>
        <span>{label(session)} · {source} · <b>成交延迟至少 15 分钟</b></span></div>
      {!!missing?.length&&<div className="venue-warning" role="status">{missing.join('、')}数据暂不可用{session==='all'?'，汇总仅含可用时段':''}</div>}
    </div>
  }

  function Empty({symbol,session,feed,week,back}){
    const {data,state}=feed
    const failed=state==='offline'||state==='older'
    const unavailable=(week?feed.days:[data])?.some(day=>day&&missingSessions(day,session).length)
    const message=state==='local'?'请在公开站查看分时段行情':failed?'未能取得可核实的行情':
      state==='loading'||!data?'正在读取'+label(session)+'行情…':
      unavailable?'该时段数据暂不可用':(week?'近 5 个交易日':'本交易日')+'暂无'+label(session)+'成交记录'
    return <div className="iex-gap desk-gap" role="status"><span>{message}</span>
      {failed&&<button type="button" onClick={feed.retry}>重试</button>}
      {state==='local'&&<a href={'https://disketr.github.io/tidal-macro/#market-stock?symbol='+symbol}>打开公开站</a>}
      <button type="button" onClick={back}>切回盘中</button></div>
  }
  return {Picker,Summary,Empty,Quote,Choices}
}

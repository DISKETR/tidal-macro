import {money} from '../watchlist.js'
import {marketStamp,chartAmount} from '../watchMarketDetailModel.js'
import {signed} from './boardModel.js'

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
  function Picker({session,change,data}){
    return <div className="venue-picker" role="group" aria-label="交易时段">
      {venues.map(([id,name])=><button key={id} type="button" data-session={id} aria-pressed={id===session}
        onClick={()=>change(id)}>{name}</button>)}
      <span>美东时间</span>
    </div>
  }

  function Summary({symbol,session,data,summary:s,wide,week}){
    const q=data?.reference,night=session==='overnight'||session==='all'
    const start={overnight:'nightStart',pre:'preStart',post:'close',all:'nightStart'}[session]
    const waiting=data&&data.through<=data[start]
    const missing=data&&missingSessions(data,session)
    const empty=!data?'等待行情':missing?.length?'该时段数据暂不可用':waiting?'尚无可发布的成交':'该时段暂无成交记录'
    const source=venues.find(([id])=>session===id)[2]
    return <div data-session-summary="" className="venue-summary">
      <div className="iex-summary">
        <div className="iex-price">
          <div>{wide&&<b className="desk-wide-id">{symbol}</b>}
            <strong data-session-price="">{s?money(s.price):'—'}</strong> USD
            {s?.percent!=null&&<b className={'watch-change '+(s.percent>0?'up':s.percent<0?'down':'flat')}>
              {signed(s.change)} ({signed(s.percent,'%')})</b>}</div>
          <small>{s?label(session)+' · '+marketStamp(s.time).replace(':00 美东',' 美东')+' 分钟收盘':empty}</small>
        </div>
        <dl>{[['开盘',s?.open],['最高',s?.high],['最低',s?.low],['前收',data?.previousClose]].map(([name,value])=>
          <div key={name}><dt title={name==='前收'?'上一交易日 SIP 收盘价':undefined}>{name}</dt><dd>{value==null?'—':money(value)}</dd></div>)}
          <div><dt>成交量（股）</dt><dd data-session-volume="">{s?chartAmount(s.volume):'—'}</dd></div></dl>
      </div>
      {night&&q&&<div className="venue-reference" data-session-reference="">
        <span>夜盘参考</span><span>买 <b>{money(q.bid)}</b></span><span>卖 <b>{money(q.ask)}</b></span>
        <small>{marketStamp(q.time)} · 指示报价，非成交</small>
      </div>}
      <div className="iex-meta venue-meta"><span>{data?(week?'最新交易日 ':'交易日 ')+data.tradeDate+' · '+hours(session,data):label(session)}</span>
        <span>{source} · <b>成交延迟至少 15 分钟</b></span></div>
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
  return {Picker,Summary,Empty}
}

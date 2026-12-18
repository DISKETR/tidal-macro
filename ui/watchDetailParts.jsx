import {money,timeLabel,symbolOK,validList,errorLabel} from './watchlist.js'
import {sessionPanel} from './watchSessionModel.js'
import {regularReference,extendedChange,historyCoverage} from './watchDetailModel.js'
export function createWatchDetailParts(React) {
  function Sessions({q,live=false}){
    const ref=regularReference(q),ext=extendedChange(q),panel=sessionPanel(q)
    if(!q)return null
    return <section className="watch-section" aria-label="分时段报价">
      <h3>常规收盘参考</h3>{ref?<><p><b>{money(ref.value)} {q.currency||'USD'}</b> · {ref.date}</p><small>{ref.basis}，非全市场官方收盘。{timeLabel(ref.observed)}。{ref.checked?'已做收盘后校正':'尚未校正'}</small></>:<p>{q.regularCloseUnavailableReason==='history_original_minute_unverified'?'来源不能证实原成交分钟，无法核验常规收盘参考。':q.regularCloseUnavailableReason==='history_trade_reverification_pending'?'来源正在重新核验历史成交，旧收盘参考已隐藏。':'当前来源未给出可核实的常规收盘参考。'}</p>}
      {panel&&<div className="watch-session-day"><h3>分时段成交</h3><p>{panel.date?(panel.previous?'最近已开始的交易日：':'交易日：')+panel.date:'交易日未核实'} · 美东 · 仅 Alpaca IEX 成交场所</p><small>{panel.checkedAt?'分时核验于 '+timeLabel(panel.checkedAt)+'。':'分时核验时间暂缺。'}{panel.newDay?'旧交易日三档暂不显示。':live?'同源成交按时段合并更新；每档为最近已核实成交。':'当前未确认推送，仅显示已核实的分时记录。'}</small>
        {panel.slots.map(o=><div key={o.phase}><h4>{{pre:'盘前',regular:'常规时段',post:'盘后'}[o.phase]}</h4>
         {o.price==null?<p>{o.status}</p>:<><p><b>{money(o.price)} USD</b> · {timeLabel(o.observed)}</p>
           <small>{o.baseline!=null?'相比'+(o.phase==='post'?'同日':'前一交易日')+' IEX 常规收盘参考 '+money(o.baseline)+' USD（'+o.baselineDate+'）：'+(o.change>0?'+':'')+money(o.change)+' / '+(o.percent>0?'+':'')+o.percent.toFixed(2)+'%':'不计算涨跌：'+o.reason}</small></>}</div>)}</div>}
      {!panel&&['pre','post'].includes(q.session)&&<><h3>{q.session==='pre'?'盘前成交':'盘后成交'}</h3>
        <p>{money(q.price)} {q.currency||'USD'} · {timeLabel(q.eventTime)}</p>
        <small>{ext?'相比'+ext.baseline+'（'+ext.date+'）：'+(ext.value>0?'+':'')+ext.value.toFixed(2)+'%':'未取得匹配日期和来源的常规基准，暂不计算此时段涨跌。'}</small></>}
    </section>
  }
  function Coverage({history}){
    const parts=historyCoverage(history);return parts.length>0?<p className="watch-muted" aria-label="历史覆盖">{parts.join(' · ')}</p>:null
  }
  function ProfileFields({profile,source}){
    if(!profile||source!=='finnhub')return null
    return <dl><div><dt>行业</dt><dd>{profile.finnhubIndustry||'来源未提供'}</dd></div><div><dt>公司市值</dt><dd>市值币种与单位未经来源核实，暂不展示</dd></div>
      <div><dt>资料来源</dt><dd>{source==='finnhub'?'Finnhub':'来源待核'}</dd></div></dl>
  }
  function Membership({client,id,value,apply}){
    const [pending,setPending]=React.useState(false),[err,setErr]=React.useState(''),[conflict,setConflict]=React.useState(false)
    const inFlight=React.useRef(null)
    React.useEffect(()=>()=>inFlight.current?.abort(),[])
    if(!value || !symbolOK(id))return null
    const selected=value.symbols.includes(id),full=!selected&&value.symbols.length>=100
    async function toggle(){
      if(inFlight.current || conflict || full)return
      const c=inFlight.current=new AbortController()
      setPending(true);setErr('')
      try{
        const symbols=selected?value.symbols.filter(s=>s!==id):[...value.symbols,id]
        const out=await client.put({version:value.version,symbols},c.signal)
        if(!validList(out))throw Error()
        if(!c.signal.aborted)apply(out)
      }catch(e){if(!c.signal.aborted){setErr(errorLabel(e));if(e.status===409)setConflict(true)}}
      finally{inFlight.current=null;if(!c.signal.aborted)setPending(false)}
    }
    async function resync(){
      if(inFlight.current)return
      const c=inFlight.current=new AbortController();setPending(true)
      try{const out=await client.list(c.signal);if(!validList(out))throw Error()
        if(!c.signal.aborted){apply(out);setConflict(false);setErr('')}
      }catch(e){if(!c.signal.aborted)setErr(errorLabel(e))}
      finally{inFlight.current=null;if(!c.signal.aborted)setPending(false)}
    }
    const label=selected?'从自选移除':full?'自选已满 100 只':'加入自选'
    return <div className="watch-membership"><button className="watch-market-star" aria-label={label} title={label} aria-pressed={selected} disabled={pending||conflict||full} onClick={toggle}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill={selected?'currentColor':'none'} stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m12 2.8 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3-5.7-3-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z"/></svg>
    </button>
      {err&&<p role="alert">{err}。未覆盖其他设备的列表。</p>}
      {conflict&&<button disabled={pending} onClick={resync}>同步最新列表后重试</button>}</div>
  }
  return {Sessions,Coverage,ProfileFields,Membership}
}

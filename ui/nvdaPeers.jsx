import {nvdaPeers,peerWindows} from './nvdaPeers.js'

const signed=(n,unit='')=>n===null?'—':(Math.abs(n)<.005?'0.00':(n>0?'+':'')+n.toFixed(2))+unit
const tone=n=>n>.004999?'up':n<-.004999?'down':''

export function createNvdaPeers(React){
  return function NvdaPeers({m,rows=[],index,now,date:target}){
    const [days,setDays]=React.useState(5)
    const date=target!==undefined?target:rows.length?rows[index]?.date??null:undefined
    const model=React.useMemo(()=>nvdaPeers(m,date,days,now),[m,date,days,now])
    const scale=Math.max(.01,...(model?.rows||[]).map(r=>Math.abs(r.change)))
    const base=model?.rows[0].change
    const peers=model?.rows.slice(1).filter(r=>r.change!==null)||[]
    return <section className="nvPeers" aria-label="半导体同业比较">
      <div className="nvpTop">
        <div><h2>半导体同业表现</h2>
          <div className="nvpNote">{date===undefined?'主站独立快照':model?.historical?'历史回看':'研究日期'} · 美东收盘 · 美元</div>
        </div>
        <div className="nvpPeriods" role="group" aria-label="比较交易日数">
          {peerWindows.map(d=><button type="button" key={d} aria-pressed={days===d} onClick={()=>setDays(d)}>{d} 日</button>)}
        </div>
      </div>
      {!model?<p role="status">暂无可核实的同业收盘数据。</p>:<>
        <div className="nvpRange" aria-live="polite">
          <strong>{model.from||'起点未覆盖'} 至 {model.date}</strong>
          {base!=null&&peers.length?<span>英伟达跑赢 {peers.filter(r=>r.spread< -1e-10).length} / {peers.length} 家可比公司</span>:
            <span>缺少同期收盘，暂不能比较强弱</span>}
        </div>
        <div className="nvpGrid nvpHead"><span>公司</span><span>收盘价</span><span>区间涨跌</span><span>较 NVDA</span></div>
        {model.rows.map(r=><div className="nvpGrid nvpRow" key={r.symbol}>
          <div><b>{r.symbol}</b><small>{r.name}</small></div>
          <span>{r.close?.toFixed(2)??'—'}</span>
          <div data-tone={tone(r.change)}>{signed(r.change,'%')}
            <div className="nvpTrack" aria-hidden="true">{r.change!==null&&<i style={{
              width:Math.abs(r.change)*50/scale+'%',left:50+Math.min(0,r.change)*50/scale+'%'
            }}/>}</div>
          </div>
          <span data-tone={tone(r.spread)}>{r.symbol==='NVDA'?'基准':signed(r.spread)}</span>
          {r.issue&&<small className="nvpIssue">{r.issue}</small>}
        </div>)}
        <div className="nvpNote">较 NVDA 为个股涨跌幅减去英伟达涨跌幅，单位为百分点。区间按 {days} 个交易日计算，缺档不补价。</div>
      </>}
      <div className="nvpNote">来源为主站 Yahoo Finance 美股日线。四只股票均按同一批次收盘价计算，与研究图表的独立日线可能有差异。</div>
    </section>
  }
}

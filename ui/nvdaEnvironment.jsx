const pct=value=>Number.isFinite(value)?value.toFixed(1)+'%':'—'
const sides=['偏多','偏空']

export function createNvdaEnvironment(React) {
  function Comparison({label,hit,total,rate}) {
    return <div className="nrEnvMeasure">
      <span>{label}</span><b>{pct(rate)}</b><span>{total?hit+' / '+total:'暂无样本'}</span>
      <span aria-hidden="true"><i style={{width:(rate??0)+'%'}} /></span>
    </div>
  }

  return function NvdaEnvironment({groups,n,side,regime,onPick}) {
    const selected=groups.find(g=>g.side===side && g.regime===regime && g.total)
    const total=groups.reduce((sum,g)=>sum+g.total,0)
    const unknown=groups.reduce((sum,g)=>sum+(g.regime==='未分类'?g.total:0),0)
    const known=selected && regime!=='未分类'
    return <div className="nrPair nrEnv">
      <section className="nrBlock">
        <h2>T+{n} 分环境同向率 <small>已分类 {total-unknown} / {total}</small></h2>
        <div className="nrEnvRow"><span>研判日</span>{sides.map(s=><b key={s}>{s}</b>)}</div>
        {[...new Set(groups.map(g=>g.regime))].map(name=>
          <div className="nrEnvRow" key={name}>
            <b>{name}</b>
            {sides.map(s=>{
              const g=groups.find(item=>item.regime===name && item.side===s)
              return !g?.total?<span key={s} aria-label={name+' '+s+' 无样本'}>—</span>:
                <button key={s} type="button" aria-pressed={selected===g} onClick={()=>onPick(s,name)}
                  aria-label={name+' '+s+'，T+'+n+' 同向率 '+pct(g.rate)+'，同向 '+g.hit+' 次，共 '+g.total+' 次'}>
                  <strong>{pct(g.rate)}</strong><span>{g.hit} / {g.total}</span>
                </button>
            })}
          </div>)}
        <p className="nrNote">选择同向率查看下方记录。横线表示无样本。环境未确认的判断计入总数。</p>
      </section>
      <section className="nrBlock" aria-live="polite" aria-atomic="true">
        <h2>{selected?regime+' · '+side:'信号与基准'}<small>T+{n}</small></h2>
        {selected?<>
          <Comparison label="信号同向率" {...selected}/>
          {known?<Comparison label={'同环境 NVDA '+(side==='偏多'?'上涨率':'下跌率')}
            hit={selected.baseHit} total={selected.baseTotal} rate={selected.baseRate}/>:
            <p>环境未确认，无法比较基准或计算行情段数。</p>}
          <p>共 <b>{selected.total}</b> 条判断{known && <>，来自 <b>{selected.segments}</b> 段行情</>}。
            截至 T+{n}，收盘失效 <b>{selected.failed}</b> 次，期末持平 <b>{selected.flat}</b> 次。</p>
          <p className="nrNote">失效后仍按原方向核对期末涨跌。持平计入分母，不算同向。</p>
        </>:<p>{total?'请选择有样本的分组。':'暂无满 5 个交易日且各期数据齐全的多空判断。'}</p>}
        <p className="nrNote">基准包含同环境下满 5 日的全部可比起点，含偏多、偏空和中性日。环境连续不变算一段，多个信号可能来自同一段，样本存在重叠。</p>
      </section>
    </div>
  }
}

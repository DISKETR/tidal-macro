import {bj} from '../lib/events.ts'
import {backTo,rememberVisit,useCollectionReturn,visitIdentity} from './visit.js'
import {fmt,signed} from '../lib/research.ts'
import {analogs,factors,horizons} from './analogs.js'
import {day,utcDate,validDay,previousWeekday,bjTime} from './freshness.js'
import {signedReadingClass} from './signedInk.js'

const reading=(value,i)=>factors[i].points ? fmt(value)+' 点' : i===2 ? fmt(value)+'%'
  : signed(value,2,factors[i].spread?' 个百分点':'%')
const difference=g=>signed(g.delta,2,factors[g.i].points?' 点':' 个百分点')

export function createSimilar({React,catalog,pickerTitle}) {
  function Method({result,btcOnly,relative}) {
    const {target,inputs}=result
    return <details className="matchMethod">
      <summary>查看来源、覆盖范围和匹配规则</summary>
      <p>行情采用 Yahoo Finance 的日线 Close。观测日期按 {relative?'BTC、ETH':'BTC'} 的 UTC 日和美股当地交易日记录，两者收盘时刻不同。
        仅用已结束的 UTC 日。{!btcOnly && <>纽约常规收盘筛查：{relative?'纳指、标普 500':'纳指'} 16:00，VIX 16:15。
          股指仅在已核实的提前收盘日且源端、采集、快照与当前时刻顺序成立时用当日门槛；不满足则仍按常规门槛或取更早观测。</>}
        以下时刻为这份快照的来源及采集时间（北京），旧快照无法逐日证明收盘。若来源缺行，可能沿用上次盘中尾值，供应商也可能更正历史价格。</p>
      <ul className="matchSources">
        {inputs.map(s=>{
          const dates=[...s.prices.keys()].filter(t=>!target || t<=target.t).sort((a,b)=>a-b)
          return <li key={s.key}><a href={s.url+'history/'} className="textlink" target="_blank" rel="noreferrer">
            Yahoo Finance · {s.symbol} ↗</a>
            <span>{s.issue || (dates.length ? utcDate(dates[0])+' 至 '+utcDate(dates.at(-1))+' · '+dates.length+' 日' : '无完整记录')}</span>
            {!s.issue && <small>源端 {bjTime(s.asOf)} · 采集 {bjTime(s.retrieved)}</small>}</li>
        })}
      </ul>
      <p>不使用盘中价、实时 BTC/USDT 或复权收益。美债利率、ETF 申赎和宏观指标缺逐日披露时刻或当时版本，
        美元指数缺可核实的日界，资金费率缺完整历史，均排除。</p>
      <ol>
        <li>BTC/USD 要求连续 8 个正数日收盘价，1 日和 7 日涨跌均为简单收益率。波动为 7 个单日收益的总体标准差，未年化。
          {!btcOnly && 'VIX 使用当日点位，纳指使用相对前一工作日的涨跌（周一对周五）。缺少当日或前一工作日所需点位则跳过，不跨节假日补值。'}</li>
        {relative && <li>“相对强弱”保留前五项，另加两项：一是 ETH/USD 除以 BTC/USD 所得比价的 7 日涨跌，
          要求两者在同一段连续 8 个 UTC 日均有收盘价，不是交易所 ETH/BTC 报价。二是纳指单期涨跌幅减去标普 500
          同期涨跌幅，单位为百分点。两指数起止日期必须一致，任一项缺失就排除该日。</li>}
        <li>每个候选日只用其前 365 个自然日内的完整观测，至少 {btcOnly?300:180} 组，任一项恒定则跳过。
          将候选值和查询值分别放入这同一组数据求百分位，等值计半。两者的百分位差按绝对值计算。</li>
        <li>为区分极端值，每项差距取百分位差与“40 × 原值绝对差 ÷ 上限”中的较大值。
          上限为{factors.slice(0,btcOnly?3:relative?7:5).map(f=>f.name+' '+f.cap+(f.points?' 点':' 个百分点')).join('、')}。
          各项等权，相似度为 100 减平均差距。BTC 单日方向须相同，每项差距不超过 40，相似度至少 80 分。阈值只用于描述性筛选。</li>
        <li>按相似度从高到低保留，平分取较早日期。案例之间及与查询日相隔至少 38 个自然日，
          使前 7 天到后 30 天区间互不重叠。归一化历史可能共享，样本并非相互独立。最多保留 10 个案例。</li>
      </ol>
    </details>
  }

  function Sensitivity({result,update}) {
    const {comparison,target,rows}=result
    const {original,paired,shared,added,removed}=comparison
    const dates=values=>values.join('、') || '无'
    const counts=group=>group.first+' 至 '+target.date+' · 可用 '+group.available+' 日，间隔足够 '+group.eligible+
      ' 日，可比 '+group.compared+' 日，达标 '+group.qualified+' 日，展示 '+group.dates.length+' 例'
    return <details className="matchMethod matchSensitivity">
      <summary>同日对照 · 原 5 项 {original.dates.length} 例 → 相对强弱 7 项 {rows.length} 例，重合 {shared.length} 例</summary>
      <p>以 {target.date} 为共同查询日。先看额外数据要求怎样改变样本，再在同一批完整日期上比较两套条件。
        筛选按各自的分位、等权得分和去重顺序独立完成，结果不一定是原列表的子集。</p>
      <ol>
        <li>原 5 项（BTC 与美股）　{counts(original)}</li>
        <li>共同日期，仅计 5 项　{counts(paired)}。入选：{dates(paired.dates)}。</li>
        <li>共同日期，计 7 项　{counts({...result,dates:rows})}</li>
      </ol>
      <p>与原 5 项相比，重合：{dates(shared)}。新增：{dates(added)}。不再入选：{dates(removed)}。</p>
      <button className="textlink" onClick={()=>update({relative:false,matchDate:target.date})}>
        在同一日查看原 5 项 →</button>
    </details>
  }

  function Distribution({distributions}) {
    const scale=Math.max(.01,...distributions.flatMap(d=>d.returns.map(Math.abs)))
    return <section className="panel matchDistribution">
      <div className="row head"><h2>随后 BTC/USD 的表现</h2><small>小样本 · 历史上涨比例不能当作未来概率</small></div>
      <div className="returnGrid">
        {distributions.map(({days,n,median,returns,min,max,up,share,worst})=>
          <div key={days} data-days={days}>
            <div className="row"><b>{days} 天后</b><small>有效 {n} 例</small></div>
            {!n ? <p>没有完整结果窗</p> : <>
              <div className="matchMedian"><strong className={signedReadingClass(signed(median))}>{signed(median)}</strong> 中位数</div>
              <div className="returnPlot" role="img" aria-label={'各例收益 '+returns.map(x=>signed(x)).join('、')}>
                {returns.map((v,i)=>{
                  const direction=v>0?'up':v<0?'down':undefined
                  return <div key={i} title={signed(v)}><i data-market-direction={direction} style={{
                    background:direction?'var(--market-'+direction+')':'#adbed1',
                    left:(50+Math.min(0,v)/scale*49)+'%',width:Math.abs(v)/scale*49+'%',
                  }}/></div>
                })}
              </div>
              <dl>
                <dt>收益区间</dt><dd>{signed(min)} 至 {signed(max)}</dd>
                <dt>上涨</dt><dd>{up}/{n} · {fmt(share,1)}%</dd>
                <dt>最大回撤</dt><dd>{fmt(worst)}%</dd>
              </dl>
            </>}
          </div>)}
      </div>
      <small>每条横线对应一个案例，按收益升序排列。中线为零，左右同尺度（±{fmt(scale)}%）。以候选日收盘为起点，按自然日计算。
        最大回撤取各例日收盘路径中最大的峰谷跌幅，含起点，不含盘中波动。任一天缺价则该例不计入该窗口，不补选其他案例。</small>
    </section>
  }

  function CaseRow({row,target,rank,go,btcOnly,relative}) {
    const ordered=[...row.gaps].sort((a,b)=>a.gap-b.gap)
    const close=ordered[0],far=ordered.at(-1)
    const assets=btcOnly ? ['btc'] : ['btc','nasdaq','vix']
    if (relative) assets.push('eth','spx')
    const key='match:'+target.date+':'+row.date
    return <details className="matchRow" data-date={row.date} data-panel={key}>
      <summary>
        <span className="matchStamp"><small>{String(rank).padStart(2,'0')}</small> <b>{row.date}</b>
          <em>相似度 {fmt(row.score,1)} 分</em></span>
        <span className="matchReason">
          <span>最接近　{factors[close.i].name} {reading(row.values[close.i],close.i)}</span>
          <span>差距最大　{factors[far.i].name} {difference(far)}</span>
        </span>
        <span className="matchMoves">{horizons.map(n=>{
          const result=row.outcomes[n]
          return <span key={n}><small>{n} 天后</small>
            {result ? <b className={signedReadingClass(signed(result.change))}>{signed(result.change)}</b> : <small>路径缺测</small>}</span>
        })}</span>
        <span className="textlink">核对</span>
      </summary>
      <div className="matchDetail">
        <p>BTC/USD 收盘 {fmt(row.price)}。候选参考期 {utcDate(row.t-365*day)} 至 {utcDate(row.t-day)}，有效 {row.n} 组。
          {!btcOnly && <>纳指比较日 {previousWeekday(row.date)}。</>}原值差按候选减查询计算。</p>
        {relative && <p>同一候选日和参照样本，仅计前 5 项的相似度为 {fmt(100-row.gaps.slice(0,5).reduce((sum,g)=>sum+g.gap,0)/5,1)} 分。
          这不是原模式独立筛选后的名次。</p>}
        <ul className="gapList">
          {row.gaps.map(g=><li key={g.i}>
            <b>{factors[g.i].name}</b>
            <span>候选 {reading(row.values[g.i],g.i)} · 查询 {reading(target.values[g.i],g.i)}</span>
            <span>相差 {difference(g)}</span>
            <small>百分位 {fmt(g.rank,1)} / {fmt(g.targetRank,1)} · 差距 {fmt(g.gap,1)}</small>
          </li>)}
        </ul>
        {horizons.map(n=>{
          const v=row.outcomes[n]
          return <p key={n}><b>{n} 天后</b>　{v ?
            <>{v.date} 收盘 {fmt(v.price)} · 收益 {signed(v.change)} · 最大回撤 {fmt(v.drawdown)}%</>
            : '缺少完整的每日收盘路径，本窗不计入统计。'}</p>
        })}
        <button className="textlink" data-return={key}
          onClick={()=>go('cross','',{assets,through:row.date,days:30,hidden:[],lag:0},key)}>
          查看截至当日的 30 天{btcOnly?'行情':'联动'} ↗</button>
      </div>
    </details>
  }

  function useDateDraft(value,pinned,mode) {
    const field=React.useRef(null)
    const draft=React.useRef(false)
    const previous=React.useRef(null)
    const visit=visitIdentity()
    function sync(control=field.current) {
      if (!control) return
      // Write only at a deliberate boundary or while idle. The browser owns
      // the uncommitted date, including incomplete native date segments.
      if (control.defaultValue!==value) control.defaultValue=value
      if (control.value!==value) control.value=value
    }
    React.useLayoutEffect(()=>{
      const prior=previous.current
      const changed=!prior || prior.visit!==visit || prior.pinned!==pinned || prior.mode!==mode
      previous.current={visit,pinned,mode}
      if (changed) draft.current=false
      const input=field.current
      if (changed || (!draft.current && input?.ownerDocument.activeElement!==input)) sync(input)
    },[value,pinned,mode,visit])
    function blur(event) {
      const input=event.currentTarget
      if (input.validity.badInput || input.value!==input.defaultValue) draft.current=true
      if (!draft.current) sync(input)
    }
    return {field,edit:()=>{draft.current=true},blur,
      commit:()=>{draft.current=false},
      clear:()=>{draft.current=false;if (pinned==null) sync()}}
  }

  return function Similar({m,now,selection,go,update,loading}) {
    const {btcOnly=false,relative=false,matchDate}=selection
    const result=React.useMemo(()=>analogs(m,now,{btcOnly,relative,matchDate}),[m,now,btcOnly,relative,matchDate])
    const {first,available,target,issue,rows,distributions,eligible,compared,qualified}=result
    const date=matchDate ?? target?.date
    const dateDraft=useDateDraft(validDay(date)?date:'',matchDate,btcOnly?'btc':relative?'relative':'joint')
    const from=catalog.find(e=>e.id===history.state?.tidalFrom?.caseId)
    const anchors=rows.map(row=>'match:'+target.date+':'+row.date)
    const landing=useCollectionReturn(React,'matches',anchors,null,loading)
    const replayFallback='similar-replay-fallback'
    function returnToReplay() {
      if (from && backTo('replay')) return
      // From cross-market there is no earlier event entry; preserve only this
      // invoking control on the source visit, not a synthetic event origin.
      rememberVisit('replay',replayFallback)
      go('replay')
    }
    return <div className="matches" ref={landing.ref}>
      <section className="panel matchQuery">
        <div className="row head">
          <h2 {...landing.heading}>历史相似行情</h2>
          <button className="textlink" data-return={replayFallback} onClick={returnToReplay}>
            返回事件回放{from && ' · '+bj(from.iso).slice(0,10)+' '+pickerTitle(from)} ↗</button>
        </div>
        {landing.message && <p id={landing.messageId} className="returnStatus" role="status">{landing.message}</p>}
        <div className="wrap matchFilters">
          <div className="seg">
            <button aria-pressed={!btcOnly && !relative} onClick={()=>update({btcOnly:false,relative:false})}>BTC 与美股</button>
            <button aria-pressed={btcOnly} onClick={()=>update({btcOnly:true,relative:false})}>仅 BTC</button>
            <button aria-pressed={relative} onClick={()=>update({btcOnly:false,relative:true})}>相对强弱</button>
          </div>
          <form onSubmit={e=>{
            e.preventDefault()
            const value=e.currentTarget.elements.date.value
            if (validDay(value)) {
              dateDraft.commit()
              update({matchDate:value})
            }
          }}>
            <label>观测日（UTC）<input type="date" name="date" required
              ref={dateDraft.field} onInput={dateDraft.edit} onBlur={dateDraft.blur} max={utcDate(now-day)}/></label>
            <button className="textlink" type="submit">按此日匹配</button>
            <button className="textlink" type="button" onClick={()=>{
              dateDraft.clear()
              update({matchDate:null})
            }}>最近完整日</button>
          </form>
        </div>
        {relative && <p>在“BTC 与美股”基础上，加入 ETH 相对 BTC 的 7 日表现和纳指跑赢或跑输标普 500 的幅度。</p>}
        {issue ? <p role="status" className="matchWarning">{issue}。请检查来源或选择其他已收盘日期。
          {relative ? '此模式需要 BTC、ETH、纳指、标普 500 和 VIX 全部可用，不自动删减因子。' : !btcOnly && '若美股休市或资料不足，可手动切换到仅 BTC。'}</p> : <>
          <div className="matchAnchor">
            <span>{target.date} · BTC/USD 收盘 <b>{fmt(target.price)}</b></span>
            <small>{matchDate?'指定日期':'最近完整日'} · 截至 {utcDate(target.t+day)} 08:00 北京时间
              {!btcOnly && ' · 纳指对比 '+previousWeekday(target.date)}</small>
            {!matchDate && utcDate(now-day)>target.date &&
              <small className="matchWarning">较早观测 · 此后尚无满足条件的完整日</small>}
          </div>
          <div className="matchFacts">{target.values.map((value,i)=>
            <div key={i}><small>{factors[i].name}</small><b>{reading(value,i)}</b></div>)}</div>
          <p className="matchCounts">从 {first} 至 {target.date} 共 {available} 个可用日。间隔足够的 {eligible} 日中，
            {compared} 日有可比分位，{qualified} 日满足条件，去重后展示 <b>{rows.length} 例</b>。</p>
        </>}
        {relative && issue && result.inputs.some(input=>input.key==='spx' && input.issue) &&
          <p>标普 500 这一项未通过核验，更换日期也不能补齐当前快照。
            <button className="textlink" onClick={()=>update({relative:false,btcOnly:false,matchDate:matchDate??null})}>
              {matchDate?'保留查询日，改看 5 项':'改看最近完整日的 5 项'}
            </button>　切换后不含 ETH/BTC 和纳指相对标普的表现。</p>}
        {result.comparison && <Sensitivity result={result} update={update}/>}
        <Method result={result} btcOnly={btcOnly} relative={relative}/>
      </section>
      {target && (rows.length ? <>
        <Distribution distributions={distributions}/>
        <section className="panel matchCases" key={target.date+btcOnly+relative}>
          <div className="row head"><h2>相似案例 · {rows.length}</h2><small>按相似度排列 · 展开核对差异和回撤</small></div>
          {rows.map((row,i)=><CaseRow key={row.date} row={row} target={target} rank={i+1} go={go} btcOnly={btcOnly} relative={relative}/>)}
        </section>
      </> : <section className="panel">
        <h2>{compared?'没有达到门槛的相似案例':'历史样本不足'}</h2>
        <p>{compared?'需要 BTC 单日方向一致、相似度至少 80 分且每项差距不超过 40。':
          '查询日需与候选日相隔至少 38 天，且候选日前一年须有足够的有效观测和变化。'}
          {!btcOnly && '可切换到仅 BTC 单独研究价格与波动。'}</p>
      </section>)}
    </div>
  }
}

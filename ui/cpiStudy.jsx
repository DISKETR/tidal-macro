import {fmt,signed} from '../lib/research.ts'
import {releaseFacts,windows} from './cpi.js'
import {changes,durations,kinds,observed,parseStudy,template,utc} from './cpiStudy.js'

const metadata={
  eur:['美元交叉核对 · EUR/USDT 现货',4,'欧元下跌可与美元走强相容。USDT 有基差，欧元也受欧区消息影响，无法据此确认 DXY。'],
  qqq:['纳指代理 · QQQUSDT 永续',2,'跟踪纳斯达克 100 ETF 的合约，含资金费率和盘前基差。不能作 COMP 现货。'],
  btc:['BTC/USDT 现货',2,'单一交易对的分钟收盘。若与股指代理反向，需重新检查风险偏好这一解释。'],
  oi:['清算交叉核对 · BTCUSDT 未平仓量',3,'合约持仓量按 BTC 计。减仓也可能是主动平仓，增仓也可与强平并存。缺完整强平成交额，不能判断级联清算。']
}
const gap='缺同窗读数'
const style={overflowWrap:'anywhere',minWidth:0}
const flowSum=rows=>rows.reduce((sum,r)=>sum+r.value,0)
const known=rows=>new Date(Math.max(...rows.map(r=>Date.parse(r.knownAt)))).toISOString().replace('.000Z','Z')
const motion=(move,expected)=>{
  if (!Number.isFinite(move) || !expected) return ''
  return !move?' · 持平':Math.sign(move)===expected?' · 与假设同向':' · 反向，检查假设'
}

export function createCpiStudy(React,Sources) {
  // Keep accepted imports private to the same document, visit chain and
  // attempt. The browser history and shared URLs never contain observations.
  const imports=new WeakMap()

  function Comparison({id,points,expected}) {
    const [label,digits,note]=metadata[id]
    const [before,after]=changes(id,(points||[]).map(p=>p?.value))
    const files=[...new Map(points?.filter(Boolean).map(p=>[p.url,p])).values()]
    return <details data-observation={id} style={{marginBlock:10}}>
      <summary>{label}　{points ? <>
        {id==='oi'?'至同刻':'公布前'} {signed(before)} · 公布后 {signed(after)}{motion(after,expected)}
      </> : gap}</summary>
      {points?.map((point,i)=><div key={i}>{['起点','基准','终点'][i]}　{point?
        <>{point.stamp} · {fmt(point.value,digits)} {id==='oi'?'BTC':'USDT'}
          <small> · 不早于 {utc(Date.parse(point.stamp)+(id==='oi'?0:60000))}</small></>:'未到期或缺档'}</div>)}
      <p>{note}</p>
      {id==='qqq' && points && <Sources links={[[ 'Binance · QQQ 合约口径','https://www.binance.com/ja/academy/articles/etf-contracts-you-can-trade-on-binance-futures']]}/>}
      {files.map(p=><div key={p.url}><Sources links={[[id==='oi'?'Binance 持仓档':'Binance 分钟档',p.url],
        ['校验和',p.url+'.CHECKSUM']]}/><small>SHA-256 {p.sha}</small></div>)}
    </details>
  }

  function Imported({data,expected}) {
    const {rows,minutes:n,kind,unit,instrument,source,venue}=data
    const flow=kind==='forced'
    const rate=kind==='policy'||kind==='yield2'
    const [a,b]=flow?[flowSum(rows.slice(0,n)),flowSum(rows.slice(n))]:changes(kind,rows.map(r=>r.value))
    const format=v=>flow?fmt(v)+' USDT':signed(v,rate?3:2,rate?' bp':'%')
    return <details style={{marginBlock:10}}>
      <summary>本地未核源 · {kinds[kind].name}　前 {format(a)} · 后 {format(b)}{!flow && motion(b,expected)}</summary>
      <small>{venue} · {instrument} · {source}</small>
      {kind==='policy' && <p>隐含月均有效利率　{rows.map(r=>fmt(100-r.value,4)+'%').join(' → ')}</p>}
      <p>{kinds[kind].hint} 最后一项可知于 {known(rows)}。</p>
      {Date.parse(known(rows.slice(0,flow?n:2)))>Date.parse(data.iso) && <p>前段读数迟于公布才可知，不能作为事前判断。</p>}
      {rows.map(r=><div key={r.start}>{r.start} 至 {r.end} · {r.value} {unit} · 首次可知 {r.knownAt}</div>)}
    </details>
  }

  function Editor({event,now,onSave,onClear,count}) {
    const [kind,select]=React.useState('policy')
    const [n,span]=React.useState(5)
    const [draft,edit]=React.useState('')
    const [status,notify]=React.useState('')
    function accept() {
      try {
        const data=parseStudy(draft,event,now,true)
        onSave(data)
        notify('已在 '+windows[data.minutes]+' 栏加入'+kinds[data.kind].name+'。同窗同指标仅保留最后一次通过校验的记录。')
        edit('')
      } catch (error) { notify(error.message+' 本次未写入。') }
    }
    return <details style={{marginTop:16}}>
      <summary>补充同窗证据 · 本地 JSON（已载入 {count} 项）</summary>
      <p>选模板，填入同源数据后粘贴。仅校验格式与时间，无法验证出处或交易真实性。不会上传、写入评分或跟随分享链接。重练或刷新即清除。</p>
      <div className="wrap">
        <label>模板指标 <select style={{maxWidth:'100%'}} value={kind} onChange={e=>select(e.target.value)}>
          {Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v.name}</option>)}</select></label>
        <label>模板时长 <select value={n} onChange={e=>span(+e.target.value)}>
          {durations.map(d=><option key={d} value={d}>{windows[d]}</option>)}</select></label>
      </div>
      <p>{kinds[kind].hint} {kind==='policy'?'填写 ZQ-年-月。':kind==='nq'?'填写 NQ-年-季度末月。':''}
        venue 填英文场所名，source 填无参数的公开 HTTPS 路径。value 用 {kinds[kind].unit}，knownAt 填来源首次可知的 UTC 秒，如 YYYY-MM-DDThh:mm:ssZ。禁止粘贴凭据。</p>
      <button className="textlink" onClick={()=>{edit(JSON.stringify(template(event,n,kind),null,2));notify('模板已填入，空值需补齐。')}}>用所选模板替换输入</button>
      <textarea aria-label="本地同窗证据 JSON" rows={7} style={{display:'block',width:'100%',boxSizing:'border-box'}}
        maxLength={100000} value={draft} onChange={e=>{edit(e.target.value);notify('')}}/>
      <div className="wrap"><button className="textlink" disabled={!draft} onClick={accept}>校验并加入对照</button>
        <button className="textlink" disabled={!count && !draft} onClick={()=>{onClear();edit('');notify('已清除本次导入。')}}>清除本地对照</button></div>
      <small role="status">{status}</small>
    </details>
  }

  return function Study({event,record,now,minutes,chain}) {
    const [local,store]=React.useState(()=>imports.get(chain)?.attempt===chain.attempt?imports.get(chain).items:{})
    const save=items=>{imports.set(chain,{attempt:chain.attempt,items});store(items)}
    const release=releaseFacts(event,now)
    if (!release || !observed(event,record,5,now,true)) return null
    const surprise=Math.sign(release.surprise)
    const valid=Object.values(local).filter(d=>Date.parse(known(d.rows))<=now)
    return <section className="panel cpiStudy" style={style} aria-label="CPI 同窗证据">
      <h2>公布前后的定价与反证</h2>
      <p>{event.iso} · {surprise?'以公布值'+(surprise>0?'高于':'低于')+'预期为起点，检查短端利率和美元'+
        (surprise>0?'上行、股指与 BTC 下行':'下行、股指与 BTC 上行')+'的假设。':'预期差为零或未能核实，仅比较读数。'}
        事前同向不能量化已计价比例，缺同合约快照时不推算会议概率。代理和本地数据不计入下方六节点。</p>
      {event.id==='cpi26'?<p><a className="textlink" target="_blank" rel="noreferrer" href="https://www.bls.gov/schedule/2026/11_sched.htm">BLS 日程 ↗</a>
        将实际收入列在同刻。未核实实际首发秒数，无法拆分影响。</p>:<p>同刻还公布了 <a className="textlink" target="_blank" rel="noreferrer"
        href={event.id==='us22'?'https://www.bls.gov/news.release/archives/realer_09132022.htm':
          'https://www.bls.gov/news.release/archives/realer_12102026.htm'}>BLS 实际收入 ↗</a>，计算也用到 CPI，无法独立验证或拆分影响。</p>}
      <small>均为 UTC。每段从起点到公布基准，再到终点。价格标记末分钟开盘，最早在该分钟结束时可知。持仓量标记快照时刻，公布同刻可能已含反应。历史档案的实际首发与传输延迟未知。1 小时终点恰逢美股开盘，4 小时窗口还含常规交易。</small>
      {durations.map(n=>{
        const obs=observed(event,record,n,now,true)
        const added=valid.filter(d=>d.minutes===n)
        const missing=['policy','yield2','dxy','nq','forced'].filter(k=>!added.some(d=>d.kind===k))
        const [pre,post]=changes('btc',obs.btc.map(p=>p?.value))
        return <details key={n} data-window={n} open={minutes===n} style={{marginBlock:16}}>
          <summary><b>{windows[n]}</b>　BTC 前 {signed(pre)} · 后 {signed(post)}{now<obs.times[2]?' · 尚未结束':''}</summary>
          <p>{obs.times.map(utc).join(' → ')}</p>
          <small>待补　{missing.length?missing.map(k=>kinds[k].name).join('、'):'均已载入本地对照，仍待核源'}</small>
          {Object.keys(metadata).map(id=><Comparison key={id} id={id} points={obs[id]} expected={id==='oi'?null:-surprise}/>)}
          {added.map(d=><Imported key={d.kind} data={d} expected={d.kind==='nq'?-surprise:surprise}/>)}
        </details>
      })}
      {event.id==='us22' && now>=Date.parse('2022-09-14T00:00Z') && <details><summary>日线背景 · 不参与分钟判断</summary>
        <p>9 月 12 日至 13 日，美国两年期固定期限收益率从 3.58% 到 3.75%（+17 bp）。约 19:30 UTC 取样，已晚于 4 小时终点。确切首发时刻未核。</p>
        <Sources links={[[ 'FRED · DGS2','https://fred.stlouisfed.org/data/DGS2'],
          ['财政部取样口径','https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics/treasury-yield-curve-methodology']]}/>
        <p>同期 10 月联邦基金期货日收盘 96.94 → 96.84，隐含月均有效利率 3.06% → 3.16%（+10 bp）。社区样本，精确首发未知，不能拆分公告前后的变动。</p>
        <Sources links={[[ 'pyfedwatch · ZQV22 样本','https://github.com/ARahimiQuant/pyfedwatch/blob/aa6d69bf1ecd92eec185791e71fa35e5424dc6ba/data/contracts/ZQV22.xlsx'],
          ['CME · 计算口径','https://www.cmegroup.com/articles/2023/understanding-the-cme-group-fedwatch-tool-methodology.html']]}/>
      </details>}
      <Editor {...{event,now}} count={valid.length} onSave={d=>save({...local,[d.kind+d.minutes]:d})} onClear={()=>save({})}/>
    </section>
  }
}

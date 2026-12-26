import {bjTime} from './freshness.js'
import {evidenceMetrics,evidenceChange,compareEvidence} from './trackingEvidence.js'
import {outcomes,mistakes,recap} from './trackingRecap.js'

export function dueEvidence(row,m,now) {
  const {metric,baseline}=row.plan || {}
  return metric ? compareEvidence(m,metric,baseline,row.createdAt,row.nextAt,now)
    : {point:null,issue:'未约定自动核对指标，请对照原始出处。'}
}

export function createTrackingStudy(React) {
  function Receipt({point,caption}) {
    const spec=evidenceMetrics.find(m=>m.id===point.metric)
    return <div className="trackingReceipt">
      <b>{caption} · {spec.label} {point.value} {spec.unit}</b>
      <span>{point.asOf===point.date ? point.date+' 日值（源端日期）' : bjTime(point.asOf)} · {spec.source}</span>
      <small>采集 {bjTime(point.retrievedAt)} · 快照 {bjTime(point.snapshotAt)}（北京时间）</small>
    </div>
  }

  function Plan({plan}) {
    const {signal,report,metric,baseline}=plan
    return <div className="trackingProof">
      {report && <small>{report.day} 日报 · 生成于 {bjTime(report.created)}<br/>{report.title}</small>}
      <div><b>观察信号</b>　{signal}</div>
      {baseline ? <Receipt point={baseline} caption="事前"/> : metric &&
        <small>{evidenceMetrics.find(item=>item.id===metric).label} · 未保存有效事前读数</small>}
    </div>
  }

  function Audit({audit,row,index}) {
    const {point,manual,outcome,mistake}=audit
    const due=index ? row.reviews[index-1].nextAt : row.reviewAt
    return <div className="trackingProof">
      <b>自评 · {outcomes[outcome]}{mistake && ' · '+mistakes[mistake]}</b>
      {point && <><Receipt point={point} caption="核对"/>
        <span>{evidenceChange(point.metric,row.plan.baseline,point,due)}</span></>}
      {manual && <span>手工证据 · {manual}</span>}
      {!point && !manual && <small>未留到期证据</small>}
    </div>
  }

  function Comparison({comparison}) {
    return comparison.point ? <>
      <Receipt point={comparison.point} caption="到期后首个可核实观测"/>
      <b>{comparison.change}</b>
      <small>仅作行情对照。请另查事件原文、反例和其他影响因素。</small>
    </> : <span>{comparison.issue}</span>
  }

  function Recap({judgments,now,open}) {
    const {priority,reason,exercise,total,confirmed,missed,unclear,counts}=recap(judgments,now)
    const errors=Object.entries(counts).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1])
    return <section aria-label="复查统计" className="trackingRecap">
      <h2>复查统计 · {total} 条自评</h2>
      {total>0 && <div>符合 {confirmed}　误判 {missed}　证据不足 {unclear}</div>}
      {errors.length>0 && <div>误判环节　{errors.map(([key,n])=>mistakes[key]+' '+n).join(' · ')}</div>}
      <small>全部判断按最近一次到期自评各计一次。提前复查和未分类记录不计入。</small>
      {priority && <div className="trackingNext">
        <div><b>建议复习 · {priority.target}</b><br/>{reason}{exercise}</div>
        <button type="button" className="trackingLink" onClick={()=>open(priority)}>查看推荐记录 →</button>
      </div>}
    </section>
  }

  function Choice({label,value,options,empty,disabled,required,onChange}) {
    return <label>{label}
      <select value={value} disabled={disabled} required={required} onChange={e=>onChange(e.target.value)}>
        <option value="">{empty}</option>
        {Object.entries(options).map(([key,name])=><option key={key} value={key}>{name}</option>)}
      </select>
    </label>
  }

  function Prepare({data,setData,busy,field,point,issue,report}) {
    return <>
      {field('signal','观察信号',report || data.metric ? '约定具体指标、方向或阈值' : '选填。选用自动指标后需填写',1500,!!report || !!data.metric)}
      <Choice label="自动核对指标" value={data.metric} disabled={busy} empty="自行核对"
        options={Object.fromEntries(evidenceMetrics.map(item=>[item.id,item.label]))}
        onChange={metric=>setData({...data,metric})}/>
      {data.metric && <div className="trackingProof" aria-live="polite">
        {point ? <Receipt point={point} caption="事前"/> : <span>{issue}。保存后不会补填事前读数。</span>}
        <small>核对指标仅作参考。更换指标时请同步检查比较基准。</small>
      </div>}
    </>
  }

  function Assess({data,setData,busy,field,row,comparison}) {
    if (!comparison) return <small>尚未到期，可先追加笔记。此次不计入复查统计。{row.plan && '到期自评后可结案。'}</small>
    return <>
      <div className="trackingProof">
        <b>判断 · {row.judgment}</b>
        {row.plan && <Plan plan={row.plan}/>}
        <span>反例 · {row.invalidation}</span>
        <Comparison comparison={comparison}/>
      </div>
      <Choice label="到期自评" value={data.outcome} disabled={busy} options={outcomes}
        required={!!row.plan} empty={row.plan?'请选择':'只追加结论，不计入统计'}
        onChange={outcome=>setData({...data,outcome,mistake:''})}/>
      {data.outcome==='missed' && <Choice label="误判环节" value={data.mistake} options={mistakes}
        disabled={busy} required empty="选择首先出错的环节" onChange={mistake=>setData({...data,mistake})}/>}
      {data.outcome && !comparison.point && field('manual','手工核对证据','填写出处、观测时间与实际数据',1500,data.outcome!=='unclear')}
    </>
  }

  return {Plan,Audit,Comparison,Recap,Prepare,Assess}
}

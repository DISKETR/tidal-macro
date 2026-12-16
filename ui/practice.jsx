// Invalidation belongs to the hypothesis being tested, not to an indicator
// in isolation. A surprise is relative to consensus, not an absolute level.
const rows=[
  ['cpi','美国 CPI 同比','%',
    '若短端利率不升、美元走弱，撤销通胀推动紧缩的判断。',
    '若核心通胀仍强、短端利率未降，撤销降温带动宽松的判断。'],
  ['corecpi','核心 CPI 月率','%',
    '若只有单项跳升且服务价格普遍放缓，撤销持续升温的判断。',
    '若降幅集中于单项且其他服务仍涨，撤销广泛降温的判断。'],
  ['ppi','PPI 月率','%',
    '若企业吸收成本、终端价格未涨，撤销成本向下游传递的判断。',
    '若进入 PCE 的分项仍强，撤销终端通胀同步降温的判断。'],
  ['corepce','核心 PCE 月率','%',
    '若高读数来自一次性项目且短端利率未升，撤销政策转紧的判断。',
    '若此前数据上修、服务通胀仍强，撤销持续降温的判断。'],
  ['jobs','非农新增','万人',
    '若前两月下修抵消新增且工时缩短，撤销招聘加速的判断。',
    '若前两月上修、工资和工时仍强，撤销招聘持续走弱的判断。'],
  ['unemployment','失业率','%',
    '若上升源于劳动参与率回升且就业人数增加，撤销裁员加剧的判断。',
    '若下降源于退出劳动力市场，撤销就业需求增强的判断。'],
  ['claims','初请失业金','万人',
    '若只是节假日错位且四周均值未升，撤销裁员加速的判断。',
    '若四周均值与续请仍在升高，撤销就业压力缓解的判断。'],
  ['gdp','实际 GDP 季环比折年率','%',
    '若增长来自库存而最终需求走弱，撤销内需增强的判断。',
    '若主要是去库存且最终需求稳健，撤销内需转弱的判断。'],
  ['fed','联邦基金目标上限','%',
    '若前瞻指引偏松、短端利率回落，撤销后续路径更紧的判断。',
    '若前瞻指引偏鹰、短端利率上行，撤销后续路径更松的判断。'],
  ['etf','美国 BTC 现货 ETF 日净额','百万美元',
    '若仍是净流出或买盘未增强，撤销新增现货需求的判断。',
    '若仍是净流入或赎回被吸收，撤销新增现货抛压的判断。']
]

const limit=1e-9
const direction=value=>Math.abs(value)<limit ? 0 : Math.sign(value)
// Keep the existing comparison threshold. Display additional places when
// the user enters a small difference rather than printing a signed zero.
const numeric=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:12})
const format=value=>numeric.format(value)

export function createPractice({React,PracticeIcon,indicators}) {
  return function Practice({go}) {
    const [id,setId]=React.useState('cpi')
    const [inputs,setInputs]=React.useState(['','',''])
    const [,name,unit,high,low]=rows.find(row=>row[0]===id)
    const indicator=indicators.find(item=>item.id===id)
    const [prior,expected,actual]=inputs.map(v=>v.trim()?Number(v):NaN)
    const surprise=actual-expected
    const change=actual-prior
    const sign=direction(surprise)
    const units=unit==='%'?' 个百分点':' '+unit
    const showDifference=value=>{
      const dir=direction(value)
      return (dir>0?'+':'')+format(dir===0?0:value)+units
    }
    const scenario=id==='fed' && sign>0 ? 'hike' : id==='cpi' && sign<0 ? 'cool' : id
    return <section className="panel surprise">
      <div className="head row">
        <h2><PracticeIcon/>预期差练习</h2>
        <span className="tag">手动输入 · 不写入行情</span>
      </div>
      <div className="practice">
        <label>同一指标与口径
          <select aria-label="练习指标" value={id} onChange={e=>{setId(e.target.value);setInputs(['','',''])}}>
            {rows.map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {['前值（可选）','事前共识','实际公布'].map((label,index)=><label key={label}>
          {label} · {unit}
          <input type="number" step="any" aria-label={label} value={inputs[index]}
            onChange={e=>setInputs(inputs.map((v,i)=>index===i?e.target.value:v))}/>
        </label>)}
      </div>
      {Number.isFinite(surprise) ? <div className="practiceResult" aria-live="polite">
        <b>{name} {format(actual)} {unit}　{Number.isFinite(change) && '较前值 '+showDifference(change)+'　'}
          {sign===0 ? '符合预期' : (sign>0?'高于预期':'低于预期')+' · 预期差 '+showDifference(surprise)}</b>
        <p>{Number.isFinite(change) && sign*direction(change)<0 && '和上次比、和市场预期比分别得出相反方向。先看市场事前交易的是哪一种变化。'}
          {sign===0 ? (surprise===0?'读数符合共识，不作单边判断。':'差值小于 10⁻⁹（输入单位），按零差处理，不作单边判断。')
            : sign>0?indicator.high:indicator.low}</p>
        <p>待验证　{indicator.verify}。
          {sign===0?'先核对修订、分项或同期消息，不能仅凭符合预期推断方向。'
            :'撤销条件　'+(sign>0?high:low)}</p>
        <div className="wrap">
          <button className="textlink" onClick={()=>go('atlas',id)}>查看两种方向 ↗</button>
          {sign!==0 && <>
            <button className="textlink" onClick={()=>go('graph',scenario)}>对照传导情景 ↗</button>
            <small>通用假设可能与练习方向不同，输入值不会带入传导图。</small>
          </>}
        </div>
      </div> : <p className="desc">
        从消息原文和事前调查找两个可比的数。填百分比时直接输入百分数，先核实月率、年率和季调口径。
        <button className="textlink" onClick={()=>go('replay','us22')}>用 2022 年 CPI 做一次盲测 ↗</button>
      </p>}
    </section>
  }
}

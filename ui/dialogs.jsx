import {dialogOrigin,observeVisitChanges} from './visit.js'
import {fmt,pct,signed} from '../lib/research.ts'
import {createChartRange} from './chartRange.jsx'
import {detailAxes} from './chartWindow.js'
import {bjTime} from './freshness.js'

export function createDialogs({React,Chart,SearchIcon,CloseIcon}) {
  const {useRange,RangeButtons,RangeInputs}=createChartRange(React)
  function Modal({name,kind,close,children}) {
    const ref=React.useRef(null)
    const dismissing=React.useRef(false)
    const closeCurrent=React.useRef(close)
    closeCurrent.current=close
    React.useLayoutEffect(()=>{
      const dialog=ref.current
      const openedAt=dialogOrigin()
      dismissing.current=false
      dialog.showModal()
      const stop=observeVisitChanges(entry=>{
        if (entry===openedAt.entry || !dialog.open) return
        dismissing.current=true
        dialog.close()
        closeCurrent.current()
      })
      return ()=>{
        stop()
        dismissing.current=true
        dialog.close()
      }
    },[])
    return <dialog ref={ref} className={kind} aria-label={name}
      onClose={event=>{if(!dismissing.current && !event.currentTarget.open) closeCurrent.current()}}
      onClick={e=>{if(e.target===e.currentTarget) e.currentTarget.close()}}
      onKeyDown={e=>{
        if (e.key==='Escape') e.stopPropagation()
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='k') {
          e.preventDefault()
          e.stopPropagation()
        }
      }}>{children}</dialog>
  }

  function Search({query,setQuery,results,go,close}) {
    return <Modal name="站内搜索" kind="searchDialog" close={close}>
      <section className="panel searchBox">
        <div className="row">
          <SearchIcon size={18}/>
          <input aria-label="搜索资产、指标、新闻" value={query} placeholder="输入 BTC、通胀、黄金…"
            onChange={e=>setQuery(e.target.value)}
            onKeyDown={e=>{
              if (e.key==='Enter' && !e.nativeEvent.isComposing && results.length) go(results[0][1],results[0][2])
            }}/>
          <button className="icon" aria-label="关闭搜索" onClick={close}><CloseIcon size={18}/></button>
        </div>
        {results.map(([text,page,id,type])=><button key={page+id} onClick={()=>go(page,id)}>
          <small>{type}</small>{text}
        </button>)}
        {!results.length && <p role="status">没有匹配的记录。</p>}
      </section>
    </Modal>
  }

  function ChartDialog({data,close}) {
    const {dates,values,raw,labels,colors,mixed,marks}=data
    const range=useRange(dates.length)
    const {start,end}=range
    const reading=value=>Number.isFinite(value) ? fmt(value,mixed?3:4)+(mixed?'σ':'%') : '缺测'
    return <Modal kind="chartDialog" name="多资产联动大图" close={close}>
      <section className="chartSheet">
        <div className="chartHeading">
          <h2>多资产联动</h2>
          <button onClick={close} aria-label="关闭大图">关闭</button>
        </div>
        <p className="chartOrigin">{mixed ? '标准分 · 按原区间计算' : '累计涨跌幅 · 基准日 '+dates[0]}
          {marks && ' · 大图省略事件线'} · 开图批次 {bjTime(data.batch)}（北京时间）</p>
        {data.note && <p className="trustNote">{data.note}</p>}
        <RangeButtons {...range}/>
        <p className="chartPeriod" role="status">{dates[start]} 至 {dates[end]} · {end-start+1} 个观测日</p>
        <div className="windowKey">
          <span>{mixed?'终点标准分':'所选区间涨跌'}</span>
          {labels.map((label,i)=><span key={i}>
            <i style={{background:colors[i]}}/>{label}
            <b style={{color:colors[i]}}>{mixed ? reading(values[i][end])
              : signed(pct(raw[i][start],raw[i][end]),2)}</b>
          </span>)}
        </div>
        <Chart values={values.map(row=>row.slice(start,end+1))} dates={dates.slice(start,end+1)}
          colors={colors} labels={labels} axes={(x,y)=>detailAxes(x,y,mixed)} formatValue={reading}
          h="clamp(220px,100dvh - 290px,740px)"/>
        <RangeInputs {...range} labels={dates}/>
        <table>
          <thead><tr><th scope="col">图上读数</th><th scope="col">起点<time>{dates[start]}</time></th>
            <th scope="col">终点<time>{dates[end]}</time></th></tr></thead>
          <tbody>{labels.map((label,i)=><tr key={i}>
            <th scope="row"><i style={{background:colors[i]}}/>{label}</th>
            <td>{reading(values[i][start])}</td><td>{reading(values[i][end])}</td>
          </tr>)}</tbody>
        </table>
        <p className="chartOrigin">显示打开大图时的共同观测日。拖动滑块或用方向键调整起止点，至少保留两期。
          {!mixed && '图例的区间涨跌按所选起止日的原始读数计算。'}
          仅改变显示范围，原图基准和相关性样本保持不变。</p>
      </section>
    </Modal>
  }
  return {Search,ChartDialog,Modal}
}

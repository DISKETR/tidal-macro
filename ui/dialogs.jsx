import {fmt} from '../lib/research.ts'
import {chartWindow,detailAxes} from './chartWindow.js'

export function createDialogs({React,Chart,SearchIcon,CloseIcon}) {
  function Modal({name,kind,close,children}) {
    const ref=React.useRef(null)
    React.useLayoutEffect(()=>{
      const dialog=ref.current
      dialog.showModal()
      const dismiss=()=>dialog.close()
      window.addEventListener('hashchange',dismiss)
      return ()=>{
        window.removeEventListener('hashchange',dismiss)
        dialog.close()
      }
    },[])
    return <dialog ref={ref} className={kind} aria-label={name} onClose={close}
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
    const {dates,values,labels,colors,mixed,marks}=data
    const {length}=dates
    const [[start,end],setWindow]=React.useState([0,length-1])
    const count=end-start+1
    const change=(action,index)=>setWindow(prev=>chartWindow(prev,length,action,index))
    const reading=value=>Number.isFinite(value) ? fmt(value,mixed?3:4)+(mixed?'σ':'%') : '缺测'
    const adjust=(action,text,disabled)=><button aria-disabled={disabled}
      onClick={()=>{if (!disabled) change(action)}}>{text}</button>
    return <Modal kind="chartDialog" name="多资产联动大图" close={close}>
      <section className="chartSheet">
        <div className="chartHeading">
          <h2>多资产联动</h2>
          <button onClick={close} aria-label="关闭大图">关闭</button>
        </div>
        <p className="chartOrigin">{mixed ? '标准分 · 按原区间计算' : '累计涨跌幅 · 基准日 '+dates[0]}
          {marks && ' · 大图省略事件线'}</p>
        <div className="chartControls">
          {adjust('in','放大',count===2)}
          {adjust('out','缩小',count===length)}
          {adjust('earlier','前移',start===0)}
          {adjust('later','后移',end===length-1)}
          {adjust('reset','复位',count===length)}
        </div>
        <p className="chartPeriod" role="status">{dates[start]} 至 {dates[end]} · {count} 个观测日</p>
        <Chart values={values.map(row=>row.slice(start,end+1))} dates={dates.slice(start,end+1)}
          colors={colors} labels={labels} axes={(x,y)=>detailAxes(x,y,mixed)} formatValue={reading}
          h="clamp(220px,100dvh - 232px,740px)"/>
        <div className="chartBounds">
          {['start','end'].map((action,i)=><label key={action}>
            {i?'终点':'起点'}
            <input type="range" min={0} max={length-1} value={i?end:start}
              aria-valuetext={dates[i?end:start]} onChange={e=>change(action,Number(e.target.value))}/>
          </label>)}
        </div>
        <table>
          <thead><tr><th scope="col">图上读数</th><th scope="col">起点<time>{dates[start]}</time></th>
            <th scope="col">终点<time>{dates[end]}</time></th></tr></thead>
          <tbody>{labels.map((label,i)=><tr key={i}>
            <th scope="row"><i style={{background:colors[i]}}/>{label}</th>
            <td>{reading(values[i][start])}</td><td>{reading(values[i][end])}</td>
          </tr>)}</tbody>
        </table>
        <p className="chartOrigin">显示打开大图时的共同观测日。拖动滑块或用方向键调整起止点，至少保留两期。
          仅改变显示范围，原图基准和相关性样本保持不变。</p>
      </section>
    </Modal>
  }
  return {Search,ChartDialog}
}

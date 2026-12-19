import {studyDefaults} from './chartIndicators.js'

const names={MA:'移动平均线',EMA:'指数移动平均线',BOLL:'布林带',VWAP:'成交量加权均价估算',SMA:'经典均线'}
const fixedPeriods=[5,10,20]

export function studyPicker(React){
  return function Studies({indicators:state,setIndicators:update,picked,clear}){
    const dialog=React.useRef(null),id=React.useId()
    const [draft,edit]=React.useState([])
    const [visible,setVisible]=React.useState({})
    const kind=state.kind,config=Object.hasOwn(names,kind)?kind:'MA'
    const fixed=config==='SMA'
    const numbers=draft.map(Number)
    const valid=fixed||numbers.every((n,i)=>Number.isInteger(n)&&n>=2&&n<=250&&(!i||n>numbers[i-1]))
    function open(){
      if(fixed)setVisible(Object.fromEntries(fixedPeriods.map(n=>[n,!!state[n]])))
      else edit((state[config]??studyDefaults[config]).map(String))
      dialog.current.showModal()
    }
    function restore(){
      if(fixed)setVisible(Object.fromEntries(fixedPeriods.map(n=>[n,true])))
      else edit(studyDefaults[config].map(String))
    }
    function submit(event){
      event.preventDefault()
      if(!valid)return
      // SMA shares the toolbar's visibility flags, including an all-hidden selection.
      update(old=>fixed?{...old,...visible}:{...old,kind:config,[config]:numbers})
      dialog.current.close()
    }
    return <>
      <div className="iex-tools study-types" role="group" aria-label="主图指标">
        {['MA','EMA','BOLL','VWAP','SMA'].map(key=><button key={key} type="button" data-study={key}
          title={key==='SMA'?'经典均线 5、10、20':names[key]} aria-pressed={kind===key}
          onClick={()=>update(old=>({...old,kind:kind===key?null:key}))}>{key}</button>)}
        {picked&&<button type="button" data-clear-pick="" aria-label="清除选点" onClick={clear}>清除<span>选点</span></button>}
        <button type="button" data-study-settings="" aria-label="指标设置" title="指标设置" aria-haspopup="dialog" onClick={open}>
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M3 3v18h18M6 14l4-5 4 3 7-8m-4 12h5m-4 3 4-5"/>
          </svg>
        </button>
      </div>
      {(kind==='SMA'||kind==='VWAP')&&<div className="iex-tools iex-ma" role="group" aria-label="图表指标">
        {fixed&&fixedPeriods.map(n=><button type="button" key={n} data-ma={n} aria-pressed={state[n]}
          onClick={()=>update(old=>({...old,[n]:!old[n]}))}>SMA {n}</button>)}
        {kind==='VWAP'&&<small>按每根高、低、收盘均价和成交股数滚动估算</small>}
      </div>}
      <dialog className="study-dialog" ref={dialog} aria-labelledby={id} data-study-kind={config}>
        <form onSubmit={submit}>
          <h3 id={id}>{config} · {names[config]}</h3>
          {fixed?<>
            <p>选择要显示的均线，周期固定为 5、10、20 根。</p>
            <div className="iex-tools" role="group" aria-label="显示的均线">
              {fixedPeriods.map(n=><button type="button" key={n} aria-pressed={visible[n]}
                onClick={()=>setVisible(old=>({...old,[n]:!old[n]}))}>SMA {n}</button>)}
            </div>
          </>:<>
            <p>周期为 2–250 根{draft.length>1?'，由小到大填写':''}。{config==='BOLL'?'带宽取两倍标准差。':''}</p>
            {config==='EMA'&&<p>按已加载的连续行情起算，补入更早数据后可能重算。</p>}
            <div>{draft.map((v,i)=><label key={i}>周期 {i+1}
              <input type="number" inputMode="numeric" min="2" max="250" step="1" required value={v}
                onChange={e=>edit(draft.map((value,j)=>i===j?e.target.value:value))}/>
            </label>)}</div>
          </>}
          <button type="button" onClick={restore}>恢复默认</button>
          <footer>
            <button type="button" onClick={()=>dialog.current.close()}>取消</button>
            <button type="submit" disabled={!valid}>应用</button>
          </footer>
        </form>
      </dialog>
    </>
  }
}

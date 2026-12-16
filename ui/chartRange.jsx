import {chartWindow} from './chartWindow.js'

// Each chart owns a fixed set of observations for the lifetime of this hook.
// A changed replay window or reveal state mounts a fresh range.
export function createChartRange(React) {
  function useRange(length) {
    const [[start,end],setWindow]=React.useState([0,length-1])
    const change=(action,index)=>setWindow(prev=>chartWindow(prev,length,action,index))
    return {start,end,length,change}
  }

  function RangeButtons({start,end,length,change}) {
    const count=end-start+1
    const adjust=(action,text,disabled)=><button aria-disabled={disabled}
      onClick={()=>{if (!disabled) change(action)}}>{text}</button>
    return <div className="chartControls">
      {adjust('in','放大',count===2)}
      {adjust('out','缩小',count===length)}
      {adjust('earlier','前移',start===0)}
      {adjust('later','后移',end===length-1)}
      {adjust('reset','复位',count===length)}
    </div>
  }

  function RangeInputs({start,end,length,change,labels,describe}) {
    return <div className="chartBounds">
      {['start','end'].map((action,i)=><label key={action}>
        {i?'终点':'起点'}
        <input type="range" min={0} max={length-1} value={i?end:start}
          aria-valuetext={describe ? describe(labels[i?end:start],i?end:start,length) : labels[i?end:start]} onChange={e=>change(action,Number(e.target.value))}/>
      </label>)}
    </div>
  }
  return {useRange,RangeButtons,RangeInputs}
}

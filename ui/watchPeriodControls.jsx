import {primaryPeriods,morePeriods,findPeriod,getPeriodWindow,periodChange,suggestedWindow,optionEnabled,isDerived} from './watchPeriodPresentation.js'

const compactWindow={ '1D':'单交易日',ALL:'2016 年起' }

// The host owns selected state and requests. This component never fetches, renames a response, or makes a disabled option active.
export function createPeriodControls(React){
  const {useEffect,useId,useRef,useState}=React
  return function PeriodControls({selection,onChange,actualDataState,results,actions}){
    const uid=useId()
    const menuId=uid+'-extra', lockedNote=uid+'-locked'
    const toggle=useRef(null), menu=useRef(null), more=useRef(null), nextFocus=useRef(null)
    const [open,setOpen]=useState(false)
    const selected=getPeriodWindow(selection)
    const actual=actualDataState
    const disabled=item=>!optionEnabled(item,results)
    const locked=primaryPeriods.filter(item=>isDerived(item.id)&&disabled(item)).map(item=>item.label)
    const moreSelected=morePeriods.some(x=>x.id===selected?.item.id)

    function dismiss(restore){
      nextFocus.current=null
      if(restore)toggle.current?.focus({preventScroll:true})
      setOpen(false)
    }
    function reveal(place='selected'){
      if(open){ focusOption(place);return }
      nextFocus.current=place
      setOpen(true)
    }
    function focusOption(place){
      const buttons=[...(menu.current?.querySelectorAll('button')||[])]
      const chosen=buttons.find(x=>x.getAttribute('aria-pressed')==='true')
      const i=buttons.indexOf(document.activeElement)
      const target=place==='selected'?chosen||buttons[0]:
        place==='first'?buttons[0]:place==='last'?buttons.at(-1):
        buttons[(i+(place==='previous'?-1:1)+buttons.length)%buttons.length]
      target?.focus({preventScroll:true})
    }
    useEffect(()=>{
      if(!open)return
      if(nextFocus.current){focusOption(nextFocus.current);nextFocus.current=null}
      const outside=e=>{if(!more.current?.contains(e.target))dismiss(false)}
      document.addEventListener('pointerdown',outside,true)
      return ()=>document.removeEventListener('pointerdown',outside,true)
    },[open])
    function select(id, windowId){
      const option=periodChange(id,windowId,selection,results)
      if(option&&(option.periodId!==selection?.periodId||option.windowId!==selection?.windowId))
        onChange?.(option)
    }
    const choosePrimary=id=>{
      const item=findPeriod(id)
      if(!item?.windows.length||disabled(item)||item.id===selected?.item.id)return
      select(id,suggestedWindow(item,selection))
    }
    function keyMore(e){
      if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();dismiss(true)}
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();e.stopPropagation();reveal(e.key==='ArrowDown'?'first':'last')
      }
    }
    function keyExtra(e){
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dismiss(true);return}
      let next
      if(e.key==='Home')next='first'
      if(e.key==='End')next='last'
      if(e.key==='ArrowDown')next='next'
      if(e.key==='ArrowUp')next='previous'
      if(next){e.preventDefault();e.stopPropagation();focusOption(next)}
    }
    return <section className="watch-period" aria-label="美股图表周期">
      <div className="wp-primary" role="group" aria-label="采样粒度">
        {primaryPeriods.map(item=><button key={item.id} type="button"
          aria-pressed={selected?.item.id===item.id}
          aria-disabled={disabled(item)||undefined}
          aria-describedby={disabled(item)?lockedNote:undefined}
          onClick={()=>choosePrimary(item.id)}>{item.label}</button>)}
        <div className="wp-more" ref={more}
          onBlur={e=>{if(open&&!e.currentTarget.contains(e.relatedTarget))dismiss(false)}}>
          <button ref={toggle} type="button" aria-expanded={open} aria-controls={menuId}
            className={moreSelected?'wp-more-current':undefined}
            title={moreSelected?'当前：'+selected.item.label:undefined}
            onClick={()=>open?dismiss(false):reveal()} onKeyDown={keyMore}>更多▾</button>
          <div className="wp-extra" id={menuId} ref={menu} hidden={!open}
            role="group" aria-label="更多采样粒度" onKeyDown={keyExtra}>
            {morePeriods.map(item=><button type="button" key={item.id}
              aria-pressed={selected?.item.id===item.id}
              aria-disabled={disabled(item)||undefined}
              onClick={()=>{
                if(disabled(item))return
                if(item.id!==selected?.item.id)select(item.id,suggestedWindow(item,selection))
                dismiss(true)
              }}><span>{item.label}</span><small aria-hidden={item.windows.length?true:undefined}>{item.windows.length?(selected?.item.id===item.id?'已选择':''):'待核实'}</small></button>)}
          </div>
        </div>
      </div>
      <div className="wp-context">
        {selected&&<label className="wp-window">回看
          <select value={selected.window.id} aria-label="回看范围" title={selected.window.label}
            aria-describedby={uid+'-actual'} onChange={e=>select(selected.item.id,e.currentTarget.value)}>
            {selected.item.windows.map(x=><option key={x.id} value={x.id} aria-label={x.label}>{compactWindow[x.id]||x.label}</option>)}
          </select>
        </label>}
        {actions}
        <div className="wp-evidence">
          <p className="wp-actual" id={uid+'-actual'} role="status" data-state={actual.mode}>
            <span aria-hidden="true">{actual.label.replace('仅绘已核实的观察','部分已核').replace('原生记录，完整性待核','完整性待核')}</span>
            <span className="watch-market-sr-only">{actual.label}</span>
          </p>
          {locked.length>0&&<p className="wp-caution" id={lockedNote}>
            <span aria-hidden="true">不可选项待核{!['1D','1W'].includes(selection?.windowId)?'，先看分时／5分':''}</span>
            <span className="watch-market-sr-only">{locked.join('、')}缺少所选窗口的常规时段证据，暂不可选。{!['1D','1W'].includes(selection?.windowId)?'请先选分时或5分加载常规时段。':''}</span>
          </p>}
        </div>
      </div>
    </section>
  }
}

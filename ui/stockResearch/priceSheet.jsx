// Price type and historical chart session are independent controls.
const prices=[['last','最新价格'],['mark','标记价格'],['index','指数价格']]

export function priceSheet(React){
  return function PriceSheet({settlement}){
    const sheet=React.useRef(null),drag=React.useRef(null),id=React.useId()
    const [opened,show]=React.useState(false)
    function start(e){
      if(!e.isPrimary||e.button!==0||e.target===sheet.current)return
      drag.current={pointer:e.pointerId,y:e.clientY,delta:0}
    }
    function move(e){
      const g=drag.current
      if(!g||g.pointer!==e.pointerId)return
      g.delta=Math.max(0,e.clientY-g.y)
      if(g.delta<6&&!sheet.current.hasPointerCapture(e.pointerId))return
      e.currentTarget.setPointerCapture(e.pointerId)
      e.currentTarget.style.transform='translateY('+g.delta+'px)'
    }
    function finish(e){
      const g=drag.current
      if(!g||g.pointer!==e.pointerId)return
      drag.current=null
      e.currentTarget.style.transform=''
      if(g.delta>=48&&e.type==='pointerup')sheet.current.close()
    }
    return <>
      <button type="button" className="quote-trigger" data-quote-menu="" aria-haspopup="dialog"
        aria-expanded={opened} aria-controls={id} onClick={()=>{sheet.current.showModal();show(true)}}>
        {settlement?'常规收盘':'最新价格'}<svg aria-hidden="true" viewBox="0 0 12 8" width="10" height="7" fill="currentColor"><path d="M.5 1h11L6 7Z"/></svg>
      </button>
      <dialog id={id} data-price-sheet="" ref={sheet} aria-label="选择价格类型"
        onClose={()=>{show(false);drag.current=null;sheet.current.style.transform=''}}
        onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
        onClick={e=>{
          if(e.target!==e.currentTarget)return
          const b=e.currentTarget.getBoundingClientRect()
          if(e.clientY<b.top||e.clientX<b.left||e.clientX>b.right)sheet.current.close()
        }}>
        <div className="price-grip" aria-hidden="true"><span/></div>
        {prices.map(([id,label])=><button type="button" key={id} data-price-kind={id} aria-pressed={id==='last'}
          disabled={id!=='last'} onClick={()=>sheet.current.close()}>
          {id==='last'&&settlement?'常规收盘':label}
          {id==='last'?<svg aria-hidden="true" width="19" height="19" viewBox="0 0 20 20">
            <path d="m3 10 4.5 4.5L17 5" fill="none" stroke="currentColor" strokeWidth="2.8"/></svg>:
            <small>仅限合约</small>}
        </button>)}
      </dialog>
    </>
  }
}

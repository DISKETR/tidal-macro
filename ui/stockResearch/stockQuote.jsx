import {priceSheet} from './priceSheet.jsx'
import {money} from '../watchlist.js'
import {chartAmount} from '../watchMarketDetailModel.js'
import {signed} from './boardModel.js'

// Remember just the pointerdown that dismissed a popover. Native scrolling
// remains enabled, and a subsequent contact may start a chart gesture.
const dismissals=new WeakSet()
export const dismissesQuoteMenu=event=>dismissals.has(event)

export function quoteControls(React){
  const PriceSheet=priceSheet(React)
  // Keep the disclosure in the chart's focus scope, including in expanded mode.
  function Choices({name,title,children,active=false}){
    const [opened,setOpen]=React.useState(false)
    const box=React.useRef(null),button=React.useRef(null),id=React.useId()
    React.useEffect(()=>{
      if(!opened)return
      const outside=e=>{
        if(box.current?.contains(e.target))return
        if(e.type==='pointerdown')dismissals.add(e)
        setOpen(false)
      }
      function escape(e){
        if(e.key!=='Escape')return
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        button.current?.focus({preventScroll:true})
      }
      document.addEventListener('pointerdown',outside,true)
      document.addEventListener('focusin',outside,true)
      document.addEventListener('keydown',escape,true)
      return ()=>{
        document.removeEventListener('pointerdown',outside,true)
        document.removeEventListener('focusin',outside,true)
        document.removeEventListener('keydown',escape,true)
      }
    },[opened])
    return <div className={'quote-disclosure '+name+(active?' is-active':'')}>
      <div ref={box}>
        <button ref={button} type="button" data-chart-menu={name==='chart-source'?'':undefined}
          aria-label={name==='chart-source'?'图表时段与来源':undefined}
          data-more-periods={name==='extra-periods'?'':undefined} className="quote-trigger"
          aria-controls={id} aria-expanded={opened} onClick={()=>setOpen(!opened)}>
          {title}{name==='extra-periods'&&<svg aria-hidden="true" viewBox="0 0 12 8" width="10" height="7" fill="currentColor"><path d="M.5 1h11L6 7Z"/></svg>}
        </button>
        <div className="quote-options" id={id} hidden={!opened} onClick={e=>{
          if(!e.target.closest('button'))return
          setOpen(false)
          button.current?.focus({preventScroll:true})
        }}>{children}</div>
      </div>
    </div>
  }
  function Quote({symbol,wide,values:v,baseline,delayed=false}){
    const tone=v?.percent>0?'up':v?.percent<0?'down':'flat'
    const price=v?.price==null?'—':money(v.price)
    return <div className="iex-summary stock-quote">
      <div className="iex-price">
        <div className="quote-top">{wide&&<b className="desk-wide-id">{symbol}</b>}<PriceSheet/></div>
        <strong data-session-price={delayed?'':undefined} className={'quote-last '+tone+(price.length>8?' long-price':'')}>{price}</strong>
        <div className="quote-change"><span>USD</span>
          {v?.percent!=null&&<b className={'watch-change '+tone}>{signed(v.change)} <span>{signed(v.percent,'%')}</span></b>}</div>
        <div className="quote-close"><span title={delayed?'上一交易日 SIP 收盘价':'上一交易日 IEX 收盘价'}>前收</span>
          {baseline==null?'—':money(baseline)}</div>
      </div>
      <dl>{[['最高价',v?.high],['最低价',v?.low],['开盘价',v?.open]].map(([name,value])=>
        <div key={name}><dt>{name}</dt><dd>{value==null?'—':money(value)}</dd></div>)}
        <div><dt>成交量(股)</dt><dd data-session-volume={delayed?'':undefined}>{v?.volume==null?'—':chartAmount(v.volume)}</dd></div>
      </dl>
    </div>
  }
  return {Choices,Quote}
}

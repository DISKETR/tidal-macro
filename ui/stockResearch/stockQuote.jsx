import {priceSheet} from './priceSheet.jsx'
import {money} from '../watchlist.js'
import {chartAmount,marketStamp} from '../watchMarketDetailModel.js'
import {signed} from './boardModel.js'

// Remember just the pointerdown that dismissed a popover. Native scrolling
// remains enabled, and a subsequent contact may start a chart gesture.
const dismissals=new WeakSet()
export const dismissesQuoteMenu=event=>dismissals.has(event)

export function quoteControls(React){
  const PriceSheet=priceSheet(React)
  // Keep the disclosure in the chart's focus scope, including in expanded mode.
  function Choices({name,title,children,active=false,description}){
    const [opened,setOpen]=React.useState(false)
    const box=React.useRef(null),button=React.useRef(null),id=React.useId()
    React.useLayoutEffect(()=>{
      if(!opened||!description)return
      const target=button.current,note=box.current.querySelector('[data-reference-info]')
      const wide=target.closest('.desk-wide'),viewport=window.visualViewport
      const header=wide?null:target.closest('.work')?.querySelector(':scope > .top')
      function place(){
        const rect=target.getBoundingClientRect(),bounds=wide?.getBoundingClientRect()
        const start=viewport?.offsetTop??0
        const top=Math.max(start,bounds?.top??0,header?.getBoundingClientRect().bottom??0)
        const bottom=Math.min(start+(viewport?.height??innerHeight),bounds?.bottom??innerHeight)
        if(rect.bottom<=top||rect.top>=bottom){setOpen(false);return}
        const above=rect.top-top-6,below=bottom-rect.bottom-6
        const down=above<note.scrollHeight+2&&below>above
        note.toggleAttribute('data-below',down)
        note.style.maxHeight=Math.max(0,Math.floor(down?below:above))+'px'
      }
      place()
      // The expanded chart scrolls independently of the page.
      window.addEventListener('scroll',place,true)
      window.addEventListener('resize',place)
      viewport?.addEventListener('scroll',place)
      viewport?.addEventListener('resize',place)
      return ()=>{
        window.removeEventListener('scroll',place,true)
        window.removeEventListener('resize',place)
        viewport?.removeEventListener('scroll',place)
        viewport?.removeEventListener('resize',place)
      }
    },[opened,description])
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
          data-more-periods={name==='extra-periods'?'':undefined} className={description?'quote-trigger quote-close':'quote-trigger'}
          title={description} aria-describedby={description?id:undefined}
          aria-controls={id} aria-expanded={opened} onClick={()=>setOpen(!opened)}>
          {title}{name==='extra-periods'&&<svg aria-hidden="true" viewBox="0 0 12 8" width="10" height="7" fill="currentColor"><path d="M.5 1h11L6 7Z"/></svg>}
        </button>
        <div className="quote-options" id={id} data-reference-info={description?'':undefined} hidden={!opened} onClick={e=>{
          if(!e.target.closest('button'))return
          setOpen(false)
          button.current?.focus({preventScroll:true})
        }}>{children}</div>
      </div>
    </div>
  }
  function Quote({symbol,wide,values:v,reference,source,delayed=false,post=false,night=false,settlement}){
    const tone=v?.percent>0?'up':v?.percent<0?'down':'flat'
    const price=v?.price==null?'—':money(v.price)
    const daily=v?.baselineDay?'日涨跌按上一交易日常规收盘价计算（'+v.baselineDay+'，'+money(v.baseline)+' 美元）。':'缺少可核实的前收，日涨跌暂不可用。'
    const extended=settlement?.post
    const period=night?'夜盘':post?'盘后':''
    const volume=period?period+'量':settlement?'SIP 日量':source==='IEX'?'IEX 日量':delayed?'盘前量':'成交量'
    const referencePrice=reference?.price==null?'—':money(reference.price)
    const percent=extended?.percent==null?null:signed(extended.percent,'%')
    function explain(){
      if(!reference)return
      const stamp=reference.time&&marketStamp(reference.time).replace(':00 美东',' 美东')
      if(settlement){
        const detail=extended?'SIP 盘后 '+stamp+' 起的 1 分钟收盘价为 '+referencePrice+' 美元，延迟至少 15 分钟。'+
          '较当日收盘 '+price+' 美元变动 '+signed(extended.change)+' 美元（'+percent+'）。':'暂无可核实的同日 SIP 盘后成交。'
        return detail+'主价为 SIP 常规日线收盘，未复权。'+daily
      }
      const latest=night?'最新价格为 BOATS 夜盘分钟价。':post?'最新价格为 SIP 盘后分钟价。':''
      if(reference.daily)return latest+'参考价为 '+stamp+' 的 SIP 常规日线收盘，未复权。'+daily
      if(reference.price==null)return latest+reference.label+'参考价暂无可核实的成交。'+daily
      return latest+reference.source+' · 美东 '+marketStamp(reference.time).replace(':00 美东','')+' 起的 1 分钟收盘价。'+
        (reference.source==='IEX'?'分钟快照可能延迟。':'成交延迟至少 15 分钟。')+
        (reference.label==='收盘'?'非上市交易所官方收盘价。':'')+daily
    }
    const referenceTitle=explain()
    return <div className="iex-summary stock-quote">
      <div className="iex-price">
        <div className="quote-top">{wide&&<b className="desk-wide-id">{symbol}</b>}<PriceSheet/></div>
        <strong data-session-price={delayed?'':undefined} className={'quote-last '+tone+(price.length>8?' long-price':'')}>{price}</strong>
        <div className="quote-change"><span>USD</span>
          {v?.percent!=null?<b className={'watch-change '+tone} title={daily}>{signed(v.change)} <span>{signed(v.percent,'%')}</span></b>:night?<b className="watch-change flat" title={daily}>—</b>:null}</div>
        {reference&&<Choices name="quote-reference" key={symbol+reference.label+delayed} description={referenceTitle}
          title={<><span data-reference-label="">{reference.label}</span>
            <span data-reference-price="">{referencePrice}</span>
            {percent&&<span data-reference-change="" data-long={referencePrice.length+percent.length>14||undefined}
              className={extended.change>0?'up':extended.change<0?'down':'flat'}>{percent}</span>}</>}>
          {referenceTitle}
        </Choices>}
      </div>
      <dl>{[[period?period+'最高':'最高价',v?.high],[period?period+'最低':'最低价',v?.low],[period?period+'开盘':'开盘价',v?.open]].map(([name,value])=>
        <div key={name}><dt>{name}</dt><dd>{value==null?'—':money(value)}</dd></div>)}
        <div><dt>{volume}(股)</dt><dd data-session-volume={delayed?'':undefined}>{v?.volume==null?'—':chartAmount(v.volume)}</dd></div>
      </dl>
    </div>
  }
  return {Choices,Quote}
}

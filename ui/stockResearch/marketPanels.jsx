import archiveData from '../../content/stock-display-archive.json'
import {intervals,createStockFrames} from './archive.mjs'
import {archiveGestures} from './archiveGestures.js'
export const stockFrames=createStockFrames(archiveData)
export const useStockArchive=React=>React.useSyncExternalStore(stockFrames.subscribe,stockFrames.get,stockFrames.get)
export function createMarketPanels(React) {
  function DisplayImage({bytes,alt,kind}){
    const [failed,setFailed]=React.useState(false)
    if(!bytes||failed)return <span className="sip-unavailable">{failed?'图像加载失败':'暂无数据'}</span>
    return <img className={'sip-'+kind} src={'data:image/webp;base64,'+bytes} draggable={false} alt={alt} onError={()=>setFailed(true)}/>
  }
  function Price({symbol,detail=false}){
    const archive=useStockArchive(React)
    const row=archive?.find(symbol)
    if(!row?.tag)return <span className="sip-amount sip-unavailable">{symbol==='000660.KS'?'未覆盖':'暂无报价'}</span>
    return <span className={'sip-amount'+(detail?' sip-amount-detail':'')}>
      <span className="sip-number"><DisplayImage key={row.stamp} bytes={row.tag} alt={symbol+' 历史价格（美元）'} kind="quote"/>{detail&&<small>USD</small>}</span>
      {detail&&<span className="sip-when">{row.kind} <time dateTime={row.stamp} title={row.stamp}>{row.time}</time></span>}
    </span>
  }
  function Session({symbol}){
    const archive=useStockArchive(React)
    const row=archive?.find(symbol)
    const [period,setPeriod]=React.useState('15m')
    const [enlarge,setEnlarge]=React.useState(false)
    const scroller=React.useRef(null)
    const gestures=React.useRef(null)
    const [windowState,setWindowState]=React.useState({scale:1,atEnd:true})
    const current=intervals.find(x=>x[0]===period)
    const chosen=row?.images[period]?current:intervals.find(x=>row?.images[x[0]])
    const narrow=chosen?.[0]==='1m'
    React.useLayoutEffect(()=>{
      const p=scroller.current
      if(!p)return
      const controller=archiveGestures(p,setWindowState)
      gestures.current=controller
      return ()=>{controller.dispose();gestures.current=null}
    },[symbol,chosen?.[0],enlarge])
    if(!archive||!row)return <p className="sip-unavailable">{symbol==='000660.KS'?'Alpaca 美股行情未覆盖韩国 000660 普通股。':'该标的暂无可核实的历史行情。'}</p>
    return <section className="sip-detail" aria-label="Alpaca 历史行情">
      <div className="sip-date"><strong>{archive.complete?'历史快照':'延迟快照'}</strong> {archive.date} 美东 · Alpaca · 非实时</div>
      <div className="sip-metrics">
        <Price symbol={symbol} detail/>
        <div className="sip-total"><small>{archive.complete?'常规时段成交量':'已累计成交量'}（股）</small><DisplayImage key={archive.sourceMs} bytes={row.volume} alt="常规时段成交股数" kind="volume"/></div>
      </div>
      {chosen?<figure className="sip-figure">
        <div role="group" aria-label="历史 K 线周期" className="sip-periods">
          {intervals.map(([id,title])=><button type="button" key={id} aria-pressed={id===chosen[0]} disabled={!row.images[id]}
            onClick={()=>{setPeriod(id);setEnlarge(false)}}>{title}</button>)}
          <button type="button" className="sip-wide" aria-pressed={enlarge} onClick={()=>setEnlarge(v=>!v)}>{enlarge?'还原':'放大'}</button>
        </div>
        <div className="sip-zoom-bar" role="group" aria-label="历史图片缩放">
          <span className="sip-zoom-hint">滚轮或双指缩放 · 拖动查看历史</span>
          <button type="button" aria-label="缩小图表" disabled={windowState.scale<=1} onClick={()=>gestures.current?.zoom(.8)}>−</button>
          <span className="sip-zoom-value">{Math.round(windowState.scale*100)}%</span>
          <button type="button" aria-label="放大图表" disabled={windowState.scale>=3} onClick={()=>gestures.current?.zoom(1.25)}>+</button>
          <button type="button" className="sip-latest" aria-label="回到最新" disabled={windowState.atEnd} onClick={()=>gestures.current?.latest()}>回到最新</button>
        </div>
        <div className="sip-chart-window" ref={scroller} tabIndex={0} role="region" aria-label="K 线及成交股数，可左右滚动">
          <div className={'sip-chart-size'+(narrow?' is-minute':'')+(enlarge?' is-zoomed':'')}>
            <DisplayImage key={archive.sourceMs+chosen[0]} bytes={row.images[chosen[0]]} alt={symbol+' 常规时段 '+chosen[1]+' K 线与股数成交量'} kind="chart"/>
          </div>
        </div>
        <figcaption>美东 {archive.open}–{archive.through} · 价格（美元）／成交量（股）
          <span className="sip-touch-hint">双指缩放{(narrow||enlarge||windowState.scale>1)&&' · 可左右滑动'}</span>
        </figcaption>
      </figure>:<p>暂无可核实的分钟线。</p>}
      <p className="sip-explain">上方为延迟 SIP 记录。K 线只含常规交易时段，末根收盘价可能与上方价格不同。{!archive.complete&&'当前为盘中快照，末根 K 线可能尚未完成。'}</p>
      <small className="sip-asof">Alpaca · SIP 未复权 · {archive.synced?'Mac 同步':'存档'} · 采集于 {archive.retrieved} 北京时间</small>
    </section>
  }
  return {Price,Session}
}

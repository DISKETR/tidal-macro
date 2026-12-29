import {eventAnnotations} from './chartAnnotations.js'

export function createAnnotations(React) {
  function useAnnotations(events,dates) {
    const container=React.useRef(null)
    const [width,setWidth]=React.useState(0)
    const enabled=!!events?.length && dates.length>1
    React.useLayoutEffect(()=>{
      if (!enabled || !container.current || typeof ResizeObserver==='undefined') return
      const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width))
      observer.observe(container.current)
      return ()=>observer.disconnect()
    },[enabled])
    const annotations=React.useMemo(()=>enabled?eventAnnotations(events,dates,width):null,
      [events,dates,width,enabled])
    return {container,lines:annotations?.lines,rows:annotations?.rows}
  }
  function EventList({rows}) {
    if (!rows?.length) return null
    return <details className="chartEvents">
      <summary>区间事件 · {rows.length} 项</summary>
      <ul>{rows.map(({date,title},i)=><li key={i}><span>{date}</span>{title}</li>)}</ul>
    </details>
  }
  return {useAnnotations,EventList}
}

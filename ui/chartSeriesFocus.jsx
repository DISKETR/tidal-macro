const HEX=/^#([0-9a-f]{6})$/i
const rgb=hex=>HEX.test(hex)?hex.slice(1).match(/../g).map(v=>parseInt(v,16)):null
const hex=channels=>'#'+channels.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')
const linear=n=>n/255<=.04045?n/255/12.92:((n/255+.055)/1.055)**2.4
const luminance=([r,g,b])=>.2126*linear(r)+.7152*linear(g)+.0722*linear(b)
const blend=(from,to,amount)=>from.map((n,i)=>Math.round(n+(to[i]-n)*amount))
const ratio=(a,b)=>{
  const x=luminance(a), y=luminance(b)
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
}
export function cssTraceHex(color) {
  if(typeof color!=='string')return null
  if(HEX.test(color))return color.toLowerCase()
  const match=color.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/)
  const parts=match?.slice(1).map(Number)
  return parts?.every(n=>n<=255)?hex(parts):null
}

function traceTheme(canvas,ink) {
  const bg=rgb(canvas), fg=rgb(ink)
  // Allow margin for the fill under the first curve, not just bare Canvas.
  if(!bg||!fg||ratio(bg,fg)<4.5||ratio(blend(bg,fg,.2),fg)<3)return null
  return {canvas,ink}
}

// Change paint only; do not remove or reorder any observations. Keys come
// from the same chart input that owns values, dates and labels, never SVG.
export function traceColors(keys,colors,theme,focusKey='') {
  if(!theme||!traceTheme(theme.canvas,theme.ink)||keys.length!==colors.length||new Set(keys).size!==keys.length)return colors
  const background=rgb(theme.canvas), ink=rgb(theme.ink)
  if(focusKey && keys.includes(focusKey)) {
    const faint=`rgba(${ink.join(',')},0.1)`
    // The existing formatter requires a six-digit first color for its area
    // gradient. Other curves use translucent ink: overlaying it on the same
    // opaque focused ink does not erase the focused line at intersections.
    return keys.map((key,i)=>key===focusKey?theme.ink:i===0?hex(blend(background,ink,.1)):faint)
  }
  const shaded=blend(background,ink,.2)
  return colors.map(value=>{
    const original=rgb(value)
    if(!original)return theme.ink
    for(let step=0;step<=20;step++){
      const candidate=blend(original,ink,step/20)
      if(ratio(candidate,background)>=3.4&&ratio(candidate,shaded)>=3)return hex(candidate)
    }
    return theme.ink
  })
}

function readSystemTheme(query) {
  if(!query?.matches||!document.body)return null
  const style=getComputedStyle(document.body)
  return traceTheme(cssTraceHex(style.backgroundColor),cssTraceHex(style.color))
}

export function createChartSeriesFocus(React) {
  function useSeriesFocus(keys,colors,drawing) {
    const [selection,select]=React.useState('')
    const [theme,setTheme]=React.useState(()=>keys.length>1 && typeof window!=='undefined'
      ? readSystemTheme(window.matchMedia?.('(forced-colors: active)')) : null)
    const multiple=keys.length>1
    React.useEffect(()=>{
      if(!multiple||!window.matchMedia)return
      const forced=window.matchMedia('(forced-colors: active)')
      const light=window.matchMedia('(prefers-color-scheme: light)')
      function refresh(){
        const next=readSystemTheme(forced)
        setTheme(old=>old?.canvas===next?.canvas&&old?.ink===next?.ink?old:next)
      }
      refresh()
      forced.addEventListener('change',refresh)
      light.addEventListener('change',refresh)
      return ()=>{
        forced.removeEventListener('change',refresh)
        light.removeEventListener('change',refresh)
      }
    },[multiple])
    const enabled=multiple&&!!theme
    const key=enabled&&keys.includes(selection)?selection:''
    const missing=enabled&&!!selection&&!key
    const active=drawing?key:''
    return {enabled,key,active,missing,select,drawing,
      paint:traceColors(keys,colors,enabled&&drawing?theme:null,active)}
  }

  function SeriesFocus({controller,keys,labels}) {
    const group=React.useId()
    if(!controller.enabled)return null
    const {key,missing,drawing,select}=controller
    const name=key?labels[keys.indexOf(key)]:'全部曲线'
    return <div className="chartSeriesFocus">
      <details>
        <summary>强调曲线 · {name}</summary>
        <fieldset>
          <legend>选择一个资产，只强调它的走势</legend>
          <label><input type="radio" name={group} value="" checked={!key} onChange={()=>select('')}/>全部曲线</label>
          {keys.map((id,i)=><label key={id}>
            <input type="radio" name={group} value={id} checked={key===id} onChange={()=>select(id)}/>
            {labels[i]}
          </label>)}
        </fieldset>
      </details>
      <p role="status">{!drawing?'当前没有可绘制的共同观测，保留所选资产。'
        : missing?'之前强调的资产目前未绘制，显示全部当前曲线。'
        : key?'已强调 '+name+'。其它线弱化，基准和统计仍按原资产与区间。'
        : '可按资产强调一条曲线，不改变共同日、基准或统计。'}</p>
    </div>
  }
  return {useSeriesFocus,SeriesFocus}
}

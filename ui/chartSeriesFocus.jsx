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

// Home SVG and the professional renderer both fill under the first trace
// with that trace's hex ink, at 50/255 down to 1/255 alpha. Include flat
// Canvas (0 alpha) and outward rounding of every sRGB channel; luminance
// is monotone in each channel, even when the composited channels move in
// opposite directions. This bounds the whole backing, not just one stop.
const maxAreaAlpha=50/255
function backingRange(canvas,firstInk,alpha=maxAreaAlpha) {
  const stop=canvas.map((value,i)=>value+(firstInk[i]-value)*alpha)
  return [luminance(canvas.map((n,i)=>Math.floor(Math.min(n,stop[i])))),
    luminance(canvas.map((n,i)=>Math.ceil(Math.max(n,stop[i]))))]
}
function contrastOverBacking(color,[lo,hi]) {
  const level=luminance(color)
  if(level>hi)return (level+.05)/(hi+.05)
  if(level<lo)return (lo+.05)/(level+.05)
  return 1
}
function traceTheme(canvas,ink) {
  const bg=rgb(canvas), fg=rgb(ink)
  if(!bg||!fg||ratio(bg,fg)<4.5||contrastOverBacking(fg,backingRange(bg,fg,.2))<3)return null
  return {canvas,ink}
}
function traceInk(original,ink,accept) {
  for(let step=0;step<=20;step++){
    const color=blend(original,ink,step/20)
    if(accept(color))return color
  }
  return ink
}

// Change paint only; do not remove or reorder any observations. Keys come
// from the same chart input that owns values, dates and labels, never SVG.
export function traceColors(keys,colors,theme,focusKey='') {
  if(!theme||!traceTheme(theme.canvas,theme.ink)||!keys.length||keys.length!==colors.length||new Set(keys).size!==keys.length)return colors
  const background=rgb(theme.canvas), ink=rgb(theme.ink)
  if(focusKey && keys.includes(focusKey)) {
    const faint=`rgba(${ink.join(',')},0.1)`
    // The existing formatter requires a six-digit first color for its area
    // gradient. Other curves use translucent ink: overlaying it on the same
    // opaque focused ink does not erase the focused line at intersections.
    return keys.map((key,i)=>key===focusKey?theme.ink:i===0?hex(blend(background,ink,.1)):faint)
  }
  // First choose a first-curve paint whose own fill leaves both it and
  // fallback system ink legible. Then use that final paint's actual fill
  // for every remaining trace, including after the first asset changes.
  // Retain the previous margin against a 20% fallback-ink backing as
  // well, regardless of which paint won the present first-line check.
  const fallbackBacking=backingRange(background,ink,.2)
  const readOn=(color,backing)=>ratio(color,background)>=3.4
    &&contrastOverBacking(color,backing)>=3&&contrastOverBacking(color,fallbackBacking)>=3
  const first=traceInk(rgb(colors[0])||ink,ink,color=>{
    const backing=backingRange(background,color)
    return readOn(color,backing)&&readOn(ink,backing)
  })
  const backing=backingRange(background,first)
  return [hex(first),...colors.slice(1).map(value=>
    hex(traceInk(rgb(value)||ink,ink,color=>readOn(color,backing))))]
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
    const group=React.useId(), press=React.useRef(null)
    const {enabled,key,missing,drawing,select}=controller
    const cancelSpace=()=>{press.current=null}
    React.useLayoutEffect(()=>cancelSpace,[enabled,missing])
    if(!enabled)return null
    // Some browsers dispatch neither click nor change for Space on an already
    // checked radio. Supply only that exact activation while memory is latent;
    // complete it on release like a native control, without moving focus.
    function isLocalSpace(event) {
      const input=event.currentTarget
      return missing&&event.key===' '&&event.isTrusted&&!event.defaultPrevented
        &&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.nativeEvent?.isComposing
        &&event.target===input&&input.checked&&!input.disabled&&input.ownerDocument.activeElement===input
    }
    function beginSpace(event) {
      if(!isLocalSpace(event)){cancelSpace();return}
      if(event.repeat&&press.current!==event.currentTarget)return
      press.current=event.currentTarget
      event.preventDefault()
    }
    function finishSpace(event) {
      if(event.key!==' ')return
      const started=press.current
      cancelSpace()
      if(started!==event.currentTarget||event.repeat||!isLocalSpace(event))return
      event.preventDefault()
      select('')
    }
    const name=key?labels[keys.indexOf(key)]:'全部曲线'
    return <div className="chartSeriesFocus">
      <details>
        <summary>强调曲线 · {name}</summary>
        <fieldset>
          <legend>选择一个资产，只强调它的走势</legend>
          {/* Native change does not fire when the visible All radio is already
              checked. A deliberate activation can still clear hidden memory. */}
          <label><input type="radio" name={group} value="" checked={!key} onChange={()=>select('')}
            onClick={missing?()=>{cancelSpace();select('')}:undefined}
            onKeyDown={missing?beginSpace:undefined} onKeyUp={missing?finishSpace:undefined}
            onBlur={missing?cancelSpace:undefined}/>全部曲线</label>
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

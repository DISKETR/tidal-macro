// Render-only interaction for the already admitted, signed public chart.
// Send no prices, coordinates, dates, OHLCV, or click identifiers across frames.
export const PUBLIC_CHART_STYLE=`
/* The parent reserves one outer chart viewport. Keep header/figure chrome
   compact so an inner scrolling node does not trap touch scroll gestures. */
main{padding-block:8px 4px}.quotehead p+p{margin-top:1px}
.public-chart{position:relative;margin-top:6px}.public-chart .public-chart-reading{display:none}
.public-chart-svg{touch-action:pan-y pinch-zoom;user-select:none;cursor:crosshair}
.public-chart-svg[data-gesture="pan"]{cursor:grabbing}
.public-chart-svg:focus-visible:not([data-input="pointer"]){outline:2px solid #F0B90B;outline-offset:-2px}
.public-chart-svg[data-input="pointer"]{outline:none}
.public-chart-cursor{pointer-events:none}.public-chart-cursor[visibility="hidden"]{visibility:hidden}
.public-chart-cross{stroke:#929AA5;stroke-width:1;stroke-dasharray:3 3;vector-effect:non-scaling-stroke;fill:none}
.public-chart-picked{position:absolute;inset:22px auto auto 12px;inline-size:max-content;min-inline-size:87px;max-inline-size:104px;padding:4px 6px;
 border-radius:3px;background:#272f3b;color:#EAECEF;font-size:10.5px;line-height:1.35;pointer-events:none}
.public-chart-picked[hidden]{display:none}
.public-chart-point-time{font-weight:550;margin:0 0 3px}
.public-chart-point-clock{display:block}.public-chart-fields{margin:0;display:grid;grid-template-columns:max-content minmax(0,1fr);
 column-gap:6px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.public-chart-fields dd{margin:0;text-align:end}.public-chart-fields dt,.public-chart-point-note{color:#b0b7c0}
.public-chart-tools{display:flex;align-items:center;flex-wrap:wrap;gap:0 8px}
.public-chart-tools button{min-height:44px;min-width:44px;background:transparent;color:#EAECEF;border:1px solid transparent;padding-inline:8px;
 font:inherit;font-size:12px;cursor:pointer}.public-chart-tools button:focus-visible{outline:2px solid #F0B90B;outline-offset:-2px}
.public-chart-tools [aria-disabled="true"]{color:#929AA5;cursor:default}
.public-ma-line{fill:none;stroke-width:1.25;stroke-linecap:round;vector-effect:non-scaling-stroke;pointer-events:none}
.public-ma-line.ma-5{stroke:#f0b90b}.public-ma-line.ma-10{stroke:#ce8ad7}.public-ma-line.ma-20{stroke:#63c9ec}
.public-chart-ma{position:relative}.public-chart-ma summary{display:flex;align-items:center;min-height:44px;
 min-width:44px;padding:0 4px;color:#EAECEF;font-size:12px;cursor:pointer}
.public-chart-ma summary:focus-visible{outline:2px solid #F0B90B;outline-offset:-2px}
.public-chart-ma-menu{position:absolute;z-index:3;bottom:100%;inset-inline-start:0;min-width:149px;
 padding:3px 6px;background:#272f3b;border:1px solid #929AA5;border-radius:3px}
.public-chart-ma-menu button{display:block;text-align:left;width:100%}
.public-chart-ma-menu button[aria-pressed="true"]{border-color:#f0b90b}.public-chart-ma-menu p{font-size:11px}
.public-chart-hint{font-size:11px;color:#929AA5;flex:1;min-inline-size:110px}
.public-chart-screenreader{position:absolute;inline-size:1px;block-size:1px;clip-path:inset(50%);overflow:hidden}
@media(forced-colors:active){.public-chart-picked{border:1px solid CanvasText}.public-chart-cross{stroke:CanvasText}
 .public-ma-line.ma-5,.public-ma-line.ma-10,.public-ma-line.ma-20{stroke:CanvasText}
 .public-ma-line.ma-10{stroke-dasharray:3 2}.public-ma-line.ma-20{stroke-dasharray:8 3}
 .public-chart-ma-menu button[aria-pressed="true"]{border-color:Highlight}
 .public-chart-tools button:focus-visible,.public-chart-svg:focus-visible:not([data-input="pointer"]){outline-color:Highlight}}
`
export function chartWindow(slots, cssWidth, start=Infinity){
  const visible=Math.min(slots,28,Math.max(8,Math.floor(cssWidth/12)))
  const maximum=Math.max(0,slots-visible)
  return {visible,maximum,start:Math.min(maximum,Math.max(0,start))}
}
export function publicChartDirection(dx,dy){
  if(Math.abs(dy)>=10&&Math.abs(dy)>Math.abs(dx)*1.18)return 'vertical'
  if(Math.abs(dx)>=10&&Math.abs(dx)>Math.abs(dy)*1.18)return 'pan'
  return null
}
function instrumentPublicChart(config){
  if(window.parent===window)return
  const {receiver,symbol,period,window:offset}=config
  const root=document.querySelector('.public-chart')
  const svg=root?.querySelector('.public-chart-svg')
  const series=svg?.querySelector('.public-chart-series')
  const original=svg?.querySelector('.public-chart-original-times')
  if(!series||!original||root.dataset.chartSymbol!==symbol||root.dataset.chartPeriod!==period||
     Number(root.dataset.chartWindow)!==offset)return
  const {left,right,priceTop,priceBottom,volumeBottom,slots}=Object.fromEntries(
    ['left','right','priceTop','priceBottom','volumeBottom','slots'].map(k=>[k,Number(svg.dataset[k])]))
  if(![left,right,priceTop,priceBottom,volumeBottom,slots].every(Number.isFinite)||right<=left||
    !(priceTop<priceBottom&&priceBottom<volumeBottom)||!Number.isInteger(slots)||slots<1||slots>72)return
  const width=right-left
  const step=width/slots
  const rows=new Map()
  for(const mark of series.querySelectorAll('.public-chart-slot[data-index][data-x]')){
    const i=Number(mark.dataset.index),x=Number(mark.dataset.x),y=Number(mark.dataset.closeY)
    const labels=mark.querySelector('.public-chart-reading')
    if(!labels||!Number.isInteger(i)||i<0||i>=slots||rows.has(i)||!Number.isFinite(y)||
      y<priceTop||y>priceBottom||Math.abs(x-(left+step*(i+.5)))>.06)continue
    const text=k=>labels.querySelector('.reading-'+k)?.textContent.trim()||''
    if(!['when','open','high','low','close','volume'].every(k=>text(k)))continue
    rows.set(i,{x,y,text})
  }
  if(!rows.size)return
  const ns='http://www.w3.org/2000/svg'
  const s=(tag,props={})=>{const el=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(props))el.setAttribute(k,String(v));return el}
  const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text)node.textContent=text;return node}
  const timeY=Number(original.querySelector('text')?.getAttribute('y'))
  // Admit either the real band between price and volume or the legacy bottom axis.
  const viewBox=svg.viewBox.baseVal
  const volumeTop=Number(svg.dataset.volumeTop)
  const between=Number.isFinite(volumeTop)&&volumeTop>priceBottom&&volumeTop<volumeBottom&&
    timeY>priceBottom&&timeY<volumeTop
  const below=timeY>volumeBottom&&timeY<viewBox.y+viewBox.height
  if(!Number.isFinite(timeY)||!(between||below))return
  const axis=s('g',{class:'public-chart-times','aria-hidden':true})
  const cursor=s('g',{class:'public-chart-cursor',visibility:'hidden','aria-hidden':true})
  const cross=s('path',{class:'public-chart-cross'})
  cursor.append(cross)
  svg.append(axis,cursor)
  const box=el('div','public-chart-picked')
  box.hidden=true;box.setAttribute('aria-hidden','true')
  const date=el('p','public-chart-point-time'),values=el('dl','public-chart-fields'),note=el('p','public-chart-point-note')
  const fields=[['open','开'],['high','高'],['low','低'],['close','收'],['volume','量（股）']]
  const valueNodes=new Map()
  for(const [k,label] of fields){const v=el('dd');valueNodes.set(k,v);values.append(el('dt',null,label),v)}
  box.append(date,values,note)
  const toolbar=el('div','public-chart-tools')
  const hint=el('p','public-chart-hint','轻点或长按读点，横拖后留在历史位置')
  const latest=el('button','public-chart-to-latest','回到窗尾')
  latest.type='button';latest.setAttribute('aria-disabled','true')
  const instructions=el('p','public-chart-screenreader','用左右键选数据点、Shift 加左右键平移，Home 或 End 选当前图的两端，Escape 清除读点。')
  instructions.id='public-chart-key-instructions'
  const live=el('div','public-chart-screenreader')
  live.setAttribute('role','status')
  toolbar.append(latest)
  if(root.dataset.chartStudies==='ma'){
    const details=el('details','public-chart-ma'),summary=el('summary',null,'均线 ▾'),menu=el('div','public-chart-ma-menu')
    for(const n of [5,10,20]){
      const line=series.querySelector('.public-ma-line[data-ma="'+n+'"]')
      const button=el('button',null,'MA'+n+(line?'':' · 数据不足'))
      button.type='button';button.disabled=!line;button.setAttribute('aria-pressed','false')
      button.addEventListener('click',()=>{
        const on=button.getAttribute('aria-pressed')!=='true'
        button.setAttribute('aria-pressed',String(on))
        line?.setAttribute('visibility',on?'visible':'hidden')
      })
      menu.append(button)
    }
    menu.append(el('p',null,'仅连续已完成的K线。超出价轴的部分裁切。'))
    details.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&details.open){details.open=false;summary.focus()}
    })
    details.append(summary,menu);toolbar.append(details)
  }
  toolbar.append(hint);root.insertBefore(box,svg.nextSibling);root.append(toolbar,instructions,live)
  svg.setAttribute('aria-describedby',instructions.id)
  svg.setAttribute('tabindex','0')
  let view={visible:slots,start:0,maximum:0},selected=null,locked=false,hover=false,gesture=null,state=null
  // The actual viewport can clamp to the end, even to start==maximum==0
  // when all slots fit. Keep deliberate historical intent and the slot
  // ordinal independently so a resize never releases the refresh hold.
  let parkedStart=null
  const canReturn=()=>parkedStart!==null||locked
  function phase(){
    const value=gesture||hover?'holding':canReturn()?'parked':'current'
    if(state===value)return
    state=value
    window.parent.postMessage({kind:'tidal-public-interaction',version:1,state:value,symbol,period,window:offset},receiver)
  }
  function xFor(i){return left+(i+.5-view.start)*width/view.visible}
  function inView(i){return i>=0&&i<slots&&xFor(i)>=left&&xFor(i)<=right}
  function axes(){
    const items=[...rows.keys()].filter(inView).sort((a,b)=>a-b)
    const from=items[0],to=items.at(-1),middle=items[Math.floor(items.length/2)]
    const ticks=[]
    for(const [i,lane] of [[from,'first'],[middle,'middle'],[to,'last']]){
      if(i===undefined||ticks.some(pair=>pair[0]===i)||(lane==='middle'&&items.length<5))continue
      const txt=rows.get(i).text('axis')
      if(!txt)continue
      const x=xFor(i)
      const anchor=x<left+25?'start':x>right-25?'end':'middle'
      const t=s('text',{class:'label',x,y:timeY,'text-anchor':anchor})
      t.textContent=txt;ticks.push([i,t])
    }
    original.setAttribute('visibility','hidden')
    if(!ticks.length){
      const unavailable=s('text',{class:'label',x:left+1,y:timeY})
      unavailable.textContent='此图窗暂无可核实时间点'
      axis.replaceChildren(unavailable);return
    }
    axis.replaceChildren(...ticks.map(it=>it[1]))
  }
  function pick(i,speak=false){
    selected=i
    const row=rows.get(i),visible=row&&inView(i)
    cursor.setAttribute('visibility',visible?'visible':'hidden');box.hidden=!visible
    if(!visible){
      if(speak)live.textContent='这个位置没有可核实K线。'
      return
    }
    const x=xFor(i),y=row.y
    cross.setAttribute('d','M'+x+' '+priceTop+'V'+volumeBottom+' M'+left+' '+y+'H'+right)
    const when=row.text('when')
    const parts=/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?:–\d{2}:\d{2})? 美东)$/.exec(when)
    // Full, unabridged Eastern date survives in the DOM, title and live
    // announcement. Only this safe two-line visual break is discretionary.
    date.title=when
    if(parts)date.replaceChildren(parts[1],' ',el('span','public-chart-point-clock',parts[2]))
    else date.textContent=when
    for(const [k,n] of valueNodes)n.textContent=row.text(k)
    note.textContent=row.text('note');note.hidden=!note.textContent
    if(speak)live.textContent=[date.textContent,...fields.map(([k,l])=>l+' '+row.text(k)),note.textContent].filter(Boolean).join('，')
  }
  function draw(){
    const k=slots/view.visible
    series.setAttribute('transform','translate('+(left-k*left-view.start*width/view.visible)+' 0) scale('+k+' 1)')
    latest.setAttribute('aria-disabled',String(!canReturn()))
    hint.textContent=view.maximum?'轻点或长按读点，横拖后留在历史位置':'轻点或长按读点；已显示本窗全部时段'
    axes();pick(selected);phase()
  }
  function resize(){
    const cssWidth=width*(svg.getScreenCTM()?.a||1)
    if(!(cssWidth>0))return
    view=chartWindow(slots,cssWidth,parkedStart??Infinity)
    draw()
  }
  function setStart(start){
    const next=Math.min(view.maximum,Math.max(0,start))
    if(Math.abs(next-view.start)<.0001)return
    // Even dragging back to the mathematical end remains explicit history
    // navigation until the user activates the keyboard-usable tail button.
    parkedStart=next
    view={...view,start:next};draw()
  }
  function pos(event){
    const m=svg.getScreenCTM()
    if(!m)return null
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(m.inverse())
    if(p.x<left||p.x>right||p.y<priceTop||p.y>volumeBottom)return null
    return Math.min(slots-1,Math.floor(view.start+(p.x-left)*view.visible/width))
  }
  function dismiss(){
    locked=false;hover=false;pick(null);latest.setAttribute('aria-disabled',String(!canReturn()));phase()
  }
  function returnToTail(){
    parkedStart=null
    view={...view,start:view.maximum}
    dismiss();draw()
  }
  const keyNames=new Set(['ArrowLeft','ArrowRight','Home','End','Escape'])
  svg.addEventListener('keydown',e=>{
    if(e.altKey||e.metaKey||e.ctrlKey||!keyNames.has(e.key))return
    e.preventDefault();svg.removeAttribute('data-input');hover=false
    if(e.key==='Escape'){dismiss();return}
    if(e.shiftKey&&['ArrowLeft','ArrowRight'].includes(e.key)){
      if(!locked)pick(null)
      setStart(view.start+(e.key==='ArrowLeft'?-Math.max(1,view.visible*.25):Math.max(1,view.visible*.25)))
      return
    }
    const from=Math.max(0,Math.ceil(view.start-.5)),to=Math.min(slots-1,Math.floor(view.start+view.visible-.5))
    const ordered=[...rows.keys()].sort((a,b)=>a-b)
    let i
    if(e.key==='Home')i=ordered.find(n=>n>=from&&n<=to)
    else if(e.key==='End')i=[...ordered].reverse().find(n=>n>=from&&n<=to)
    else if(selected===null)i=e.key==='ArrowLeft'?[...ordered].reverse().find(n=>n>=from&&n<=to):ordered.find(n=>n>=from&&n<=to)
    else i=e.key==='ArrowLeft'?[...ordered].reverse().find(n=>n<selected):ordered.find(n=>n>selected)
    if(i===undefined)return
    if(i+.5<view.start)setStart(i)
    else if(i+.5>view.start+view.visible)setStart(i+1-view.visible)
    locked=true;pick(i,true);draw()
  })
  function stop({restore=false}={}){
    if(!gesture)return
    const g=gesture;gesture=null
    if(g.timer!==null)clearTimeout(g.timer)
    svg.removeAttribute('data-gesture')
    if(restore&&g.axis!=='pan'){locked=g.lock;pick(g.lock?g.selected:null)}
    draw()
  }
  svg.addEventListener('pointerdown',e=>{
    if(!e.isTrusted||!e.isPrimary||e.button!==0||gesture||pos(e)===null)return
    // Focus is synchronous, before dispatching the asynchronous holding notice.
    svg.setAttribute('data-input','pointer');svg.focus({preventScroll:true})
    const g={id:e.pointerId,x:e.clientX,y:e.clientY,start:view.start,scale:svg.getScreenCTM()?.a,
      axis:null,timer:null,lock:locked,selected}
    gesture=g;hover=false;phase()
    if(e.pointerType!=='mouse')g.timer=setTimeout(()=>{
      if(gesture!==g||g.axis)return
      g.axis='read';const i=pos(e);locked=rows.has(i);pick(i,true);draw()
    },310)
  })
  svg.addEventListener('pointermove',e=>{
    if(!e.isTrusted||!e.isPrimary)return
    const g=gesture
    if(!g){
      if(e.pointerType==='mouse'&&e.buttons===0&&!locked){
        const i=pos(e);hover=i!==null
        pick(i);phase()
      }
      return
    }
    if(g.id!==e.pointerId)return
    const dx=e.clientX-g.x,dy=e.clientY-g.y
    if(!g.axis){
      g.axis=publicChartDirection(dx,dy)
      if(!g.axis)return
      if(g.timer!==null){clearTimeout(g.timer);g.timer=null}
      if(g.axis==='pan'){
        locked=false;pick(null);svg.setAttribute('data-gesture','pan')
        try{svg.setPointerCapture(e.pointerId)}catch{}
      }
    }
    if(g.axis==='pan'&&g.scale>0)setStart(g.start-dx/(g.scale*width/view.visible))
    else if(g.axis==='read'){const i=pos(e);locked=rows.has(i);pick(i,true);draw()}
  })
  window.addEventListener('pointerup',e=>{
    const g=gesture
    if(!g||g.id!==e.pointerId)return
    if(!g.axis){const i=pos(e);locked=rows.has(i);pick(i,true)}
    stop()
  })
  const cancel=e=>{if(gesture?.id===e.pointerId)stop({restore:true})}
  window.addEventListener('pointercancel',cancel)
  // A touch has implicit capture on its initial leaf. Promoting capture to
  // the SVG emits a bubbling lostpointercapture for that leaf, not for SVG.
  svg.addEventListener('lostpointercapture',e=>{if(e.target===svg)cancel(e)})
  window.addEventListener('pointerdown',e=>{
    if(e.isTrusted&&e.pointerType==='touch'&&!e.isPrimary&&gesture)stop({restore:true})
  },true)
  svg.addEventListener('pointerleave',()=>{
    if(gesture?.axis==='pan'||gesture?.axis==='read')return
    hover=false;if(!locked)pick(null);phase()
  })
  svg.addEventListener('blur',()=>{hover=false;stop({restore:true});if(!locked)pick(null);phase()})
  latest.addEventListener('click',returnToTail)
  window.addEventListener('pagehide',()=>stop({restore:true}))
  if(typeof ResizeObserver==='function')new ResizeObserver(resize).observe(svg)
  resize();phase()
}
export function publicChartClientSource(config){
  const {receiver,symbol,period,window:offset}=config
  if(!/^https?:\/\/[a-z0-9.:-]+$/i.test(receiver)||!/^[A-Z][A-Z0-9]{0,6}$/.test(symbol)||
    !['1m','15m','1h','4h','1d'].includes(period)||!Number.isInteger(offset)||offset<0||offset>2)throw new TypeError('Invalid public chart context')
  return [chartWindow,publicChartDirection,instrumentPublicChart].map(fn=>fn.toString()).join('\n')+
    '\ninstrumentPublicChart('+JSON.stringify({receiver,symbol,period,window:offset})+');'
}

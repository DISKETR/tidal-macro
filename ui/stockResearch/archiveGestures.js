// The archive contains a single raster for price and volume. Zoom the entire
// picture with its original aspect ratio, keeping the chosen pixel in view.
export function archiveGestures(frame,report){
  const picture=frame.querySelector('.sip-chart-size')
  const pointers=new Map(),clamp=(x,limit)=>Math.max(0,Math.min(limit,x))
  const events=new AbortController()
  const listen=(type,fn,passive=true)=>frame.addEventListener(type,fn,{passive,signal:events.signal})
  let base=picture.offsetWidth,width=frame.clientWidth,drag=null,scale=1,shown
  function sync(){
    const offset=Math.max(0,frame.scrollWidth-frame.clientWidth-frame.scrollLeft)
    const atEnd=offset<=1
    frame.dataset.archiveZoom=String(scale)
    frame.dataset.archiveOffset=String(atEnd?0:Math.round(offset))
    frame.classList.toggle('can-pan',frame.scrollWidth>frame.clientWidth)
    if(shown?.scale!==scale||shown.atEnd!==atEnd){
      shown={scale,atEnd}
      report(shown)
    }
  }
  function anchor(x){
    const rect=picture.getBoundingClientRect()
    return rect.width?clamp((x-rect.left)/rect.width,1):1
  }
  function draw(next,point,x){
    scale=Math.round(Math.max(1,Math.min(3,next))*1000)/1000
    picture.style.maxWidth=scale===1?'':'none'
    picture.style.width=scale===1?'':Math.round(base*scale)+'px'
    frame.scrollLeft=point*picture.offsetWidth-x
    sync()
  }
  function zoom(factor,x){
    const rect=frame.getBoundingClientRect()
    const focus=x??(rect.left+(shown.atEnd?frame.clientWidth:frame.clientWidth/2))
    draw(scale*factor,anchor(focus),focus-rect.left)
  }
  function latest(){
    frame.scrollLeft=frame.scrollWidth
    sync()
  }
  // On a period change the new WebP can still have zero height at layout
  // time. Recheck the right edge once its intrinsic size is available.
  frame.addEventListener('load',()=>{if(shown.atEnd)latest()},{capture:true,signal:events.signal})
  function start(){
    const [a,b]=pointers.values()
    if(!a)drag=null
    else if(!b)drag={left:frame.scrollLeft,x:a.x}
    else drag={scale,span:Math.max(1,Math.hypot(b.x-a.x,b.y-a.y)),point:anchor((a.x+b.x)/2)}
    frame.classList.toggle('is-panning',!!drag)
  }
  listen('pointerdown',e=>{
    if(e.button!==0||pointers.size>=2||e.clientY-frame.getBoundingClientRect().top>=frame.clientHeight)return
    frame.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    start()
  })
  listen('pointermove',e=>{
    if(!pointers.has(e.pointerId))return
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    const [a,b]=pointers.values()
    if(b){
      const span=Math.hypot(b.x-a.x,b.y-a.y)
      draw(drag.scale*span/drag.span,drag.point,(a.x+b.x)/2-frame.getBoundingClientRect().left)
    }else{
      frame.scrollLeft=drag.left+drag.x-a.x
      sync()
    }
  })
  for(const type of ['pointerup','pointercancel','lostpointercapture']){
    listen(type,e=>{if(pointers.delete(e.pointerId))start()})
  }
  listen('wheel',e=>{
    if(e.ctrlKey||e.metaKey||e.shiftKey||!e.deltaY||Math.abs(e.deltaX)>=Math.abs(e.deltaY))return
    if(scale===1&&e.deltaY>0||scale===3&&e.deltaY<0)return
    e.preventDefault()
    const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?frame.clientHeight:1)
    zoom(Math.exp(Math.max(-.4,Math.min(.4,-delta*.0025))),e.clientX)
  },false)
  listen('keydown',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey)return
    if(e.key==='End')latest()
    else if(e.key==='Home'){frame.scrollLeft=0;sync()}
    else if(['+','=','-'].includes(e.key))zoom(e.key==='-'?.8:1.25)
    else return
    e.preventDefault()
  },false)
  listen('scroll',sync)
  const resize=new ResizeObserver(()=>{
    if(width===frame.clientWidth)return
    const center=(frame.scrollLeft+width/2)/(base*scale)
    const pinned=shown.atEnd
    width=frame.clientWidth
    picture.style.width=picture.style.maxWidth=''
    base=picture.offsetWidth
    draw(scale,pinned?1:center,pinned?width:width/2)
  })
  resize.observe(frame)
  latest()
  return {zoom,latest,dispose(){
    events.abort()
    resize.disconnect()
    picture.style.width=picture.style.maxWidth=''
    frame.classList.remove('is-panning','can-pan')
  }}
}

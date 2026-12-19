import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {hookFixture} from './reactHookFixture.mjs'
import {historyPanWindow,chartWindowFrame,visibleWindow} from '../ui/watchChartWindow.js'

const {outputFiles:[js]}=await build({bundle:true,write:false,format:'esm',target:'es2022',
  entryPoints:[fileURLToPath(new URL('../ui/watchMarketChart.jsx',import.meta.url))]})
const {createMarketChart,clearPrivateChartMemory}=await import('data:text/javascript;base64,'+Buffer.from(js.text).toString('base64'))
const width=323.7
const bars=Array.from({length:120},(_,i)=>({
  time:new Date(Date.UTC(2026,11,18,14,30)+i*3600000).toISOString(),
  open:100,high:103,low:99,close:101,volume:100+i
}))
const target={getBoundingClientRect:()=>({width,left:0}),setPointerCapture(){}}
const pointer=(dx,pointerType='touch')=>({pointerId:1,pointerType,isPrimary:true,buttons:1,button:0,
  clientX:100+dx,clientY:80,currentTarget:target})
const close=(a,b)=>assert.ok(Math.abs(a-b)<.001,a+' vs '+b)

function mount(ctx,capacity){
  const hooks=hookFixture(),instance=hooks.instance(),requests=[],pending=new Map()
  const listeners=new Map(),external=new Map()
  const events=map=>({
    addEventListener(type,fn){map.set(type,fn)},
    removeEventListener(type,fn){assert.equal(map.get(type),fn);map.delete(type)}
  })
  const el={...target,...events(listeners),contains:t=>t===el,ownerDocument:events(external)}
  const touch=(type,touches,changedTouches=[])=>listeners.get('touch'+type)(
    {touches,changedTouches,cancelable:true,preventDefault(){}})
  // Touch identifiers deliberately do not match primary/secondary pointer IDs.
  function pinch(keep=0){
    const point=(identifier,clientX)=>({target:el,identifier,clientX,clientY:80})
    const ends=[point(17,width/2-80),point(91,width/2+80)]
    touch('start',[point(17,width/2-40),point(91,width/2+40)])
    touch('move',ends)
    touch('end',[ends[keep]],[ends[1-keep]])
    return dx=>point(ends[keep].identifier,ends[keep].clientX+dx)
  }
  let id=0
  const Chart=createMarketChart({...hooks,useRef:current=>hooks.useState(()=>({current}))[0],useMemo:f=>f(),
    createElement:(type,props,...children)=>({type,props:props??{},children})})
  const animate=globalThis.requestAnimationFrame,cancel=globalThis.cancelAnimationFrame
  globalThis.requestAnimationFrame=f=>{pending.set(++id,f);return id}
  globalThis.cancelAnimationFrame=k=>pending.delete(k)
  ctx.after(()=>{
    instance.dispose()
    clearPrivateChartMemory()
    if(animate)globalThis.requestAnimationFrame=animate
    else delete globalThis.requestAnimationFrame
    if(cancel)globalThis.cancelAnimationFrame=cancel
    else delete globalThis.cancelAnimationFrame
  })
  function render(extra={}){
    const tree=instance.render(()=>Chart({terminal:true,symbol:'AAPL',interval:'1Hour',range:'1W',
      bars:bars.slice(-70),lastBars:capacity,view:'candles',bucketSpan:'1小时',exactBreaks:new Set(),
      onReachStart:pan=>requests.push(pan),onPicked(){},...extra}))
    const nodes=[]
    function visit(el,shift=0){
      if(Array.isArray(el))return el.forEach(v=>visit(v,shift))
      if(!el?.props)return
      const delta=el.props.transform?.match(/^translate\(([-.0-9e+]+) 0\)$/)
      if(delta)shift+=Number(delta[1])
      nodes.push({...el,shift})
      visit(el.children,shift)
    }
    visit(tree)
    const svg=nodes.find(n=>n.type==='svg').props
    svg.ref.current=el
    instance.commit()
    const price=nodes.filter(n=>'data-market-candle' in n.props)
    const volume=nodes.filter(n=>'data-market-volume' in n.props)
    function position(time){
      const candle=price.find(n=>n.props['data-bucket-time']===time)
      const v=volume.find(n=>n.props['data-bucket-time']===time)
      const x=candle.shift+candle.children[0].props.x1
      close(x,v.shift+v.props.x+v.props.width/2)
      return x*width/640
    }
    return {svg,position,count:price.length,
      picked:nodes.some(n=>n.props['data-picked']==='true'),
      oldest:()=>nodes.find(n=>'data-watch-oldest' in n.props).props.onClick()}
  }
  const flush=()=>{for(const [k,f] of pending){pending.delete(k);f()}}
  return {render,pending,requests,flush,pinch,touch,outside:()=>external.get('touchstart')({target:{}})}
}

for(const capacity of [5,40])test(capacity+' candles track both directions without snapping or losing pointerup',ctx=>{
  const {render,pending,requests,flush}=mount(ctx,capacity)
  const first=render(),time=bars.at(-Math.ceil(capacity/2)).time,x=first.position(time)
  first.svg.onPointerDown(pointer(0))
  for(const dx of [8,10,12,14,16,18,20,18,16,14,12,10,8,6,4,2]){
    first.svg.onPointerMove(pointer(dx-1))
    first.svg.onPointerMove(pointer(dx))
    assert.equal(pending.size,1)
    flush()
    const frame=render()
    assert.equal(frame.count,capacity)
    close(frame.position(time)-x,dx)
  }
  first.svg.onPointerMove(pointer(7))
  first.svg.onPointerUp(pointer(13))
  assert.equal(pending.size,0)
  close(render().position(time)-x,13)
  assert.deepEqual(requests,[])
})

for(const capacity of [5,40])test(capacity+' candles replay only the 12px past the prior edge after a prepend',ctx=>{
  const {render,requests,pending}=mount(ctx,capacity)
  render().oldest()
  const initial=render(),time=bars.at(-68).time,x=initial.position(time)
  initial.svg.onPointerDown(pointer(0,'mouse'))
  initial.svg.onPointerMove(pointer(8,'mouse'))
  initial.svg.onPointerUp(pointer(12,'mouse'))
  assert.equal(pending.size,0)
  assert.equal(requests.length,1)
  close(render().position(time),x)
  const loaded={bars,viewportScope:1,startPan:requests[0]}
  render(loaded)
  const frame=render(loaded)
  assert.equal(frame.count,capacity)
  close(frame.position(time)-x,12)
  close(render(loaded).position(time)-x,12)
})

test('cancellation, pinch and period changes discard queued drag frames',ctx=>{
  const {render,requests,pending}=mount(ctx,5)
  for(const action of ['cancel','pinch','period']){
    const {svg}=render()
    svg.onPointerDown(pointer(0))
    svg.onPointerMove(pointer(12))
    assert.equal(pending.size,1)
    if(action==='cancel')svg.onPointerCancel(pointer(12))
    if(action==='pinch')svg.onPointerDown({...pointer(60),pointerId:2,isPrimary:false})
    if(action==='period')render({interval:'4Hour'})
    assert.equal(pending.size,0)
    svg.onPointerUp(pointer(120))
  }
  assert.deepEqual(requests,[])
})

test('two-candle overrun still shows real bars across an exceptional gap',()=>{
  const t=[1,2,3,4],c=[0,2.25,4.5,6.75]
  const anchor=historyPanWindow(t,c,2,t[2],.01,true)
  assert.deepEqual(visibleWindow(c,chartWindowFrame(t,c,2,anchor)),[1,3])
})

test('release commits 72px despite a queued 58px pointermove',ctx=>{
  const {render,flush,pending}=mount(ctx,40)
  const first=render(),time=bars.at(-20).time,x=first.position(time)
  first.svg.onPointerDown(pointer(0,'mouse'))
  first.svg.onPointerMove(pointer(58,'mouse'))
  first.svg.onPointerUp(pointer(72,'mouse'))
  assert.equal(pending.size,0)
  flush()
  close(render().position(time)-x,72)
})

for(const keep of [0,1])test('pinch to single touch retains finger '+keep+' and its exact final coordinate',ctx=>{
  const {render,flush,pending,requests,touch,pinch}=mount(ctx,40)
  const extra=keep?{interval:'4Hour',bucketSpan:'4小时'}:{}
  render(extra)
  const finger=pinch(keep),zoom=render(extra),time=bars.at(-20).time,x=zoom.position(time)
  assert.equal(zoom.count,20)
  for(const dx of [12,24,36]){
    touch('move',[finger(dx)])
    flush()
    close(render(extra).position(time)-x,dx)
  }
  touch('move',[finger(40)])
  touch('end',[],[finger(48)])
  assert.equal(pending.size,0)
  close(render(extra).position(time)-x,48)
  assert.equal(render(extra).picked,false)
  assert.deepEqual(requests,[])
})

test('a rapid remaining finger can deliver all movement in changedTouches',ctx=>{
  const {render,pinch,touch}=mount(ctx,40)
  render()
  const finger=pinch(),time=bars.at(-20).time,x=render().position(time)
  touch('end',[],[finger(36)])
  close(render().position(time)-x,36)
  assert.equal(render().picked,false)
})

for(const count of [4,5])test('withdrawal to '+count+' bars releases the pinch and leaves ordinary taps usable',ctx=>{
  const {render,pinch,touch,pending,flush}=mount(ctx,10)
  const full={interval:'4Hour',bucketSpan:'4小时',bars:bars.slice(-10)}
  const sparse={...full,bars:bars.slice(-count)}
  render(full)
  const finger=pinch()
  render(full)
  touch('move',[finger(14)])
  assert.equal(pending.size,1)
  const reduced=render(sparse)
  assert.equal(pending.size,0)
  reduced.svg.onPointerUp({...pointer(14),pointerId:17})
  reduced.svg.onPointerDown(pointer(0))
  reduced.svg.onPointerUp(pointer(0))
  assert.equal(render(sparse).picked,true)
  // Restoring enough data for pinch must not interrupt a regular tap.
  render(sparse).svg.onKeyDown({key:'Escape',preventDefault(){}})
  render(sparse).svg.onPointerDown(pointer(5))
  render(full).svg.onPointerUp(pointer(5))
  assert.equal(render(full).picked,true)
  const next=pinch()
  touch('move',[next(14)])
  assert.equal(pending.size,1)
  flush()
  touch('end',[],[next(14)])
})

for(const action of ['near','outside','cancel','third','period'])
test('a '+action+' interruption of a pinch continuation frees the next gesture',ctx=>{
  const {render,flush,pending,touch,pinch,outside,requests}=mount(ctx,40)
  render()
  const finger=pinch()
  render()
  touch('move',[finger(12)])
  assert.equal(pending.size,1)
  if(action==='near')touch('start',[finger(12),{...finger(13),identifier:66}])
  if(action==='outside')outside()
  if(action==='cancel')touch('cancel',[],[finger(12)])
  if(action==='third')touch('start',[finger(12),{...finger(88),identifier:66},{...finger(99),identifier:67}])
  if(action==='period')render({interval:'4Hour'})
  assert.equal(pending.size,0)
  touch('end',[],[finger(200)])
  const next=render(),time=bars.at(-20).time,x=next.position(time)
  next.svg.onPointerDown(pointer(0))
  next.svg.onPointerMove(pointer(12))
  flush()
  next.svg.onPointerUp(pointer(12))
  close(render().position(time)-x,12)
  assert.equal(render().picked,false)
  assert.deepEqual(requests,[])
})

for(const capacity of [40,70])test('bounded '+capacity+'-bar edge preview follows, reverses and holds through a single prepend',async ctx=>{
  const {render,flush,requests}=mount(ctx,capacity)
  let done
  const result=new Promise(resolve=>{done=resolve})
  const options={onReachStart:pan=>{requests.push(pan);return result}}
  if(capacity===40)render(options).oldest()
  const first=render(options),time=bars.at(-55).time,x=first.position(time)
  first.svg.onPointerDown(pointer(0))
  for(const dx of [12,24,36,200,24,0,12]){
    first.svg.onPointerMove(pointer(dx))
    flush()
    const diff=render(options).position(time)-x
    if(dx>40)assert.ok(diff>40&&diff<width*.35)
    else close(diff,dx)
    assert.equal(requests.length,0)
  }
  first.svg.onPointerUp(pointer(36))
  assert.equal(requests.length,1)
  close(render(options).position(time)-x,36)
  const loaded={bars,viewportScope:1,startPan:requests[0]}
  render(loaded)
  done()
  await result
  close(render(loaded).position(time)-x,36)
  assert.equal(requests.length,1)
})

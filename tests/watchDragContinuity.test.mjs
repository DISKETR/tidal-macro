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
  function pinch(keep=0,shrink=false){
    const point=(identifier,clientX)=>({target:el,identifier,clientX,clientY:80})
    const pair=d=>[point(17,width/2-d),point(91,width/2+d)]
    const ends=pair(shrink?40:80)
    touch('start',pair(shrink?80:40))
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
    const chart=nodes.find(n=>'data-watch-window' in n.props)?.props
    return {svg,position,count:price.length,first:chart?.['data-watch-first'],last:chart?.['data-watch-last'],
      point:nodes.find(n=>n.props['data-picked']==='true')?.props['data-point-time'],
      picked:nodes.some(n=>n.props['data-picked']==='true'),
      oldest:()=>nodes.find(n=>'data-watch-oldest' in n.props).props.onClick()}
  }
  const flush=()=>{for(const [k,f] of pending){pending.delete(k);f()}}
  const wheel=(clientX,deltaY)=>listeners.get('wheel')({clientX,deltaX:0,deltaY,deltaMode:0,preventDefault(){}})
  return {render,pending,requests,flush,pinch,touch,wheel,outside:()=>external.get('touchstart')({target:{}})}
}

for(const [interval,range,bucketSpan] of [
  ['5Min','1D','5分钟'],['15Min','1W','15分钟'],['1Day','1Y','1日'],['1Week','5Y','1周'],['1Month','ALL','1月']
])for(const shrink of [false,true])for(const keep of [0,1])
test(interval+' pinch '+(shrink?'in':'out')+' continues on finger '+keep,ctx=>{
  const {render,flush,pinch,touch,requests}=mount(ctx,16)
  const samples=bars.slice(-70).map((bar,i)=>({...bar,time:new Date(
    interval==='1Month'?Date.UTC(2021,i,1,5):
    Date.UTC(2026,0,2,14,30)+i*({'5Min':5,'15Min':15,'1Day':1440,'1Week':10080}[interval])*60000
  ).toISOString()}))
  const options={interval,range,bucketSpan,bars:samples}
  render(options)
  const finger=pinch(keep,shrink),zoom=render(options),time=samples.at(-8).time,x=zoom.position(time)
  assert.equal(zoom.count,shrink?32:8)
  for(const dx of [12,24,36]){
    touch('move',[finger(dx)])
    flush()
    close(render(options).position(time)-x,dx)
  }
  touch('end',[],[finger(36)])
  close(render(options).position(time)-x,36)
  assert.equal(render(options).picked,false)
  assert.deepEqual(requests,[])
})

for(const index of [8,34,35,61])test('wheel preserves candle and volume centres at slot '+index,ctx=>{
  const {render,wheel,requests}=mount(ctx,70)
  const options={interval:'15Min',bucketSpan:'15分钟'}
  const time=bars.at(index-70).time,x=render(options).position(time)
  for(const delta of [-250,250])for(let i=0;i<7;i++){
    wheel(Math.floor(x),delta)
    close(render(options).position(time),x)
  }
  assert.equal(render(options).count,70)
  assert.deepEqual(requests,[])
})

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
  for(const dx of [12,24,36,200,300,24,0,12]){
    first.svg.onPointerMove(pointer(dx))
    flush()
    const diff=render(options).position(time)-x
    const effectiveWidth=width*(capacity-1)/capacity
    if(dx===300)assert.ok(diff>effectiveWidth*.72&&diff<effectiveWidth*.86)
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

test('archive edges still damp long pulls and do not queue rolling weeks',ctx=>{
  const {render,flush,requests}=mount(ctx,70)
  const options={archived:true}
  const first=render(options),time=bars.at(-55).time,x=first.position(time)
  first.svg.onPointerDown(pointer(0))
  first.svg.onPointerMove(pointer(200))
  flush()
  const diff=render(options).position(time)-x
  assert.ok(diff>40&&diff<width*.35)
  first.svg.onPointerUp(pointer(200))
  assert.equal(requests[0].requiredBars,undefined)
})

test('a second finger releases the contact gate and cancels any earlier pending pan',async ctx=>{
  const {render,pinch}=mount(ctx,70)
  const intents=[]
  const options={onViewportIntent:held=>intents.push(held)}
  render(options).svg.onPointerDown(pointer(0))
  assert.ok(intents[0] instanceof Promise)
  pinch()
  await intents[0]
  assert.equal(intents.at(-1),undefined)
})

// FE-020. Select a real minute inside an exchange-anchored bucket, then
// change intervals using the same one-render transfer as the public desk.
const intraday=(interval,minutes)=>[16,17,18,19,20,23,24,25].flatMap(day=>{
  const open=Date.UTC(2026,10,day,14,30)
  const at=m=>new Date(open+m*60000).toISOString()
  return Array.from({length:Math.ceil(390/minutes)},(_,i)=>({
    time:at(minutes*i),endTime:at(Math.min(390,minutes*(i+1))),tradingDate:at(0).slice(0,10),
    timeframe:interval,intervalEnded:true,shortSessionTail:minutes*(i+1)>390,
    open:110,high:120,low:109,close:111,volume:2000
  }))
})
const periods={'5Min':intraday('5Min',5),'15Min':intraday('15Min',15),
  '1Hour':intraday('1Hour',60),'4Hour':intraday('4Hour',240)}
function reviewed(ctx,index=11){
  const {render}=mount(ctx,40),reviewRef={current:null}
  let scope=0,props={interval:'15Min',bars:periods['15Min'],reviewRef,memoryScope:scope}
  const show=(extra={})=>render({...props,...extra})
  function key(key,shiftKey=false){show().svg.onKeyDown({key,shiftKey,preventDefault(){}})}
  function transfer(interval,bars=periods[interval]){
    const review=reviewRef.current
    assert.ok(review)
    props={reviewRef,interval,bars,memoryScope:++scope}
    render({...props,startPan:{review,capacity:review.capacity}})
    return show()
  }
  key('Home')
  show()
  assert.equal(reviewRef.current,null,'latest-following viewport does not transfer')
  show().oldest()
  key('Home')
  for(let i=0;i<index;i++)key('ArrowRight')
  const first=show(),time=periods['15Min'][index].time
  assert.equal(first.point,time)
  assert.equal(reviewRef.current.time,Date.parse(time))
  return {show,key,transfer,reviewRef,time,x:first.position(time)}
}
test('a visible historical pin keeps the original minute and x through clamped and full coarser views',ctx=>{
  const {transfer,reviewRef,time,x,key,show}=reviewed(ctx)
  assert.equal(transfer('1Hour').point,periods['1Hour'][2].time)
  const full=transfer('4Hour')
  assert.equal(full.point,periods['4Hour'][0].time)
  assert.equal(full.count,16)
  assert.equal(reviewRef.current.time,Date.parse(time))
  for(const mode of ['5Min','15Min']){
    const next=transfer(mode)
    assert.equal(next.point,time)
    assert.equal(next.count,40)
    close(next.position(time),x)
  }
  key('Escape')
  assert.equal(show().picked,false)
  assert.equal(reviewRef.current,null)
})
test('an exact bucket boundary belongs to the next bar, including the short closing hour',ctx=>{
  const {transfer,time}=reviewed(ctx,24)
  assert.equal(transfer('1Hour').point,time)
  assert.equal(transfer('4Hour').point,periods['4Hour'][1].time)
  assert.equal(transfer('5Min').point,time)
})
test('panning a fixed pin offscreen removes the transfer until its real candle returns',ctx=>{
  const {key,show,reviewRef,time}=reviewed(ctx,1)
  key('ArrowRight',true)
  assert.equal(show().picked,false)
  assert.equal(reviewRef.current,null)
  key('ArrowLeft',true)
  assert.equal(show().point,time)
  assert.equal(reviewRef.current.time,Date.parse(time))
})
test('a withdrawn source pin cannot be transferred even if that time later returns',ctx=>{
  const {show,reviewRef,time}=reviewed(ctx)
  show({bars:periods['15Min'].filter(b=>b.time!==time)})
  assert.equal(reviewRef.current,null)
  assert.equal(show().picked,false)
  assert.equal(reviewRef.current,null)
})
test('an explicit new pin replaces the original fine-grained review instant',ctx=>{
  const {key,transfer,show}=reviewed(ctx)
  transfer('1Hour')
  key('ArrowRight')
  assert.equal(show().point,periods['1Hour'][3].time)
  assert.equal(transfer('5Min').point,periods['1Hour'][3].time)
})
for(const flag of ['removed','slotsMissing','inProgress','coverageLag','provisional','wrongDay']){
  test('interval transfer rejects '+flag+' without snapping to neighbors',ctx=>{
    const {transfer,reviewRef}=reviewed(ctx)
    const source=periods['1Hour']
    const bars=flag==='removed'?source.filter((_,i)=>i!==2):source.map((b,i)=>i!==2?b:
      {...b,...(flag==='wrongDay'?{tradingDate:'2026-11-17'}:{[flag]:true})})
    assert.equal(transfer('1Hour',bars).picked,false)
    assert.equal(reviewRef.current,null)
  })
}


for(const interval of ['intraday','5Min'])test('a panned '+interval+' line and candlesticks retain the same half-slot edges',ctx=>{
  const {render}=mount(ctx,64)
  const props={range:'1D',interval,bars:intraday(interval,interval==='intraday'?1:5).slice(0,78)}
  for(const key of ['=','ArrowLeft']){
    render(props).svg.onKeyDown({key,shiftKey:key==='ArrowLeft',preventDefault(){}})
  }
  const candles=render(props),line=render({...props,view:'line'})
  assert.equal(candles.count,51)
  assert.ok(candles.first&&candles.last)
  assert.deepEqual([line.first,line.last],[candles.first,candles.last])
})

// FE-022. A quarter is a bounded projection. Only an intentional gesture
// past its right edge may replace it with the next, newer projection.
for(const interval of ['5Min','15Min','1Hour','4Hour'])for(const input of ['touch','mouse']){
  test(interval+' '+input+' distinguishes arriving at a quarter end from crossing it',ctx=>{
    const {render,requests}=mount(ctx,40),next=[]
    const show=()=>render({archived:true,interval,onReachEnd:e=>next.push(e)})
    function swipe(dx,release=dx){
      const {svg}=show()
      svg.onPointerDown(pointer(0,input))
      svg.onPointerMove(pointer(dx,input))
      svg.onPointerUp(pointer(release,input))
    }
    swipe(64)
    swipe(-64)
    assert.equal(show().last,bars.at(-1).time)
    assert.equal(next.length,0,'arriving at the last candle does not switch quarters')
    swipe(64)
    swipe(-98,-69)
    assert.equal(next.length,0,'a reversed swipe has only five pixels beyond the boundary')
    swipe(64)
    swipe(-64,-82)
    assert.deepEqual(next,[{capacity:40}],'count the final release beyond the edge')
    assert.equal(requests.length,0)
  })
}

for(const capacity of [40,70])test('quarter gestures and Shift+Right work with '+capacity+' visible bars',ctx=>{
  const {render,requests}=mount(ctx,capacity),next=[]
  const props={archived:true,onReachEnd:e=>next.push(e),onReachStart:undefined}
  const {svg}=render(props)
  svg.onPointerDown(pointer(0))
  svg.onPointerMove(pointer(-18))
  svg.onPointerCancel(pointer(-18))
  svg.onPointerUp(pointer(-18))
  svg.onPointerDown(pointer(0))
  svg.onPointerMove({...pointer(-24),clientY:145})
  svg.onPointerUp({...pointer(-24),clientY:145})
  assert.deepEqual(next,[],'cancelled and vertical input stay in the current quarter')
  svg.onPointerDown(pointer(0))
  svg.onPointerMove(pointer(-28))
  svg.onPointerUp(pointer(-28))
  const key=(key,repeat=false)=>svg.onKeyDown({key,shiftKey:true,repeat,preventDefault(){}})
  key('ArrowRight')
  key('ArrowRight',true)
  key('ArrowLeft')
  assert.deepEqual(next,[{capacity},{capacity}])
  assert.equal(requests.length,0)
})

test('a pinch to full followed by a leftward continuation crosses only once',ctx=>{
  const {render,pinch,touch,flush,requests}=mount(ctx,40),next=[]
  const props={archived:true,onReachEnd:e=>next.push(e),onWindowZoom:all=>{
    props.allExplicit=all
    props.lastBars=all?null:40
  }}
  render(props)
  const finger=pinch(0,true)
  assert.equal(render(props).count,70)
  touch('move',[finger(-24)])
  flush()
  assert.deepEqual(next,[])
  touch('end',[],[finger(-31)])
  assert.deepEqual(next,[{capacity:70}])
  assert.equal(requests.length,0)
})

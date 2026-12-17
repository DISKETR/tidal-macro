import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {runInNewContext} from 'node:vm'
import test from 'node:test'
import {buildSync} from 'esbuild'

const src=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')
const {outputFiles:[{text}]}=buildSync({
  entryPoints:[fileURLToPath(new URL('../ui/home.jsx',import.meta.url))],write:false,bundle:true,
  format:'iife',globalName:'HomeSource',target:'es2022',
})
const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node?.type?[node,...nodes(node.children)]:[]
const label=node=>Array.isArray(node)?node.map(label).join(''):node?.children?label(node.children):typeof node==='string'?node:''

// Drive the actual Brief props and focus operations with separate mounted local
// models. The full viewport checks independently use real Chromium controls;
// this fixture only verifies runtime bounds/DOM ownership, not virtual focus.
function fixture({reveal=false,zoom}={}){
  const trace=[],slots=[],frames=[]
  const body={},header={contains:()=>false,getBoundingClientRect:()=>({bottom:56})}
  let at=0,hasChart=true,hasTitle=true,visible=true,y=0,lookups=0,focusEvent
  const document={body,activeElement:body,elementFromPoint:(_,top)=>top<56?header:document.activeElement}
  const viewport=zoom && {
    scale:zoom.scale??4,offsetLeft:zoom.left??292.5,offsetTop:zoom.top??0,
    width:zoom.width??97.5,height:zoom.height??211,...zoom.measurements,
  }
  const pan=(left,top)=>{
    if(Number.isFinite(viewport.offsetLeft))viewport.offsetLeft=left
    if(Number.isFinite(viewport.offsetTop))viewport.offsetTop=top
  }
  // A window scroll changes only layout y here, as seen in the bound R2
  // Chromium receipt. Native element alignment calls are observed, not
  // simulated as screenshots or assumed to produce a particular UA pan.
  const window={innerHeight:844,visualViewport:viewport,
    scrollTo:args=>{y=args.top;trace.push(['window-scroll',args.top,args.behavior])}}
  const location={hash:'#home',href:'https://example.invalid/tidal-macro/#home'}
  const unexpected=()=>assert.fail('local jump must not write history')
  const history={state:{tidalEntry:'original'},length:5,pushState:unexpected,replaceState:unexpected,back:unexpected}
  const {createHome}=runInNewContext(text+'\nHomeSource',{window,document,history,location,URLSearchParams,
    performance:{getEntriesByType:()=>[{type:'reload'}]},requestAnimationFrame:fn=>frames.push(fn),
  })
  const React={Fragment:Symbol('Fragment'),createElement:(type,props,...children)=>({type,props:props||{},children}),
    useRef(current){const i=at++;return slots[i]??={current}},
    useState(initial){
      const i=at++,cell=slots[i]??={value:typeof initial==='function'?initial():initial}
      return [cell.value,v=>{cell.value=typeof v==='function'?v(cell.value):v}]
    },
    // Exact non-reactive component render for the local handlers; this does
    // not commit navigation/focus restoration effects used in the browser.
    useLayoutEffect(){at++},
  }
  const Component=()=>null, Comparison=()=>null
  const Home=createHome({React,events:[],LiveSpot:Component,Comparison,Calendar:Component,
    News:Component,FedWatch:Component,Scenario:Component,Stats:Component})
  const focus=(element,kind,args)=>{
    trace.push([kind,args.preventScroll]);document.activeElement=element
    if(reveal)focusEvent?.({target:element})
  }
  const title={closest:selector=>selector==='main'?{querySelector:()=>header}:null,
    getBoundingClientRect:()=>({top:780.875-y,bottom:803.375-y,left:22,right:123.765625}),
    scrollIntoView:({block,inline,behavior})=>trace.push(['title-native-scroll',block,inline,behavior,y]),
  }
  const plot={tabIndex:-1,focus(args){focus(this,'chart-focus',args)},
    querySelector(selector){assert.equal(selector,'.head h2');lookups++;return hasTitle?title:null},
    scrollIntoView(args){
      if(zoom){y=zoom.chartLayoutY??56;pan(zoom.chartLeft??284,zoom.chartTop??633)}
      else y=690
      trace.push(['chart-scroll',args.block,args.behavior])
    },
  }
  const root={tabIndex:-1,focus(args){focus(this,'brief-focus',args)},querySelector:s=>{
    assert.equal(s,'.compare');return hasChart?plot:null
  }}
  const jump={tabIndex:0,getClientRects:()=>visible?[{height:44}]:[],focus(args){focus(this,'trigger-focus',args)},
    matches:selector=>selector===':focus-visible',contains:element=>element===jump,
    closest:selector=>selector==='main'?{querySelector:()=>header}:null,
    getBoundingClientRect:()=>({top:64-y,bottom:108-y,left:zoom?.short?210.96875:280.96875,
      right:zoom?.short?311:381,width:100.03125,height:44}),
    scrollIntoView(args){
      if(zoom) trace.push(['trigger-native-scroll',args.block,args.inline,args.behavior,y])
      else trace.push(['ordinary-reveal',args.block,y])
      y=0
    },
  }
  function render({loading=false,query=''}={}){
    at=0
    const view=Home({loading,m:{},now:Date.UTC(2026,11,16),go:unexpected,query,calendar:[],
      selection:{assets:['btc','nasdaq','gold','usd'],days:90,hidden:[]}})
    const body=nodes(view).find(n=>n.type?.name==='Brief')
    assert(body)
    const brief=body.type(body.props)
    brief.props.ref.current=root
    focusEvent=brief.props.onFocus
    const rendered=nodes(brief)
    const control=rendered.find(n=>n.props.className==='homeChartJump')
    if(control)control.props.ref.current=jump
    return {control,compare:rendered.find(n=>n.type===Comparison)?.props,
      stamp:rendered.find(n=>n.props.className==='deskStamp'),nodes:rendered}
  }
  return {render,trace,location,history,pan,providePlot:has=>{hasChart=has},showTrigger:show=>{visible=show},
    showTitle:show=>{hasTitle=show},titleLookups:()=>lookups,nativeTab:()=>jump.focus({preventScroll:false}),readY:()=>y,wheel:delta=>{y+=delta},
    focused:()=>document.activeElement===jump,focusedChart:()=>document.activeElement===plot,
    frame:()=>{for(const f of frames.splice(0))f()},queued:()=>frames.length,
  }
}

test('a mounted narrow entrance jumps only to the existing chart and returns to the actual trigger',()=>{
  const f=fixture()
  assert.equal(f.render({loading:true}).control,undefined,'a pending page cannot offer a misleading plot destination')
  assert.equal(f.render({loading:true}).compare,undefined)
  const a=f.render()
  assert(a.control,'native manual jump present when original chart/explanation is mounted')
  assert.equal(a.control.type,'button')
  assert.equal(a.control.props.type,'button')
  assert.equal(a.control.props.tabIndex,undefined)
  assert.match(label(a.control),/跳到联动图/)
  assert.match(label(a.stamp),/快照采集/)
  assert.equal(a.compare.briefReturnLabel,undefined)
  const order=a.nodes.map(n=>n.props.className)
  assert(order.indexOf('deskStamp')<order.indexOf('homeChartJump')&&order.indexOf('homeChartJump')<order.indexOf('marketStrip'))
  f.providePlot(false)
  a.control.props.onClick();assert.deepEqual(f.trace,[],'no loose focus or scroll when its existing destination has actually unmounted')
  assert.equal(f.render().compare.briefReturnLabel,undefined)

  f.providePlot(true)
  f.render().control.props.onClick()
  assert.deepEqual(f.trace,[['chart-focus',true],['chart-scroll','start','instant']])
  const viewing=f.render()
  assert.equal(viewing.compare.briefReturnLabel,'返回顶部 ↑')
  assert.equal(viewing.compare.selection.days,90)
  viewing.compare.backToBrief()
  assert.deepEqual(f.trace.slice(-2),[['trigger-focus',true],['window-scroll',0,'instant']])
  assert.equal(f.render().compare.briefReturnLabel,undefined)
  assert.equal(f.location.hash,'#home')
  assert.equal(f.history.state.tidalEntry,'original')
  assert.equal(f.history.length,5)
})

test('the original shared-return target stays the brief, and a resize cannot point back to a hidden button',()=>{
  const f=fixture()
  const shared=f.render({query:'days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'})
  assert.equal(shared.compare.briefReturnLabel,undefined,'query-driven existing label needs no new optional name')
  shared.compare.backToBrief()
  assert.deepEqual(f.trace.slice(-2),[['brief-focus',true],['window-scroll',0,'instant']])
  assert(shared.control,'the previous build has no manual shortcut')
  shared.control.props.onClick()
  const manual=f.render()
  assert.equal(manual.compare.briefReturnLabel,'返回顶部 ↑')
  f.showTrigger(false)
  manual.compare.backToBrief()
  assert.deepEqual(f.trace.slice(-2),[['brief-focus',true],['window-scroll',0,'instant']])
  assert.equal(fixture().render().compare.briefReturnLabel,undefined,'a fresh mount must not inherit the old visit’s local action')
})

test('the desktop excludes the entire jump/time row; the native narrow target keeps the existing 44px minimum',()=>{
  const css=src('ui/desk.css'), site=src('public/index.html')
  assert.match(css,/\.deskStampRow\s*\{\s*display:none\s*\}/)
  const narrow=css.slice(css.lastIndexOf('@media(max-width:670px)')).split('@media(max-width:400px)')[0]
  assert.match(narrow,/\.deskStampRow\s*\{[^}]+display:flex\b/)
  assert.match(narrow,/\.homeChartJump\s*\{[^}]+min-width:44px;\s*min-height:44px;/)
  assert.match(site,/\.deskStampRow\{display:none\}/)
  assert.match(site,/\.homeChartJump\{[^}]+min-width:44px;min-height:44px;/)
})

// These tests drive the actual Brief JSX and its ancestor revealFocus handler.
// The RAF clock and wheel geometry here are deterministic models; independently
// acquired browser receipts verify real focus, motion and rendering.
for(const previousTab of [false,true]) test(`explicit return leaves newer scrolling alone (old queued Tab: ${previousTab})`,()=>{
  const f=fixture({reveal:true})
  const start=f.render()
  if(previousTab){
    f.nativeTab()
    f.frame() // the original native focus now has its second frame pending
    assert.equal(f.queued(),1)
  }
  start.control.props.onClick()
  f.render().compare.backToBrief()
  assert.equal(f.readY(),0)
  assert.equal(f.focused(),true)
  f.wheel(132)
  f.frame();f.frame();f.frame()
  assert.equal(f.readY(),132,'no pending or newly scheduled general reveal may override later reader motion')
  assert.deepEqual(f.trace.filter(entry=>entry[0]==='ordinary-reveal'),[])
  assert.equal(f.location.hash,'#home')
  // A later genuine Tab remains a normal focus event, not a managed handoff.
  f.render().control.props.onClick()
  f.nativeTab()
  assert.equal(f.readY(),0)
  assert(f.trace.some(entry=>entry[0]==='ordinary-reveal'&&entry[1]==='center'))
  assert.equal(f.queued(),1)
})


// Reuse the exact rects/offsets recorded independently at real 4×. These
// assert the synchronous intent passed to native scrolling, not device pan.
test('an explicit zoomed jump identifies the actual chart by its title without focusing a new endpoint',()=>{
  const f=fixture({reveal:true,zoom:{}})
  f.render().control.props.onClick()
  assert.equal(f.focusedChart(),true)
  assert.deepEqual(f.trace,[
    ['chart-focus',true],['chart-scroll','start','instant'],['title-native-scroll','nearest','end','instant',56],
  ])
  assert.equal(f.render().compare.briefReturnLabel,'返回顶部 ↑')
  assert.equal(f.queued(),0)
  assert.equal(f.history.length,5)
})

for(const previousTab of [false,true]) test(`4× explicit return asks the native visual viewport for the CTA and never rechecks after new motion (old queued Tab: ${previousTab})`,()=>{
  const f=fixture({reveal:true,zoom:{}})
  f.render()
  if(previousTab){
    f.nativeTab()
    f.frame()
    assert.equal(f.queued(),1)
  }
  f.render().control.props.onClick()
  f.pan(196,633) // visual position of the real keyboard-focused return button
  f.render().compare.backToBrief()
  assert.equal(f.focused(),true)
  assert.equal(f.readY(),0)
  assert.deepEqual(f.trace.slice(-3),[
    ['trigger-focus',true],['window-scroll',0,'instant'],['trigger-native-scroll','center','start','instant',0],
  ])
  assert.equal(f.queued(),previousTab?1:0)
  const steps=f.trace.length
  f.wheel(132)
  f.frame();f.frame();f.frame()
  assert.equal(f.readY(),132)
  assert.equal(f.trace.length,steps)
  assert.equal(f.history.length,5)
  assert.equal(f.location.hash,'#home')
})

test('a return on a 4× short screen can reveal from the lower edge, rather than reasserting layout top after native alignment',()=>{
  const f=fixture({zoom:{width:80,height:70,short:true,chartLeft:240,chartTop:210,chartLayoutY:522}})
  f.render().control.props.onClick()
  f.pan(190,210)
  f.render().compare.backToBrief()
  assert.deepEqual(f.trace.slice(-3),[
    ['trigger-focus',true],['window-scroll',0,'instant'],['trigger-native-scroll','end','start','instant',0],
  ])
})

test('a title that fits horizontally still needs correction when under the real sticky edge',()=>{
  const f=fixture({zoom:{scale:2,width:195,height:422,chartLeft:4,chartTop:0,chartLayoutY:744}})
  f.render().control.props.onClick()
  assert(f.focusedChart())
  assert.deepEqual(f.trace.at(-1),['title-native-scroll','center','nearest','instant',744])
})

test('fully visible zoomed anchors require no extra scroll; a hidden narrow trigger still returns to Brief',()=>{
  const z={scale:2,width:195,height:422,chartLeft:12,chartTop:422}
  const f=fixture({zoom:z})
  f.render().control.props.onClick()
  assert.deepEqual(f.trace,[['chart-focus',true],['chart-scroll','start','instant']])
  f.pan(195,0)
  f.render().compare.backToBrief()
  assert.deepEqual(f.trace.slice(-2),[['trigger-focus',true],['window-scroll',0,'instant']])
  f.render().control.props.onClick()
  f.showTrigger(false)
  f.render().compare.backToBrief()
  assert.deepEqual(f.trace.slice(-2),[['brief-focus',true],['window-scroll',0,'instant']])
})

test('shared-query back and a missing title do not pick a substitute zoomed anchor',()=>{
  const f=fixture({zoom:{}})
  const query='days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
  f.render({query}).compare.backToBrief()
  assert.deepEqual(f.trace,[['brief-focus',true],['window-scroll',0,'instant']])
  f.showTitle(false)
  f.render().control.props.onClick()
  assert.deepEqual(f.trace.slice(-2),[['chart-focus',true],['chart-scroll','start','instant']])
})

test('normal and partially supported visual viewports retain the existing chart and layout-only top return',()=>{
  const measurements=[{scale:1},{scale:undefined},{scale:Infinity},{offsetLeft:undefined},{width:0},{height:NaN},{offsetTop:Infinity}]
  for(const fields of measurements){
    const f=fixture({zoom:{measurements:fields}})
    f.render().control.props.onClick()
    f.render().compare.backToBrief()
    assert.equal(f.titleLookups(),0,'no new DOM read when unsupported or normal zoom')
    assert.deepEqual(f.trace,[
      ['chart-focus',true],['chart-scroll','start','instant'],['trigger-focus',true],['window-scroll',0,'instant'],
    ])
  }
})

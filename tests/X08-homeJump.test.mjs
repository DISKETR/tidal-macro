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
function fixture(){
  const trace=[],slots=[]
  let at=0,hasChart=true,visible=true
  const window={scrollTo:args=>trace.push(['window-scroll',args.top,args.behavior])}
  const location={hash:'#home',href:'https://example.invalid/tidal-macro/#home'}
  const unexpected=()=>assert.fail('local jump must not write history')
  const history={state:{tidalEntry:'original'},length:5,pushState:unexpected,replaceState:unexpected,back:unexpected}
  const {createHome}=runInNewContext(text+'\nHomeSource',{window,history,location,URLSearchParams,
    performance:{getEntriesByType:()=>[{type:'reload'}]},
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
  const plot={focus:args=>trace.push(['chart-focus',args.preventScroll]),
    scrollIntoView:args=>trace.push(['chart-scroll',args.block,args.behavior])}
  const root={focus:args=>trace.push(['brief-focus',args.preventScroll]),querySelector:s=>{
    assert.equal(s,'.compare');return hasChart?plot:null
  }}
  const jump={getClientRects:()=>visible?[{height:44}]:[],focus:args=>trace.push(['trigger-focus',args.preventScroll])}
  function render({loading=false,query=''}={}){
    at=0
    const view=Home({loading,m:{},now:Date.UTC(2026,11,16),go:unexpected,query,calendar:[],
      selection:{assets:['btc','nasdaq','gold','usd'],days:90,hidden:[]}})
    const body=nodes(view).find(n=>n.type?.name==='Brief')
    assert(body)
    const brief=body.type(body.props)
    brief.props.ref.current=root
    const rendered=nodes(brief)
    const control=rendered.find(n=>n.props.className==='homeChartJump')
    if(control)control.props.ref.current=jump
    return {control,compare:rendered.find(n=>n.type===Comparison)?.props,
      stamp:rendered.find(n=>n.props.className==='deskStamp'),nodes:rendered}
  }
  return {render,trace,location,history,providePlot:has=>{hasChart=has},showTrigger:show=>{visible=show}}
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

import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {hookFixture} from './reactHookFixture.mjs'

const {outputFiles:[compiled]}=await build({bundle:true,write:false,format:'esm',target:'es2022',
  entryPoints:[fileURLToPath(new URL('../ui/watchMarketChart.jsx',import.meta.url))]})
const {createMarketChart,clearPrivateChartMemory}=await import('data:text/javascript;base64,'+Buffer.from(compiled.text).toString('base64'))
const hooks=hookFixture()
const Chart=createMarketChart({...hooks,useRef:current=>({current}),useMemo:fn=>fn(),
  createElement:(type,props,...children)=>({type,props:props||{},children})})
const bars=Array.from({length:8},(_,i)=>({time:new Date(Date.UTC(2026,11,18,14,30+i)).toISOString(),
  open:100,high:102,low:99,close:100+i/10,volume:1000+i}))
function flatten(node){
  if(Array.isArray(node))return node.flatMap(flatten)
  return node&&typeof node==='object'?[node,...flatten(node.children)]:[]
}
function render(options={}){
  const nodes=flatten(hooks.snapshot(()=>Chart({symbol:'TEST',range:'1D',view:'candles',bars,...options})))
  const find=cls=>nodes.find(n=>n.props.className===cls)
  return {nodes,find,readout:find('watch-market-readout'),key:(key,shiftKey=false)=>nodes.find(n=>n.type==='svg').props.onKeyDown({key,shiftKey,preventDefault(){}})}
}

test('the public terminal only draws a prior close inside the current scale',()=>{
  const chart=previousClose=>render({terminal:true,previousClose})
  const ticks=view=>view.nodes.filter(n=>'data-price-tick' in n.props).map(n=>n.children[0])
  for(const close of [5,500]){
    const far=chart(close)
    assert.deepEqual(ticks(far),ticks(chart(null)))
    assert(!far.find('watch-market-cross'))
    assert(render({previousClose:close}).find('watch-market-cross'))
  }
  assert(chart(101).find('watch-market-cross'))
  assert.deepEqual(ticks(chart(101)),ticks(chart(null)))
})

test('terminal reads the visible close until selection and never substitutes a missing bucket',()=>{
  const view=options=>render({terminal:true,...options})
  try{
    const chart=view()
    assert.equal(chart.readout.props['data-point-time'],bars.at(-1).time)
    assert(chart.find('watch-market-last-chip'))
    assert.deepEqual(chart.nodes.filter(n=>n.props['data-extreme']).map(n=>n.children[0]),['102.00','99.00'])
    chart.key('Home')
    const first=view()
    assert.equal(first.readout.props['data-point-time'],bars[0].time)
    assert(first.nodes.some(n=>'data-crosshair' in n.props))
    assert.equal(view({lastBars:5}).find('watch-market-readout watch-market-withdrawn').props['data-picked'],'outside')
    assert.equal(view({bars:bars.slice(1)}).find('watch-market-readout watch-market-withdrawn').props['data-picked'],'missing')
    first.key('Escape')
    assert.equal(view().readout.props['data-point-time'],bars.at(-1).time)
  }finally{clearPrivateChartMemory()}
})

test('only the zoomable full terminal suggests zooming before dragging',()=>{
  const hint=options=>render(options).find('watch-market-chart-foot')?.children[0].children[0]
  const text='已显示全部，点＋放大后可横拖'
  assert.equal(hint({terminal:true}),text)
  assert.notEqual(hint({terminal:true,bars:bars.slice(0,5)}),text)
  assert.notEqual(hint({terminal:true,lastBars:5}),text)
  assert.notEqual(hint({}),text)
})

test('terminal scopes isolate pan, zoom and pin while the legacy key stays unchanged',()=>{
  const scoped=memoryScope=>render({terminal:true,memoryScope})
  try{
    scoped('1-0').key('+')
    scoped('1-0').key('ArrowLeft',true)
    scoped('1-0').key('Home')
    for(const id of ['1-1','2-0',undefined]){
      const fresh=scoped(id)
      assert.equal(fresh.nodes[0].props['data-watch-window'],'all')
      assert.equal(fresh.readout.props['data-picked'],'false')
    }
    assert.equal(scoped('1-0').nodes[0].props['data-watch-window'],'history')
    assert.equal(scoped('1-0').readout.props['data-picked'],'true')
    render({memoryScope:'ignored'}).key('Home')
    assert.equal(render().readout.props['data-picked'],'true')
    assert.equal(scoped().readout.props['data-picked'],'true')
  }finally{clearPrivateChartMemory()}
})

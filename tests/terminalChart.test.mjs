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

const axisLabels=chart=>chart.nodes.filter(n=>n.props.className?.startsWith('watch-market-axis-date ')).map(n=>n.children[0])
const textOf=node=>Array.isArray(node)?node.map(textOf).join(''):node?.children?textOf(node.children):typeof node==='string'?node:''
test('terminal daily, weekly and monthly candles keep New York years, volume and selected date aligned',()=>{
  for(const [bucketSpan,range,label] of [['1日','1Y','日K'],['1周','5Y','周K'],['1月','ALL','月K']]){
    // The first instant still falls in December in New York.
    const series=bars.map((b,i)=>({...b,time:new Date(Date.UTC(2026,i,1,1)).toISOString()}))
    const view=()=>render({terminal:true,range,bucketSpan,bars:series})
    try{
      const full=view()
      assert.deepEqual(axisLabels(full),['2025-12-31','2026-03-31','2026-07-31'])
      const stamps=attr=>full.nodes.filter(n=>attr in n.props).map(n=>n.props['data-bucket-time'])
      assert.deepEqual(stamps('data-market-candle'),series.map(b=>b.time))
      assert.deepEqual(stamps('data-market-volume'),stamps('data-market-candle'))
      full.key('Home')
      const picked=view(),time=picked.nodes.find(n=>n.type==='time')
      assert.equal(time.props.dateTime,'2025-12-31')
      assert.equal(textOf(time),'2025-12-31 美东 '+label)
      assert.equal(textOf(picked.find('watch-market-picked-time')),'2025-12-31')
      picked.key('Escape')
      view().key('+')
      assert.equal(view().nodes[0].props['data-watch-window'],'latest')
      view().key('ArrowLeft',true)
      assert.equal(view().nodes[0].props['data-watch-window'],'history')
    }finally{clearPrivateChartMemory()}
  }
})

test('private date ticks and terminal intraday times retain their existing formats',()=>{
  const series=bars.map((b,i)=>({...b,time:new Date(Date.UTC(2025,11,28+i,5)).toISOString()}))
  assert.deepEqual(axisLabels(render({range:'1Y',bucketSpan:'1日',bars:series})),['12-28','12-31','01-04'])
  assert.deepEqual(axisLabels(render({terminal:true,bucketSpan:'1分钟'})),['09:30','09:33','09:37'])
})

test('seven-day intraday charts show the minute at each tick and distinguish days',()=>{
  const view=series=>render({terminal:true,range:'1W',bucketSpan:'5分钟',bars:series})
  const series=bars.map((b,i)=>({...b,time:new Date(Date.UTC(2026,11,18,14,30+5*i)).toISOString()}))
  try{
    assert.deepEqual(axisLabels(view(series)),['09:30','09:45','10:05'])
    view(series).key('End')
    assert.equal(textOf(view(series).find('watch-market-picked-time')),'10:05 美东')
    view(series).key('ArrowLeft')
    assert.equal(textOf(view(series).find('watch-market-picked-time')),'10:00 美东')
    const across=series.map((b,i)=>i>=4?b:{...b,time:b.time.replace('12-18','12-17')})
    assert.deepEqual(axisLabels(view(across)),['12-17 09:30','12-17 09:45','12-18 10:05'])
    assert.equal(textOf(view(across).find('watch-market-picked-time')),'12-18 10:00 美东')
  }finally{clearPrivateChartMemory()}
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {hookFixture} from './reactHookFixture.mjs'

const {outputFiles:[compiled]}=await build({bundle:true,write:false,format:'esm',target:'es2022',
  entryPoints:[fileURLToPath(new URL('../ui/watchMarketChart.jsx',import.meta.url))]})
const {createMarketChart,clearPrivateChartMemory}=await import('data:text/javascript;base64,'+Buffer.from(compiled.text).toString('base64'))
const hooks=hookFixture()
const Chart=createMarketChart({...hooks,useRef:current=>hooks.useState(()=>({current}))[0],useMemo:fn=>fn(),
  createElement:(type,props,...children)=>({type,props:props||{},children})})
const bars=Array.from({length:8},(_,i)=>({time:new Date(Date.UTC(2026,11,18,14,30+i)).toISOString(),
  open:100,high:102,low:99,close:100+i/10,volume:1000+i}))
function flatten(node){
  if(Array.isArray(node))return node.flatMap(flatten)
  return node&&typeof node==='object'?[node,...flatten(node.children)]:[]
}
function render(options={},snapshot=hooks.snapshot){
  const nodes=flatten(snapshot(()=>Chart({symbol:'TEST',range:'1D',view:'candles',bars,...options})))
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
  const view=options=>render({terminal:true,latestQuote:{price:100.3,percent:1},...options})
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

test('terminal price labels keep fractional cents and use the price line colour independently of the surface',()=>{
  for(const [close,tone] of [[100.125,'var(--watch-up)'],[99.875,'var(--watch-down)'],[100,'var(--watch-terminal-muted)']]){
    const view=()=>render({terminal:true,bars:[bars[0],{...bars[1],close}],latestQuote:{price:close,percent:close-100}})
    try{
      const chart=view(),chip=chart.find('watch-market-last-chip')
      assert.equal(chip.props.style['--last-color'],tone)
      assert.equal(chart.find('watch-market-last-guide').props.style.stroke,tone)
      assert.equal(textOf(chip),close===100?'100.00':String(close))
      chart.key('End')
      const picked=view()
      assert.equal(textOf(picked.find('watch-market-price-chip')),textOf(chip))
      assert(!picked.find('watch-market-last-chip'))
      assert.equal(picked.nodes.filter(n=>n.type==='dd').length,5)
      assert(picked.nodes.some(n=>'data-crosshair' in n.props))
    }finally{clearPrivateChartMemory()}
  }
})

test('the latest quote is independent of candles, selected data and the chart renderer',()=>{
  try{
    for(const view of ['candles','line']){
      const draw=options=>render({terminal:true,view,...options})
      const latestQuote={price:101.25438,percent:-1.23}
      const chart=draw({latestQuote})
      const chip=chart.find('watch-market-last-chip'),guide=chart.find('watch-market-last-guide')
      assert.equal(textOf(chip),'101.2544')
      assert.equal(guide.props.style.stroke,'var(--watch-down)')
      assert.equal(guide.props['data-latest-guide'],latestQuote.price)
      assert.equal(guide.props.y1,guide.props.y2)
      assert.equal(chip.props.style.top,100*guide.props.y1/367+'%')
      assert.equal(chart.readout.props['data-point-time'],bars.at(-1).time)
      assert.equal(textOf(chart.nodes.filter(n=>n.type==='dd')[3]),'100.70')
      chart.key('End')
      const picked=draw({latestQuote})
      assert.equal(textOf(picked.find('watch-market-price-chip')),'100.70')
      assert.equal(textOf(picked.find('watch-market-last-chip')),'101.2544')
      const near=draw({latestQuote:{price:100.71,percent:null}})
      assert(!near.find('watch-market-last-chip'))
      assert(!near.find('watch-market-last-guide'))
      picked.key('Escape')
      assert.equal(draw({latestQuote:{price:100.71,percent:null}}).find('watch-market-last-guide').props.style.stroke,'var(--watch-terminal-muted)')
    }
  }finally{clearPrivateChartMemory()}
})

test('missing quotes and historical windows never adopt the visible closing price',()=>{
  try{
    const latestQuote={price:102.25,percent:2}
    const view=options=>render({terminal:true,lastBars:5,latestQuote,...options})
    function absent(chart){
      assert(!chart.find('watch-market-last-chip'))
      assert(!chart.find('watch-market-last-guide'))
    }
    for(const price of [null,0,-1,NaN,Infinity,'12'])absent(view({latestQuote:{price}}))
    absent(view({latestQuote:null}))
    absent(view({latestQuote:undefined}))
    absent(view({archived:true}))
    assert.equal(textOf(view().find('watch-market-last-chip')),'102.25')
    view().key('ArrowLeft',true)
    assert.equal(view().nodes[0].props['data-watch-window'],'history')
    absent(view())
    view().key('ArrowRight',true)
    assert.equal(textOf(view().find('watch-market-last-chip')),'102.25')
  }finally{clearPrivateChartMemory()}
})

test('large dislocations get an edge quote without moving candles or drawing a false price line',()=>{
  const view=latestQuote=>render({terminal:true,latestQuote})
  const candles=chart=>chart.nodes.filter(n=>'data-market-candle' in n.props)
  const base=candles(view(null))
  for(const [price,side] of [[1,'below'],[1725.12345,'above']]){
    const chart=view({price,percent:price-100}),chip=chart.find('watch-market-last-chip')
    assert.equal(chip.props['data-latest-edge'],side)
    assert.equal(textOf(chip),side==='above'?'1,725.1235':'1.00')
    assert(!chart.find('watch-market-last-guide'))
    assert.deepEqual(candles(chart),base)
  }
  const nearby=view({price:102.45,percent:1})
  assert(nearby.find('watch-market-last-guide').props.y1>27)
  assert.deepEqual(nearby.nodes.filter(n=>n.props['data-extreme']).map(textOf),['102.00','99.00'])
})

const svgEvents=chart=>chart.nodes.find(n=>n.type==='svg').props
function pointer(pointerType,clientX,clientY=100){
  return {pointerType,pointerId:1,isPrimary:true,button:0,buttons:1,clientX,clientY,
    currentTarget:{getBoundingClientRect:()=>({left:0,width:400}),setPointerCapture(){}},
    detail:1,nativeEvent:{pointerType:'mouse'}}
}
function drag(chart,type,from,to){
  const svg=svgEvents(chart)
  svg.onPointerDown(pointer(type,from))
  svg.onPointerMove(pointer(type,to))
  svg.onPointerUp(pointer(type,to))
  svg.onClick(pointer(type,to))
}

test('a two-candle full chart measures the completed swipe once and suppresses the following click',()=>{
  const calls=[]
  const view=()=>render({terminal:true,bars:bars.slice(0,2),interval:'4Hour',bucketSpan:'4小时',onBrowseHistory:f=>calls.push(f)})
  try{
    const full=view(),svg=svgEvents(full)
    assert.equal(full.nodes[0].props['data-browse-history'],true)
    assert.match(textOf(full.find('watch-market-chart-foot')),/横拖查看更早行情/)
    svg.onPointerDown(pointer('mouse',40))
    svg.onPointerMove(pointer('mouse',70))
    svg.onPointerMove(pointer('mouse',120))
    assert.deepEqual(calls,[])
    svg.onPointerUp(pointer('mouse',200))
    svg.onPointerUp(pointer('mouse',200))
    svg.onClick(pointer('mouse',200))
    drag(view(),'touch',300,288)
    drag(view(),'mouse',380,10)
    assert.deepEqual(calls,[.4],'dragging toward the future must not open earlier history')
    drag(view(),'touch',288,300)
    drag(view(),'mouse',10,380)
    assert.deepEqual(calls,[.4,.12,.8])
    assert.equal(view().readout.props['data-picked'],'false')
    for(const type of ['touch','mouse']){
      drag(view(),type,15,16)
      assert.equal(view().readout.props['data-point-time'],bars[0].time)
      view().key('Escape')
    }
    assert.equal(calls.length,3)
  }finally{clearPrivateChartMemory()}
})

test('vertical motion, cancellation and a second finger never open history or pin a candle',()=>{
  const options={terminal:true,range:'1W',interval:'1Hour',onBrowseHistory:()=>assert.fail('unexpected history request')}
  try{
    for(const reason of ['scroll','cancel','pinch']){
      const svg=svgEvents(render(options))
      svg.onPointerDown(pointer('touch',100))
      svg.onPointerMove(pointer('touch',120,reason==='scroll'?180:100))
      if(reason==='pinch')svg.onPointerDown({...pointer('touch',250),isPrimary:false,pointerId:2})
      if(reason==='cancel')svg.onPointerCancel(pointer('touch',120))
      svg.onPointerUp(pointer('touch',220))
      svg.onClick(pointer('touch',220))
      assert.equal(render(options).readout.props['data-picked'],'false')
    }
  }finally{clearPrivateChartMemory()}
})

test('weekly full charts accept Shift+Left once per keypress, while private and unconfigured views keep their controls',()=>{
  const calls=[]
  const options={terminal:true,range:'1W',allExplicit:true,onBrowseHistory:f=>calls.push(f)}
  try{
    const full=render(options)
    full.key('ArrowLeft',true)
    svgEvents(full).onKeyDown({key:'ArrowLeft',shiftKey:true,repeat:true,preventDefault(){}})
    drag(full,'touch',50,250)
    for(const extra of [{terminal:false},{onBrowseHistory:undefined}]){
      const chart=render({...options,...extra})
      assert.equal(chart.nodes[0].props['data-browse-history'],undefined)
      drag(chart,'mouse',50,250)
      chart.key('ArrowLeft',true)
      assert.equal(render({...options,...extra}).readout.props['data-picked'],'true')
      chart.key('Escape')
    }
    assert.deepEqual(calls,[.25,.5])
  }finally{clearPrivateChartMemory()}
})

function mountChart(options){
  const instance=hooks.instance()
  function view(extra={}){
    return render({terminal:true,onPicked(){},...options,...extra},run=>{
      const tree=instance.render(run)
      instance.commit()
      return tree
    })
  }
  return {view,dispose(){instance.dispose();clearPrivateChartMemory()}}
}
const stampsOf=chart=>chart.nodes.filter(n=>'data-market-candle' in n.props).map(n=>n.props['data-bucket-time'])
const timesOf=series=>series.map(b=>b.time)
test('minute charts page twice in one selection scope and preserve the old time, size and pin',()=>{
  for(const minutes of [5,15]){
    const series=Array.from({length:26},(_,i)=>({...bars[i%8],
      time:new Date(Date.UTC(2026,11,18,14,30+minutes*i)).toISOString()}))
    const requests=[],events=[]
    const {view,dispose}=mountChart({bars:series.slice(16,25),range:'1W',bucketSpan:minutes+'分钟',
      interval:minutes+'Min',memoryScope:'week',viewportScope:0,allExplicit:true,exactBreaks:new Set(),
      onViewportIntent:()=>events.push('intent'),onReachStart:page=>{events.push('page');requests.push(page)}})
    try{
      view().key('Home')
      drag(view(),'touch',50,200)
      assert.deepEqual(events,['intent','intent','page'])
      assert.deepEqual(requests,[{time:Date.parse(series[16].time),capacity:9,fraction:.375}])
      assert.deepEqual(stampsOf(view()),timesOf(series.slice(16,25)))
      const first={bars:series.slice(8),viewportScope:1,allExplicit:false,startPan:requests[0]}
      view(first)
      const changed=view(first)
      assert.deepEqual(stampsOf(changed),timesOf(series.slice(13,22)))
      assert.equal(changed.readout.props['data-picked'],'true')
      assert.equal(changed.readout.props['data-point-time'],series[16].time)
      assert.deepEqual(events,['intent','intent','page'])
      // Five slots reach the old edge. Only the remaining two slots
      // should be replayed when a second page is installed.
      // Nine equal candle slots across the 400px plot, with half a slot
      // reserved on each side of the first and last center.
      drag(changed,'mouse',10,10+400*7/9)
      assert.deepEqual(requests[1],{time:Date.parse(series[8].time),capacity:9,fraction:.25})
      assert.deepEqual(stampsOf(view(first)),timesOf(series.slice(8,17)))
      const second={...first,bars:series,viewportScope:2,startPan:requests[1]}
      view(second)
      const older=view(second)
      assert.deepEqual(stampsOf(older),timesOf(series.slice(6,15)))
      assert.equal(older.find('watch-market-readout watch-market-withdrawn').props['data-picked'],'outside')
      older.nodes.find(n=>n.type==='button'&&textOf(n)==='回到最新').props.onClick()
      assert.deepEqual(stampsOf(view(second)),timesOf(series.slice(-9)))
      assert.equal(view({bars:series,viewportScope:3}).readout.props['data-point-time'],series[16].time)
      assert.equal(requests.length,2)
    }finally{dispose()}
  }
})

test('hourly full panes browse locally first, then only extend past the first loaded bar',()=>{
  for(const [bucketSpan,method] of [['1小时','mouse'],['4小时','keyboard']]){
    const browse=[],extend=[],intents=[]
    const {view,dispose}=mountChart({bars,range:'1W',bucketSpan,allExplicit:true,exactBreaks:new Set(),
      onViewportIntent:()=>intents.push('intent'),
      onBrowseHistory:f=>browse.push(f),onReachStart:page=>extend.push(page)})
    try{
      if(method==='mouse')drag(view(),'mouse',50,150)
      else view().key('ArrowLeft',true)
      assert.deepEqual(browse,[.25])
      assert.deepEqual(extend,[])
      const local={viewportScope:1,allExplicit:false,lastBars:5,startPan:browse[0]}
      view(local)
      for(let i=0;i<2;i++)view(local).key('ArrowLeft',true)
      assert.deepEqual(stampsOf(view(local)),timesOf(bars.slice(0,5)))
      assert.deepEqual(extend,[])
      if(method==='mouse')drag(view(local),'mouse',50,50+400/5)
      else view(local).key('ArrowLeft',true)
      assert.deepEqual(extend,[{time:Date.parse(bars[0].time),capacity:5,fraction:.25}])
      svgEvents(view(local)).onKeyDown({key:'ArrowLeft',shiftKey:true,repeat:true,preventDefault(){}})
      assert.equal(intents.length,4)
      assert.equal(extend.length,1)
      assert.equal(browse.length,1)
    }finally{dispose()}
  }
})

test('only user navigation signals viewport intent, never hover, async render, or private charts',()=>{
  const intents=[],pages=[]
  const {view,dispose}=mountChart({bars,range:'1W',lastBars:6,exactBreaks:new Set(),
    onReachStart:page=>pages.push(page),onViewportIntent:()=>intents.push('intent')})
  try{
    svgEvents(view()).onPointerMove({...pointer('mouse',50),buttons:0})
    view({bars:[...bars]})
    view().key('Tab')
    view({terminal:false}).key('End')
    assert.equal(intents.length,0)
    drag(view(),'mouse',200,201)
    view().key('ArrowLeft',true)
    view().nodes.find(n=>n.type==='button'&&textOf(n)==='回到最新').props.onClick()
    view().nodes.find(n=>n.props['aria-label']==='放大图表').props.onClick()
    assert.equal(intents.length,4)
    assert.deepEqual(pages,[])
  }finally{dispose()}
})

test('multiple IEX weeks with exact breaks keep every individual five-minute OHLCV bar',()=>{
  const series=[4,7,8,9,10,11,14,15,16,17,18].flatMap(day=>Array.from({length:78},(_,i)=>({
    ...bars[i%8],time:new Date(Date.UTC(2026,11,day,14,30+5*i)).toISOString()})))
  const exactBreaks=new Set(series.filter((_,i)=>i>0&&i%78===0).map(b=>Date.parse(b.time)))
  const chart=render({bars:series,range:'1W',terminal:true,bucketSpan:'5分钟',allExplicit:true,exactBreaks})
  assert.deepEqual(stampsOf(chart),timesOf(series))
  assert.deepEqual(chart.nodes.filter(n=>'data-market-volume' in n.props).map(n=>n.props['data-bucket-time']),timesOf(series))
})

test('startPan waits for a local frame, applies proportionally once per scope and respects returning to latest',()=>{
  const series=Array.from({length:18},(_,i)=>sessionBar(60*i,dayModeAt(60*i)))
  const {view,dispose}=mountChart({bars:series,range:'1W',bucketSpan:'1小时',interval:'1Hour',lastBars:9,
    memoryScope:'first',startPan:.5,exactBreaks:new Set(),onBrowseHistory:()=>assert.fail('already in local mode')})
  try{
    assert.equal(view({bars:series.slice(0,8)}).nodes[0].props['data-watch-window'],'all')
    view({suspend:true})
    view()
    const history=view()
    assert.equal(history.nodes[0].props['data-watch-first'],series[5].time)
    assert.equal(history.nodes[0].props['data-watch-last'],series[13].time)
    assert.equal(history.nodes[0].props['data-browse-history'],undefined)
    history.key('ArrowLeft',true)
    assert.equal(view().nodes[0].props['data-watch-first'],series[3].time)
    const live={bars:[...series,sessionBar(1080,'regular')]}
    assert.equal(view(live).nodes[0].props['data-watch-first'],series[3].time)
    view(live).nodes.find(n=>n.type==='button'&&textOf(n)==='回到最新').props.onClick()
    for(let i=0;i<3;i++)assert.equal(view(live).nodes[0].props['data-watch-last'],live.bars.at(-1).time)
    const next={memoryScope:'second',startPan:.25}
    view(next)
    assert.equal(view(next).nodes[0].props['data-watch-last'],series[15].time)
  }finally{dispose()}
})

test('tiny local windows move by real candles across gaps with at least one earlier bar and no extra browse request',()=>{
  const series=['14','15','16','17'].map(day=>sessionBar(0,'overnight','2026-12-'+day))
  const {view,dispose}=mountChart({bars:series,range:'1W',sessions:true,bucketSpan:'4小时',lastBars:2,startPan:.12,
    onBrowseHistory:()=>assert.fail('tiny local window must pan')})
  try{
    view()
    const check=i=>{
      const chart=view(),root=chart.nodes[0].props
      assert.deepEqual([root['data-watch-first'],root['data-watch-last']],[series[i].time,series[i+1].time])
      return chart
    }
    drag(check(1),'touch',100,140)
    drag(check(0),'mouse',140,100)
    check(1).key('ArrowRight',true)
    assert.equal(check(2).nodes[0].props['data-watch-window'],'latest')
    check(2).key('ArrowLeft',true)
    check(1)
  }finally{dispose()}
})

test('a small initial window works without the callback and never zooms out on plus or replays on remount',()=>{
  const options={range:'1W',bucketSpan:'4小时',memoryScope:'short',lastBars:3,startPan:.5}
  const {view,dispose}=mountChart(options)
  try{
    view()
    const chart=view()
    assert.equal(chart.nodes[0].props['data-watch-window'],'history')
    assert.equal(chart.nodes.find(n=>n.props['aria-label']==='放大图表').props.disabled,true)
    chart.key('+')
    assert.equal(view().nodes.filter(n=>'data-market-candle' in n.props).length,3)
    chart.nodes.find(n=>n.type==='button'&&textOf(n)==='回到最新').props.onClick()
    const remount=mountChart(options)
    try{
      remount.view()
      assert.equal(remount.view().nodes[0].props['data-watch-window'],'latest')
    }finally{remount.dispose()}
  }finally{dispose()}
})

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

test('only calendar-confirmed close-to-open gaps use the ordinary candle pitch',()=>{
  const make=(day,start,end)=>({...bars[0],tradingDate:'2026-'+day,
    time:'2026-'+day+'T'+start+':00Z',endTime:'2026-'+day+'T'+end+':00Z'})
  // Friday's early close is followed by Monday's open. One hour is
  // unobserved within Monday, and the next available day skips Tuesday.
  const series=[make('11-27','17:30','18:00'),make('11-30','14:30','15:30'),
    make('11-30','15:30','16:30'),make('11-30','17:30','18:30'),
    make('11-30','20:30','21:00'),make('12-02','14:30','15:30')]
  const chart=render({terminal:true,range:'1W',bucketSpan:'1小时',bars:series,
    exactBreaks:new Set([1,3,4,5].map(i=>Date.parse(series[i].time)))})
  const marks=chart.nodes.filter(n=>'data-market-volume' in n.props).map(n=>n.props)
  const pitch=marks[2].x-marks[1].x
  assert(Math.abs(marks[1].x-marks[0].x-pitch)<1e-8)
  assert(marks[3].x-marks[2].x>2*pitch)
  assert(marks[5].x-marks[4].x>2*pitch)
  assert(marks[0].x>=0&&marks.at(-1).x+marks.at(-1).width<=640)
  assert(marks.every(n=>Math.abs(n.width/pitch-.86)<1e-8))
  assert.deepEqual(stampsOf(chart),timesOf(series))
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

const sessionBar=(minute,session='overnight',tradingDate='2026-12-18')=>({
  time:new Date(Date.parse(tradingDate+'T01:00:00Z')+minute*60000).toISOString(),
  session,tradingDate,open:100,high:111,low:99,close:110,volume:125
})
const sessionView=(series,opts={})=>render({terminal:true,sessions:true,bars:series,bucketSpan:'1分钟',previousClose:88,...opts})
const sessionBands=chart=>chart.nodes.filter(n=>n.props['data-session-band']).map(n=>n.props)
const percent=chart=>textOf(chart.nodes.find(n=>n.props.className?.includes('watch-per-bar-percent')))
const dayModeAt=i=>i<480?'overnight':i<810?'pre':i<1200?'regular':'post'

test('a complete session day keeps all 1,440 actual candles, four bands, and independent price paths',()=>{
  const series=Array.from({length:1440},(_,i)=>sessionBar(i,dayModeAt(i)))
  const chart=sessionView(series)
  const bands=sessionBands(chart)
  assert.deepEqual(bands.map(b=>b['data-session-band']),['overnight','pre','regular','post'])
  assert.deepEqual(bands.map(b=>b.fill),['#9982f7','#e6ae50','#639cf7','#45b8b1'])
  for(const [i,b] of bands.entries()){
    assert(b.width>0&&b.x>=0&&b.x+b.width<=640)
    if(i)assert(b.x>=bands[i-1].x+bands[i-1].width-1e-8)
  }
  for(const attr of ['data-market-candle','data-market-volume']){
    assert.deepEqual(chart.nodes.filter(n=>attr in n.props).map(n=>n.props['data-bucket-time']),series.map(b=>b.time))
  }
  const path=sessionView(series,{view:'line',exactBreaks:new Set()}).nodes.find(n=>'data-watch-price-line' in n.props)
  assert.equal(path.props.d.match(/M/g).length,4)
  assert.equal(axisLabels(chart)[0],'12-17 20:00')
  assert.equal(axisLabels(chart).at(-1),'12-18 19:59')
})

test('session selections use real New York dates and the appropriate prior close, with no fallback to open',()=>{
  const series=[sessionBar(0),sessionBar(500,'pre'),sessionBar(810,'regular'),sessionBar(1020,'post')]
  try{
    sessionView(series).key('Home')
    for(const [i,label] of ['夜盘','盘前','盘中','盘后'].entries()){
      const chart=sessionView(series)
      assert.equal(chart.readout.props['data-point-session'],series[i].session)
      assert.equal(chart.readout.props['data-point-time'],series[i].time)
      assert.equal(chart.find('watch-market-session').props.style['--session-color'],sessionBands(chart)[i].fill)
      const clock=textOf(chart.nodes.find(n=>n.type==='time'))
      assert(clock.includes(i?'2026-12-18':'2026-12-17')&&clock.includes(label)&&clock.includes('美东'))
      assert.equal(percent(chart),'+25.00%')
      chart.key('ArrowRight')
    }
    assert.equal(percent(sessionView(series,{previousClose:null})),'—')
    for(const opts of [{terminal:false},{sessions:false},{range:'1Y',bucketSpan:'1日'}]){
      const plain=sessionView(series,opts)
      assert.equal(sessionBands(plain).length,0)
      assert.equal(plain.readout.props['data-picked'],'false')
      assert.equal(percent(plain),'+10.00%')
    }
  }finally{clearPrivateChartMemory()}
})

test('midnight does not reset a trading-day pan or pin, but a new trading date or ticker does',()=>{
  const series=Array.from({length:12},(_,i)=>sessionBar(234+i))
  const view=(rows=series,opts={})=>sessionView(rows,{lastBars:8,...opts})
  try{
    view().key('ArrowLeft',true)
    const history=view().nodes[0].props
    assert.equal(history['data-watch-window'],'history')
    assert.deepEqual([history['data-watch-first'],history['data-watch-last']],[series[3].time,series[9].time])
    view().key('Home')
    const appended=view([...series,sessionBar(246)])
    assert.equal(appended.nodes[0].props['data-watch-last'],history['data-watch-last'])
    assert.equal(appended.readout.props['data-point-time'],series[3].time)
    appended.key('+')
    assert.equal(view().nodes[0].props['data-watch-window'],'history')
    for(const other of [view(series.map((_,i)=>sessionBar(234+i,'overnight','2026-12-21'))),view(series,{symbol:'OTHER'})]){
      assert.equal(other.nodes[0].props['data-watch-window'],'latest')
      assert.equal(other.readout.props['data-picked'],'false')
      assert.equal(other.nodes.filter(n=>'data-market-candle' in n.props).length,8)
    }
  }finally{clearPrivateChartMemory()}
})

test('a sparse five-day session view keeps isolated prints, date boundaries and elapsed gaps',()=>{
  const days=['14','15','16','17','18'].map(d=>'2026-12-'+d)
  const series=days.flatMap(d=>[sessionBar(0,'overnight',d),sessionBar(60,'overnight',d)])
  const view=opts=>sessionView(series,{range:'1W',bucketSpan:'5分钟',view:'line',...opts})
  try{
    const full=view()
    assert.deepEqual(sessionBands(full).map(b=>b['data-trading-date']),days)
    assert.deepEqual(full.nodes.filter(n=>n.props['data-session-day']).map(n=>n.props['data-session-day']),days.slice(1))
    assert.equal(full.nodes.filter(n=>n.props['data-session-point']).length,series.length-1)
    const line=full.nodes.find(n=>'data-watch-price-line' in n.props).props.d
    assert.equal(line.match(/M/g).length,series.length)
    assert(!line.includes('L'))
    const xx=line.split('M').slice(1).map(p=>parseFloat(p))
    assert(Math.abs((xx[2]-xx[1])/(xx[1]-xx[0])-23)<1e-6)
    full.key('Home')
    assert.equal(percent(view()),'—')
    assert.equal(percent(view({bars:series.map(b=>({...b,previousClose:100}))})),'+10.00%')
    assert.equal(textOf(view().find('watch-market-picked-time')),'12-13 20:00 美东')
    view().key('Escape')
    view().key('+')
    view().key('ArrowLeft',true)
    assert.equal(view().nodes[0].props['data-watch-window'],'history')
  }finally{clearPrivateChartMemory()}
})

test('each of five trading dates keeps its own four bands at every aggregated interval',()=>{
  const days=['14','15','16','17','18'].map(d=>'2026-12-'+d)
  const boundaries=[0,480,810,1200,1440]
  for(const [bucketSpan,step] of [['5分钟',5],['15分钟',15],['1小时',60],['4小时',240]]){
    const rows=days.flatMap(date=>boundaries.slice(0,-1).flatMap((start,i)=>{
      const end=boundaries[i+1]
      return Array.from({length:Math.ceil((end-start)/step)},(_,j)=>{
        const minute=start+j*step
        return {...sessionBar(minute,dayModeAt(minute),date),endTime:sessionBar(Math.min(minute+step,end),'',date).time}
      })
    }))
    const chart=sessionView(rows,{range:'1W',bucketSpan})
    assert.deepEqual(sessionBands(chart).map(n=>n['data-trading-date']),days.flatMap(date=>Array(4).fill(date)))
    assert.deepEqual(chart.nodes.filter(n=>n.props['data-session-day']).map(n=>n.props['data-session-day']),days.slice(1))
    assert.equal(chart.nodes.filter(n=>'data-market-candle' in n.props).length,rows.length)
    const local=sessionView(rows,{range:'1W',bucketSpan,lastBars:5})
    const bands=sessionBands(local)
    assert.equal(bands.at(-1)['data-session-band'],'post')
    assert(bands.every(b=>b['data-trading-date']===days.at(-1)&&b.width>0))
  }
})

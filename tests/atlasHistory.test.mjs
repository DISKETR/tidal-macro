import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import market from '../public/store/market.json' with {type:'json'}

// Exercise the compiled Atlas route, not only the shared formatter in isolation.
// Chart and source sentinels expose props without a DOM or Chromium.
const {outputFiles:[compiled]}=await build({
  stdin:{contents:"export {createAtlas} from './ui/atlas.jsx'; export {atlas} from './content/atlas.ts'",
    resolveDir:fileURLToPath(new URL('../',import.meta.url))},
  write:false,bundle:true,format:'esm',target:'es2022',
})
const {createAtlas,atlas}=await import('data:text/javascript;base64,'+Buffer.from(compiled.text).toString('base64'))
const Fragment=Symbol('Fragment')
const React={Fragment,createElement:(type,props,...children)=>({type,props:{...props,children}}),
  useRef:current=>({current}),useLayoutEffect:()=>{},useState:value=>[value,()=>{}]}
const Chart=()=>null, Source=()=>null, Scenario=()=>null, Icon=()=>null
const stops=new Set([Chart,Source,Scenario])
const atlasAPI={React,indicators:atlas,AtlasIcon:Icon,ExternalIcon:Icon,Chart,Source,Scenario,
  useValue:(_name,initial)=>[initial,()=>{}]}
const view=createAtlas(atlasAPI)
function render(node) {
  if (Array.isArray(node)) return node.flatMap(render)
  if (node==null || typeof node==='boolean') return []
  if (typeof node!=='object') return [node]
  if (typeof node.type==='function' && !stops.has(node.type)) return render(node.type(node.props))
  return [node,...render(node.props.children)]
}
const go=()=>{}
const elements=(focus,m=market.series)=>render(view({m,focus,go,selectIndicator:go}))
const find=(nodes,type)=>nodes.find(node=>node?.type===type)?.props
const classText=(nodes,className)=>render(nodes.find(n=>n?.props?.className===className))
  .filter(n=>typeof n==='string'||typeof n==='number').join('')
const format=(chart,axis)=>{
  assert.equal(typeof chart.axes,'function','Atlas should use the history axis adapter')
  return chart.axes({data:chart.dates,axisLabel:{}},{scale:true,splitNumber:4,axisLabel:{}})[axis].axisLabel.formatter
}

test('C05: Atlas keeps the last 80 global M2 observations and distinct numeric ticks with units',()=>{
  const id='globalm2',nodes=elements(id),item=market.series[id],chart=find(nodes,Chart)
  const points=item.points.slice(-80)
  assert.equal(chart.h,155)
  assert.deepEqual(chart.dates,points.map(([date])=>date))
  assert.deepEqual(chart.values,[points.map(([,x])=>x)])
  assert.deepEqual(chart.labels,[atlas.find(metric=>metric.id===id).name])
  const ticks=[109500,109800,110100,110400,110700,111000,111300]
  assert.deepEqual(ticks.map(format(chart,'yAxis')),['109,500','109,800','110,100','110,400','110,700','111,000','111,300'])
  assert.match(classText(nodes,'historySpan'),/实际 80 期.*2026-09-24 至 2026-12-12.*十亿美元/)
  assert.equal(chart.formatValue(points.at(-1)[1]),'109,858.2783968 十亿美元')
  assert.equal(find(nodes,Source).id,id)
  assert.equal(find(nodes,Source).m,market.series)
  assert.equal(find(nodes,Scenario).focus,id)
  assert.equal(find(nodes,Scenario).go,go)
})

test('C05: Atlas monthly labels retain the year and remain distinct from cross-year daily labels',()=>{
  const nodes=elements('m2'), chart=find(nodes,Chart)
  const months=chart.dates.map(format(chart,'xAxis'))
  assert.equal(months.length,70)
  assert.equal(new Set(months).size,70)
  assert.equal(months[0],'2021\n01')
  assert(months.includes('2026\n01'))
  assert.equal(months.at(-1),'2026\n10')
  const ordinal=nodes.find(node=>node?.props?.['aria-label']==='横轴观测年份')
  assert.deepEqual(render(ordinal).filter(v=>typeof v==='string'),
    ['2021','2022','2023','2024','2025','2026'])
  assert.equal(nodes.find(node=>node?.props?.className==='historyYearAxis').props['data-dense'],false)
  const cluster={m2:{...market.series.m2,points:[['2019-12-31',100],['2020-01-01',200],
    ...market.series.m2.points.slice(48)]}}
  const dense=elements('m2',cluster)
  assert.equal(dense.find(node=>node?.props?.className==='historyYearAxis').props['data-dense'],true)
  assert.deepEqual(render(dense.find(node=>node?.props?.['aria-label']==='横轴观测年份'))
    .filter(v=>typeof v==='string'),['2019','2020','2025','2026'])
  assert.match(classText(nodes,'historySpan'),/实际 70 期.*2021-01-01 至 2026-10-01.*十亿美元/)
  const daily=find(elements('tga'),Chart)
  assert.deepEqual(daily.dates.map(format(daily,'xAxis')),daily.dates)
  const sameYear=find(elements('globalm2'),Chart)
  assert.equal(format(sameYear,'xAxis')(sameYear.dates[0]),'09/24')
  const cpi=find(elements('cpi'),Chart)
  assert.equal(cpi.formatValue(3.7),'3.7%')
})

test('C05: Atlas does not draw invented history for one observation or a disclosure-only indicator',()=>{
  const id='m2',point=market.series[id].points.at(-1),m={[id]:{...market.series[id],points:[point]}}
  const one=elements(id,m), absent=elements(id,{})
  assert.equal(find(one,Chart),undefined)
  assert(!one.some(n=>n?.props?.className==='historyYearAxis'))
  assert.match(classText(one,'historySpan'),/实际 1 期.*2026-10-01.*十亿美元/)
  assert(one.includes('仅有一次观测，无法绘制连续走势。'))
  assert.equal(find(absent,Chart),undefined)
  assert(absent.includes('当前未接入该项数值，点击来源查看原始披露。'))
  assert.equal(find(absent,Source),undefined)
  assert.equal(classText(absent,'historySpan'),'')
  assert(!absent.some(n=>n?.props?.className==='historyReadings'),'an unopened reader adds no controls to an absent Atlas source')
  assert(absent.some(n=>n?.props?.className==='historyChart'),'the stable healthy/absent reader region can retain an already-open reader')

})


function teachingBoundary(nodes){
  return nodes.find(n=>n?.props?.className==='atlasTeaching')
}
test('X04: reading boundaries come from the selected Atlas card, separate from teaching scenarios',()=>{
  for(const [id,other,critical] of [['trends','dvol','不同窗口的 100 不能直接比较'],['dvol','trends','本身不区分方向']]){
    const nodes=elements(id),metric=atlas.find(m=>m.id===id),previous=atlas.find(m=>m.id===other)
    const disclosure=nodes.find(n=>n?.props?.className==='atlasReading')
    assert.equal(disclosure?.type,'details');assert.equal(disclosure.props.key,id)
    assert.equal(find(render(disclosure),'summary')?.children[0],'本指标的解读边界')
    const copy=render(disclosure).filter(v=>typeof v==='string')
    assert(copy.includes(metric.exception)&&copy.includes(metric.verify)&&copy.includes(metric.invalid))
    assert(copy.some(v=>v.includes(critical)))
    assert(!copy.includes(previous.exception)&&!copy.includes(previous.verify)&&!copy.includes(previous.invalid))
    const teaching=teachingBoundary(nodes)
    assert.equal(teaching.props['aria-label'],'独立教学情境')
    assert.equal(teaching.props['aria-describedby'],'atlas-teaching-scope')
    assert.equal(find(render(teaching),Scenario).focus,id)
    assert(!render(teaching).includes(metric.exception))
  }
})

test('X04: missing reading guidance stays absent without borrowing another indicator or hiding the source',()=>{
  const real=atlas.find(m=>m.id==='trends')
  const open=metric=>render(createAtlas({...atlasAPI,indicators:[metric]})({
    m:{},focus:metric.id,go,selectIndicator:go,
  }))
  const none=open({...real,exception:undefined,verify:null,invalid:'  '})
  assert(!none.some(n=>n?.props?.className==='atlasReading'))
  assert(none.includes('当前未接入该项数值，点击来源查看原始披露。'))
  assert(none.some(n=>n?.type==='a'&&n.props.href===real.url))
  const one=open({...real,exception:undefined,verify:real.verify,invalid:42})
  const copy=render(one.find(n=>n?.props?.className==='atlasReading')).filter(v=>typeof v==='string')
  assert.deepEqual(copy,['本指标的解读边界','如何交叉核对',real.verify])
  assert.equal(find(render(teachingBoundary(one)),Scenario).focus,'trends')
})

test('zero matches unmount the old graph and lesson without changing the selected metric',()=>{
  const metric=atlas.find(m=>m.id==='corecpi')
  const state={atlasQuery:'no-results-304981',atlasGroup:'全部'}
  const filtered=createAtlas({...atlasAPI,useValue:key=>[state[key],v=>{state[key]=v}]})
  const show=()=>render(filtered({m:market.series,focus:metric.id,go,selectIndicator:assert.fail}))
  const empty=show()
  assert(empty.includes('上次查看') && empty.includes(metric.name))
  assert(!find(empty,Chart) && !find(empty,Scenario) && !find(empty,Source))
  empty.find(n=>n?.props?.className?.includes('clearFilter')).props.onClick()
  const restored=show()
  assert.equal(find(restored,Chart).labels[0],metric.name)
  assert(find(restored,Scenario))
  assert(restored.some(n=>n?.props?.['aria-pressed']===true && n.props.children.includes(metric.name)))
})

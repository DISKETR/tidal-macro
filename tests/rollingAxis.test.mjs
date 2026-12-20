import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import {readMarketSeries} from '../ui/market.js'
import {comparisonInputs} from '../ui/observation.js'
import {comparisonState,paired,readRoute} from '../ui/state.js'
import {correlationText,rollingCorrelationAxes,rollingExtent} from '../ui/rollingCorrelation.js'
import {numericTick} from '../ui/historyAxes.js'
import {cohortClock,cohortMarket} from './chartCohortFixture.mjs'
import {hookFixture} from './reactHookFixture.mjs'

const html=readFileSync('public/index.html','utf8')
const start='/* TIDAL_UI_START */',end='/* TIDAL_UI_END */'
const ui=html.slice(html.indexOf(start)+start.length,html.indexOf(end))
const name='[A-Za-z_$][A-Za-z0-9_$]*'
const comparisonFactories=[...ui.matchAll(new RegExp(
  `function (${name})\\(\\{React:${name},Chart:${name},ChartDialog:${name},Source:${name},CompareIcon:${name},events:${name}\\}\\)\\{`,'g'))]
assert.equal(comparisonFactories.length,1,'locate exactly one shipped comparison factory')
const factory=comparisonFactories[0][1]
const exportOffset=ui.lastIndexOf('return ')
const compiled=ui.slice(0,exportOffset)+'return {createComparison:'+factory+'};})();\nexport const {createComparison}=TidalUI;'
const {createComparison}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'))
Error.stackTraceLimit=3
const empty=()=>null
// The generated component is a snapshot; later tests mount the actual
// renderer independently. Snapshot hooks get identities, not a DOM commit.
const hooks=hookFixture()
const React={Fragment:Symbol('fragment'),createElement:(type,props,...children)=>({type,props:{...props,children}}),
  useMemo:fn=>fn(),useState:hooks.useState,useRef:()=>({current:null}),
  useEffect:hooks.useEffect,useId:hooks.useId,useLayoutEffect:hooks.useLayoutEffect}
const find=(node,predicate)=>{
  if(Array.isArray(node)) {
    for(const child of node) {const hit=find(child,predicate);if(hit)return hit}
    return null
  }
  if(!node || !node.props)return null
  if(predicate(node))return node
  if(typeof node.type==='function')return find(hooks.snapshot(()=>node.type(node.props)),predicate)
  return find(node.props.children,predicate)
}
function actualRollingProps(url='#cross/m2?days=1825&assets=btc%2Cm2&window=20') {
  const data=JSON.parse(readFileSync(process.env.TIDAL_NAV_STORE
    ? process.env.TIDAL_NAV_STORE+'/market.json' : 'public/store/market.json','utf8'))
  const m=readMarketSeries(data),now=Date.parse(data.asOf)+1000
  const selection=comparisonState(...readRoute(url),m)
  const Chart=()=>null
  const Comparison=createComparison({React,Chart,Source:empty,CompareIcon:empty,events:[]})
  const shown=hooks.snapshot(()=>Comparison({m,now,selection,full:true,focus:selection.assets[1],go:empty,update:empty}))
  const plot=find(shown,n=>n.type===Chart&&n.props.labels?.[0]==='滚动相关系数')
  const pair=paired(comparisonInputs(m,selection.assets,now).series,selection.assets,selection)
  assert(plot)
  assert.deepEqual(plot.props.dates,pair.dates)
  assert.deepEqual(plot.props.values,[pair.rolling])
  return {plot:plot.props,pair,shown,asOf:data.asOf}
}
function legacyChart() {
  const only=(open,close)=>{
    const at=html.indexOf(open)
    assert(at>=0&&at===html.lastIndexOf(open),'exact inline script boundary '+open)
    const first=at+open.length,last=html.indexOf(close,first)
    assert(last>first)
    return html.slice(first,last)
  }
  const vendor=only('<script id="tidal-chart-runtime" type="module">','</script>')
  const module=only('<script type="module">','</script>')
  const chart=module.slice(module.indexOf(end)).match(/indicators:\w+, Chart:(\w+)/)[1]
  const slot={}
  const document={
    getElementById(id){ assert.equal(id,'tidal-chart-runtime');return slot },
    createElement:()=>null,
  }
  // Use the actual two shipped modules and the same one-time script-node
  // handoff. No mock engine, no external file, no eager registration.
  vm.runInNewContext(vendor,{document,setTimeout,clearTimeout,performance})
  assert.equal(typeof Object.getOwnPropertyDescriptor(slot,'tidalChartFactory')?.value,'function')
  const source=module.slice(0,module.indexOf('function h3('))
    .replace('document.getElementById("tidal-market").textContent',"'{}'")
  assert(source.includes('/* TIDAL_CHART_ADAPTER_START */'),'use the actual shipped lazy renderer')
  const realm=vm.createContext({document,setTimeout,clearTimeout,performance})
  const library=vm.runInContext(source+'\n'+ui+'\n;N6=TidalUI.events;({render:'+chart+',engine:pD,events:N6})',realm,{timeout:5000})
  assert.equal(Object.hasOwn(slot,'tidalChartFactory'),false)
  return library
}

test('C05 rolling chart retains all actual dates, gaps and r values and identifies years in the built UI',()=>{
  const {plot,pair,shown,asOf}=actualRollingProps()
  assert(pair.rollingDates.length>=35)
  assert.equal(typeof plot.axes,'function','rolling plot must opt in to readable date and numeric axes')
  assert.equal(typeof plot.formatValue,'function','rolling tooltip must preserve the actual r')
  const axes=plot.axes({data:plot.dates},{scale:true})
  const expectedDates=plot.dates.filter((d,index)=>axes.xAxis.axisLabel.interval(index,d))
  const marks=expectedDates.map(d=>axes.xAxis.axisLabel.formatter(d).slice(0,4))
  assert.deepEqual(marks,[...new Set(pair.dates.map(d=>d.slice(0,4)))])
  const yearIndex=find(shown,n=>n.props['aria-label']==='滚动图横轴观测年份')
  assert.deepEqual(yearIndex?.props.children.flat().map(item=>item.props.children[0]),marks)
  assert.deepEqual([pair.count,pair.rollingDates.length],asOf==='2026-12-16T02:56:02Z' ? [57,38] : [pair.dates.length-1,pair.dates.length-20])
  console.log('BTC/M2 '+asOf+': '+pair.dates.length+' common observations, '+pair.count+' pairs, '+pair.rollingDates.length+' windows, years '+marks.join('/'))
  assert.deepEqual(plot.values[0].map(plot.formatValue).filter(x=>x!=='—').map(Number),pair.rolling.filter(Number.isFinite))
})

test('C05 actual single-file ECharts wrapper renders unique numeric ticks near both correlation limits',()=>{
  const {plot}=actualRollingProps(),{render,engine}=legacyChart()
  for(const sign of [-1,1]){
    const dates=plot.dates.slice(-26)
    const values=[dates.map((_,i)=>sign*(.99999882+4.6e-8*i))]
    const extent=rollingExtent(values[0])
    const {option}=render({...plot,dates,values,axes:(x,y)=>rollingCorrelationAxes(x,y,extent)}).props
    assert.deepEqual(option.series[0].data,values[0])
    assert(option.yAxis.min<=Math.min(...values[0]) && option.yAxis.max>=Math.max(...values[0]))
    const tooltip=option.series[0].tooltip.valueFormatter
    assert.equal(Number(tooltip(values[0][0])),values[0][0])
    assert.notEqual(Number(tooltip(values[0][0])),sign)
    for(const width of [245,650]){
      const chart=engine(null,null,{renderer:'svg',ssr:true,width,height:170})
      chart.setOption({animation:false,grid:{top:16,right:20,bottom:24,left:55},...(option)})
      const svg=chart.renderToSVGString()
      const labels=[...svg.matchAll(/<text([^>]*)>(.*?)<\/text>/g)].filter(m=>m[1].includes('text-anchor="end"')).map(m=>m[2])
      assert(labels.length>=2,svg.slice(-500))
      assert.equal(new Set(labels).size,labels.length)
      assert(labels.every(x=>Number.isFinite(Number(x))))
      console.log(width+' SVG '+sign+': '+labels.join(' / ')+'; exact tooltip '+tooltip(values[0][0]))
      chart.dispose()
    }
  }
})

const oneUlp=1-Number.EPSILON/2
const closeToOne=Array.from({length:26},(_,i)=>i===25?1:.99999882+4.6e-8*i)
const matrix=[
  ['archived BTC/M2 with gap and five years',null],
  ['ordinary crossing zero',[-.6,-.2,0,.37,.55]],
  ['narrow upper range including +1',closeToOne],
  ['narrow lower range including −1',closeToOne.map(x=>-x)],
  ['full theoretical range',[-1,-.4,0,.25,1]],
  ['flat −1',[-1,-1,-1]],
  ['flat zero',[0,0,0]],
  ['flat +1',[1,1,1]],
  ['one ULP below +1',[oneUlp,1]],
  ['one ULP above −1',[-1,-oneUlp]],
  ['subnormal crossing zero',[-Number.MIN_VALUE,0,Number.MIN_VALUE]],
  ...[1e-18,1e-21,1e-200,Number.MIN_VALUE].flatMap(scale=>[-1,1].map(sign=>
    ['same-sign near zero '+sign+' × '+scale,[1,2,3].map(m=>sign*m*scale)])),
  ['one ULP at a positive tiny value',[1e-21,1.0000000000000001e-21]],
  ['one ULP at a negative tiny value',[-1e-21,-1.0000000000000001e-21]],
  ['nulls remain gaps',[-.55,null,-.15,.45,null,.65]],
]
const publicDates=n=>n===2 ? ['2025-10-01','2026-10-01']
  : Array.from({length:n},(_,i)=>new Date(Date.UTC(2022,8+i*2,1)).toISOString().slice(0,10))
let library
for(const [label,synthetic] of matrix) {
  test('C05 bounded SVG: '+label,()=>{
    library ||= legacyChart()
    let plot,pair,asOf
    if(!synthetic) ({plot,pair,asOf}=actualRollingProps())
    else {
      const limits=rollingExtent(synthetic)
      assert(limits)
      plot={dates:publicDates(synthetic.length),values:[synthetic],labels:['滚动相关系数'],h:170,
        formatValue:numericTick,
        axes:(x,y)=>rollingCorrelationAxes(x,y,limits)}
    }
    const raw=plot.values[0], finite=raw.filter(Number.isFinite)
    const minimum=Math.min(...finite),maximum=Math.max(...finite)
    const expected=rollingExtent(raw)
    const target=library.render(plot).props.option
    assert.deepEqual(target.xAxis.data,plot.dates)
    assert.deepEqual(target.series[0].data,raw)
    assert(!target.series[0].connectNulls)
    assert.deepEqual([target.yAxis.min,target.yAxis.max],[expected.min,expected.max])
    if(minimum!==-1 || maximum!==1) assert(expected.max-expected.min<2)
    if(!synthetic) {
      assert.deepEqual(raw,pair.rolling)
      if(asOf==='2026-12-16T02:56:02Z') assert.deepEqual([raw.length,pair.count,pair.rollingDates.length],[58,57,38])
    }
    const tooltip=target.series[0].tooltip.valueFormatter
    assert.deepEqual(finite.map(v=>Number(tooltip(v))),finite)
    const widths=[245,650]
    for(const width of widths){
      const canvas=library.engine(null,null,{renderer:'svg',ssr:true,width,height:170})
      try {
        canvas.setOption({animation:false,grid:{top:16,right:20,bottom:24,left:55},...target})
        const axes=canvas.getModel()
        const axis=axes.getComponent('yAxis').axis
        const domain=Array.from(axis.scale.getExtent()), ticks=Array.from(axis.scale.getTicks(),tick=>tick.value)
        assert.deepEqual(domain,[expected.min,expected.max],label)
        assert(domain[0]>=-1 && domain[1]<=1 && domain[0]<=minimum && domain[1]>=maximum)
        assert(domain[1]>domain[0])
        assert(ticks.length>=2 && ticks.every((v,i)=>v>=domain[0] && v<=domain[1] && (!i||v>ticks[i-1])),JSON.stringify(ticks))
        const xLabels=Array.from(axes.getComponent('xAxis').axis.getViewLabels(),mark=>mark.formattedLabel)
        assert.equal(new Set(xLabels).size,xLabels.length)
        assert(xLabels.length>=2 && xLabels.every(d=>/^\d{4}[-\n]\d\d/.test(d)),JSON.stringify(xLabels))
        const pixels=[minimum,maximum].map(value=>canvas.convertToPixel({yAxisIndex:0},value))
        assert(pixels.every(Number.isFinite))
        if(minimum!==maximum) assert(pixels[0]>pixels[1],JSON.stringify(pixels))
        const svg=canvas.renderToSVGString()
        const yLabels=[...svg.matchAll(/<text([^>]*)>(.*?)<\/text>/g)]
          .filter(m=>m[1].includes('text-anchor="end"')).map(m=>Number(m[2]))
        assert(yLabels.length>=2 && yLabels.every((v,i)=>Number.isFinite(v)&&v>=domain[0]&&v<=domain[1]&&(!i||v>yLabels[i-1])),
          JSON.stringify({label,width,ticks,yLabels}))
        console.log(label+' @ '+width+'px',JSON.stringify({domain,ticks,yLabels,xLabels,pixels,values:finite.length}))
      } finally {canvas.dispose()}
    }
  })
}

function flowScenario(left,right,dayNumbers=[7,8,9,10,11,14,15],window=5) {
  const days=dayNumbers.map(day=>'2026-12-'+String(day).padStart(2,'0'))
  const snapshot=cohortMarket('complete',6)
  for(const [key,row] of [['etf',left],['ibitFlow',right]]) snapshot.series[key]={
    ...snapshot.series[key],points:row.map((value,i)=>[days[i],value]),
    asOf:days.at(-1),retrievedAt:'2026-12-16T02:41:04Z',
  }
  const m=readMarketSeries(snapshot)
  const selection=comparisonState(...readRoute('#cross/ibitFlow?days=30&assets=etf%2CibitFlow&window='+window),m)
  const Chart=()=>null
  const Comparison=createComparison({React,Chart,Source:empty,CompareIcon:empty,events:[]})
  const shown=hooks.snapshot(()=>Comparison({m,now:cohortClock,selection,full:true,focus:'ibitFlow',update:empty,go:empty}))
  const correlation=find(shown,n=>n.props.className==='panel correlation')
  const rolling=find(correlation,n=>n.type===Chart&&n.props.labels?.[0]==='滚动相关系数')
  const pair=paired(comparisonInputs(m,selection.assets,cohortClock).series,selection.assets,selection)
  return {correlation,rolling,pair}
}
function textOf(node) {
  if(Array.isArray(node)) return node.map(textOf).join('')
  if(typeof node==='string'||typeof node==='number')return node
  return node?.props ? textOf(node.props.children):''
}

test('C05 no rolling readings: keep the real missing/constant explanation and do not invent an axis',()=>{
  assert.equal(rollingExtent([null,NaN,null]),null)
  assert.equal(rollingExtent([1+Number.EPSILON,1]),null)
  const absent=flowScenario([],[])
  const flat=flowScenario(Array(7).fill(2),Array(7).fill(3))
  for(const item of [absent,flat]){
    assert.equal(item.rolling,null)
    assert.equal(item.pair.rollingDates.length,0)
    assert.equal(find(item.correlation,n=>n.props.className==='historyChart rollingPlot'),null)
  }
  assert.match(textOf(absent.correlation),/缺少.*有效读数/)
  assert.match(textOf(flat.correlation),/窗口内缺少变动/)
})

test('C05 one valid window stays a readout; normalize only formatted negative zero',()=>{
  const one=flowScenario([0,...Array(5).fill(3.88),3.8800000000000003],[0,2,2,2,2,2,3])
  assert.equal(one.rolling,null)
  assert.deepEqual(one.pair.rollingDates,['2026-12-15'])
  assert.match(textOf(one.correlation),/仅一个有效窗口，r = 1.000/)
  const tiny=-3.615230e-17
  assert.equal(correlationText(tiny),'0.000')
  assert.equal(correlationText(-.5),'-0.500')
  assert.equal(Number(correlationText(-oneUlp)),-oneUlp)
  assert.equal(correlationText(-1),'-1.000')
})


function assertGapMarkers(plot,wantMarkers,width,resizeTo) {
  library ||= legacyChart()
  const option=library.render(plot).props.option
  const canvas=library.engine(null,null,{renderer:'svg',ssr:true,width,height:170})
  try {
    canvas.setOption({animation:false,...option})
    if (resizeTo) canvas.resize({width:resizeTo,height:220})
    const svg=canvas.renderToSVGString()
    const series=option.series
    assert.equal(series.length,1)
    assert.deepEqual(series[0].data,plot.values[0])
    assert(!series[0].connectNulls)
    assert(!series[0].showSymbol)
    const markers=[...svg.matchAll(/<path ([^>]+)>/g)].map(m=>m[1]).filter(t=>
      t.includes('ecmeta_series_index="0"')&&t.includes('ecmeta_silent="true"')&&
      /d="[^"]*A3 3 /.test(t)&&!t.includes('fill-opacity="0"'))
    assert.equal(markers.length,wantMarkers.length,'every isolated observation must have a visible circle, and no other observation may get one')
    for(const [i,index] of wantMarkers.entries()){
      const transform=markers[i].match(/transform="matrix\([^,]+,[^,]+,[^,]+,[^,]+,([^,]+),([^)]+)\)"/)
      assert(transform,markers[i])
      const marker=transform.slice(1).map(Number)
      const expected=canvas.convertToPixel({seriesIndex:0},[index,plot.values[0][index]])
      assert(marker.every((v,j)=>Math.abs(v-expected[j])<.001),
        JSON.stringify({index,marker,expected}))
    }
    const mainStroke=[...svg.matchAll(/<path ([^>]*stroke-width="2\.25"[^>]*)>/g)][0]?.[1]
    assert(mainStroke,'ordinary series path remains on the chart')
    const path=mainStroke.match(/d="([^"]+)"/)[1]
    const segments=[...path.matchAll(/M[^M]+/g)].map(m=>m[0])
    let length=0
    const expectedLengths=[]
    for(const value of [...plot.values[0],null]) {
      if(Number.isFinite(value)) length++
      else if(length) {expectedLengths.push(length);length=0}
    }
    assert.deepEqual(segments.map(s=>1+(s.match(/L/g)||[]).length),expectedLengths,'gaps must not turn into lines')
    const data=canvas.getModel().getSeriesByIndex(0).getData()
    plot.values[0].forEach((value,index)=>{
      if(!Number.isFinite(value)) return
      assert.equal(Number(series[0].tooltip.valueFormatter(value)),value)
      canvas.dispatchAction({type:'highlight',seriesIndex:0,dataIndex:index})
      assert.equal(data.getItemGraphicEl(index)?.getSymbolType(),'emptyCircle',
        'preserve original temporary hover indicator for both isolated and continuous points')
      canvas.dispatchAction({type:'downplay',seriesIndex:0,dataIndex:index})
    })
  } finally {canvas.dispose()}
}

test('C05 correctly draws two independently eligible ETF/IBIT windows instead of two invisible SVG moves',()=>{
  const days=[1,2,3,4,7,8,9,10,11,14,15]
  const a=[0,1,0,0,0,0,0,0,0,0,1],b=[0,0,1,2,3,4,5,6,7,8,9]
  const {rolling,pair}=flowScenario(a,b,days)
  assert(rolling)
  assert.equal(pair.count,10)
  assert.deepEqual(pair.rollingDates,['2026-12-08','2026-12-15'])
  const reference=[-Math.SQRT1_2,Math.SQRT1_2]
  assert(pair.rolling.filter(Number.isFinite).every((v,i)=>Math.abs(v-reference[i])<1e-15))
  assert.deepEqual(rolling.props.values,[pair.rolling])
  for(const width of [245,650]) assertGapMarkers(rolling.props,[5,10],width)
  const single=flowScenario(a,b,days,10)
  assert.equal(single.rolling,null)
  assert.equal(single.pair.rollingDates.length,1)
  assert.match(textOf(single.correlation),/仅一个有效窗口/)
})

test('C05 gap symbols on the first, internal and last isolated r are independent of neighboring continuous strokes',()=>{
  const raw=[1,null,.2,.44,null,-.17,null,.54,.71,null,-1]
  const props={dates:publicDates(raw.length),values:[raw],labels:['滚动相关系数'],h:170,
    formatValue:numericTick,axes:(x,y)=>rollingCorrelationAxes(x,y,rollingExtent(raw))}
  for(const width of [245,650]) {
    assertGapMarkers({...props,isolatedPointIndices:[0,5,10]},[0,5,10],width)
    assertGapMarkers({...props,isolatedPointIndices:[0,5,10]},[0,5,10],width,width===245?650:245)
    // Existing callers opt out: keep their identical original graphics options.
    assertGapMarkers(props,[],width)
  }
})


test('C05 BTC/EFFR on the published archive exposes the exact r and only its actual isolated date',()=>{
  const {plot,pair,asOf}=actualRollingProps('#cross/effr?days=90&assets=btc%2Ceffr&lag=-1&window=5')
  const isolated=pair.rolling.flatMap((r,i,all)=>Number.isFinite(r)&&!Number.isFinite(all[i-1])&&
    !Number.isFinite(all[i+1])?[i]:[])
  const expected={
    '2026-12-12T17:32:20Z':['2026-12-10',0.5710698882889639],
    '2026-12-16T02:56:02Z':['2026-09-23',-0.31756220366254073],
  }[asOf]
  if(expected) {
    assert.deepEqual([pair.count,pair.rollingDates.length],[60,9])
    assert.deepEqual(isolated.map(i=>[plot.dates[i],plot.values[0][i]]),[expected])
  }
  for(const width of [245,650]) assertGapMarkers(plot,isolated,width)
  console.log('BTC/EFFR '+asOf+': '+pair.count+' pairs, '+pair.rollingDates.length+' windows; visible isolated:',
    isolated.map(i=>plot.dates[i]+' = '+plot.values[0][i]).join(', '))
})

test('C05 keeps markLine event priority and ignores point marks on ordinary bars',()=>{
  library ||= legacyChart()
  const event=library.events.find(e=>e.result&&e.iso)
  assert(event)
  const day=event.iso.slice(0,10)
  const later=new Date(Date.parse(day)+86400000).toISOString().slice(0,10)
  const plot={dates:[day,later],values:[[0,1]],labels:['普通图'],h:170,formatValue:numericTick}
  const option=props=>library.render({...plot,...props}).props.option.series[0]
  const plain=option({marks:true})
  assert.equal(plain.markLine.symbol,'none')
  assert(plain.markLine.data.some(item=>item.xAxis===day&&item.name===event.title))
  assert.deepEqual(option({marks:true,isolatedPointIndices:[0]}),plain)
  const normalBar=option({bar:true}), guardedBar=option({bar:true,isolatedPointIndices:[0]})
  const serial=value=>JSON.stringify(value,(_,part)=>typeof part==='function'?String(part):part)
  assert.equal(serial(guardedBar),serial(normalBar))
  assert.equal(guardedBar.markLine,undefined)
})


test('C05 renderer-safe minimum tick spacing retains the hard bounds and exact vertical coordinates',()=>{
  library ||= legacyChart()
  for(const raw of [[1e-21,2e-21,3e-21],[-1e-21,-2e-21,-3e-21],[.12,.34,.56]]){
    const dates=publicDates(raw.length), limits=rollingExtent(raw)
    const option=library.render({dates,values:[raw],labels:['滚动相关系数'],h:170,
      axes:(x,y)=>rollingCorrelationAxes(x,y,limits),formatValue:numericTick}).props.option
    const {minInterval,...oldYAxis}=option.yAxis
    assert.equal(minInterval,1e-20)
    for(const width of [245,650]){
      const models=[oldYAxis,option.yAxis].map(yAxis=>{
        const canvas=library.engine(null,null,{renderer:'svg',ssr:true,width,height:170})
        try {
          canvas.setOption({animation:false,...option,yAxis})
          const axis=canvas.getModel().getComponent('yAxis').axis
          return {
            extent:Array.from(axis.scale.getExtent()),
            ticks:Array.from(axis.scale.getTicks(),tick=>tick.value),
            ys:raw.map(r=>canvas.convertToPixel({yAxisIndex:0},r)),
          }
        } finally {canvas.dispose()}
      })
      assert.deepEqual(models[1].extent,models[0].extent)
      assert.deepEqual(models[1].ys,models[0].ys)
      if(raw[0]===.12) assert.deepEqual(models[1].ticks,models[0].ticks)
    }
  }
})

test('C05 compiled rolling tooltip gives the exact value its own stable wrapping line',()=>{
  const {plot}=actualRollingProps()
  library ||= legacyChart()
  const tip=library.render(plot).props.option.tooltip
  assert(tip)
  assert.equal(tip.transitionDuration,0)
  assert.match(tip.extraCssText,/inline-size:min\(50%,11rem\)/)
  assert.match(tip.extraCssText,/white-space:normal;overflow-wrap:anywhere/)
  const date='2026-09-23'
  for(const value of [-0.31756220366254073,-1+Number.EPSILON/2,1-Number.EPSILON/2,Number.MIN_VALUE]){
    const content=tip.formatter([{axisValue:date,value}])
    const lines=[...content.matchAll(/<div(?: [^>]+)?>([^<]+)<\/div>/g)].map(m=>m[1])
    assert.deepEqual(lines,[date,'滚动相关系数',String(value)])
  }
  assert.equal(tip.formatter([{axisValue:date,value:null}]).endsWith('—</div>'),true)
  assert.equal(tip.formatter([{axisValue:'<svg>',value:0}]),'')
  const ordinary=library.render({...plot,axes:(xAxis,yAxis)=>({xAxis,yAxis})}).props.option
  assert.equal(ordinary.tooltip,undefined)
})

test('C05 tooltip placement remains inside both chart and the visible part of a mobile viewport',()=>{
  const tooltip=rollingCorrelationAxes({data:['2026-12-15','2026-12-16']},{},rollingExtent([.4,.5])).tooltip
  const layout={viewSize:[342,170],contentSize:[171,78]}
  const div={parentElement:{getBoundingClientRect:()=>({left:24,top:723})}}
  assert.deepEqual(tooltip.position([3,5],null,div,null,layout),[15,17])
  assert.deepEqual(tooltip.position([339,161],null,div,null,layout),[156,71])
  const backup=globalThis.visualViewport
  globalThis.visualViewport={offsetLeft:0,offsetTop:100,width:390,height:740}
  try {
    const newPoint=tooltip.position([339,109],null,div,null,layout)
    assert(newPoint[0]+171<=342)
    assert(newPoint[1]>=0 && newPoint[1]+78<=117,'full content remains above the visible viewport bottom')
  } finally {
    if(backup===undefined) delete globalThis.visualViewport
    else globalThis.visualViewport=backup
  }
})

test('ordinary rolling labels use hundredths; narrow ranges and tooltip readings stay distinguishable',()=>{
  const actual=-0.12795246995440673
  const plot=rollingCorrelationAxes({data:[]},{axisLabel:{color:'#ccc'}},{min:actual,max:.85})
  const labels=plot.yAxis.axisLabel
  assert.equal(labels.color,'#ccc')
  assert.equal(labels.formatter(actual),'-0.13')
  assert.equal(labels.showMinLabel,false)
  assert.equal(labels.formatter(-0),'0.00')
  assert.equal(labels.formatter(-.0001),'0.00')
  assert.equal(labels.formatter(.2),'0.20')
  assert.equal(labels.formatter(null),'—')
  assert(plot.tooltip.formatter([{axisValue:'2026-12-10',value:actual}]).includes(String(actual)))
  for(const raw of [[.9999987,.999999,.9999993],[oneUlp,1],[-1e-21,0,1e-21],[-Number.MIN_VALUE,0,Number.MIN_VALUE]]){
    const format=rollingCorrelationAxes({data:[]},{},rollingExtent(raw)).yAxis.axisLabel.formatter
    const ticks=raw.map(format)
    assert.equal(new Set(ticks).size,raw.length)
    assert.deepEqual(ticks.map(Number),raw)
  }
})

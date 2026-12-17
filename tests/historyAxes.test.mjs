import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {buildSync} from 'esbuild'
import market from '../public/store/market.json' with {type:'json'}
import {historyAxes,historyDateLabel,historyYearMarks,closelySpacedYears,numericTick,availablePeriods} from '../ui/historyAxes.js'
import {currentReadingIndex,findHistoryReading,historyDate,readingAnchor,readingAt} from '../ui/historyReading.js'
import {readMarketSeries} from '../ui/market.js'
import {observation} from '../ui/observation.js'

test('C05: history axes keep unique, monotone labels in the observed supply, liquidity and M2 domains',()=>{
  const representative={
    btcSupply:[20110000,20113000,20116000,20119000,20122000,20125000],
    totaloi:[34000,34500,35000,35500,36000],
    globalm2:[109750,110000,110250,110500,110750,111000],
    m2:[21000,21500,22000,22500,23000,23500],
    funding:[-.00000002,-.00000001,0,.00000001,.00000002],
  }
  const axes=historyAxes({data:market.series.m2.points.slice(-30).map(([d])=>d)},{scale:true,splitNumber:4})
  assert.equal(axes.grid.containLabel,true)
  for (const [key,ticks] of Object.entries(representative)) {
    const labels=ticks.map(axes.yAxis.axisLabel.formatter)
    assert.equal(new Set(labels).size,ticks.length,key)
    assert.deepEqual(labels.map(s=>Number(s.replaceAll(',',''))),ticks,key)
  }
  assert.equal(numericTick(20125516.69598256),'20,125,516.69598256')
  assert.equal(numericTick(0),'0')
})

test('C05: spanning years labels monthly points by year and month without conflating daily dates',()=>{
  const months=market.series.m2.points.map(([d])=>d)
  const monthly=months.map(historyDateLabel(months))
  assert.equal(new Set(monthly).size,months.length)
  assert.deepEqual(monthly.slice(-4),['2026-07','2026-08','2026-09','2026-10'])
  const dates=['2025-12-31','2026-01-01','2026-01-02']
  assert.deepEqual(dates.map(historyDateLabel(dates)),dates)
  const week=['2026-12-08','2026-12-15']
  assert.deepEqual(week.map(historyDateLabel(week)),['12/08','12/15'])
})

test('C05: a four-point history groups all equivalent periods but keeps affected date counts',()=>{
  assert.deepEqual(availablePeriods(4),[{size:4,requests:[30,90,365,1800]}])
  assert.deepEqual(availablePeriods(70),[{size:30,requests:[30]},{size:70,requests:[90,365,1800]}])
  assert.deepEqual(availablePeriods(1800),[30,90,365,1800].map(size=>({size,requests:[size]})))
})


test('C05 L242: cross-year axis explicitly selects one observed date per year, including narrow partial years',()=>{
  const months=market.series.m2.points.map(([day])=>day)
  const dated=historyAxes({data:months},{})
  const labels=dated.xAxis.axisLabel
  assert.equal(dated.xAxis.data,months)
  assert.equal(labels.hideOverlap,true)
  assert.deepEqual(months.filter((day,index)=>labels.interval(index,day)).map(labels.formatter),
    ['2021\n06','2022\n06','2023\n06','2024\n06','2025\n06','2026\n05'])
  assert.equal(closelySpacedYears(historyYearMarks(months),months.length),false)
  const sparse=['2020-12-31','2021-01-01','2021-02-15','2021-04-15','2021-06-30',
    '2021-07-01','2021-09-01','2021-12-30','2026-01-01']
  const ticks=historyAxes({data:sparse},{}).xAxis.axisLabel
  assert.deepEqual(sparse.filter((day,index)=>ticks.interval(index,day)).map(ticks.formatter),
    ['2020-12-31','2021-06-30','2026-01-01'])
  const clustered=['2020-12-31','2021-01-01','2025-01-01',...months.slice(49)]
  const marks=historyYearMarks(clustered)
  assert.deepEqual(marks.map(({year})=>year),['2020','2021','2025','2026'])
  assert(marks.every(({index,year})=>clustered[index].startsWith(year+'-')))
  assert.equal(closelySpacedYears(marks,clustered.length),true)
  assert.deepEqual(historyYearMarks(['2026-12-08','2026-12-15']),[])
  assert.deepEqual(historyYearMarks(['08:30','09:30']),[])
})

test('X03: date or ordinal reads only the real row, with finite exact values, zero and missing separated',()=>{
  const points=[['2024-02-28',-0],['2024-02-29',0],['2024-03-02',null],['不定期',1e-100],['不定期',-42.1234567890123]]
  assert.equal(findHistoryReading(points,'2024-02-29'),1)
  assert.equal(findHistoryReading(points,'  003 '),2)
  for (const missing of ['2024-02-30','2024-03-01','2024-03-02T00:00:00Z','不定期','-1','0','6','1e0','1.0','']) {
    assert.equal(findHistoryReading(points,missing),-1,missing)
  }
  assert.equal(readingAt(points,0,'%').text,'-0%')
  assert.equal(readingAt(points,1,'%').text,'0%')
  assert.deepEqual(readingAt(points,2,'%'),{index:2,label:'2024-03-02',available:false,text:'缺测',isDate:true})
  assert.equal(readingAt(points,3,'BTC').text,'1e-100 BTC')
  assert.equal(readingAt(points,4,undefined).text,'-42.1234567890123')
  assert.equal(readingAt(points,4).isDate,false)
  assert.equal(readingAt(points,5),null)
  assert.equal(readingAt([],0),null)
  assert.equal(historyDate('2024-2-29'),false)
  assert.equal(historyDate('2023-02-29'),false)
  assert.equal(historyDate('2024-02-29'),true)
  assert.equal(findHistoryReading([points[0],points[0]],points[0][0]),-1)
  const target=readingAnchor(points,1)
  assert.equal(currentReadingIndex(points,target),1)
  assert.equal(currentReadingIndex(points.slice(1).map(r=>[...r]),target),0)
  assert.equal(currentReadingIndex(points.slice(2),target),-1)
  assert.equal(currentReadingIndex([...points,[points[1][0],3]].map(r=>[...r]),target),-1)
  const ambiguous=readingAnchor(points,4)
  assert.equal(currentReadingIndex(points,ambiguous),4)
  assert.equal(currentReadingIndex(points.map(r=>[...r]),ambiguous),-1)
})

function supplyWindow(batch) {
  const series=readMarketSeries(batch)
  return {points:observation('btcSupply',series.btcSupply,Date.parse(batch.asOf)+1000).points.slice(-1800),
    unit:series.btcSupply.unit}
}
test('X03: existing 65-series and supplied 68-series releases resolve their exact 1,800-point supply samples',()=>{
  const cases=[[market,['2022-01-07','18,922,750.0413164 BTC'],['2026-12-11','20,124,054.19613669 BTC'],904,910,1640]]
  // TIDAL_NAV_STORE is the same opt-in frozen public fixture already used
  // by navigation. The committed cold sample is always checked.
  if(process.env.TIDAL_NAV_STORE){
    const sample=JSON.parse(readFileSync(join(process.env.TIDAL_NAV_STORE,'market.json'),'utf8'))
    assert.equal(Object.keys(sample.series).length,68)
    cases.push([sample,['2022-01-10','18,925,418.79130548 BTC'],['2026-12-14','20,125,516.69598256 BTC'],901,907,1637])
  }
  for(const [batch,first,last,mid,neighbor,july] of cases){
    const {points,unit}=supplyWindow(batch)
    assert.equal(points.length,1800)
    for(const [key,date,exact] of [
      ['1',...first],['1800',...last],['2024-06-29','2024-06-29','19,718,771.11694415 BTC'],
      ['2024-07-05','2024-07-05','19,721,321.11691133 BTC'],
      [String(neighbor+1),'2024-07-05','19,721,321.11691133 BTC'],
      ['2026-07-05','2026-07-05','20,052,535.51434563 BTC'],
    ]){
      const reading=readingAt(points,findHistoryReading(points,key),unit)
      assert.equal(reading.label,date,key)
      assert.equal(reading.text,exact,key)
    }
    assert.equal(findHistoryReading(points,'2024-06-29'),mid)
    assert.equal(findHistoryReading(points,'2024-07-05'),neighbor)
    assert.equal(findHistoryReading(points,'2026-07-05'),july)
  }
})

let chartFactory, evidenceFactory
async function readoutModel() {
  if(!chartFactory){
    const {outputFiles:[bundle]}=buildSync({
      stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),
        contents:"export {createHistoryChart} from './ui/historyChart.jsx'; export {createEvidence} from './ui/evidenceView.jsx';"},
      write:false,bundle:true,format:'esm',target:'es2022',
    })
    const built=await import('data:text/javascript;base64,'+Buffer.from(bundle.text).toString('base64'))
    chartFactory=built.createHistoryChart
    evidenceFactory=built.createEvidence
  }
  let state=[],slot=0,key,effects=[]
  const Fragment=Symbol('Fragment'), Chart=Symbol('Chart')
  const React={Fragment,createElement:(type,props,...children)=>({type,props:{...props,children}}),
    useState(initial){
      const i=slot++
      if(!(i in state)) state[i]=initial
      return [state[i],value=>{state[i]=value}]
    },
    useRef(initial){const i=slot++;if(!(i in state)) state[i]={current:initial};return state[i]},
    useLayoutEffect(fn){effects.push(fn)},
  }
  const {HistoryChart}=chartFactory(React,Chart)
  const all=node=>Array.isArray(node) ? node.flatMap(all) :
    node?.props ? [node,...all(node.props.children)] : [node]
  const text=node=>all(node).filter(v=>typeof v==='string'||typeof v==='number').join('')
  return props=>{
    const nodes=all(HistoryChart(props))
    const readout=nodes.find(n=>typeof n?.type==='function')
    assert(readout,'HistoryChart should expose the scoped readout beside, not inside, the existing chart')
    if(readout.props.key!==key){key=readout.props.key;state=[]}
    slot=0
    effects=[]
    const tree=readout.type(readout.props), children=all(tree)
    for(const effect of effects) effect()
    const find=(type,predicate=()=>true)=>children.find(n=>n?.type===type && predicate(n.props))
    const byClass=name=>children.find(n=>n?.props?.className===name)
    const range=()=>find('input',p=>p.type==='range')
    return {tree,children,chart:nodes.find(n=>n?.type===Chart)?.props,
      toggle:open=>tree.props.onToggle({currentTarget:{open}}),
      read:()=>text(byClass('historyExact')), note:()=>text(byClass('historyReadingNotice')),
      summary:find('summary'), range,lookup:find('input',p=>p.type==='text'),
      controls:children.filter(n=>['input','button','form'].includes(n?.type)).map(n=>[n.type,n.props.type ?? 'submit',n.props.key]),
      ordinal:value=>range().props.onChange({target:{value:String(value)}}),
      edit:value=>find('input',p=>p.type==='text').props.onChange({target:{value}}),
      submit:()=>{let calls=0;find('form').props.onSubmit({preventDefault:()=>{calls++}});assert.equal(calls,1)},
      button:label=>find('button',p=>text(p.children)===label),
    }
  }
}

test('X03: compiled HistoryChart readout opens with one row, accepts native range and lookup, preserves plotted inputs',async()=>{
  const render=await readoutModel(), {points,unit}=supplyWindow(market)
  const params={points,period:1800,seriesId:'btcSupply',label:'比特币供应量',unit}
  const closed=render(params)
  assert.equal(closed.summary.props['aria-label'],'逐期核对：比特币供应量')
  assert.equal(closed.read(),'')
  assert.equal(closed.range(),undefined)
  assert.deepEqual(closed.chart.dates,points.map(([d])=>d))
  assert.deepEqual(closed.chart.values,[points.map(([,v])=>v)])
  closed.toggle(true)
  const open=render(params)
  assert.equal(open.children.filter(n=>n?.type==='time').length,1)
  assert(open.children.length<70,'one rendered reading and fixed-size controls, not 1800 DOM options')
  assert.equal(open.read(),'2026-12-11 · 第 1800 / 1800 期 · 20,124,054.19613669 BTC')
  assert.deepEqual([open.range().props.min,open.range().props.max,open.range().props.value],[1,1800,1800])
  open.ordinal(1) // native Home
  assert.equal(render(params).range().props['aria-valuetext'],'2022-01-07 · 第 1 / 1800 期')
  assert.equal(render(params).button('上一期').props['aria-disabled'],true)
  render(params).button('上一期').props.onClick()
  assert.match(render(params).read(),/^2022-01-07/)
  render(params).ordinal(2) // native ArrowRight
  assert.match(render(params).read(),/^2022-01-08 .* 第 2 \/ 1800 期/)
  render(params).edit('2024-06-29')
  render(params).submit()
  assert.equal(render(params).read(),'2024-06-29 · 第 905 / 1800 期 · 19,718,771.11694415 BTC')
  render(params).edit('2024-02-30')
  render(params).submit()
  assert.match(render(params).note(),/没有可唯一定位的观测.*仍显示原选读数/)
  assert.match(render(params).read(),/^2024-06-29/)
  render(params).button('末期').props.onClick()
  assert.match(render(params).read(),/^2026-12-11/)
  assert.equal(render(params).note(),'')
  render(params).button('上一期').props.onClick()
  const reading=render(params).read()
  assert.match(reading,/第 1799 \/ 1800 期/)
  render(params).toggle(false)
  assert.equal(render(params).range(),undefined)
  render(params).toggle(true)
  assert.equal(render(params).read(),reading)
  const reopened=render(params)
  assert.deepEqual(reopened.chart.dates,closed.chart.dates)
  assert.deepEqual(reopened.chart.values,closed.chart.values)
  assert.equal(reopened.chart.axes,closed.chart.axes)
  assert.equal(reopened.chart.formatValue(points[0][1]),closed.chart.formatValue(points[0][1]))
})

test('X03: explicit latest selection survives changing releases only by a unique date; identities never leak',async()=>{
  const render=await readoutModel(),old=[['2026-11-01',0],['2026-12-01',1.23456789]]
  let p={points:old,period:90,seriesId:'cpi',label:'同比',unit:'%'}
  render(p).toggle(true)
  render(p).edit('2026-12-01')
  render(p).submit()
  const controls=render(p).controls
  p={...p,points:[['2026-12-01',1.23456781],['2027-01-01',2.3]]}
  assert.equal(render(p).read(),'2026-12-01 · 第 1 / 2 期 · 1.23456781%')
  assert.equal(render(p).range().props.min,1,'Home stays the first true observation when selected')
  p={...p,points:p.points.slice(0,1)}
  assert.equal(render(p).read(),'2026-12-01 · 第 1 / 1 期 · 1.23456781%')
  assert.deepEqual(render(p).controls,controls)
  assert.deepEqual([render(p).range().props.min,render(p).range().props.max,render(p).range().props.value],[1,1,1])
  assert.equal(render(p).range().props['aria-disabled'],true)
  p={...p,points:[...p.points,['2027-01-01',2.3]]}
  p={...p,points:[p.points[1]]}
  assert.match(render(p).read(),/^原选观测已不在本窗口/)
  assert.deepEqual(render(p).controls,controls)
  assert.deepEqual([render(p).range().props.min,render(p).range().props.max,render(p).range().props.value],[0,1,0])
  assert.match(render(p).range().props['aria-valuetext'],/^未选定/)
  render(p).ordinal(0)
  assert.match(render(p).read(),/^原选观测已不在本窗口/)
  render(p).submit()
  assert.match(render(p).note(),/此日期没有可唯一定位的观测/)
  p={...p,points:[]}
  assert.match(render(p).read(),/^本窗口暂无观测/)
  assert.deepEqual(render(p).controls,controls)
  assert.deepEqual([render(p).range().props.min,render(p).range().props.max,render(p).range().props.value],[0,0,0])
  assert.equal(render(p).range().props['aria-disabled'],true)
  assert.equal(render(p).lookup.props.readOnly,true)
  assert.equal(render(p).lookup.props.value,'2026-12-01')
  assert.equal(render(p).button('首期').props['aria-disabled'],true)
  render(p).edit('2027-01-01')
  render(p).submit()
  render(p).button('首期').props.onClick()
  assert.equal(render(p).lookup.props.value,'2026-12-01')
  assert.equal(render(p).note(),'')
  p={...p,points:[...old.map(row=>[...row]),['2027-01-01',3]]}
  assert.equal(render(p).read(),'2026-12-01 · 第 2 / 3 期 · 1.23456789%')
  assert.equal(render(p).note(),'','a fresh matching release clears the old missing-date warning')
  assert.deepEqual(render(p).controls,controls)
  p={...p,points:[old[0],p.points.at(-1)]}
  assert.equal(render(p).range().props.value,0)
  render(p).ordinal(1) // an explicit new selection wins over any future recovery
  p={...p,points:[...old.map(row=>[...row]),['2027-01-01',3]]}
  assert.equal(render(p).read(),'2026-11-01 · 第 1 / 3 期 · 0%')
  p={...p,seriesId:'corecpi',points:[['报告甲',-7.00200000001]]}
  assert.equal(render(p).read(),'')
  render(p).toggle(true)
  assert.equal(render(p).read(),'报告甲 · 第 1 / 1 期 · -7.00200000001%')
  assert.equal(render(p).children.filter(n=>n?.type==='time').length,0)
  assert.equal(render(p).chart,undefined,'a precise single reading is not a manufactured continuous graph')
  p={...p,period:30}
  assert.equal(render(p).read(),'')
  assert.equal(render({...p,seriesId:'missing',points:[]}).tree,null)
})

test('X03: an offered collapsed summary survives a passive gap without exposing an absent cold reader',async()=>{
  const render=await readoutModel()
  const params={points:[],period:1800,seriesId:'btcSupply',label:'比特币供应量',unit:'BTC',showEmpty:false}
  assert.equal(render(params).summary,undefined)
  const ready={...params,points:[['2026-12-11',20124054.19613669]]}
  const offered=render(ready)
  assert.equal(offered.summary.type,'summary')
  const missing=render(params)
  assert.equal(missing.summary.type,'summary')
  assert.equal(missing.read(),'','the region does not open without a reader action')
  missing.toggle(true)
  assert.match(render(params).read(),/本窗口暂无观测/)
  assert.equal(render(ready).read(),'2026-12-11 · 第 1 / 1 期 · 20,124,054.19613669 BTC')
  assert.equal(render({...params,seriesId:'gold'}).summary,undefined)
  assert.equal(render({...params,period:30}).summary,undefined)
})

test('X03: true ordinary asset shell keeps the same chart slot on whole-series loss and never falls back to BTC',async()=>{
  await readoutModel() // load actual unminified app components through esbuild
  const markup=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const raw=markup.slice(markup.indexOf('function bj('),markup.indexOf('var Cj='))
  assert.match(raw,/views.HistoryChart/)
  const fragment=Symbol('Fragment'), Chart=Symbol('Chart'), Span=Symbol('Source'), HistoryPeriods=Symbol('Periods')
  const jsx=(type,props)=>({type,props})
  const views={useValue:()=>[1800,()=>{}],HistoryChart:Chart,HistoryPeriods}
  const OriginalAsset=new Function('k','views','h3','s9','K2',raw+';return bj')(
    {jsx,jsxs:jsx,Fragment:fragment},views,Span,[{id:'btcSupply'}],String)
  const effect=[],saved={current:null}
  const React={Fragment:fragment,createElement:(type,p,...children)=>jsx(type,{...p,children}),
    useRef:()=>saved,useLayoutEffect:fn=>effect.push(fn)}
  const {Asset}=evidenceFactory({React,OriginalAsset})
  const all=node=>Array.isArray(node) ? node.flatMap(all) :
    node?.props ? [node,...all(node.props.children)] : [node]
  const text=node=>all(node).filter(v=>typeof v==='string'||typeof v==='number').join('')
  const series=readMarketSeries(market)
  const savedHistory=globalThis.history
  try {
    globalThis.history={state:{tidalEntry:'visit-a'}}
    const now=Date.parse(market.asOf)+1000
    const draw=(m,key='btcSupply',query='')=>{
      const top=Asset({m,focus:key,query,now,selection:{days:7,assets:['btc','nasdaq','gold','usd'],hidden:[]},syncMarket(){}})
      for(const apply of effect.splice(0)) apply()
      if(top.type!==OriginalAsset) return {top}
      const body=OriginalAsset(top.props)
      const chart=body.props.children.find(n=>n?.type===Chart)
      return {top,body,chart,chartIndex:body.props.children.indexOf(chart),caption:text(body)}
    }
    const ready=draw(series)
    const {btcSupply:omitted,...rest}=series
    const gone=draw(rest)
    const listsEmpty=draw({...series,btcSupply:{...omitted,points:[]}})
    for (const miss of [gone,listsEmpty]){
      assert.equal(miss.top.type,ready.top.type)
      assert.equal(miss.top.props.key,ready.top.props.key)
      assert.equal(miss.chartIndex,ready.chartIndex)
      assert.deepEqual(miss.chart.props.points,[])
      assert.equal(miss.chart.props.unit,undefined)
      assert.equal(miss.chart.props.seriesId,'btcSupply')
      assert.equal(miss.chart.props.period,1800)
      assert.equal(miss.chart.props.showEmpty,false)
      assert.match(miss.caption,/比特币供应量 · 快照暂缺.*暂无可核对的读数或变化.*重新同步行情/)
      assert.doesNotMatch(miss.caption,/导出|与 BTC 比较/)
      assert(!all(miss.body).some(n=>n?.type===Span))
    }
    assert.match(listsEmpty.caption,/本批未收录此标的的有效观测/)
    assert.match(gone.caption,/本批未收录此标的，/)
    assert.equal(draw(series).chartIndex,ready.chartIndex)
    assert.equal(draw(series).chart.props.points.at(-1)[1],20124054.19613669)

    const key='newValidLine', legit={...omitted,name:'本次已识别指标'}
    assert.notEqual(draw(rest,key).top.type,OriginalAsset,'a cold unrecognized URL is not authorized')
    assert.equal(draw({...rest,[key]:legit},key).chart.props.label,legit.name)
    assert.equal(draw(rest,key).chart.props.label,legit.name)
    const malformed=draw({...rest,[key]:{...legit,name:'不可替换标签',source:''}},key)
    assert.equal(malformed.chart.props.label,legit.name)
    assert.deepEqual(malformed.chart.props.points,[])
    globalThis.history.state={tidalEntry:'visit-b'}
    assert.notEqual(draw(rest,key).top.type,OriginalAsset,'a different visit may not borrow a former dynamic ID')
    assert.notEqual(draw(rest,'__proto__').top.type,OriginalAsset)
  } finally {globalThis.history=savedHistory}
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import marketFile from '../public/store/market.json' with {type:'json'}
import {readMarketSeries} from '../ui/market.js'
import {comparisonInputs} from '../ui/observation.js'
import {comparisonState,paired} from '../ui/state.js'
import {comparisonDeclaredUnit,comparisonIssues} from '../ui/compareReadiness.js'
import {fmt} from '../lib/research.ts'

// Render the actual two comparison components, with inert hooks and a Chart
// sentinel. No browser or simulated math; the props and DOM text are verified.
const {outputFiles:[compiled]}=await build({
  stdin:{contents:"export {createComparison} from './ui/comparison.jsx'",
    resolveDir:fileURLToPath(new URL('../',import.meta.url))},
  write:false,bundle:true,format:'esm',target:'es2022',
})
const {createComparison}=await import('data:text/javascript;base64,'+Buffer.from(compiled.text).toString('base64'))
const React={Fragment:Symbol('fragment'),createElement:(type,props,...children)=>({type,props:{...props,children}}),
  useState:value=>[typeof value==='function'?value():value,()=>{}],
  useRef:current=>({current}),useMemo:read=>read(),useLayoutEffect:()=>{}}
const Chart=()=>null
const Icon=()=>null
const Compare=createComparison({React,Chart,ChartDialog:Icon,Source:Icon,CompareIcon:Icon})
function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (node==null || typeof node==='boolean') return []
  if (typeof node!=='object') return [node]
  if (typeof node.type==='function' && node.type!==Chart && node.type!==Icon) return elements(node.type(node.props))
  return [node,...elements(node.props.children)]
}
function withClass(node,token){return elements(node).find(n=>n?.props?.className?.split(' ').includes(token))}
function content(node){return elements(node).filter(n=>typeof n==='string'||typeof n==='number').join('')}
function withType(node,type){return elements(node).find(n=>n?.type===type)}
const now=Date.parse(marketFile.asOf)+1000
const full=readMarketSeries(marketFile)
const state=(keys,days=7)=>comparisonState('cross',keys[1]||'','days='+days+'&assets='+encodeURIComponent(keys.join(',')),full)
const node=(market,selection,clock=now)=>Compare({m:market,now:clock,full:true,selection,go:()=>{},update:()=>{}})
const edit=(key,patch)=>{
  const value={...full[key]}
  patch(value)
  return {...full,[key]:value}
}
function checkPaused(input,selection,missing,clock=now){
  const view=node(input,selection,clock)
  const main=withClass(view,'compare'), correlation=withClass(view,'correlation')
  const basis=content(withClass(main,'chartBasis')), pair=content(correlation)
  assert.match(basis,/口径待核实/)
  assert.doesNotMatch(basis,/累计涨跌幅|标准分|首日为基准/)
  if(missing) assert.match(basis,/0 个共同观测日/)
  assert.equal(withType(main,Chart),undefined,'an unavailable main plot is not drawn')
  assert.equal(withClass(main,'dailyReader'),undefined)
  assert.match(content(main),missing?/缺少.*有效读数/:/口径待核实/)
  assert.match(content(withClass(correlation,'coefficient')),/全段 r = —.*有效配对 0 组/)
  assert.match(pair,/口径待核实/)
  assert.doesNotMatch(pair,/一阶差分|收益率|相邻差值|百分点|当期净流量/)
  assert.equal(withType(correlation,Chart),undefined)
}

test('C04a: the frozen BTC/CPI link never changes to a speculative transformation for absent or empty CPI',()=>{
  const selection=state(['btc','cpi'])
  const missing={...full}
  delete missing.cpi
  const empty=edit('cpi',item=>{item.points=[]})
  const onlyMetadata=edit('cpi',item=>{item.points=[[item.asOf,null]]})
  for(const snapshot of [missing,empty,onlyMetadata,{}])checkPaused(snapshot,selection,true)
  for(const snapshot of [empty,onlyMetadata]) {
    const audit=withClass(node(snapshot,selection),'quoteAudit')
    assert.match(content(audit),/快照标注单位：%.*暂无有效读数，不参与计算/)
    assert(elements(audit).some(n=>n?.type===Icon && n.props.id==='cpi' && n.props.m===snapshot),
      'the original declared source stays reachable while the transformation is paused')
  }
  assert.doesNotMatch(content(withClass(node(missing,selection),'quoteAudit')),/快照标注单位：%/)
  const ready=node(full,selection)
  const complete=withClass(ready,'correlation')
  assert.match(content(complete),/一阶差分|相邻差值（百分点）/)
  assert.match(content(withClass(complete,'coefficient')),/全段 r = —.*有效配对 0 组/)
  assert.match(content(withClass(ready,'chartBasis')),/区间标准分/)
})

test('C04a: existing readings without a declared unit, frequency or source are not a calculable mode',()=>{
  const selection=state(['btc','cpi'],365)
  for(const field of ['unit','frequency','source']){
    const missing=edit('cpi',item=>{delete item[field]})
    assert(comparisonInputs(missing,selection.assets,now).series.cpi.points.length>0)
    checkPaused(missing,selection,false)
    checkPaused(edit('cpi',item=>{item[field]='   '}),selection,false)
  }
  const dimensionless=edit('cpi',item=>{item.unit='无量纲'})
  const known=node(dimensionless,selection)
  assert(withType(withClass(known,'compare'),Chart))
  assert.doesNotMatch(content(withClass(known,'chartBasis')),/口径待核实/)
  const realZero=edit('cpi',item=>{item.points=item.points.map(([date])=>[date,0])})
  const zero=node(realZero,selection)
  assert(withType(withClass(zero,'compare'),Chart))
  assert.doesNotMatch(content(withClass(zero,'chartBasis')),/口径待核实/)
})

test('C04a: a missing fourth asset does not change the independently valid first two or their pair count',()=>{
  const selection=state(['btc','nasdaq','gold','cpi'],365)
  const missing=edit('cpi',item=>{delete item.unit})
  const view=node(missing,selection)
  assert.match(content(withClass(view,'chartBasis')),/口径待核实/)
  assert.equal(withType(withClass(view,'compare'),Chart),undefined)
  const pair=selection.assets.slice(0,2), {series}=comparisonInputs(full,pair,now)
  const measured=paired(series,pair,selection)
  assert(measured.count>2)
  const ready=withClass(view,'correlation')
  assert.match(content(withClass(ready,'coefficient')),new RegExp('有效配对 '+measured.count+' 组'))
  assert.match(content(ready),/收益率/)
  assert.doesNotMatch(content(ready),/口径待核实/)
  const hidden=node(missing,{...selection,hidden:['cpi']})
  assert(withType(withClass(hidden,'compare'),Chart),'unlocked hidden uncalibrated leg is not a visible-input requirement')
  const recovered=node(full,selection)
  const recoveredChart=withType(withClass(recovered,'compare'),Chart)
  assert(recoveredChart)
  assert.equal(recoveredChart.props.unit,'σ')
  assert.equal(recoveredChart.props.labels.length,4)
  assert.equal(content(withClass(withClass(recovered,'correlation'),'coefficient')),content(withClass(ready,'coefficient')))
})

test('C04a: a locked calendar requires the original hidden leg to stay verifiable',()=>{
  const selection=state(['btc','nasdaq','cpi'],365)
  const ready=withType(withClass(node(full,selection),'compare'),Chart)
  assert(ready.props.dates.length>1)
  const query='days=365&assets=btc%2Cnasdaq%2Ccpi&hidden=cpi&chartFrom='+ready.props.dates[0]+
    '&chartTo='+ready.props.dates.at(-1)
  const lock=comparisonState('cross','nasdaq',query,full)
  const unknown=edit('cpi',item=>{delete item.unit})
  const view=node(unknown,lock)
  if(!lock.chartFrom){
    // N has not introduced chart locking. A future C query cannot change its
    // existing unlocked visible-only selection.
    assert.equal(withClass(view,'chartLock'),undefined)
    assert(withType(withClass(view,'compare'),Chart))
    return
  }
  assert.match(content(withClass(view,'chartLock')),/原资产组共同日待核实/)
  assert.match(content(withClass(view,'chartBasis')),/图表口径待核实/)
  assert.equal(withType(withClass(view,'compare'),Chart),undefined)
  assert.doesNotMatch(content(withClass(view,'correlation')),/有效配对 0 组|口径待核实/)
  const restored=withType(withClass(node(full,lock),'compare'),Chart)
  assert.deepEqual(restored.props.dates,ready.props.dates)
  assert.equal(restored.props.labels.length,2)
})


test('C04a: noncanonical leading or trailing metadata stays unverified without modifying it',()=>{
  const item={unit:'%',frequency:'月度',source:'BLS · CUUR0000SA0',points:[['2026-11-01',2.9]]}
  for(const field of ['unit','frequency','source']){
    const value=item[field]
    const blanks=[' ','\t','\u00a0','\u3000','\u0085','\ufeff']
    const invalid=[undefined,null,'',0,...blanks.flatMap(space=>[space,space+value,value+space,space+value+space])]
    for(const input of invalid){
      const supplied={...item,[field]:input}
      assert.deepEqual(comparisonIssues({cpi:supplied},['cpi']),{missing:[],metadata:['cpi']},
        'classification must reject '+field+' '+JSON.stringify(input))
      assert.equal(comparisonDeclaredUnit(supplied),field==='frequency' ? '%' : '')
      assert.equal(supplied[field],input,'the snapshot itself must not be normalized')
    }
  }

  for(const unit of ['%','无量纲','点','倍','分','USD/盎司','十亿美元']){
    const supplied={...item,unit}
    assert.deepEqual(comparisonIssues({cpi:supplied},['cpi']),{missing:[],metadata:[]})
    assert.equal(comparisonDeclaredUnit(supplied),unit)
    assert.equal(comparisonDeclaredUnit({...supplied,frequency:undefined,points:[]}),unit,
      'a real source may declare a unit without authorizing comparison')
    assert.equal(comparisonDeclaredUnit({...supplied,frequency:null,source:' BLS · CUUR0000SA0',points:[]}), '')
  }
  const noUsableCpi=edit('cpi',row=>{row.points=[];delete row.frequency})
  assert.match(content(withClass(node(noUsableCpi,state(['btc','cpi'])),'quoteAudit')),/快照标注单位：%/)
  for(const field of ['unit','source']){
    const malformed=edit('cpi',row=>{row.points=[];row[field]+='\u00a0'})
    assert.doesNotMatch(content(withClass(node(malformed,state(['btc','cpi'])),'quoteAudit')),/快照标注单位：%/)
  }
})

test('C04a: real BTC/CPI retains the rate-difference mode; padding never gives a second coefficient',()=>{
  const paths=[new URL('../public/store/market.json',import.meta.url)]
  if(process.env.TIDAL_NAV_STORE) paths.push(join(process.env.TIDAL_NAV_STORE,'market.json'))
  const reviewedHashes=new Set([
    '23e4ff2ea8f185eea81449f8018aed648dcc541a26b7f975981aa50566ea50ff',
    '6d055f01c866269d4e60a12f7c4986645ca336cbca3dfc5517ed0c7f011190db',
  ])
  for(const path of paths){
    const bytes=readFileSync(path), raw=JSON.parse(bytes), m=readMarketSeries(raw)
    const clock=Date.parse(raw.asOf)+1000
    const selection=comparisonState('cross','cpi','days=365&assets=btc%2Ccpi',m)
    assert.deepEqual(selection.assets,['btc','cpi'])
    assert.deepEqual(comparisonIssues(m,Object.keys(m)).metadata,[])
    for(const item of Object.values(m)){
      for(const field of ['unit','frequency','source'])
        assert(typeof item[field]==='string' && item[field].trim()===item[field] && item[field].length>0)
      assert.equal(comparisonDeclaredUnit(item),item.unit)
    }
    const {series}=comparisonInputs(m,selection.assets,clock)
    const expected=paired(series,selection.assets,selection)
    assert.deepEqual(expected.modes,['ret','diff'])
    const good=node(m,selection,clock)
    const correct=content(withClass(withClass(good,'correlation'),'coefficient'))
    const chart=withType(withClass(good,'compare'),Chart)
    assert.equal(chart.props.unit,'σ')
    assert.match(content(withClass(good,'correlation')),/CPI 同比用(?:一阶差分|相邻差值（百分点）)/)
    assert(correct.includes('全段 r = '+fmt(expected.value,3)+' · 有效配对 '+expected.count+' 组'))
    const sha=createHash('sha256').update(bytes).digest('hex')
    if(reviewedHashes.has(sha)){
      assert.equal(expected.count,11)
      assert.equal(expected.dates[0],'2025-11-01')
      assert.equal(expected.dates.at(-1),'2026-11-01')
      assert(Math.abs(expected.value-0.17959063320059698)<1e-12)
    }

    for(const value of [' % ','\u00a0%','%\u3000']){
      const changed={...m,cpi:{...m.cpi,unit:value}}
      checkPaused(changed,selection,false,clock)
      const comparison=withClass(node(changed,selection,clock),'compare')
      assert.match(content(comparison),/缺失或不规范.*口径待核实/)
      assert.doesNotMatch(content(comparison),/0\.059/)
      assert.equal(changed.cpi.unit,value)
    }
    const restored=node(m,selection,clock)
    const recoveredChart=withType(withClass(restored,'compare'),Chart)
    assert.equal(content(withClass(withClass(restored,'correlation'),'coefficient')),correct)
    assert.equal(recoveredChart.props.unit,'σ')
    assert.deepEqual(recoveredChart.props.dates,chart.props.dates)
    console.log('verified '+Object.keys(m).length+' source rows, BTC/CPI '+
      expected.modes.join('/')+' r='+fmt(expected.value,3)+' n='+expected.count)
  }
})

test('C04a: a malformed visible third leg pauses only its dependent plot',()=>{
  const selection=state(['btc','nasdaq','cpi'],365)
  const healthy=node(full,selection)
  const coefficient=view=>content(withClass(withClass(view,'correlation'),'coefficient'))
  const originalPair=coefficient(healthy)
  assert.doesNotMatch(originalPair,/有效配对 0 组|口径待核实/)
  for(const field of ['unit','frequency','source']){
    const bad=node(edit('cpi',item=>{item[field]='\u3000'+item[field]}),selection)
    assert.equal(withType(withClass(bad,'compare'),Chart),undefined)
    assert.match(content(withClass(bad,'chartBasis')),/口径待核实/)
    assert.equal(coefficient(bad),originalPair,'independent BTC/Nasdaq remains unchanged')
  }
  assert.equal(withType(withClass(node(full,selection),'compare'),Chart).props.unit,'σ')
})

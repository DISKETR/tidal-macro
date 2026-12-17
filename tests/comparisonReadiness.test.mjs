import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import marketFile from '../public/store/market.json' with {type:'json'}
import {fedRatePoints,readMarketSeries} from '../ui/market.js'
import {comparisonInputs,observation} from '../ui/observation.js'
import {comparisonState,paired} from '../ui/state.js'
import {comparisonDeclaredUnit,comparisonIssues} from '../ui/compareReadiness.js'
import {fmt} from '../lib/research.ts'
import {hookFixture} from './reactHookFixture.mjs'

// Render snapshots of the actual comparison components and a Chart sentinel.
// Effects register but never commit to a DOM in these data-oracle snapshots.
const {outputFiles:[compiled]}=await build({
  stdin:{contents:"export {createComparison} from './ui/comparison.jsx'",
    resolveDir:fileURLToPath(new URL('../',import.meta.url))},
  write:false,bundle:true,format:'esm',target:'es2022',
})
const {createComparison}=await import('data:text/javascript;base64,'+Buffer.from(compiled.text).toString('base64'))
const hooks=hookFixture()
const React={Fragment:Symbol('fragment'),createElement:(type,props,...children)=>({type,props:{...props,children}}),
  useState:hooks.useState,useEffect:hooks.useEffect,useId:hooks.useId,
  useRef:current=>({current}),useMemo:read=>read(),useLayoutEffect:hooks.useLayoutEffect}
const Chart=()=>null
const Icon=()=>null
const Compare=createComparison({React,Chart,ChartDialog:Icon,Source:Icon,CompareIcon:Icon})
function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (node==null || typeof node==='boolean') return []
  if (typeof node!=='object') return [node]
  if (typeof node.type==='function' && node.type!==Chart && node.type!==Icon) return elements(hooks.snapshot(()=>node.type(node.props)))
  return [node,...elements(node.props.children)]
}
function withClass(node,token){return elements(node).find(n=>n?.props?.className?.split(' ').includes(token))}
function content(node){return elements(node).filter(n=>typeof n==='string'||typeof n==='number').join('')}
function withType(node,type){return elements(node).find(n=>n?.type===type)}
const now=Date.parse(marketFile.asOf)+1000
const full=readMarketSeries(marketFile)
const state=(keys,days=7)=>comparisonState('cross',keys[1]||'','days='+days+'&assets='+encodeURIComponent(keys.join(',')),full)
const node=(market,selection,clock=now)=>hooks.snapshot(()=>Compare({m:market,now:clock,full:true,selection,go:()=>{},update:()=>{}}))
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

test('C04a: existing CPI readings without a declared unit, frequency, source or URL are not a calculable mode',()=>{
  const selection=state(['btc','cpi'],365)
  for(const field of ['unit','frequency','source','url']){
    const missing=edit('cpi',item=>{delete item[field]})
    assert(comparisonInputs(missing,selection.assets,now).series.cpi.points.length>0)
    checkPaused(missing,selection,false)
    checkPaused(edit('cpi',item=>{item[field]='   '}),selection,false)
  }
  // OKX's real long/short ratio is dimensionless. It can have a valid
  // explicit declaration; that does not turn BLS CPI into a ratio series.
  const trueDimensionless=state(['btc','lsr'],365)
  assert.equal(full.lsr.unit,'倍')
  assert.equal(full.lsr.source,'OKX')
  const known=node(full,trueDimensionless)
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
  const item={unit:'%',frequency:'月度',source:'BLS · CUUR0000SA0',url:'https://data.bls.gov/timeseries/CUUR0000SA0',points:[['2026-11-01',2.9]]}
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

  const declaredExamples=[['cpi','%'],['nasdaq','点'],['lsr','倍'],['fear','分'],['gold','USD/盎司'],['m2','十亿美元']]
  for(const [key,unit] of declaredExamples){
    const supplied=full[key]
    assert.equal(supplied.unit,unit)
    assert.deepEqual(comparisonIssues({[key]:supplied},[key]),{missing:[],metadata:[]})
    assert.equal(comparisonDeclaredUnit(supplied),unit)
    assert.equal(comparisonDeclaredUnit({...supplied,frequency:undefined,points:[]}),unit,
      'a real source may declare a unit without authorizing comparison')
    assert.equal(comparisonDeclaredUnit({...supplied,frequency:null,source:' '+supplied.source,points:[]}), '')
  }
  const noUsableCpi=edit('cpi',row=>{row.points=[];delete row.frequency})
  assert.match(content(withClass(node(noUsableCpi,state(['btc','cpi'])),'quoteAudit')),/快照标注单位：%/)
  for(const field of ['unit','source']){
    const malformed=edit('cpi',row=>{row.points=[];row[field]+='\u00a0'})
    assert.doesNotMatch(content(withClass(node(malformed,state(['btc','cpi'])),'quoteAudit')),/快照标注单位：%/)
  }
})

test('C04a: real BTC/CPI retains its published monthly percentage basis and rejects surrogate declarations',()=>{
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

    const contaminated={
      unit:[' % ','\u00a0%','%\u3000','%\u200b','无量纲','％'],
      frequency:['日度','月度\u200b'],
      source:['BLS · CUUR0000SA0L1E','BLS · CUUR0000SA0\u200b'],
      url:['https://www.bls.gov/cpi/','https://data.bls.gov/timeseries/CUUR0000SA0L1E',
        'https://data.bls.gov/timeseries/CUUR0000SA0?series=CPI'],
    }
    for(const [field,declarations] of Object.entries(contaminated)) for(const declaration of declarations){
      const changed={...m,cpi:{...m.cpi,[field]:declaration}}
      assert.deepEqual(comparisonIssues(changed,['btc','cpi']),{missing:[],metadata:['cpi']},field+' '+JSON.stringify(declaration))
      checkPaused(changed,selection,false,clock)
      const view=node(changed,selection,clock)
      assert.match(content(withClass(view,'compare')),/缺失或不规范.*口径待核实/)
      assert.doesNotMatch(content(withClass(view,'correlation')),/0\.059|CPI 同比用收益率/)
      assert.equal(changed.cpi[field],declaration)
      assert.equal(changed.cpi.points,m.cpi.points,'keep the original observations for a truthful recovery')
      assert.deepEqual(selection.assets,['btc','cpi'])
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
  const foreign=[['unit','无量纲'],['unit','%\u200b'],['frequency','日度'],
    ['source','BLS · CUUR0000SA0L1E'],['url','https://data.bls.gov/timeseries/CUUR0000SA0L1E']]
  for(const [field,value] of foreign){
    const bad=node(edit('cpi',item=>{item[field]=value}),selection)
    assert.equal(withType(withClass(bad,'compare'),Chart),undefined)
    assert.match(content(withClass(bad,'chartBasis')),/口径待核实/)
    assert.equal(coefficient(bad),originalPair,'independent BTC/Nasdaq remains unchanged')
  }
  assert.equal(withType(withClass(node(full,selection),'compare'),Chart).props.unit,'σ')
})


test('N04: object, string and malformed Fed observations never become a rate or interrupt other legs',()=>{
  const paths=[new URL('../public/store/market.json',import.meta.url)]
  if(process.env.TIDAL_NAV_STORE) paths.push(join(process.env.TIDAL_NAV_STORE,'market.json'))
  for(const path of paths){
    const data=JSON.parse(readFileSync(path)), good=readMarketSeries(data)
    const high=good.fed.points.at(-1), low=good.fedlow.points.at(-1), effective=good.effr.points.at(-1)
    assert.deepEqual(fedRatePoints(good.fed,1),[high])
    assert.deepEqual(fedRatePoints(good.fedlow,1),[low])
    assert.deepEqual(fedRatePoints(good.effr,1),[effective])
    for(const points of [undefined,null,{}, {0:high,length:1},'undefined',0,
      [null,undefined,{0:high[0],1:high[1]},[high[0],NaN],[high[0],null],['2026-11-31',high[1]]]]){
      const row={...good.fed,points}
      assert.deepEqual(comparisonIssues({fed:row},['fed']),{missing:['fed'],metadata:[]})
      const malformed={...data,series:{...data.series,fed:{...data.series.fed,points}}}
      const batch=readMarketSeries(malformed)
      assert.deepEqual(fedRatePoints(batch.fed,680),[],'an invalid upper series remains missing')
      assert.deepEqual(fedRatePoints(batch.fedlow,1),[low])
      assert.deepEqual(fedRatePoints(batch.effr,1),[effective])
      assert.equal(batch.fed.points,points,'normalization cannot create replacement observations')
    }
    const zero={...good.effr,points:[[effective[0],0]]}
    assert.deepEqual(comparisonIssues({effr:zero},['effr']),{missing:[],metadata:[]})
    assert.deepEqual(fedRatePoints(zero,1),[[effective[0],0]])
    assert.deepEqual(fedRatePoints(good.effr,1),[effective])
  }
})

test('C04a: impossible series/row shapes cannot invent dates, hide verified rows or throw on a flow',()=>{
  for(const id of ['cpi','fed','etf']) {
    const original=full[id]
    const malformed=edit(id,item=>{item.points={0:item.points.at(-1),length:1}})
    assert.deepEqual(comparisonInputs(malformed,[id],now).series[id].points,[])
    assert.equal(observation(id,malformed[id],now).issue,'缺测')
  }
  const date=full.cpi.points.at(-1)[0]
  const checked=observation('cpi',full.cpi,now)
  assert(checked.points.length>2)
  const append=edit('cpi',item=>{item.points=[...item.points,{0:date,1:999}]})
  const record=observation('cpi',append.cpi,now)
  assert.equal(record.date,undefined,'only a real row can supply an observation date')
  assert.deepEqual(record.points,checked.points,'a malformed object tail cannot delete the real observation of the same date')
  assert.equal(record.issue,'缺测','the bad last object is not a current reading')
  assert.equal(record.delta,'—')
})

function monthlyArchives(){
  const cold=new URL('../public/store/market.json',import.meta.url)
  const warm=process.env.TIDAL_NAV_STORE
  return [cold,...(warm?[join(warm,'market.json')]:[])].map(f=>JSON.parse(readFileSync(f)))
}

test('C04a: a correctly labeled CPI series entirely moved to midmonth must not create a different cross-asset coefficient',()=>{
  for(const raw of monthlyArchives()){
    const original=readMarketSeries(raw),cpi=original.cpi,clock=Date.parse(raw.asOf)+1000
    const select=comparisonState('cross','cpi','days=365&assets=btc%2Ccpi',original)
    const realView=node(original,select,clock)
    const valid=paired(comparisonInputs(original,select.assets,clock).series,select.assets,select)
    const before=content(withClass(withClass(realView,'correlation'),'coefficient'))
    const moved=cpi.points.map(([date,value])=>[date.slice(0,8)+'15',value])
    assert(moved.length>2)
    for(const asOf of [cpi.asOf,moved.at(-1)[0]]){
      const series={...original,cpi:{...cpi,asOf,points:moved}}
      assert.deepEqual(comparisonIssues(series,['cpi']),{missing:['cpi'],metadata:[]})
      const input=comparisonInputs(series,select.assets,clock)
      assert.deepEqual(input.series.cpi.points,[])
      assert.deepEqual(input.series.btc,comparisonInputs(original,['btc'],clock).series.btc)
      assert.equal(input.records.cpi.issue,'统计月时点待核实')
      assert.equal(input.records.cpi.delta,'—')
      assert.equal(input.records.cpi.usable,false)
      assert.equal(input.records.cpi.period,'统计月时点待核实')
      checkPaused(series,select,true,clock)
      assert.match(content(withClass(node(series,select,clock),'compare')),/统计月时点待核实/)
      assert.deepEqual(select.assets,['btc','cpi'])
      assert.equal(series.cpi.points,moved,'do not mutate, fix or relabel the rejected snapshot')
    }
    const again=node(original,select,clock)
    assert.equal(content(withClass(withClass(again,'correlation'),'coefficient')),before)
    assert.deepEqual(paired(comparisonInputs(original,select.assets,clock).series,select.assets,select),valid)
    const wide=comparisonState('cross','nasdaq','days=365&assets=btc%2Cnasdaq%2Ccpi',original)
    const badWide=node({...original,cpi:{...cpi,points:moved}},wide,clock)
    assert.equal(withType(withClass(badWide,'compare'),Chart),undefined)
    const coefficient=v=>content(withClass(withClass(v,'correlation'),'coefficient'))
    assert.equal(coefficient(badWide),coefficient(node(original,wide,clock)),'BTC/Nasdaq pair is independent')
  }
})

test('C04a: unaligned CPI rows are isolated, not converted to month-start or promoted to a current change',()=>{
  for(const raw of monthlyArchives()){
    const original=readMarketSeries(raw),cpi=original.cpi,clock=Date.parse(raw.asOf)+1000
    const select=comparisonState('cross','cpi','days=365&assets=btc%2Ccpi',original)
    const good=comparisonInputs(original,select.assets,clock)
    const last=cpi.points.at(-1)[0], previous=cpi.points.at(-2)[0]
    const wrongDate=last.slice(0,8)+'15'
    const wrongRow=[wrongDate,98.75]
    const reversedWrong=[previous.slice(0,8)+'15',-73.5]
    const corrupted=[
      {points:[...cpi.points,wrongRow],asOf:wrongDate,expected:good.records.cpi.points},
      {points:[...cpi.points,wrongRow],asOf:cpi.asOf,expected:good.records.cpi.points},
      {points:[...cpi.points.slice(0,-1),wrongRow],asOf:wrongDate,expected:good.records.cpi.points.slice(0,-1)},
      {points:[...cpi.points,reversedWrong],asOf:cpi.asOf,expected:good.records.cpi.points},
    ]
    for(const {points,asOf,expected} of corrupted){
      const market={...original,cpi:{...cpi,points,asOf}}
      const ready=comparisonInputs(market,select.assets,clock)
      const record=ready.records.cpi
      assert.equal(record.issue,'统计月时点待核实')
      assert.equal(record.reason,'统计月时点待核实')
      assert.equal(record.delta,'—')
      assert.equal(record.usable,false)
      assert.deepEqual(ready.series.cpi.points,expected)
      assert.deepEqual(comparisonIssues(ready.series,select.assets),{missing:[],metadata:[]})
      const view=node(market,select,clock)
      const chart=withType(withClass(view,'compare'),Chart)
      assert(chart,'verified earlier months are usable and not erased')
      assert(chart.props.dates.every(d=>d.endsWith('-01')))
      assert.match(content(withClass(view,'compare')),/统计月时点待核实.*仅用较早观测/)
      assert.match(content(withClass(view,'correlation')),/CPI 同比用一阶差分/)
      if(expected.length===good.records.cpi.points.length)
        assert.deepEqual(paired(ready.series,select.assets,select),paired(good.series,select.assets,select))
      assert.equal(market.cpi.points,points)
      assert.equal(market.cpi.points.at(-1),points.at(-1))
    }
    const fakeMiddle=cpi.points.at(-3)
    const wrongMiddle=[fakeMiddle[0].slice(0,8)+'15',122]
    const points=cpi.points.map(row=>row===fakeMiddle?wrongMiddle:row)
    const mixed=observation('cpi',{...cpi,points},clock)
    assert.deepEqual(mixed.points,good.records.cpi.points.filter(row=>row!==fakeMiddle),
      'one wrong earlier month is excluded instead of invalidating the whole history')
    assert.deepEqual(observation('cpi',cpi,clock),good.records.cpi)
    const other=observation('lsr',original.lsr,clock)
    assert(other.points.some(([d])=>!d.endsWith('-01')),'daily non-CPI data is not subject to the monthly contract')
  }
})

import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {runInNewContext} from 'node:vm'
import {buildSync} from 'esbuild'

const {outputFiles:[{text}]}=buildSync({
  stdin:{contents:"export {createHome} from './home.jsx'; export {spotDailyWindow} from './spotView.jsx'",
    resolveDir:fileURLToPath(new URL('../ui/',import.meta.url))},
  bundle:true,write:false,format:'iife',globalName:'Overview',target:'es2022'
})
const {createHome,spotDailyWindow}=runInNewContext(text+'\nOverview',{
  TextEncoder,URLSearchParams,location:{hash:'#home'},history:{state:{}},window:{},
})
const React={Fragment:Symbol(),createElement:(type,props,...children)=>({type,props:props||{},children}),
  useRef:current=>({current}),useLayoutEffect(){},useState:value=>[value,()=>{}],useMemo:fn=>fn()}
const Home=createHome({React,events:[]})
const nodes=n=>Array.isArray(n)?n.flatMap(nodes):n?.type?[n,...nodes(n.children)]:[]
const render=n=>n.type(n.props)
const time='2026-12-16T17:00:00Z',now=Date.parse(time)
const clocks={asOf:time,retrievedAt:time,snapshotAt:time}
const vix={...clocks,name:'VIX',source:'Yahoo Finance · ^VIX',frequency:'日线',unit:'点',
  url:'https://finance.yahoo.com/quote/%5EVIX/',
  points:[['2026-12-14',19],['2026-12-15',21],['2026-12-16',87.65]]}

function overview(series) {
  const home=nodes(Home({m:{vix:series},calendar:[],now,selection:{days:90,assets:['btc'],hidden:[]}}))
  const brief=nodes(render(home.find(n=>n.type?.name==='Brief')))
  const card=nodes(render(brief.find(n=>n.props.id==='vix')))
  return {home,brief,card}
}

test('unconfirmed VIX has a separate verified-history link and no intraday price or change',()=>{
  const {card,home}=overview(vix)
  const [disabled,history]=card.filter(n=>n.type==='a')
  assert.equal(disabled.props.id,'unavailable-brief-vix')
  assert.equal(disabled.props.href,undefined)
  assert.equal(disabled.props.tabIndex,-1)
  assert.equal(history.props.id,'brief-history-vix')
  assert.equal(history.props['data-evidence'],'')
  assert.match(history.props.href,/[?&]history=verified(?:&|$)/)
  assert.equal(nodes(disabled).includes(history),false)
  assert.doesNotMatch(JSON.stringify(disabled),/87\.65/)
  const logic=nodes(render(home.find(n=>n.type?.name==='Factors')))
  const risk=logic.find(n=>n.props.key==='vix')
  assert.match(JSON.stringify(risk),/待核实/)
  assert.doesNotMatch(JSON.stringify(risk),/87\.65/)
})

test('VIX with no verified past keeps the fallback, a valid close retains its snapshot',()=>{
  for(const s of [undefined,{...vix,points:vix.points.slice(-1)},{...vix,source:'unknown'}]) {
    const {card}=overview(s)
    assert.equal(card.filter(n=>n.type==='a' && n.props.href).length,0)
    assert.ok(card.some(n=>n.props.id==='unavailable-brief-vix'))
  }
  const close='2026-12-15T22:00:00Z'
  const {card}=overview({...vix,asOf:close,points:vix.points.slice(0,2)})
  const links=card.filter(n=>n.type==='a')
  assert.equal(links.length,1)
  assert.equal(links[0].props.id,'brief-vix')
  assert.match(links[0].props.href,/observed=2026-12-15/)
})

test('variable-length counterevidence stays outside the ETF and derivatives row',()=>{
  const {home,brief}=overview()
  const group=home.find(n=>n.props.className==='dash homeOverview')
  const pair=group.children.find(n=>n.props?.className==='homePair')
  assert.equal(pair.children[0].type.name,'Flow')
  assert.equal(pair.children[1].props.className,'panel homeDerivatives')
  assert.equal(group.children.at(-1).type.name,'Factors')
  assert.equal(brief.filter(n=>n.props['data-return']==='home:markets').length,1)
})

function daily(id) {
  const ticker=id.toUpperCase()+'-USD'
  return {...clocks,name:id==='btc'?'比特币':'以太坊',frequency:'日线',unit:'USD',
    source:'Yahoo Finance · '+ticker,url:'https://finance.yahoo.com/quote/'+ticker+'/',
    points:Array.from({length:32},(_,i)=>[new Date(now-(31-i)*86400000).toISOString().slice(0,10),100+i])}
}

test('spot preview covers the last 30 closed UTC dates and preserves missing slots',()=>{
  for(const id of ['btc','eth']) {
    const s=daily(id)
    const rows=spotDailyWindow(id,s,now)
    assert.equal(rows.length,30)
    assert.equal(rows[0].date,'2026-11-16')
    assert.equal(rows.at(-1).date,'2026-12-15')
    assert.equal(rows.at(-1).value,130)
    s.points.push(s.points[5])
    s.points[6][1]=0
    s.points.splice(7,1)
    const sparse=spotDailyWindow(id,s,now)
    assert.equal(sparse.length,27)
    assert.equal(sparse[3].i,3)
    assert.equal(sparse[4].i,7)
    assert.equal(sparse.at(-1).i,29)
  }
})

test('spot preview rejects cross-instrument, cached, mistimed and non-USD quotes',()=>{
  const s=daily('btc')
  for(const patch of [{unit:'USDT'},{source:'OKX'},{cached:true},{failedYears:['2026']},
    {asOf:'invalid'},{retrievedAt:'2026-12-16T16:59:00Z'},{snapshotAt:'2026-12-16T17:01:00Z'}])
    assert.equal(spotDailyWindow('btc',{...s,...patch},now).length,0)
  assert.equal(spotDailyWindow('eth',s,now).length,0)
  assert.equal(spotDailyWindow('btc',undefined,now).length,0)
})

test('without a verified spread the overview retains risk context and six readings, without a curve shortcut',()=>{
  const {brief}=overview(vix)
  const assessment=nodes(brief.find(n=>n.props.className==='panel assessment'))
  assert.equal(assessment.find(n=>n.type==='h3').children[0],'风险偏好待确认')
  assert.ok(assessment.some(n=>n.type==='summary' && n.children.includes('依据与反证')))
  assert.ok(!brief.some(n=>n.props.id==='brief-curve'))
  const core=nodes(brief.find(n=>n.props.className==='facts coreFacts'))
  assert.deepEqual(core.filter(n=>n.type?.name==='Fact').map(n=>n.props.id),
    ['us2y','real','usd','vix','nasdaq','spx'])
  const index=key=>brief.findIndex(n=>n.props.className===key)
  assert.ok(index('deskLead')>=0 && index('deskLead')<index('spotGroup'))
})

test('the nominal headline exposes both same-day yields and links only a verified spread',()=>{
  const snapshot=JSON.parse(readFileSync(new URL('../public/store/market.json',import.meta.url),'utf8'))
  const date='2026-12-24',batch='2026-12-26T15:30:54Z'
  const m={}
  for(const [key,prior,current] of [['us10y',5.03,5.04],['us2y',4.86,4.85],['curve',17,19]]) {
    m[key]={...snapshot.series[key],snapshotAt:batch,retrievedAt:batch,asOf:date,cached:false,
      points:[['2026-12-22',prior],['2026-12-23',prior],[date,current]]}
  }
  const read=()=>{
    const home=nodes(Home({m,calendar:[],now:Date.parse(batch),selection:{days:90,assets:['btc'],hidden:[]}}))
    return nodes(render(home.find(n=>n.type?.name==='Brief')))
  }
  const text=n=>Array.isArray(n)?n.map(text).join(''):n?.type?text(n.children):String(n??'')
  const brief=read()
  const heading=brief.find(n=>n.type==='h3')
  assert.match(text(heading).replaceAll('\u00a0',' '),/名义利差走阔 2 bp.*2026-12-24.*10Y 5\.04% − 2Y 4\.85% = 19 bp/)
  assert.equal(brief.find(n=>n.props.id==='brief-curve').props.href,'#asset/desk-curve?days=90&on='+date)
  m.us2y.cached=true
  assert.ok(!read().some(n=>n.props.id==='brief-curve'))
})

import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import test from 'node:test'
import {transformSync} from 'esbuild'
import {events} from '../lib/events.ts'
import {readMarketSeries} from '../ui/market.js'
import {comparisonState,readRoute,routeHash} from '../ui/state.js'
import {hookFixture} from './reactHookFixture.mjs'

const jsx=registerHooks({load(url,context,next) {
  if (!url.endsWith('.jsx')) return next(url,context)
  const {code}=transformSync(readFileSync(new URL(url),'utf8'),{loader:'jsx'})
  return {format:'module',source:code,shortCircuit:true}
}})
const {createReleaseView}=await import('../ui/releaseView.jsx')
jsx.deregister()

const pce='bea-pce-2026-11-25',gdp='bea-gdp-2026-11-25'
const when=Date.parse('2026-12-22T06:50Z')
const calendar=JSON.parse(readFileSync(new URL('../public/store/calendar.json',import.meta.url))).items

test('Release links retain the asset basket and ignore unrelated node, hypothesis and candle state',()=>{
  const query='days=7&assets=btc%2Cnasdaq&direction=reverse&node=3&span=60&hypothesis=lower&revealed=true'
  for (const page of ['graph','replay']) {
    const focus='release:'+pce
    for (const id of [focus,encodeURIComponent(focus)])
      assert.deepEqual(readRoute('#'+page+'/'+id+'?'+query),[page,focus,query])
    const selection=comparisonState(page,focus,query,{})
    for (const prop of ['node','reverse','span','lower','hypothesis','revealed']) assert(!Object.hasOwn(selection,prop))
    const old=comparisonState('graph','corepce',query,{})
    assert.equal(old.node,3)
    assert.equal(old.reverse,true)
    assert.equal(old.span,60)
    assert.equal(routeHash(page,focus,old),'#'+page+'/release%3A'+pce+'?days=7&assets=btc%2Cnasdaq')
    assert.equal(readRoute('#'+page+'/'+focus+'/extra')[1],'release:')
  }
})

// Mount a fresh component for every traversal. The only shared object is the
// page factory, as when Back remounts a prior exercise in the live document.
function reader(t) {
  const hooks=hookFixture()
  const React={...hooks,useRef:current=>({current}),createElement:(type,props,...children)=>
    ({type,props:{...props,children}})}
  const Release=createReleaseView({React,events,ReleaseNews:()=>null})
  const visit={tidalEntry:'A'}
  globalThis.history={state:visit}
  t.after(()=>{delete globalThis.history})
  const expand=el=>Array.isArray(el)?el.map(expand):typeof el?.type==='function'?expand(el.type(el.props)):
    el?.props?{...el,children:expand(el.props.children)}:el
  const text=el=>Array.isArray(el)?el.map(text).join(''):el?.props?text(el.children):typeof el==='string'?el:''
  const rows=el=>Array.isArray(el)?el.flatMap(rows):el?.props?[el,...rows(el.children)]:[]
  return (id,{mode='replay',entry='A',now=when,m}={})=>{
    visit.tidalEntry=entry
    const tree=hooks.snapshot(()=>expand(Release({mode,focus:'release:'+id,calendar,now,m})))
    const nodes=rows(tree)
    const find=(key,value)=>nodes.find(n=>Object.hasOwn(n.props,'data-release-'+key) &&
      (value===undefined || n.props['data-release-'+key]===value))
    return {find,word:(...args)=>text(find(...args)),links:nodes.filter(n=>n.type==='a').map(text),text:text(tree)}
  }
}

test('P2-128-Q2: a missing or unfinished next session keeps the first move and gives the dated reason once',t=>{
  const render=reader(t)
  const {gold}=readMarketSeries(JSON.parse(readFileSync(new URL('../public/store/market.json',import.meta.url))))
  const row=(series,now)=>render(pce,{mode:'graph',m:{gold:series},now}).word('market','gold')
  const day='2026-11-27'
  const missing=row({...gold,points:gold.points.filter(([d])=>d!==day)})
  const asOf=day+'T13:00Z'
  const intraday={...gold,asOf,retrievedAt:asOf,snapshotAt:asOf,points:gold.points.filter(([d])=>d<=day)}
  for (const [line,reason] of [[missing,'缺测或重复'],[row(intraday),'收盘未确认'],
    [row(intraday,Date.parse(asOf)),'日线未结束']]) {
    assert(line.includes('-0.73%缺测'),line)
    assert(line.includes(day+' '+reason),line)
    assert.equal(line.split('无法判断').length,2,line)
  }
  assert.match(row(gold),/-0\.73%\+2\.18%由跌转涨/)
})

test('Free text and disclosure return only to their original release attempt',t=>{
  const render=reader(t)
  const first=render(pce)
  assert.equal(first.find('phase').props['data-release-phase'],'blind')
  assert.doesNotMatch(first.word('lead'),/实际|预期差/)
  assert.match(first.word('lead'),/2026-11-20/)
  const draft='先核对核心月率'
  first.find('note').props.onChange({target:{value:draft}})
  render(pce).find('reveal').props.onClick()
  assert.deepEqual(history.state,{tidalEntry:'A'})
  for (const other of [render(gdp),render(pce,{entry:'B'})]) {
    assert.equal(other.find('note').props.value,'')
    assert(!other.find('market') && !other.find('later'))
  }
  const again=render(pce)
  assert.equal(again.find('note').props.value,draft)
  assert(again.find('note').props.readOnly && again.find('market'))
  assert.match(again.word('lead'),/实际.*预期差/)
  assert(again.links.some(s=>/实际消费支出.*TD Economics/.test(s)))
  assert(again.links.some(s=>/核心 PCE.*Scotiabank/.test(s)))
  again.find('reveal').props.onClick()
  assert(!render(pce).find('market'))
})

test('The later edition is labelled and the scheduled date never claims a release without evidence',t=>{
  const render=reader(t)
  const earlier='bea-gdp-2026-10-29'
  assert(!render(earlier).find('later'))
  const observed=render(earlier,{mode:'graph'})
  assert.match(observed.word('later'),/4\.3%.*2026-11-25/)
  assert(observed.links.some(s=>/后续版本.*2026-11-25/.test(s)))
  const next='auto-pce-2026-12-23'
  const planned=render(next,{mode:'graph'})
  assert.match(planned.word('lead'),/0\.2%.*2026-12-18/)
  assert(!planned.find('market') && !planned.find('later'))
  const released=render(next,{mode:'graph',now:Date.parse('2026-12-24T12:00Z')})
  assert.match(released.text,/BEA 26-57/)
  assert.match(released.text,/耐用品.*初请失业金/)
  assert.match(released.word('lead'),/实际.*0\.2%.*预期差.*0\.0 个百分点/)
  const elapsed=render('auto-pce-2027-01-28',{mode:'graph',now:Date.parse('2027-01-29T12:00Z')})
  assert.match(elapsed.text,/计划日对照/)
  assert.doesNotMatch(elapsed.text,/已公布|尚未公布/)
  assert.match(render('cpi26').text,/未找到/)
})

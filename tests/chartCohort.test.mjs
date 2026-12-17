import test from 'node:test'
import assert from 'node:assert/strict'
import {common,pct} from '../lib/research.ts'
import {readMarketSeries} from '../ui/market.js'
import {plotValues,plotWindow} from '../ui/chartContext.js'
import {comparisonInputs} from '../ui/observation.js'
import {comparisonState,routeHash,readRoute,visibleAssets} from '../ui/state.js'
import {acceptLegacyChartBatch,chartLegacyFixture,createChartLegacyRefresh} from './chartLegacyFixture.mjs'
import {cohortAssets,cohortClock,cohortFrom,cohortMarket,cohortTo} from './chartCohortFixture.mjs'

const ref='#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd&hidden=gold&chartFrom='+cohortFrom+'&chartTo='+cohortTo
const days=[cohortFrom,cohortTo]
const reading=(market,state)=>{
  const {series}=comparisonInputs(readMarketSeries(market),state.assets,cohortClock,state.through)
  return plotWindow(series,state.assets,visibleAssets(state),state)
}

test('C01 on #25: a valid partial batch pauses the original locked group, which resumes unchanged on recovery',async()=>{
  const store=chartLegacyFixture()
  const json=name=>JSON.parse(store.body(name))
  let previous={version:json('version'),market:json('market'),news:json('news'),calendar:json('calendar')}
  const refresh=await createChartLegacyRefresh()
  const publish=async (mode,release)=>{
    store.set('market',cohortMarket(mode,release))
    const {next,requests}=await acceptLegacyChartBatch(refresh,store,previous)
    assert.equal(next.local,false)
    assert.deepEqual(requests.map(x=>x.key),['version','market','news','calendar','version'])
    assert.deepEqual(requests.at(-1).raw,requests[0].raw,'both receipts bind exactly the same publication')
    assert.deepEqual(requests[1].raw,store.body('market'))
    assert.equal(next.version.hash,json('version').hash)
    assert.deepEqual(next.market,json('market'))
    assert.equal(next.market.asOf,cohortMarket(mode,release).asOf)
    previous=next
    return next.market
  }
  const complete=await publish('complete',1)
  // This is the stable selection contract of N7: C receives the original
  // normalized intent even when an intervening valid snapshot lacks a leg.
  const state=comparisonState(...readRoute(ref),readMarketSeries(complete))
  assert.deepEqual(state.assets,cohortAssets)
  assert.equal(routeHash('home','',state),ref)
  const initial=reading(complete,state)
  assert.deepEqual(initial.dates,days)
  assert.equal(initial.values.length,3)
  assert.equal(plotValues(initial.values,false)[0].at(-1),+pct(...initial.values[0]).toFixed(4))
  for (const [mode,release] of [['missing',2],['empty',3]]) {
    const partial=await publish(mode,release)
    assert.equal(Object.hasOwn(partial.series,'gold'),mode==='empty')
    assert.deepEqual(reading(partial,state),{dates:[],values:[],unavailable:['gold'],lockMissing:true})
    assert.equal(routeHash('home','',state),ref)
  }
  const missingEndpoint=await publish('endpoint',4)
  assert.deepEqual(reading(missingEndpoint,state),{dates:[],values:[],lockMissing:true})
  const recovered=await publish('complete',5)
  assert.deepEqual(reading(recovered,state),initial)
})

test('C03: only a visible missing selection pauses an unlocked chart; no silent replacement or range suggestion',()=>{
  const complete=cohortMarket('complete',1), partial=cohortMarket('missing',2)
  const intent=comparisonState(...readRoute(ref),readMarketSeries(complete))
  const unlocked={...intent,chartFrom:undefined,chartTo:undefined}
  assert.deepEqual(reading(partial,unlocked),reading(complete,unlocked),'hidden series is not a visible-input requirement unless locked')
  const {series}=comparisonInputs(readMarketSeries(partial),unlocked.assets,cohortClock)
  const actual=reading(partial,unlocked)
  assert.deepEqual(actual,common(visibleAssets(unlocked).map(k=>series[k]),unlocked.days))
  assert(actual.dates.includes('2026-12-09'))
  assert.deepEqual(reading(partial,{...unlocked,hidden:[]}),{dates:[],values:[],unavailable:['gold']})
  assert.deepEqual(reading(partial,{...unlocked,assets:['gold'],hidden:[]}),{dates:[],values:[],unavailable:['gold']})
  const recovered=reading(complete,{...unlocked,assets:['gold'],hidden:[]})
  assert(recovered.dates.length>=2)
  assert.equal(recovered.values.length,1)
})

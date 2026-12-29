import assert from 'node:assert/strict'
import test from 'node:test'
import {readRoute,routeHash} from '../ui/state.js'
import {isNvdaRoute,researchId} from '../ui/nvdaRoute.js'

test('the desk has one address even after visiting a dated comparison',()=>{
  const hash=routeHash('asset',researchId,{days:90,assets:['btc','gold'],hidden:[],through:'2026-11-30'})
  assert.equal(hash,'#asset/nvda-research')
  assert.ok(isNvdaRoute(hash))
  assert.deepEqual(readRoute(hash),['asset',researchId,''])
  assert.equal(routeHash('asset','tracking'),'#asset/tracking')
  assert.equal(routeHash('market-stock','NVDA'),'#market-stock?symbol=NVDA')
})

test('malformed paths, citations and other asset links never open the desk',()=>{
  for (const suffix of ['/','/more','%2Fmore','?metric=NVDA','?issued','?Observed=x','?hash=x','?snapshot=x','?day=2026-12-30']) {
    assert.equal(isNvdaRoute('#asset/nvda-research'+suffix),false,suffix)
  }
  for (const hash of [undefined,'#asset/tracking','#asset/desk-nasdaq','#calendar','#asset/NVDA-research']) {
    assert.equal(isNvdaRoute(hash),false,hash)
  }
})

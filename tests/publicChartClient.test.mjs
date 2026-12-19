import test from 'node:test'
import assert from 'node:assert/strict'
import {Script} from 'node:vm'
import {chartWindow, publicChartDirection, publicChartClientSource} from '../ui/publicChartClient.mjs'

test('actual within-window motion is continuous, clamped and disabled when the window fits',()=>{
  assert.deepEqual(chartWindow(36,216),{visible:18,maximum:18,start:18})
  assert.deepEqual(chartWindow(36,216,7.125),{visible:18,maximum:18,start:7.125})
  assert.deepEqual(chartWindow(36,216,-1),{visible:18,maximum:18,start:0})
  assert.deepEqual(chartWindow(7,215),{visible:7,maximum:0,start:0})
  assert.deepEqual(chartWindow(36,600),{visible:28,maximum:8,start:8})
  assert.equal(publicChartDirection(20,4),'pan')
  assert.equal(publicChartDirection(-40,5),'pan')
  assert.equal(publicChartDirection(12,-31),'vertical')
  assert.equal(publicChartDirection(6,4),null)
})
test('child script is a deterministic fixed compiler product without requests, storage or market values transmitted',()=>{
  const context={receiver:'https://pages.tidal.test:9443',symbol:'NVDA',period:'1m',window:0}
  const js=publicChartClientSource(context)
  assert.doesNotThrow(()=>new Script(js))
  assert.equal(js,publicChartClientSource(context))
  assert.doesNotMatch(js,/\b(fetch|WebSocket|XMLHttpRequest|indexedDB|localStorage|sessionStorage|cookie)\b/i)
  assert.match(js,/postMessage\(\{kind:'tidal-public-interaction',version:1,state:value,symbol,period,window:offset\},receiver\)/)
  assert.equal([...js.matchAll(/postMessage\(/g)].length,1)
  for(const mismatched of [{receiver:'https://x.test/overshare'},{symbol:'<script>'},{period:'overnight'},{window:3}]){
    assert.throws(()=>publicChartClientSource({...context,...mismatched}))
  }
})

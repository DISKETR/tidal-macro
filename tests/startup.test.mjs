import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {dayTime, validDay, day} from '../ui/freshness.js'
import {observation} from '../ui/observation.js'
import {sample,clock} from './observationFixtures.mjs'
import {readMarketSeries} from '../ui/market.js'

test('X07: only valid ISO calendar days share a UTC timestamp across views', t=>{
  const parse=t.mock.method(Date,'parse')
  // Zero is a valid stamp, not a miss.
  assert.equal(dayTime('1970-01-01'),0)
  assert.equal(validDay('1970-01-01'),true)
  assert.equal(dayTime('1970-01-01'),0)
  assert.equal(parse.mock.callCount(),1)
  parse.mock.restore()
  for (const value of [null,0,{},['2000-02-29'],'1900-02-29','2026-02-29','2026-04-31',
    '2026-00-01','2026-13-01','2026-01-00','2026-1-01','2026-01-01T00:00Z','2026-01-01 ']) {
    assert.equal(validDay(value),false)
    assert(Number.isNaN(dayTime(value)))
  }
  // Exercise more unique dates than the cache can hold, then repeat.
  for (let i=0;i<4200;i++) {
    const time=Date.UTC(1995,0,1)+i*day
    assert.equal(dayTime(new Date(time).toISOString().slice(0,10)),time)
  }
  assert.equal(dayTime('2000-02-29'),Date.UTC(2000,1,29))
  assert.equal(dayTime('1970-01-01'),0)
  assert.equal(validDay('1900-02-29'),false)
})

test('X07: reusing dates never reuses quote values, availability or the viewing clock',()=>{
  const mu=readMarketSeries(sample(false)).mu
  const now=observation('mu',mu,clock)
  assert(now.usable)
  const row=mu.points.at(-1)
  row[1]+=1
  const revised=observation('mu',mu,clock)
  assert.equal(revised.points.at(-1)[1],row[1])
  assert.notEqual(revised.delta,now.delta)
  assert.equal(observation('mu',mu,clock+3*day).expired,true)
  mu.cached=true
  assert.equal(observation('mu',mu,clock).usable,false)
  mu.cached=false
  mu.points.push([...row])
  assert.equal(observation('mu',mu,clock).issue,'序列待核实')
})

test('X07: the complete offline market snapshot stays outside executable JavaScript',()=>{
  const html=readFileSync('public/index.html','utf8')
  const tag='<script id="tidal-market" type="application/json">'
  const source='var GC=JSON.parse(document.getElementById("tidal-market").textContent);'
  assert.equal(html.split(tag).length,2)
  assert(html.indexOf(source)>html.indexOf(tag))
  const json=html.split(tag)[1].split('</script>')[0]
  // No literal tag opener, even inside a quoted field.
  assert.doesNotMatch(json,/[<\u2028\u2029]/)
  const market=JSON.parse(json)
  assert.equal(market.asOf,'2026-12-12T17:32:20Z')
  const series=Object.values(market.series)
  assert.equal(series.length,65)
  assert.equal(series.reduce((n,s)=>n+s.points.length,0),64285)
  // JSON.stringify of the original embedded snapshot, not of the
  // independently refreshed public/store/market.json.
  assert.equal(createHash('sha256').update(JSON.stringify(market)).digest('hex'),
    '5a4d2b5fd3366e6f380e10894d091bacfe1ad15478e28a592d4011c2ace064cb')
})

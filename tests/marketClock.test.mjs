import test from 'node:test'
import assert from 'node:assert/strict'
import {marketPhase} from '../ui/stockResearch/marketClock.js'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

const calendar={
  from:'2025-03-01',to:'2026-01-02',
  dates:['2025-03-07','2025-03-10','2025-03-11','2025-07-03','2025-07-07',
    '2025-10-31','2025-11-03','2025-11-26','2025-11-28','2025-12-31','2026-01-02'],
  short:['2025-07-03','2025-11-28']
}
function transition(instant,before,after,schedule=calendar){
  const ms=Date.parse(instant)
  assert.equal(marketPhase(ms-1,schedule),before,instant+' minus one millisecond')
  assert.equal(marketPhase(ms,schedule),after,instant)
  assert.equal(marketPhase(new Date(ms),schedule),after,instant+' as Date')
}

test('a normal trading date switches at 20:00, 04:00, 09:30 and 16:00 New York',()=>{
  transition('2025-03-10T00:00:00Z','closed','overnight')
  transition('2025-03-10T04:00:00Z','overnight','overnight')
  transition('2025-03-10T08:00:00Z','overnight','pre')
  transition('2025-03-10T13:30:00Z','pre','regular')
  transition('2025-03-10T20:00:00Z','regular','post')
  transition('2025-03-11T00:00:00Z','post','overnight')
})

test('Friday closes for the weekend, Sunday night follows the new DST offset',()=>{
  transition('2025-03-07T14:30:00Z','pre','regular')
  transition('2025-03-08T01:00:00Z','post','closed')
  transition('2025-03-09T07:00:00Z','closed','closed')
  transition('2025-03-10T00:00:00Z','closed','overnight')
  transition('2025-10-31T13:30:00Z','pre','regular')
  transition('2025-11-01T00:00:00Z','post','closed')
  transition('2025-11-02T06:00:00Z','closed','closed')
  transition('2025-11-03T01:00:00Z','closed','overnight')
  transition('2025-11-03T09:00:00Z','overnight','pre')
  transition('2025-11-03T14:30:00Z','pre','regular')
  transition('2025-11-03T21:00:00Z','regular','post')
})

test('early closes end at 13:00 and 17:00, holiday nights depend on the next civil day',()=>{
  transition('2025-07-03T17:00:00Z','regular','post')
  transition('2025-07-03T21:00:00Z','post','closed')
  transition('2025-07-04T00:00:00Z','closed','closed')
  transition('2025-07-04T13:30:00Z','closed','closed')
  transition('2025-07-07T00:00:00Z','closed','overnight')
  transition('2025-11-27T01:00:00Z','post','closed')
  transition('2025-11-28T01:00:00Z','closed','overnight')
  transition('2025-11-28T18:00:00Z','regular','post')
  transition('2025-11-28T22:00:00Z','post','closed')
  transition('2026-01-01T01:00:00Z','post','closed')
  transition('2026-01-02T01:00:00Z','closed','overnight')
})

test('unknown is distinct from a verified non-trading date',()=>{
  assert.equal(marketPhase(Date.parse('2025-02-28T19:30:00Z'),calendar),'unknown')
  assert.equal(marketPhase(Date.parse('2025-03-01T19:30:00Z'),calendar),'closed')
  transition('2026-01-03T01:00:00Z','post','unknown')
  const time=Date.parse('2025-03-10T14:00:00Z')
  for(const bad of [null,{}, {...calendar,to:'2025-02-30'}, {...calendar,dates:null},
    {...calendar,dates:['2025-03-09']}, {...calendar,short:['2025-07-04']}])
    assert.equal(marketPhase(time,bad),'unknown')
  for(const bad of [NaN,Infinity,Number.MAX_VALUE,new Date(NaN),null])
    assert.equal(marketPhase(bad,calendar),'unknown')
})

test('the bundled Alpaca calendar drives the default clock independently of quote timestamps',t=>{
  assert.ok(tradingCalendar.dates.includes('2026-11-27'))
  assert.ok(tradingCalendar.short.includes('2026-11-27'))
  assert.ok(!tradingCalendar.dates.includes('2026-11-26'))
  transition('2026-11-27T01:00:00Z','closed','overnight',tradingCalendar)
  transition('2026-11-27T18:00:00Z','regular','post',tradingCalendar)
  transition('2026-11-27T22:00:00Z','post','closed',tradingCalendar)
  transition('2026-12-19T01:00:00Z','post','closed',tradingCalendar)
  const now=t.mock.method(Date,'now',()=>Date.parse('2026-12-19T12:00:00Z'))
  assert.equal(marketPhase(),'closed')
  now.mock.mockImplementation(()=>Date.parse('2026-12-21T01:00:00Z'))
  assert.equal(marketPhase(),'overnight')
  now.mock.mockImplementation(()=>Date.parse('2026-12-21T14:30:00Z'))
  assert.equal(marketPhase(),'regular')
})

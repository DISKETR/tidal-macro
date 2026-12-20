import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {events} from '../lib/events.ts'
import {nextEvent, upcomingEventGroups} from '../ui/insights.js'

const before=Date.parse('2026-12-20T02:00:00Z')
const utc='2026-12-23T13:30:00Z', at=Date.parse(utc)
const event=(id,iso=utc,score=4,extra={})=>Object.freeze({id,iso,score,title:id,...extra})
const ids=groups=>groups.map(({items})=>items.map(e=>e.id))

test('same instant groups by ID, not title or source, and leaves original objects and input order intact',()=>{
  const a=event('a',utc,4,{title:'same',source:'BEA'}), b=event('b','2026-12-23T21:30:00+08:00',5,{title:'same',source:'BLS'})
  const c=event('c'), d=event('d'), later=event('later','2026-12-23T13:30:01Z')
  const future=event('new-year','2027-01-01T00:00:00Z')
  const input=Object.freeze([later,d,future,b,a,c,{...a}])
  const groups=upcomingEventGroups(input,before)
  assert.deepEqual(groups.map(g=>g.at),[at,at+1000,Date.parse(future.iso)])
  assert.deepEqual(ids(groups),[['a','b','c','d'],['later'],['new-year']])
  assert.strictEqual(groups[0].items[0],a)
  assert.strictEqual(groups[0].items[1],b)
  assert.deepEqual(input.map(e=>e.id),['later','d','new-year','b','a','c','a'])
})

test('strict future and four-star eligibility match nextEvent; empty and singleton inputs remain valid',()=>{
  const past=event('past','2020-01-01T00:00:00Z'), low=event('low',utc,3)
  const bad=event('invalid','not a date'), first=event('valid')
  assert.deepEqual(upcomingEventGroups([],before),[])
  assert.deepEqual(upcomingEventGroups([past,low,bad],before),[])
  const input=[past,low,bad,first]
  assert.deepEqual(upcomingEventGroups(input,at-1),[{at,items:[first]}])
  assert.strictEqual(nextEvent(input,at-1),first)
  assert.deepEqual(upcomingEventGroups(input,at),[])
  assert.equal(nextEvent(input,at),undefined)
})

test('identity matches the calendar detail lookup when copies disagree on the release time',()=>{
  // Calendar detail finds the first valid timestamp for a given ID in input order.
  const invalid=event('repeated','invalid'), original=event('repeated','2027-01-01T00:00:00Z')
  const other=event('repeated')
  assert.deepEqual(upcomingEventGroups([invalid,original,other],before),[{at:Date.parse(original.iso),items:[original]}])
  assert.deepEqual(upcomingEventGroups([other,original],at),[])
})

test('the committed offline schedule keeps GDP and PCE together and advances both at the release instant',()=>{
  const {items}=JSON.parse(readFileSync(new URL('../public/store/calendar.json',import.meta.url),'utf8'))
  const input=[...events,...items]
  const reported=['auto-gdp-2026-12-23','auto-pce-2026-12-23']
  for (const now of [before,at-1]) {
    const groups=upcomingEventGroups(input,now)
    assert.equal(groups[0].at,at)
    assert.deepEqual(ids(groups.slice(0,2)),[reported,['auto-fed-2027-01-27']])
    for (const id of reported) assert.equal(groups.flatMap(g=>g.items).filter(e=>e.id===id).length,1)
  }
  const after=upcomingEventGroups(input,at)
  assert.deepEqual(ids(after.slice(0,2)),[['auto-fed-2027-01-27'],['auto-gdp-2027-01-28','auto-pce-2027-01-28']])
  assert.ok(after.every(g=>g.at>at))
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {events} from '../lib/events.ts'
import {cpiAudit} from '../ui/cpi.js'
import {changes,durations,kinds,observed,parseStudy,template} from '../ui/cpiStudy.js'

const raw=readFileSync('public/index.html','utf8').split('var ty=')[1].split('};')[0]+'}'
const replay=JSON.parse(raw.replace(/([{,])(\w+):/g,'$1"$2":'))
const event=id=>events.find(e=>e.id===id)
const us=event('us22')
const now=Date.parse('2026-12-26T00:00Z')

test('three symmetric windows use exact closes, with OI at the boundary and no proxy scoring',()=>{
  for(const id of ['us22','cpi26','nov26']) for(const n of durations) {
    const e=event(id),at=Date.parse(e.iso)
    const result=observed(e,replay[id],n,now,true)
    assert.deepEqual(result.times,[at-n*60000,at,at+n*60000])
    for(const k of ['btc','eur','oi','qqq']) {
      if (id==='us22' && k==='qqq') { assert.equal(result[k],undefined);continue }
      for (const [i,p] of result[k].entries()) {
        assert.equal(Date.parse(p.stamp),result.times[i]-(k==='oi'?0:60000))
        assert.ok(p.value>0)
        assert.match(p.url,/^https:\/\/data\.binance\.vision\/data\/.+\.zip$/)
        assert.match(p.sha,/^[a-f0-9]{64}$/)
      }
      assert.equal(observed(e,replay[id],n,result.times[2]-1,true)[k][2],undefined)
    }
    assert.ok(cpiAudit(e,replay[id],n,now,null).cards.slice(1,5).every(c=>c.status==='数据不足'))
  }
  const sample=observed(us,replay.us22,5,now,true)
  assert.deepEqual(sample.eur.map(p=>p.value),[1.0161,1.0162,1.0074])
  assert.deepEqual(sample.oi.map(p=>p.value),[146893.25,144380.633,139880.062])
  assert.deepEqual(observed(event('cpi26'),replay.cpi26,5,now,true).qqq.map(p=>p.value),[677.75,677.9,672.73])
})
test('no pre-release, blind, shifted, missing or unsupported study',()=>{
  for(const args of [[us,replay.us22,5,now,false],[us,replay.us22,5,now,'true'],[us,replay.us22,5,Date.parse(us.iso)-1,true],
    [us,replay.us22,1440,now,true],[us,replay.us22,5,Infinity,true],[us,replay.cpi26,5,now,true],
    [{...us,iso:us.iso.replace('30','31')},replay.us22,5,now,true]]) assert.equal(observed(...args),null)
})
function fixture(kind='policy',n=5) {
  const data=template(us,n,kind)
  Object.assign(data,{source:'https://example.org/minutes',venue:'TEST',
    instrument:({policy:'ZQ-2022-10',nq:'NQ-2022-12',yield2:'91282CFE6'})[kind]??data.instrument})
  data.rows.forEach((r,i)=>Object.assign(r,{knownAt:r.end.replace('Z',':00Z'),value:kind==='forced'?0:kind==='yield2'?3:97+i/100}))
  return data
}
const parse=data=>parseStudy(JSON.stringify(data),us,now,true)
test('local comparisons require one consistent instrument, source and complete close / flow intervals',()=>{
  for (const kind of Object.keys(kinds)) for (const n of durations) {
    const item=fixture(kind,n)
    assert.equal(item.rows.length,kind==='forced'?2*n:3)
    assert.deepEqual(parse(item),item)
  }
  const flow=fixture('forced',240)
  assert.throws(()=>parse({...flow,rows:flow.rows.slice(1)}))
  assert.throws(()=>parse({...flow,method:'snapshot'}))
  flow.rows[42].value=-1
  assert.throws(()=>parse(flow))
  assert.deepEqual(changes('policy',[97,96.875,96.75]),[12.5,12.5])
  assert.deepEqual(changes('yield2',[3,2.875,3.125]),[-12.5,25])
})
test('reject malformed, leaked, shifted, stale contract and unverifiable evidence without partial application',()=>{
  const text=JSON.stringify(fixture())
  for (const input of ['','{','null','[]',' '.repeat(100001)]) assert.throws(()=>parseStudy(input,us,now,true))
  assert.throws(()=>parseStudy(text,us,now,false))
  assert.throws(()=>parseStudy(text,us,Date.parse(us.iso),true))
  assert.throws(()=>parseStudy(text,event('nov26'),now,true))
  const userInfo=new URL('https://example.org/x')
  userInfo.username='example'
  userInfo.password='dummy'
  for (const patch of [{instrument:'ZQ-2022-08'},{instrument:'ZQ-2022-13'},{instrument:'ZQ1!'},{minutes:60},
    {venue:null},{source:userInfo.href},{source:'https://example.org/x?secret=abc'},
    {source:'javascript:alert(1)'},{unit:'%'},{method:'day'},{extra:0}]) assert.throws(()=>parse({...fixture(),...patch}))
  for (const patch of [{value:null},{value:'97'},{value:999},{knownAt:'2022-09-13T12:29:59Z'},
    {knownAt:'2022-09-13T12:30:00'},{knownAt:'2022-09-31T12:30:00Z'},{knownAt:'2028-01-01T00:00:00Z'},
    {start:'2022-09-13T12:30Z'},{end:us.iso+' '},{venue:'OTHER'}]) {
    const data=fixture()
    Object.assign(data.rows[1],patch)
    assert.throws(()=>parse(data))
  }
})

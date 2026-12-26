import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {events,bj} from '../lib/events.ts'
import {readMarketSeries} from '../ui/market.js'
import {archiveReleaseId} from '../ui/releaseStudyArchive.js'
import {historicalReleases,releaseCalendar,releaseIdentity,releaseStudy} from '../ui/releaseStudy.js'

const store=file=>JSON.parse(readFileSync(new URL('../public/store/'+file+'.json',import.meta.url)))
const market=readMarketSeries(store('market'))
const feed=store('calendar').items
const calendar=releaseCalendar(feed)
const event=id=>calendar.find(e=>e.id===id)
const october=event('bea-pce-2026-11-25'),second=event('bea-gdp-2026-11-25')
const november=event('auto-pce-2026-12-23'),third=event('auto-gdp-2026-12-23')
const now=Date.parse('2026-12-22T06:44:44Z')
const check=(event,overrides={})=>releaseStudy(event,{calendar,now,revealed:true,...overrides})
const row=(key,series,overrides={})=>check(october,{market:{[key]:series},...overrides}).review.rows.find(r=>r.key===key)

test('BEA schedules preserve national release, Beijing time, edition and statistical month or quarter',()=>{
  const supported=feed.filter(e=>['pce','gdp'].includes(e.topic))
  assert.ok(supported.length>=26)
  for (const event of supported) {
    const study=check(event)
    assert.equal(study.id,event.id)
    assert.equal(study.peers.length,1)
    assert.notEqual(study.peers[0].topic,event.topic)
    assert.equal(study.peers[0].iso,event.iso)
    assert.equal(study.phase,'pending')
    assert.ok(study.focus && study.evidence && study.counter)
  }
  assert.deepEqual([check(november).period,check(third).period,check(third).version],['2026-11','2026-Q3','第三次估算'])
  assert.equal(bj(third.iso),'2026-12-23 21:30')
  assert.equal(check(event('auto-pce-2027-01-28')).period,'2026-12')
  assert.equal(check(event('auto-gdp-2027-01-28')).period,'2026-Q4')
  assert.equal(bj(event('auto-gdp-2027-03-31').iso),'2027-03-31 20:30')
})

test('P2-128-D1: automatic links survive archival and conflicting rows cannot replace verified identities',()=>{
  for (const e of feed.filter(releaseIdentity)) assert.equal(archiveReleaseId(e.topic,e.iso),e.id)
  assert.equal(archiveReleaseId(october.topic,october.iso),october.id)
  const wrong={...third,title:second.title}
  const merged=releaseCalendar([wrong,third,{...october,title:november.title},...calendar])
  assert.deepEqual(merged.find(e=>e.id===third.id),third)
  assert.deepEqual(merged.find(e=>e.id===october.id),october)
  assert.deepEqual(releaseCalendar(merged),merged)
  assert.equal(new Set(merged.map(e=>e.id)).size,merged.length)
  assert.equal(merged.length,feed.length+12)
  assert.deepEqual(check(october,{calendar:[]}).peers,[releaseIdentity(second)])
})

test('CPI, regional titles, mismatched source, timestamp or vintage cannot acquire BEA answers',()=>{
  for (const e of [null,undefined,{},...events,...feed.filter(e=>e.topic==='trade')]) assert.equal(check(e),null)
  for (const e of [october,third]) {
    for (const patch of [{source:'其他'},{id:'wrong'},{url:'https://example.org'},{period:'2025-11'},
      {title:'GDP by County and Personal Income by County, 2025'},{version:'初值'},{iso:'2026-11-31T13:30Z'},
      {iso:e.iso.replace('13:30','12:30')},{topic:'cpi'},{topic:'__proto__'}])
      assert.equal(releaseIdentity({...e,...patch}),null)
  }
  for (const clock of [undefined,NaN,Infinity,1e30]) assert.equal(check(october,{now:clock}),null)
})

test('no actuals, revisions, subsequent observations or prices before release or blind reveal',()=>{
  for (const event of historicalReleases) {
    for (const key of ['result','actual','forecast','delta']) assert.ok(!Object.hasOwn(event,key))
    const at=Date.parse(event.iso)
    for (const [time,revealed,phase] of [[at-1,true,'pending'],[at,false,'blind'],[Math.max(at,now),'false','blind']]) {
      const study=check(event,{now:time,market,revealed})
      assert.equal(study.phase,phase)
      assert.equal(study.review,null)
      for (const m of study.measures) {
        assert.ok(m.prior)
        for (const key of ['actual','revised','revision','surprise','later']) assert.equal(m[key],null)
      }
    }
    assert.equal(releaseStudy(event,{now:Math.max(at,now)}).phase,'blind')
    assert.equal(check(event,{now:at}).phase,'published')
  }
})

test('12/23 consensus, prior version, zero and missing survey are distinct and independently clocked',()=>{
  const before=check(november,{now:Date.parse(october.iso)-1})
  assert.ok(before.measures.every(m=>!m.forecast && !m.prior))
  const early=check(november,{now:Date.parse('2026-12-19T04:59:59Z')})
  assert.ok(early.measures.every(m=>!m.forecast && m.prior))
  const current=check({...november,result:'99%',forecast:'99%',delta:'99%'},{market})
  assert.deepEqual(current.measures.map(m=>m.forecast?.value),['0.0%','0.2%','3.7%','3.3%',undefined])
  assert.deepEqual(current.measures.map(m=>m.prior.value),['0.3%','0.3%','3.8%','3.3%','0.0%'])
  assert.equal(current.measures[0].forecast.date,'2026-12-18')
  assert.match(current.measures[0].forecast.url,/20261218\.pdf#page=9$/)
  assert.ok(current.measures.every(m=>m.prior.url===october.url && !m.surprise && !m.actual && !m.revised))
  assert.equal(current.review,null)
  const gdp=check(third).measures[0]
  assert.equal(gdp.prior.url,second.url)
  assert.equal(gdp.forecast.value,'4.3%')
  assert.equal(gdp.revision,null)
})

test('GDP comparisons keep the prior quarter, estimate change and consensus difference separate',()=>{
  const first=event('bea-gdp-2026-10-29')
  const initial=check(first,{now:Date.parse(second.iso)-1}).measures[0]
  assert.equal(initial.prior.period,'2026-Q2')
  assert.equal(initial.prior.value,'2.2%')
  assert.equal(initial.later,null)
  assert.equal(initial.revised,null)
  assert.equal(initial.revision,null)
  assert.equal(check(first).measures[0].later.value,'4.3%')
  const m=check(second).measures[0]
  assert.equal(m.prior.url,first.url)
  assert.equal(m.prior.value,'3.4%')
  assert.equal(m.prior.period,'2026-Q3')
  assert.equal(m.forecast.value,'3.5%')
  assert.equal(m.actual.value,'4.3%')
  assert.equal(m.revision,'+0.9 个百分点')
  assert.equal(m.surprise,'+0.8 个百分点')
})

test('headline vs core, month vs year, and real spending use individually sourced vintages',()=>{
  const study=check(october)
  assert.deepEqual(study.measures.map(m=>m.actual.value),['0.3%','0.3%','3.8%','3.3%','0.0%'])
  assert.deepEqual(study.measures.map(m=>m.forecast.value),['0.3%','0.3%','3.8%','3.2%','0.0%'])
  const [mom,,yoy,coreYoy,spending]=study.measures
  assert.match(mom.forecast.url,/20261120\.pdf#page=10$/)
  assert.match(spending.forecast.url,/USBottomLine_20261120\.pdf#page=4$/)
  assert.equal(mom.surprise,'0.0 个百分点')
  assert.equal(coreYoy.surprise,'+0.1 个百分点')
  assert.equal(yoy.revised,null)
  assert.equal(spending.revised.value,'0.1%')
  assert.equal(spending.revised.period,'2026-09')
  const june=check(event('bea-pce-2026-07-30')).measures
  assert.equal(june[0].actual.value,'-0.1%')
  assert.ok(june.slice(0,4).every(m=>!m.forecast && !m.surprise))
})

test('verified historical closes survive an older snapshot and Thanksgiving never replaces Friday',()=>{
  const review=check(october,{market}).review
  assert.deepEqual(review,check(second,{market}).review)
  assert.deepEqual([review.from,review.date,review.through],['2026-11-24','2026-11-25','2026-11-27'])
  assert.match(review.note,/历史快照日期/)
  assert.match(review.note,/无法还原发布瞬间或拆分同刻/)
  assert.deepEqual(review.rows.map(r=>[r.key,r.unit,+r.move.toFixed(2),+r.follow.toFixed(2)]),[
    ['us2y','bp',-2,6],['us10y','bp',-6,3],['usd','%',-0.13,0.19],
    ['gold','%',-0.73,2.18],['nasdaq','%',-0.62,1.67],['btc','%',1.06,0.20]])
  assert.equal(review.rows[0].persistence,'由跌转涨')
  assert.equal(review.rows.at(-1).persistence,'同向收窄')
})

test('each missing, cached or duplicated session stays missing without moving either endpoint',()=>{
  const s=market.btc
  for (const date of ['2026-11-24','2026-11-25','2026-11-27']) {
    const missing=s.points.filter(([d])=>d!==date)
    const duplicated=s.points.flatMap(item=>item[0]===date ? [item,item] : [item])
    for (const points of [missing,duplicated]) {
      const r=row('btc',{...s,points})
      assert.equal(Number.isFinite(r.move),date==='2026-11-27')
      assert.equal(r.follow,null)
      assert.ok(r.status.includes(date))
      assert.equal(r.persistence,'无法判断')
    }
  }
  for (const patch of [{cached:true},{failedYears:['2026']},{source:'other'},{unit:'点'},{url:market.gold.url},
    {derived:true},{snapshotAt:'2027-01-01T00:00Z'},{retrievedAt:'2026-11-24T20:00Z'},
    {asOf:'2026-12-21T15:00Z'},{points:[...s.points].reverse()}])
    assert.equal(row('btc',{...s,...patch}).move,null)
  assert.equal(row('us2y',market.us10y).move,null)
  assert.equal(row('nasdaq',market.spx).move,null)
})

test('intraday prices never become closes by waiting, even across the shortened session',()=>{
  const point=(key,asOf,collected=asOf)=>({...market[key],asOf,retrievedAt:collected,snapshotAt:collected,
    points:market[key].points.filter(([date])=>date<=asOf.slice(0,10))})
  for (const key of ['btc','gold','usd']) {
    const s=point(key,'2026-11-25T21:58Z','2026-11-26T12:00Z')
    assert.equal(row(key,s).move,null)
    assert.match(row(key,s).status,/收盘未确认/)
  }
  assert.equal(row('us2y',point('us2y','2026-11-25','2026-11-25T15:00Z')).move,null)
  assert.equal(row('nasdaq',point('nasdaq','2026-11-25T20:59Z')).move,null)
  const shortened=row('nasdaq',point('nasdaq','2026-11-27T17:59Z'))
  assert.ok(Number.isFinite(shortened.move))
  assert.equal(shortened.follow,null)
  assert.match(shortened.status,/11-27.*未确认/)
  assert.ok(Number.isFinite(row('nasdaq',point('nasdaq','2026-11-27T18:00Z')).follow))
})

test('P2-128-D1: an elapsed schedule without a release can show only a labelled date comparison',()=>{
  const next=event('auto-pce-2027-01-28')
  const future=Date.parse('2027-01-31T00:00Z')
  const rates={...market.us2y,asOf:'2027-01-29',retrievedAt:'2027-01-30T00:00Z',snapshotAt:'2027-01-30T01:00Z',
    points:[['2027-01-27',4.6],['2027-01-28',4.65],['2027-01-29',4.55]]}
  const options={now:future,market:{us2y:rates}}
  const result=check(next,options)
  assert.equal(result.phase,'missing')
  assert.match(result.review.note,/仅作计划日对照/)
  assert.ok(result.measures.every(m=>!m.actual && !m.revised && !m.surprise))
  assert.equal(result.review.rows[0].move,5)
  assert.equal(result.review.rows[0].follow,-5)
  assert.equal(check(next,{...options,revealed:false}).review,null)
})

test('P6-136: December BEA vintages retain source-specific revisions without backdating answers',()=>{
  const at=Date.parse('2026-12-23T13:30Z')
  const pce=check(november,{now:at}),gdp=check(third,{now:at})
  for (const e of [november,third]) {
    const schedule=feed.find(row=>row.id===e.id)
    assert.deepEqual(releaseIdentity(schedule),releaseIdentity(e))
    assert.equal(check(e,{now:at}).concurrent.length,2)
    for (const opts of [{now:at-1},{now:at,revealed:false}]) {
      const hidden=check(e,opts)
      assert.equal(hidden.note,null)
      assert.deepEqual(hidden.concurrent,[])
      assert.equal(hidden.review,null)
      assert(hidden.measures.every(m=>!m.actual && !m.revised && !m.surprise))
    }
  }
  assert.deepEqual(pce.measures.map(m=>m.actual.value),['0.1%','0.2%','3.8%','3.4%','0.3%'])
  assert.deepEqual(pce.measures.map(m=>m.revised.value),['0.3%','0.3%','3.9%','3.3%','-0.1%'])
  assert.deepEqual(pce.measures.map(m=>m.surprise),['+0.1 个百分点','0.0 个百分点','+0.1 个百分点','+0.1 个百分点',null])
  assert.equal(pce.measures[4].forecast,null)
  assert.match(pce.note,/未列实际消费支出共识/)
  assert.match(pce.measures[2].revised.url,/price-index$/)
  assert.match(pce.measures[3].revised.url,/excluding-food-and-energy$/)
  assert.equal(check(october,{now:at-1}).measures[2].later,null)
  assert.equal(check(october,{now:at}).measures[2].later.url,pce.measures[2].revised.url)
  const [row]=gdp.measures
  assert.deepEqual([row.prior.value,row.actual.value,row.forecast.value],['4.3%','4.3%','4.3%'])
  assert.deepEqual([row.revision,row.surprise],['0.0 个百分点','0.0 个百分点'])
  assert.deepEqual(gdp.peers,[releaseIdentity(november)])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {sourceStatus} from '../ui/sourceStatus.js'
import {marketSeriesName,readMarketSeries} from '../ui/market.js'

const clock='2026-12-26T03:38:17Z',time=Date.parse(clock)
const entry=(date,frequency='美股交易日')=>({asOf:date,points:[[date,10]],frequency,retrievedAt:clock,snapshotAt:clock})

test('a successful retrieval does not alter a disclosure date, reclassify a delayed ETF, or mask an error',()=>{
  const m=readMarketSeries({asOf:clock,series:{etf:entry('2026-12-11'),ibitFlow:entry('2026-12-11')}})
  for(const id of Object.keys(m)){
    const result=sourceStatus(id,m[id],time)
    assert.equal(result.date,'2026-12-11')
    assert.equal(result.cached,false)
    assert.equal(result.stale,false)
    assert.equal(result.delayed,true)
    assert.match(result.label,/披露滞后/)
  }
  const before=entry('2026-12-11')
  const stale=readMarketSeries({series:{etf:before},asOf:clock,errors:{etfnew:true}}).etf
  assert(sourceStatus('etf',stale,time).cached)
  assert.equal(before.cached,undefined)
})
test('weekly and monthly statistics keep their own cadence, identity and clock checks',()=>{
  for(const [id,frequency,date] of [['retail','月度','2026-11-01'],['claims','周度','2026-12-19']]){
    const s=entry(date,frequency)
    assert(marketSeriesName(id))
    const status=sourceStatus(id,s,time)
    assert.equal(status.date,date)
    assert(!status.cached&&!status.delayed&&!status.unknown)
    assert(sourceStatus(id,{...s,snapshotAt:'2026-12-24T00:00:00Z'},time).unknown)
    assert.equal(sourceStatus(id,entry('2026-11-31',frequency),time).date,'')
    assert(sourceStatus(id,entry('2026-08-01',frequency),time).delayed)
  }
})

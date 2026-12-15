import test from 'node:test'
import assert from 'node:assert/strict'
import market from '../public/store/market.json' with {type:'json'}
import {conditions} from '../ui/conditions.js'
import {readMarketSeries} from '../ui/market.js'
import {day,previousWeekday,utcDate} from '../ui/freshness.js'

const clock='2026-12-15T06:54:42Z'
const monday='2026-12-14'
const month='2026-11-01'
const week='2026-12-09'
const stamp=time=>new Date(time).toISOString()
const all=(series,now=clock)=>conditions(series,Date.parse(now))
const group=(id,series,now)=>all(series,now).find(g=>g.id===id)
const observe=(key,s,now)=>all({[key]:s},now).flatMap(g=>g.rows).find(r=>r.key===key)

// Fixed synthetic observations. Use the actual Mac field names, units, URLs
// and frequencies from the checked-in fixture.
function sample(key,date,values,time=clock) {
  const s=market.series[key]
  const points=[]
  let d=date
  for (const v of values.toReversed()) {
    points.unshift([d,v])
    if (s.frequency==='月度') d=utcDate(Date.parse(d)-day).slice(0,7)+'-01'
    else if (s.frequency==='周度') d=utcDate(Date.parse(d)-7*day)
    else d=previousWeekday(d)
  }
  const asOf=s.frequency==='日线' ? date+'T21:15:00Z' : date
  return {...s,points,asOf,retrievedAt:time,snapshotAt:time}
}

test('displayed levels and changes are independent, ties get half weight, no current or expired history',()=>{
  const previous=Array.from({length:20},(_,i)=>i)
  const row=value=>observe('jobs',sample('jobs',month,[...previous,value]))
  assert.equal(row(3.5).percentile,20)
  assert.equal(row(3.5).band,'相对低位')
  assert.equal(row(15.5).percentile,80)
  assert.equal(row(15.5).band,'相对高位')
  assert.equal(row(15.5).change,-1.5)
  assert.equal(row(15).percentile,77.5)
  assert.equal(row(15).band,'中间区间')
  const rank=observe('jobs',sample('jobs',month,[100,...Array(23).fill(5),4,6]))
  assert.equal(rank.n,24)
  assert.equal(rank.percentile,100)
  assert.equal(rank.from,'2024-11')
})

test('insufficient and constant references never get a high or low band',()=>{
  for (const [key,date,min] of [['jobs',month,18],['tga',week,40],['real',monday,180]]) {
    const fixture=n=>sample(key,date,Array.from({length:n+1},(_,i)=>i+1))
    assert.equal(observe(key,fixture(min-1)).band,'样本不足')
    assert.equal(observe(key,fixture(min)).percentile,100)
    const flat=sample(key,date,[...Array(min).fill(10),30])
    assert.equal(observe(key,flat).band,'历史值相同')
    assert.equal(observe(key,flat).percentile,undefined)
    const invalid=fixture(min)
    invalid.points[0][1]=null
    assert.equal(observe(key,invalid).n,min-1)
  }
})

test('equity uses index returns and VIX points, with inclusive boundaries and explicit disagreement',()=>{
  const nasdaq=sample('nasdaq',monday,[200,201,202,201,200,202])
  const vix=sample('vix',monday,[20.11000061,20,21,21,20,21.10999954])
  const result=group('equity',{nasdaq,vix})
  assert.equal(result.status,'分歧 · 同升')
  assert.deepEqual(result.rows.map(r=>[r.change,r.changeUnit]),[[1,'%'],[1,'点']])
  nasdaq.points.at(-1)[1]=201.98
  assert.equal(group('equity',{nasdaq,vix}).status,'纳指未达门槛')
  nasdaq.points.at(-1)[1]=198
  assert.equal(group('equity',{nasdaq,vix}).status,'纳指降、VIX升')
  vix.points.at(-1)[1]=19.11
  assert.equal(group('equity',{nasdaq,vix}).status,'分歧 · 同降')
})

test('Nasdaq rounds exact half steps away from zero before the inclusive 1% cutoff',()=>{
  const movement=end=>observe('nasdaq',sample('nasdaq',monday,[20000,20000,20000,20000,20000,end]))
  for (const sign of [1,-1]) {
    const boundary=movement(20000+sign*199) // ±0.995%
    assert.equal(boundary.change,sign)
    assert.equal(boundary.direction,sign)
    const smaller=movement(20000+sign*198.99)
    assert.equal(smaller.change,sign*0.99)
    assert.equal(smaller.direction,0)
  }
})

test('basis points, percentage points, payroll increments and balances have separate thresholds',()=>{
  const us10y=sample('us10y',monday,[4,4,4,4,4,4.05])
  const real=sample('real',monday,[-0.5,-0.5,-0.5,-0.5,-0.5,-0.55])
  const bonds=group('bonds',{us10y,real})
  assert.deepEqual(bonds.rows.map(r=>r.change),[5,-5])
  assert.match(bonds.status,/分歧/)
  const unemployment=sample('unemployment',month,[4.1,4.1,4.1,4])
  const jobs=sample('jobs',month,[40,100,0,-10])
  const labor=group('labor',{unemployment,jobs})
  assert.deepEqual(labor.rows.map(r=>r.change),[-0.1,-50])
  assert.equal(labor.status,'分歧 · 同降')
  const cpi=sample('cpi',month,[2.3,2.4,2.4,2.5])
  const corecpi=sample('corecpi',month,[2.6,2.5,2.5,2.5])
  assert.equal(group('prices',{cpi,corecpi}).status,'核心 CPI 同比未达门槛')
  const walcl=sample('walcl',week,[6000,6000,6000,6000,6010])
  const tga=sample('tga',week,[500,500,500,500,490])
  assert.equal(group('balance',{walcl,tga}).status,'联储总资产升、财政部账户降')
})

test('missing months, Wednesdays and weekdays break the change but keep a verified current reading',()=>{
  for (const [key,date,n,gap] of [['cpi',month,4,'2026-10'],['walcl',week,5,'2026-12-02'],['nasdaq',monday,6,'2026-12-11']]) {
    const input=sample(key,date,[...Array(n-1).fill(2),4])
    input.points.splice(-2,1)
    const row=observe(key,input)
    assert.equal(row.gap,gap+' 缺测')
    assert.equal(row.value,4)
    assert.equal(row.change,undefined)
    input.points.shift()
    assert.equal(observe(key,input).prior,undefined)
  }
  const jobs=sample('jobs','2026-10-01',[40,50,50,-10])
  const unemployment=sample('unemployment',month,[4,4,4,4.1])
  assert.equal(group('labor',{unemployment,jobs}).status,'观测期不同 · 分开看')
})

test('winter and summer close gates are distinct for Nasdaq, VIX and Treasury',()=>{
  for (const [date,hour] of [[monday,21],['2026-06-15',20]]) {
    const at=offset=>stamp(Date.parse(date+'T'+hour+':00:00Z')+offset*1000)
    for (const [key,delay] of [['vix',900],['nasdaq',0]]) {
      const s=sample(key,date,[21],at(3600))
      assert.equal(observe(key,{...s,asOf:at(delay-1)},at(3600)).issue,'盘中读数')
      assert.equal(observe(key,{...s,asOf:at(delay)},at(3600)).value,21)
      assert.equal(observe(key,{...s,asOf:at(delay),retrievedAt:at(delay-1)},at(3600)).value,undefined)
      assert.equal(observe(key,{...s,asOf:at(delay),retrievedAt:at(delay),snapshotAt:at(3599)},at(3599)).value,undefined)
    }
    const bond=sample('real',date,[2],at(3600))
    assert.equal(observe('real',{...bond,retrievedAt:at(3599)},at(3600)).issue,'披露时点待核实')
    assert.equal(observe('real',bond,at(3600)).value,2)
  }
})

test('EFFR uses the previous business day after 09:00 New York, including weekends',()=>{
  for (const [date,hour] of [[monday,14],['2026-06-15',13]]) {
    const friday=previousWeekday(date), thursday=previousWeekday(friday)
    const at=date+'T'+hour+':00:00Z', before=stamp(Date.parse(at)-1000)
    const s=sample('effr',friday,[4],at)
    assert.equal(observe('effr',s,at).value,4)
    assert.equal(observe('effr',{...s,retrievedAt:before},at).issue,'披露时点待核实')
    const prev=sample('effr',thursday,[4],before)
    assert.equal(observe('effr',prev,before).value,4)
    assert.equal(observe('effr',prev,at).issue,'较早观测 · 待更新')
    assert.equal(observe('effr',sample('effr',date,[4],at),at).value,undefined)
  }
})

test('H.4.1 respects Wednesday balances and the usual Thursday publication gate',()=>{
  for (const [date,at] of [[week,'2026-12-10T21:30:00Z'],['2026-06-10','2026-06-11T20:30:00Z']]) {
    const s=sample('tga',date,[35],at)
    const before=stamp(Date.parse(at)-1000)
    assert.equal(observe('tga',s,at).value,35)
    assert.equal(observe('tga',{...s,retrievedAt:before},at).issue,'周度时点待核实')
    const prev=sample('tga',utcDate(Date.parse(date)-7*day),[29],before)
    assert.equal(observe('tga',prev,before).value,29)
    assert.match(observe('tga',prev,at).issue,/过期/)
  }
})

test('monthly dates represent completed NY months only, including year rollover',()=>{
  const at='2027-01-01T05:00:00Z', before='2027-01-01T04:59:59Z'
  const input=sample('cpi','2026-12-01',[2.1],at)
  assert.equal(observe('cpi',{...input,retrievedAt:before},at).issue,'统计月待核实')
  assert.equal(observe('cpi',sample('cpi',month,[2.1],at),at).value,2.1)
  assert.equal(observe('cpi',sample('cpi','2026-10-01',[2.1],at),at).issue,'统计月已过期')
  assert.equal(observe('cpi',sample('cpi','2027-01-01',[2.1],at),at).issue,'统计月待核实')
})

test('unknown provenance, stale retrievals, swapped series and invalid dates fail closed',()=>{
  const s=sample('us10y',monday,[4,4,4,4,4,4.1])
  const future=stamp(Date.parse(clock)+1000)
  for (const overrides of [{source:''},{unit:'点'},{name:market.series.us2y.name},{url:'https://example.org'},
    {derived:true},{frequency:'月度'},{cached:true},{retrievedAt:undefined},{retrievedAt:future},
    {snapshotAt:future},{snapshotAt:null},{snapshotAt:'2026-12-15T07:00:00'},{asOf:'2026-12-15'},
    {points:[...s.points,[monday,4.1]]},{points:[...s.points,['2026-11-31',4]]},{points:[]},
    {points:[[monday,NaN]]}]) {
    const result=observe('us10y',{...s,...overrides})
    assert(result.issue)
    assert.equal(result.value,undefined)
  }
  const now=Date.parse(clock)
  const jobs=sample('jobs',month,[20],stamp(now-2*day))
  assert.equal(observe('jobs',jobs).value,20)
  assert.equal(observe('jobs',jobs,stamp(now+1)).issue,'采集已过期')
  assert.equal(observe('jobs',undefined).issue,'观测缺失')
})

test('old snapshots carry container time and shared or annual failures to only the relevant readings',()=>{
  const asOf='2027-01-06T02:00:00Z'
  const series={}
  for (const key of ['us10y','real']) series[key]=sample(key,'2027-01-05',[3,3,3,3,3,3.2],asOf)
  for (const key of ['fed','effr']) series[key]=sample(key,'2027-01-04',[4],asOf)
  for (const key of ['walcl','tga']) series[key]=sample(key,'2026-12-30',[100],asOf)
  for (const s of Object.values(series)) delete s.snapshotAt
  const m=readMarketSeries({series,asOf,errors:{treas2026:'failure',real2024:'failure',fedrate:'failure',h41:'failure'}})
  for (const key of ['walcl','tga','fed','effr']) assert.equal(observe(key,m[key],asOf).issue,'沿用缓存')
  const bonds=group('bonds',m,asOf)
  assert.equal(bonds.rows[0].gap,'2026-12-29 缓存')
  assert.equal(bonds.rows[0].n,2)
  assert.equal(bonds.rows[1].change,20)
  assert.equal(bonds.status,'方向待确认')
  assert.equal(series.effr.snapshotAt,undefined)
})

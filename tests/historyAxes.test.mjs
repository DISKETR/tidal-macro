import test from 'node:test'
import assert from 'node:assert/strict'
import market from '../public/store/market.json' with {type:'json'}
import {historyAxes,historyDateLabel,historyYearMarks,closelySpacedYears,numericTick,availablePeriods} from '../ui/historyAxes.js'

test('C05: history axes keep unique, monotone labels in the observed supply, liquidity and M2 domains',()=>{
  const representative={
    btcSupply:[20110000,20113000,20116000,20119000,20122000,20125000],
    totaloi:[34000,34500,35000,35500,36000],
    globalm2:[109750,110000,110250,110500,110750,111000],
    m2:[21000,21500,22000,22500,23000,23500],
    funding:[-.00000002,-.00000001,0,.00000001,.00000002],
  }
  const axes=historyAxes({data:market.series.m2.points.slice(-30).map(([d])=>d)},{scale:true,splitNumber:4})
  assert.equal(axes.grid.containLabel,true)
  for (const [key,ticks] of Object.entries(representative)) {
    const labels=ticks.map(axes.yAxis.axisLabel.formatter)
    assert.equal(new Set(labels).size,ticks.length,key)
    assert.deepEqual(labels.map(s=>Number(s.replaceAll(',',''))),ticks,key)
  }
  assert.equal(numericTick(20125516.69598256),'20,125,516.69598256')
  assert.equal(numericTick(0),'0')
})

test('C05: spanning years labels monthly points by year and month without conflating daily dates',()=>{
  const months=market.series.m2.points.map(([d])=>d)
  const monthly=months.map(historyDateLabel(months))
  assert.equal(new Set(monthly).size,months.length)
  assert.deepEqual(monthly.slice(-4),['2026-07','2026-08','2026-09','2026-10'])
  const dates=['2025-12-31','2026-01-01','2026-01-02']
  assert.deepEqual(dates.map(historyDateLabel(dates)),dates)
  const week=['2026-12-08','2026-12-15']
  assert.deepEqual(week.map(historyDateLabel(week)),['12/08','12/15'])
})

test('C05: a four-point history groups all equivalent periods but keeps affected date counts',()=>{
  assert.deepEqual(availablePeriods(4),[{size:4,requests:[30,90,365,1800]}])
  assert.deepEqual(availablePeriods(70),[{size:30,requests:[30]},{size:70,requests:[90,365,1800]}])
  assert.deepEqual(availablePeriods(1800),[30,90,365,1800].map(size=>({size,requests:[size]})))
})


test('C05 L242: cross-year axis explicitly selects one observed date per year, including narrow partial years',()=>{
  const months=market.series.m2.points.map(([day])=>day)
  const dated=historyAxes({data:months},{})
  const labels=dated.xAxis.axisLabel
  assert.equal(dated.xAxis.data,months)
  assert.equal(labels.hideOverlap,true)
  assert.deepEqual(months.filter((day,index)=>labels.interval(index,day)).map(labels.formatter),
    ['2021\n06','2022\n06','2023\n06','2024\n06','2025\n06','2026\n05'])
  assert.equal(closelySpacedYears(historyYearMarks(months),months.length),false)
  const sparse=['2020-12-31','2021-01-01','2021-02-15','2021-04-15','2021-06-30',
    '2021-07-01','2021-09-01','2021-12-30','2026-01-01']
  const ticks=historyAxes({data:sparse},{}).xAxis.axisLabel
  assert.deepEqual(sparse.filter((day,index)=>ticks.interval(index,day)).map(ticks.formatter),
    ['2020-12-31','2021-06-30','2026-01-01'])
  const clustered=['2020-12-31','2021-01-01','2025-01-01',...months.slice(49)]
  const marks=historyYearMarks(clustered)
  assert.deepEqual(marks.map(({year})=>year),['2020','2021','2025','2026'])
  assert(marks.every(({index,year})=>clustered[index].startsWith(year+'-')))
  assert.equal(closelySpacedYears(marks,clustered.length),true)
  assert.deepEqual(historyYearMarks(['2026-12-08','2026-12-15']),[])
  assert.deepEqual(historyYearMarks(['08:30','09:30']),[])
})

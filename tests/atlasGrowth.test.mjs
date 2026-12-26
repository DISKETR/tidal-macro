import test from 'node:test'
import assert from 'node:assert/strict'
import {atlasGrowth,hasAtlasGrowth} from '../ui/atlasGrowth.js'

const now=Date.parse('2026-12-26T08:36:52Z')
const fixtures={
  pce:['PCEPI','个人消费支出价格指数（季调）',
    [['2025-11-01',128.045],['2026-10-01',132.773],['2026-11-01',132.847]]],
  corepce:['PCEPILFE','核心个人消费支出价格指数（季调）',
    [['2025-11-01',127.363],['2026-10-01',131.387],['2026-11-01',131.710]]],
  gdp:['GDPC1','实际 GDP（季调年率）',
    [['2025-07-01',24112.966],['2026-04-01',24408.011],['2026-07-01',24663.360]]]
}
function sample(key,points=fixtures[key][2]){
  const [code,name]=fixtures[key],gdp=key==='gdp'
  return {name,points,asOf:points.at(-1)[0],retrievedAt:'2026-12-26T08:36:52Z',
    source:'美国经济分析局 · FRED '+code,url:'https://fred.stlouisfed.org/series/'+code,
    unit:gdp?'十亿链式2017年美元':'指数（2017=100）',frequency:gdp?'季度':'月度',
    delay:gdp?'季初代表统计季。实际 GDP 季调年率水平，非公告日或季环比折年增速，含后续修订':
      '月初代表统计月。季调价格指数水平，非公告日或环比、同比增速，含后续修订'}
}

test('published BEA levels retain precision, GDP annualizes only quarter-on-quarter',()=>{
  for(const [key,period,year] of [['pce','0.06','3.75'],['corepce','0.25','3.41'],['gdp','4.25','2.28']]){
    const s=sample(key),r=atlasGrowth(key,s,now)
    assert.equal(r.label,key==='gdp'?'2026年第3季度':'2026年11月')
    assert.equal(r.value,s.points[2][1])
    assert.equal(r.period.previous,s.points[1][1])
    assert.equal(r.year.previous,s.points[0][1])
    assert.equal(r.period.rate.toFixed(2),period)
    assert.equal(r.year.rate.toFixed(2),year)
    assert.deepEqual(atlasGrowth(key,{...s,cached:true},now),r)
  }
})

test('round half away from zero at the displayed precision, after computing the ratio',()=>{
  for(const [value,expected] of [[102.345,2.35],[97.655,-2.35],[100.005,0.01],[99.995,-0.01]]){
    const series=sample('pce',[['2025-11-01',100],['2026-11-01',value]])
    assert.equal(atlasGrowth('pce',series,now).year.rate,expected)
  }
})

test('exact prior period and year join independently, never use a nearby observation',()=>{
  for(const key of Object.keys(fixtures)){
    const [year,prior,end]=fixtures[key][2]
    const read=points=>atlasGrowth(key,sample(key,points),now)
    assert.equal(read([year,end]).period.rate,null)
    assert(read([year,end]).year.rate>0)
    assert.equal(read([prior,end]).year.rate,null)
    assert(read([prior,end]).period.rate>0)
    assert.equal(read([end]).year.rate,null)
    assert.equal(read([end]).period.rate,null)
  }
})

test('December to January and Q4 to Q1 use completed periods with falling and flat levels',()=>{
  const r=atlasGrowth('pce',sample('pce',[['2025-01-01',99],['2025-12-01',100],['2026-01-01',99]]),now)
  assert.equal(r.period.label,'2025年12月')
  assert.equal(r.period.rate.toFixed(2),'-1.00')
  assert.equal(r.year.rate,0)
  const g=atlasGrowth('gdp',sample('gdp',[['2025-10-01',100],['2026-01-01',90]]),now)
  assert.equal(g.period.label,'2025年第4季度')
  assert.equal(g.period.rate.toFixed(2),'-34.39')
})

test('unclosed periods, future retrieval and corrupted series cannot become growth facts',()=>{
  const s=sample('pce')
  assert.equal(atlasGrowth('pce',s,now-1),null)
  for(const patch of [{retrievedAt:'2026-02-30T00:00:00Z'},{retrievedAt:undefined},{retrievedAt:'2026-11-30T23:59:59Z'},
    {asOf:'2026-11-30'},{points:[]},{points:null},{derived:true},{cached:'true'},{url:s.url+'#other'},
    {unit:'%'},{source:'FRED'},{name:'核心'},{frequency:'季度'},{delay:''}]){
    assert.equal(atlasGrowth('pce',{...s,...patch},now),null)
  }
  for(const key of ['pce','gdp']){
    const end=fixtures[key][2][2]
    for(const bad of [[end,end],[end,['2025-01-01',1]],[['2026-01-02',1],end],[['2027-01-01',100]],
      [null,end],...['1',0,NaN,Infinity,-1,1.2345,1e9].map(v=>[['2025-01-01',v],end])]){
      assert.equal(atlasGrowth(key,sample(key,bad),now),null)
    }
  }
  for(const [key,date] of [['pce','2026-12-01'],['gdp','2026-10-01'],['gdp','2026-05-01']])
    assert.equal(atlasGrowth(key,sample(key,[[date,100]]),now),null)
  assert.equal(atlasGrowth('corepce',s,now),null)
  for(const key of ['cpi','retail','__proto__','constructor']){
    assert.equal(hasAtlasGrowth(key),false)
    assert.equal(atlasGrowth(key,s,now),null)
  }
})

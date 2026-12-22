import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {clock,sample} from './observationFixtures.mjs'
import {readMarketSeries,sectorStocks,stocks} from '../ui/market.js'
import {STOCK_CODES} from '../ui/stockDirectory.js'
import {observation} from '../ui/observation.js'
import {dailyPrices} from '../ui/closed.js'
import {sectorBasket,sectorComparison,sectorGroupForSymbol,sectorContext} from '../ui/sectors.js'
import {comparisonState,readRoute,routeHash} from '../ui/state.js'
import {searchGroups} from '../ui/search.js'

const m=readMarketSeries(sample(false))
const memory={group:'memory',basis:'snapshot',days:7}
const compare=(data,options=memory,now=clock)=>sectorComparison(data,now,options)
const approx=(a,b)=>assert(Math.abs(a-b)<1e-8)
const daily=symbol=>({...m.mu,source:'Yahoo Finance · '+symbol,url:'https://finance.yahoo.com/quote/'+symbol+'/'})
const route=query=>comparisonState('cross','sectors',query,m)

test('all 29 US subjects resolve to their own close and published references, preserving the original board',()=>{
  const sectors=STOCK_CODES.filter(code=>code!=='000660.KS')
  const data={...m}
  for (const code of sectors) data[code.toLowerCase()] ??= daily(code)
  assert.equal(Object.keys(stocks).length,8)
  assert.equal(new Set(Object.values(sectorStocks)).size,33)
  for (const subject of sectors) {
    const group=sectorGroupForSymbol(subject)
    const state=route('group='+group+'&subject='+subject+'&days=7')
    assert.equal(state.subject,subject)
    assert.deepEqual(comparisonState(...readRoute(routeHash('cross','sectors',state)),m),state)
    assert(!routeHash('cross','nasdaq',state).includes('subject'))
    const result=compare(data,state)
    assert.equal(result.current,true,subject)
    assert.deepEqual(result.dates,['2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-14','2026-12-15'])
    const row=result.rows.find(r=>r.symbol===subject)
    const qqq=result.rows.find(r=>r.symbol==='QQQ')
    const benchmark=result.rows.find(r=>r.symbol===result.benchmark)
    assert(row && qqq)
    approx(row.relative,row.change-qqq.change)
    if (benchmark) approx(row.industry,row.change-benchmark.change)
    else assert.equal(row.industry,null)
    assert.equal(qqq.industry,null)
    if (group==='stock') {
      assert.match(compare(m,state).issue,new RegExp(subject+' .*快照未收录'))
      assert.match(compare(data,{...state,basis:'cpi26',sessions:1}).issue,/没有固定事件档案/)
    }
  }
  assert.deepEqual(sectorBasket('stock','AMD').keys,['amd','soxx','qqq'])
  assert.deepEqual(sectorBasket('stock','AAPL').keys,['aapl','tech','qqq'])
  assert.deepEqual(sectorBasket('stock','TSLA').keys,['tsla','qqq'])
  assert.equal(sectorGroupForSymbol('MU'),'memory')
  assert.equal(sectorGroupForSymbol('SNDK'),'memory')
  assert.equal(sectorGroupForSymbol('MSTR'),'crypto')
  assert.equal(sectorGroupForSymbol('NVDA'),'tech')
})

test('unsupported or mismatched subjects cannot open an unrelated basket, including a fixed event',()=>{
  for (const subject of ['000660.KS','__proto__','qqq','AAPL.','amd','SNDK ','SOXX','IBIT','XLK','QQQ','']) {
    assert.equal(sectorGroupForSymbol(subject),null)
    const result=compare(m,route('subject='+encodeURIComponent(subject)))
    assert(result.issue && !result.rows)
  }
  for (const query of ['group=stock','group=tech&subject=MU','group=memory&subject=AMD&basis=cpi26',
    'subject=MU&subject=SNDK','group=stock&subject=MU']) {
    assert(!compare(m,route(query)).rows,query)
  }
  assert.equal(compare(m,memory,NaN).current,false)
})

test('listing boundaries exclude previous issuers on all equity reads and cannot shorten a requested window',()=>{
  for (const [key,date] of Object.entries({ant:'2026-11-19',ram:'2026-06-24',spcx:'2026-06-12',
    sndk:'2025-02-24',skhy:'2026-07-10',crwv:'2025-03-28',crcl:'2025-06-05',tem:'2024-06-14',frvo:'2026-05-13'})) {
    const source={...daily(sectorStocks[key]),points:[['2023-12-01',123],[date,50],['2026-12-15',100]]}
    assert.equal(observation(key,source,clock).points[0][0],date)
    assert.equal([...dailyPrices(key,source,clock).prices.keys()][0],Date.parse(date))
  }
  const ant=compare({...m,ant:daily('ANT')},route('subject=ANT&days=30'))
  assert.match(ant.issue,/ANT.*共同历史不足/)
  assert.equal(ant.rows,undefined)
})

test('a common missing trading day, wrong ETF, unconfirmed close or a stopped leg cannot produce a current spread',()=>{
  const data={...m}
  for (const key of ['mu','sndk','soxx','qqq']) data[key]={...m[key],points:m[key].points.filter(([d])=>d!=='2026-12-10')}
  assert.match(compare(data).issue,/交易日不一致/)
  for (const source of [m.tech,{...m.soxx,unit:'点'},{...m.soxx,derived:true},{...m.soxx,points:[]},
    {...m.soxx,points:[...m.soxx.points.slice(0,-1),['2026-12-15',null]]},
    {...m.soxx,points:[...m.soxx.points,m.soxx.points.at(-1)]}]) {
    const result=compare({...m,soxx:source})
    assert.match(result.issue,/SOXX/)
    assert(!result.current && !result.rows)
  }
  const pending=compare({...m,mu:{...m.mu,asOf:'2026-12-15T20:59:59Z'}})
  assert.equal(pending.dates.at(-1),'2026-12-14')
  assert(pending.staggered && pending.historyOnly && !pending.current)
  const stale=compare({...m,sndk:{...m.sndk,asOf:'2026-12-10T21:00:00Z',points:m.sndk.points.slice(0,-3)}})
  assert(!stale.current && !stale.rows)
  assert.match(stale.issue,/SNDK 2026-12-10.*暂停比较/)
  const cached=compare({...m,qqq:{...m.qqq,cached:true}})
  assert(cached.historyOnly && cached.cached && !cached.current)
  assert.deepEqual(cached.rows,compare(m).rows)
  const expired=compare(m,memory,clock+7*86400000)
  assert(expired.older && expired.historyOnly && !expired.current && !expired.cached)
  const past=compare(m,{...memory,through:'2026-12-11'})
  assert.equal(past.dates.at(-1),'2026-12-11')
  assert(past.historyOnly && !past.current)
})

test('cross-market changes require both exact dates, use bp for yields, and do not shift another leg or mix archives',()=>{
  const data={...m}
  for (const key of ['us2y','us10y','real']) data[key]={...m[key],retrievedAt:m.mu.retrievedAt,asOf:'2026-12-15',
    points:[['2026-12-08',-0.1],['2026-12-09',0],['2026-12-15',0.2]]}
  const result=compare(data)
  const byKey=(market,cmp=result)=>Object.fromEntries(sectorContext(market,clock,cmp).map(item=>[item.key,item]))
  const rows=byKey(data)
  for (const key of ['us2y','us10y','real']) {
    assert.equal(rows[key].unit,'bp')
    approx(rows[key].change,30)
  }
  for (const key of ['usd','gold','btc']) {
    const value=d=>data[key].points.find(([date])=>date===d)[1]
    assert.equal(rows[key].unit,'%')
    approx(rows[key].change,100*(value('2026-12-15')/value('2026-12-08')-1))
  }
  for (const date of ['2026-12-08','2026-12-15']) {
    const gold={...data.gold,points:data.gold.points.filter(([d])=>d!==date)}
    const missing=byKey({...data,gold})
    assert.equal(missing.gold.change,null)
    assert.match(missing.gold.issue,new RegExp(date))
    assert.deepEqual(missing.btc,rows.btc)
  }
  const current={...data.btc,points:data.btc.points.slice(0,-1),asOf:'2026-12-15T23:59:00Z'}
  assert.match(byKey({...data,btc:current}).btc.issue,/收盘未确认/)
  assert.equal(byKey({...data,us2y:m.real}).us2y.change,null)
  const cached=byKey({...data,us2y:{...data.us2y,failedYears:['2026']}})
  assert(cached.us2y.cached && cached.us2y.historyOnly)
  assert.equal(cached.real.historyOnly,false)
  const past=compare(data,{...memory,through:'2026-12-11'})
  assert(sectorContext(data,clock,past).every(row=>row.historyOnly))
  assert.deepEqual(sectorContext(data,clock,compare({},memory)),[])
  assert.deepEqual(sectorContext(data,clock,compare({},{...memory,basis:'cpi26',sessions:5})),[])
})

test('WTI is a timed continuous-future observation, distinct from Brent and stale or cached values',()=>{
  const oil={...m.oil,asOf:'2026-12-15T21:00:00Z',retrievedAt:m.mu.retrievedAt,
    points:[['2026-12-14',50],['2026-12-15',52]]}
  const check=(changes={},now=clock)=>observation('oil',{...oil,...changes},now)
  const cutoff=Date.parse(oil.asOf)+86400000
  assert(check().provisional && check({},cutoff-1).usable)
  assert(!check({},cutoff).usable)
  assert(check({cached:true}).cached && !check({cached:true}).usable)
  for (const change of [{url:m.brent.url},{source:m.brent.source},{frequency:'周度'},{unit:'美元'},{derived:true}])
    assert.match(check(change).issue,/来源或口径/)
  assert.match(check({retrievedAt:'2026-12-15T20:59:59Z'}).issue,/时点/)
})

test('stock-directory matches keep only one shortcut without altering site-wide asset or calendar searches',async()=>{
  const buildResult=await build({stdin:{resolveDir:process.cwd(),contents:"export {directoryResults} from './ui/dialogs.jsx'"},
    bundle:true,write:false,format:'esm',target:'es2022'})
  const {directoryResults}=await import('data:text/javascript;base64,'+Buffer.from(buildResult.outputFiles[0].text).toString('base64'))
  for (const series of [{},{...m,aapl:{...daily('AAPL'),name:'苹果 AAPL'},ant:daily('ANT'),ram:daily('RAM')}]) {
    for (const [query,code] of [['SNDK','SNDK'],['美光','MU'],['ＡＡＰＬ','AAPL'],['苹果','AAPL'],['ANT','ANT'],['RAM','RAM']]) {
      const site=searchGroups({links:[],series,indicators:[],stories:[]},query)
      const copy=structuredClone(site)
      const results=directoryResults(query,site)
      assert.deepEqual([results[0].matches[0].page,results[0].matches[0].id],['market-stock',code])
      assert(!results.some(g=>g.kind==='asset' && g.matches.some(item=>item.id===code.toLowerCase())))
      assert.deepEqual(site,copy)
    }
  }
  const others=[{kind:'calendar',matches:[{page:'calendar',id:'CPI'}]},{kind:'calendar-notice',matches:[]}]
  assert.deepEqual(directoryResults('MU',others).slice(1),others)
  assert.equal(directoryResults('2026-11-10',others),others)
})

import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import {filterMarketRows,localIndicatorMatch,searchGroups,searchIdentity,searchLimit} from '../ui/search.js'
import {comparisonState,readRoute,routeHash} from '../ui/state.js'

const quote=(name,code)=>({name,url:'https://finance.yahoo.com/quote/'+encodeURIComponent(code)+'/',
  points:[['2026-11-12',100]]})
const series={
  etf:quote('美国现货 BTC ETF 净流量','FBTC'),
  qqq:quote('纳指 100 ETF','QQQ'),
  nasdaq:quote('纳斯达克综合','^IXIC'),
  sndk:quote('闪迪 SNDK','SNDK'),
  btc:quote('比特币','BTC-USD'),
  eth:quote('以太坊','ETH-USD'),
  gold:quote('黄金期货','GC=F'),
  cpi:{name:'CPI 同比',source:'BLS'},
  corecpi:{name:'核心 CPI 同比',source:'BLS'},
}
const indicators=[
  {id:'nasdaq',name:'纳斯达克综合指数'},
  {id:'cpi',name:'消费者物价 CPI'},
  {id:'corecpi',name:'核心 CPI'},
  {id:'pce',name:'个人消费支出价格 PCE'},
  {id:'corepce',name:'核心 PCE'},
  {id:'gold',name:'黄金'},
  {id:'boj',name:'日本央行 BOJ'},
]
const stories=[{title:'Example derivative analysis',
  raw:'A revised FRED headline in English',url:'https://fixture.invalid/news',source:'Federal Reserve'}]
const links=[['home','市场总览'],['btc','比特币分析']]
const records={links,series,indicators,stories,headlineTerms:()=>'示例定义'}
const all=term=>searchGroups(records,term).flatMap(g=>g.matches.map(({page,id})=>[page,id]))

test('S02+S03 native asset IDs outrank navigation and derivative results',()=>{
  for(const term of ['BTC','btc','ＢＴＣ','BTC-USD']) assert.deepEqual(all(term)[0],['asset','btc'])
  assert.deepEqual(all('ETH')[0],['asset','eth'])
  assert.deepEqual(all('SNDK')[0],['asset','sndk'])
  assert.deepEqual(all('闪迪')[0],['asset','sndk'])
  assert(all('BTC').some(([page])=>page==='btc'),'analysis route remains searchable')
  assert(all('BTC').some(([page,id])=>page==='asset' && id==='etf'),'derived entries remain searchable')
  assert.deepEqual(all('').slice(0,links.length),links.map(([page])=>[page,'']))
})

test('S02+S05 shared alias resolution distinguishes Nasdaq Composite and QQQ',()=>{
  assert.deepEqual(all('纳指').slice(0,3),[['asset','nasdaq'],['asset','qqq'],['atlas','nasdaq']])
  for (const term of ['IXIC','^IXIC',' ^ＩＸＩＣ ']) {
    assert.deepEqual(all(term),[['asset','nasdaq'],['atlas','nasdaq']])
    assert.deepEqual(filterMarketRows(series,term).map(([id])=>id),['nasdaq'])
  }
  assert.equal(searchIdentity('asset','nasdaq',series.nasdaq),'^IXIC · 综合指数')
  assert.equal(searchIdentity('asset','qqq',series.qqq),'QQQ · ETF')
  assert.equal(all('QQQ')[0][1],'qqq')
  assert.deepEqual(filterMarketRows(series,'纳指').map(([id])=>id).sort(),['nasdaq','qqq'])
  assert.deepEqual(indicators.filter(item=>localIndicatorMatch(item,'纳指')).map(v=>v.id),['nasdaq'])
})

test('S02+S06 inflation aliases retain CPI and PCE scopes; raw titles and sources remain discoverable',()=>{
  const inflation=indicators.filter(item=>localIndicatorMatch(item,'通胀'))
  assert.deepEqual(inflation.map(v=>v.id),['cpi','corecpi','pce','corepce'])
  assert.deepEqual(inflation.filter(item=>localIndicatorMatch(item,'核心通胀')).map(v=>v.id),['corecpi','corepce'])
  assert.deepEqual(filterMarketRows(series,'CPI').map(([id])=>id),['cpi','corecpi'])
  for(const term of ['FRED headline in English','示例定义','Federal Reserve'])
    assert.deepEqual(all(term),[['story',stories[0].url]])
  assert.deepEqual(all('不存在的搜索词'),[])
  assert.deepEqual(filterMarketRows(series,'不存在的搜索词'),[])
  const full=searchGroups(records,'')
  assert.equal(searchLimit(full,3).reduce((sum,g)=>sum+g.matches.length,0),3)
  assert.equal(full.reduce((sum,g)=>sum+g.matches.length,0),links.length+Object.keys(series).length+indicators.length+stories.length)
})

test('S04 metric shares identify only the public selection and keep the comparison query',()=>{
  const initial='#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Ceth'
  const state=comparisonState(...readRoute(initial),series)
  const share=routeHash('atlas','gold',{...state,atlasQuery:'private',atlasGroup:'local'})
  assert.equal(share,'#atlas/gold?days=7&assets=btc%2Cnasdaq%2Cgold%2Ceth')
  assert.deepEqual(readRoute(share),['atlas','gold','days=7&assets=btc%2Cnasdaq%2Cgold%2Ceth'])
})


function marketFixture(store) {
  return JSON.parse(readFileSync(join(store,'market.json')))
}

const watched={mu:['MU','美光','Micron'],sndk:['SNDK','闪迪','SanDisk'],soxx:['SOXX','半导体 ETF']}
const catalogSearch=(series,term)=>searchGroups({...records,series},term).flatMap(v=>v.matches)
const coldMarket=marketFixture('public/store')

test('S02+S03 cold stock identity routes to the real asset without listing fabricated quotes',()=>{
  // Preserve the missing-series case when the repository snapshots are refreshed.
  const cold=Object.fromEntries(Object.entries(coldMarket.series).filter(([id])=>!Object.hasOwn(watched,id)))
  for (const [id,terms] of Object.entries(watched)) for (const term of terms) {
    const matches=catalogSearch(cold,term)
    const stocks=matches.filter(r=>r.page==='asset' && r.id===id)
    assert.equal(stocks.length,1,term)
    const [selected]=stocks
    assert.equal(selected.identity,terms[0]);assert.equal(selected.missing,true)
    assert.equal(Object.hasOwn(selected,'points'),false)
    if (term===terms[0]) assert.equal(matches[0],selected,'exact ticker outranks other groups')
    const selection=comparisonState(...readRoute('#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'),cold)
    assert.deepEqual(readRoute(routeHash(selected.page,selected.id,selection)).slice(0,2),['asset',id])
    assert(!filterMarketRows(cold,term).some(([key])=>key===id),'published source list remains accurate')
  }
  assert.deepEqual(catalogSearch(cold,'ZXUNKNOWN924'),[])
  assert.deepEqual(catalogSearch(cold,'').filter(r=>r.page==='asset').map(r=>r.id),Object.keys(cold))
  const noPoints={...cold,sndk:{name:'闪迪',points:[]}}
  assert.deepEqual(catalogSearch(noPoints,'SNDK').filter(r=>r.page==='asset').map(r=>[r.id,r.missing]),[['sndk',true]])
})

test('S02+S03 actual market fixtures keep the same result targets when observations arrive',
  {skip:!process.env.TIDAL_NAV_STORE && 'pass TIDAL_NAV_STORE with the archived 68-series market snapshot'},()=>{
  const warm=marketFixture(process.env.TIDAL_NAV_STORE)
  assert(Date.parse(warm.asOf)>=Date.parse(coldMarket.asOf))
  for (const [id,terms] of Object.entries(watched)) {
    assert(warm.series[id]?.points?.length>0,id+' requires actual observations in the archived fixture')
    for (const term of terms) {
      const [fresh,...duplicates]=catalogSearch(warm.series,term).filter(r=>r.page==='asset' && r.id===id)
      assert.equal(duplicates.length,0)
      assert.equal(fresh.identity,terms[0]);assert.equal(fresh.missing,false)
      const [embedded]=catalogSearch(coldMarket.series,term).filter(r=>r.page==='asset' && r.id===id)
      assert.equal(embedded.id,fresh.id)
      assert.equal(embedded.missing,!coldMarket.series[id]?.points?.length)
    }
  }
  console.log('real snapshots: embedded '+Object.keys(coldMarket.series).length+'; archived '+Object.keys(warm.series).length+' series')
})

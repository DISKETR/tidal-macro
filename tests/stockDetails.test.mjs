import test from 'node:test'
import assert from 'node:assert/strict'
import {stockDirectoryAnchor,stockDirectoryRecord,stockIssuerMarketLinks,STOCK_CODES} from '../ui/stockDirectory.js'
import {readRoute,routeHash} from '../ui/state.js'

test('all public details bind exact directory identities and never use private stock routes',()=>{
  for(const code of STOCK_CODES){
    const hash=routeHash('market-stock',code,{days:7,assets:['btc','nasdaq','gold','usd']})
    assert.equal(hash,'#market-stock?symbol='+encodeURIComponent(code))
    assert.deepEqual(readRoute(hash),['market-stock',code,''])
    assert.equal(stockDirectoryRecord(code)?.symbol,code)
    assert.equal(stockDirectoryAnchor(code),'public-stock-directory:'+code)
  }
  assert.equal(routeHash('stock','TSLA'),'#stock?symbol=TSLA')
  assert.deepEqual(readRoute('#stock?symbol=TSLA'),['stock','TSLA',''])
  assert.equal(routeHash('watchlist','TSLA'),'#watchlist')
})
test('unknown, duplicate and path symbols fail closed to the public unavailable state',()=>{
  for(const hash of ['#market-stock','#market-stock?symbol=UNKNOWN','#market-stock?symbol=__proto__',
    '#market-stock?symbol=%3Cscript%3E','#market-stock/TSLA','#market-stock?symbol=TSLA&symbol=NVDA',
    '#market-stock?symbol=NVDA&access=private','#market-stock?symbol=nvda']){
    assert.deepEqual(readRoute(hash),['market-stock','',''],hash)
  }
  assert.equal(routeHash('market-stock','__proto__'),'#market-stock')
  assert.equal(stockDirectoryAnchor('__proto__'),null)
})

test('Korean issuer close and historical links never apply to the US ADS',()=>{
  assert.deepEqual(stockIssuerMarketLinks('000660.KS').map(x=>x.url),[
    'https://www.skhynix.com/ir/UI-FR-IR01/','https://www.skhynix.com/ir/UI-FR-IR02/',
  ])
  for(const symbol of STOCK_CODES.filter(s=>s!=='000660.KS'))assert.deepEqual(stockIssuerMarketLinks(symbol),[])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {STOCK_CODES,STOCK_DIRECTORY,filterStockDirectory,officialStockURL} from '../ui/stockDirectory.js'
import {routeHash,readRoute} from '../ui/state.js'

test('exact fixed public catalog and official references in the supplied order',()=>{
  const expected='AAPL SPCX MU GOOG INTC SNDK COHR TSM NVDA 000660.KS SKHY NOK AMZN PLTR AMD ASTS CRCL ORCL SOXL RAM SMCI FRVO TEM TSLA MRVL AVGO META CRWV ANT MSTR'.split(' ')
  assert.deepEqual(STOCK_CODES,expected)
  assert.deepEqual(STOCK_DIRECTORY.map(row=>row.symbol),expected)
  assert.equal(new Set(STOCK_DIRECTORY.map(row=>row.url)).size,30)
  assert.ok(STOCK_DIRECTORY.every(row=>row.name&&row.market&&row.type&&row.url&&
    Object.keys(row).join()==='symbol,name,market,type,url'))
})
test('depository shares, local share codes, separate stock classes and leveraged ETFs retain identity',()=>{
  const find=s=>STOCK_DIRECTORY.find(r=>r.symbol===s)
  assert.match(find('000660.KS').market,/韩国.*KRX/)
  assert.equal(find('000660.KS').type,'普通股')
  for(const s of ['SKHY','NOK','TSM'])assert.match(find(s).type,/ADS/)
  assert.match(find('GOOG').type,/C 类/)
  assert.match(find('SOXL').market,/NYSE Arca/)
  assert.equal(find('SOXL').type,'ETF · 3 倍日目标')
  assert.equal(find('RAM').type,'ETF · 2 倍日目标')
  assert.match(find('RAM').market,/Cboe BZX/)
  for(const s of ['SPCX','ANT','FRVO'])assert.match(find(s).type,/A 类普通股/)
})
test('filter matches Unicode, code and identity without reordering',()=>{
  for(const [q,want] of [['ｎｖｄａ',['NVDA']],['sk海力士',['000660.KS','SKHY']],['海力士',['000660.KS','SKHY']],
    ['000660.ks',['000660.KS']],['Roundhill',['RAM']],['台积电',['TSM']],['does not exist',[]]]){
    assert.deepEqual(filterStockDirectory(q).map(x=>x.symbol),want)
  }
  assert.deepEqual(filterStockDirectory(' \t ').map(x=>x.symbol),STOCK_CODES)
})
test('site uses a clean hash and rejects unapproved outbound destinations',()=>{
  assert.equal(routeHash('stocks','NVDA',{days:7,assets:['btc','nasdaq','gold','usd']}),'#stocks')
  assert.deepEqual(readRoute('#stocks'),['stocks','',''])
  for(const u of ['javascript:alert(1)','http://www.sec.gov/a','https://www.sec.gov.evil.test/a','https://user@www.sec.gov/a',
    'https://www.sec.gov/a?redirect=https://evil.test','https://www.sec.gov/a#bad','https://www.sec.gov:400/a','https://www.sec.gov/a b']){
    assert.equal(officialStockURL(u),null,u)
  }
})

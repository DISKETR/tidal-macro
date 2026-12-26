import assert from 'node:assert/strict'
import test from 'node:test'
import {translateHeadline,headlineGuide} from '../lib/headlines.js'
import {reviewStory} from '../lib/news.js'
import {searchGroups} from '../ui/search.js'

test('full-headline translations keep the original source, tense, amount and quotation status',()=>{
  for (const [source,raw,zh] of [
    ['CoinDesk','Japan’s biggest power company sold its bitcoin miner business. An onsen may give it a second life.',/已出售.*温泉或/],
    ['CoinDesk','Inside Venice, bitcoin pioneer Erik Voorhees’ $1 billion private AI company',/10 亿美元.*Venice/],
    ['CoinDesk','It’s time to update the store-of-value definition in the age of AI and hacking',/^观点.*价值储藏/],
    ['CoinDesk','The SEC is breaking down the barriers between Wall Street and crypto',/美国证监会.*正逐步.*加密行业/],
    ['CoinDesk','Sanctioned Russian banking giant Sberbank rolls out bitcoin trading to all clients',/受制裁.*所有客户.*比特币/],
    ['CoinDesk',"Speculation isn't dying, it's relocating, crypto execs tell Coinbase CEO Armstrong",/加密行业高管.*Armstrong.*投机/],
    ['BEA','GDP, (Third Estimate), Industries, Corporate Profits, State GDP, and State Personal Income, 3rd Quarter 2026',/2026 年第 3 季度.*第三次估算.*企业利润.*各州/],
    ['欧洲央行','Monetary policy decisions',/^欧洲央行货币政策决定$/],
    ['SEC','SEC Charges Broad Street Capital Markets, Its CEO, and Head Trader, and SRN Advisors and Its Co-Founders in $68 Million Fraud Scheme',/指控.*涉嫌 6800 万美元欺诈/],
  ]) {
    const item={source,raw,title:'过期译文',url:'https://example.org/old',score:3}
    assert.match(translateHeadline(source,raw),zh)
    assert.equal(reviewStory(item).raw,raw)
    assert.equal(translateHeadline('other',raw),undefined)
    assert.equal(translateHeadline(source,raw+' (updated)'),undefined)
    assert.equal(reviewStory({...item,raw:'Correction: '+raw}).title,'Correction: '+raw)
  }
})

test('new titles get optional subject hints without translating negations or changing metadata',()=>{
  const raw='Bitcoin futures did not move after interest rates changed'
  assert.equal(headlineGuide('CoinDesk',raw),'比特币 · 期货 · 利率')
  assert.equal(headlineGuide('Other','$SEC MyBitcoin OFFSET AIx UNEMPLOYMENT2'),'')
  assert.equal(headlineGuide('Other','New topic: Bitcoin, BTC, BTC, bitcoin mining'),'比特币 · 比特币挖矿')
  assert.equal(headlineGuide('Other','普通标题 BTC'),'')
  assert.equal(headlineGuide('Other',null),'')
  const item=reviewStory({raw,source:'CoinDesk',score:3,topic:'other'})
  assert.equal(item.title,raw)
  assert.equal(item.score,3)
  assert.equal(item.check,'')
})

test('the named history tool is searchable directly and does not reorder the blank list',()=>{
  const records={links:[['home','市场总览'],['replay','历史复盘']],series:{},stories:[],indicators:[]}
  for (const name of ['历史相似行情','相似行情','相似案例','相似走势']) {
    const first=searchGroups(records,name)[0].matches[0]
    assert.deepEqual([first.page,first.id,first.name],['replay','similar','历史相似行情'])
  }
  const targets=term=>searchGroups(records,term)[0].matches.map(item=>[item.page,item.id])
  assert.deepEqual(targets(''),[['home',''],['replay','']])
  assert.deepEqual(targets('历史复盘'),[['replay','']])
  assert.equal(searchGroups(records,'相对强弱')[0].matches[0].mode,'relative')
  assert.equal(searchGroups(records,'历史相似行情')[0].matches[0].mode,undefined)
  assert.equal(searchGroups(records,'RSI').length,0)
})

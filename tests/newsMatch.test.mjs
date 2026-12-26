import test from 'node:test'
import assert from 'node:assert/strict'
import {newsMatch} from '../ui/newsMatch.js'
import {searchGroups} from '../ui/search.js'

const story=(title,slug='item')=>({title,raw:title,url:'https://example.org/'+slug,source:'CoinDesk'})
const records={links:[],series:{},indicators:[],headlineTerms:()=>'',stories:[
  story('Coinbase CEO Armstrong','armstrong'),
  story('Definition of whether','definition'),
  story('Company update','armstrong-definition-whether'),
  story('MSTR','ticker'),story('MSTR buys BTC','buys'),
  story('持有MicroStrategy股份','company'),story('More about $MSTR','price')
]}
const groups=q=>searchGroups(records,q)
const results=q=>groups(q).find(group=>group.kind==='story')?.matches || []
test('INT-139-01 news title, URL, prefix and split query paths use the same token boundaries',()=>{
  for (const q of ['DeFi','ETH','MSTR CoinDesk CEO','Coinbase MSTR','CoinDesk DeFi','defi of','CEO $MSTR'])
    assert.deepEqual(results(q),[],q)
  assert.deepEqual(results('MSTR').map(x=>x.rank),[1,4,5,5])
  assert.deepEqual(results('ＭＳＴＲ').map(x=>x.id),results('$MSTR').map(x=>x.id))
  assert.equal(groups('MSTR')[0].matches[0].page,'asset')
  assert.equal(results('BTC MSTR')[0].rank,6)
  assert.equal(results('Armstrong')[0].name,'Coinbase CEO Armstrong')
  assert.equal(results('defin')[0].name,'Definition of whether')
})

test('news list accepts tickers beside Chinese or punctuation and keeps ordinary substrings',()=>{
  for (const text of ['持有MSTR股份','(MSTR)','NASDAQ:MSTR','MicroStrategy’s','MSTR/USD','$mstr,'])
    for (const query of ['MSTR','$MSTR']) assert.ok(newsMatch(text,query),text)
  for (const text of ['Armstrong','MSTR2','MSTRategy','microstrategyx'])
    assert.ok(!newsMatch(text,'mstr'),text)
  for (const text of ['deficit','definition','indefinite']) assert.ok(!newsMatch(text,'defi'))
  assert.ok(newsMatch('看DeFi协议','defi'))
  for (const text of ['whether','Tether','together','method']) assert.ok(!newsMatch(text,'ETH'))
  for (const text of ['Ethereum','ETH-USD','Ether ETF']) assert.ok(newsMatch(text,'eth'))
  assert.ok(newsMatch('Armstrong','strong'))
  assert.ok(newsMatch('Definition','defin'))
  assert.ok(newsMatch('Anything',''))
})

test('INT-139-07 PCE includes the monthly BEA release and preserves literal CPI and PCE rankings',()=>{
  const names=['Personal Income and Outlays, November','美国 11 月个人收入与支出',
    'Personal Consumption Expenditures Price Index','Core PCE prices','PCE','PCE update',
    'GDP and Personal Income by State','个人收入','Personal income and savings','CPI report']
  const stories=names.map((name,i)=>({...story(name,String(i)),source:'BEA'}))
  const rows=q=>searchGroups({...records,stories},q).find(group=>group.kind==='story').matches
  for (const [i,name] of names.entries()) assert.equal(newsMatch(name,'pce'),i<6,name)
  assert.deepEqual(rows('PcE').map(x=>x.name),[names[4],names[5],...names.slice(0,4)])
  assert.equal(rows('BEA PCE').length,6)
  assert.deepEqual(rows('CPI').map(x=>x.name),['CPI report'])
  assert.equal(newsMatch('core CPI inflation','cpi'),true)
})

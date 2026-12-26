import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {events} from '../lib/events.ts'
import * as search from '../ui/search.js'

const now=Date.parse('2026-12-20T02:00:00Z')
const {items}=JSON.parse(readFileSync(new URL('../public/store/calendar.json',import.meta.url),'utf8'))
const base={links:[],series:{},indicators:[],stories:[],headlineTerms:()=>''}
const full={...base,calendar:[...events,...items],now}
const matches=(q,records=full)=>search.searchGroups(records,q).find(g=>g.kind==='calendar')?.matches??[]
const ids=rows=>rows.map(row=>row.id)
const pair=['auto-gdp-2026-12-23','auto-pce-2026-12-23']
const event=(id,iso,extra={})=>Object.freeze({id,iso,title:'同名',topic:'fixture',...extra})
const withEvents=(...calendar)=>({...base,calendar:Object.freeze(calendar),now})

test('calendar query recognizes only a complete, strict day, including normalized and leap dates',()=>{
  for(const q of ['２０２６／１２／２３',' 2026年12月23日 ','2026-12-23'])
    assert.deepEqual(search.parseCalendarQuery(q),{kind:'date',day:'2026-12-23',words:[]})
  assert.deepEqual(search.parseCalendarQuery(' GDP　　2026/1/8 '),{kind:'date',day:'2026-01-08',words:['gdp']})
  assert.deepEqual(search.parseCalendarQuery('2026-1-8 BLS   CPI'),{kind:'date',day:'2026-01-08',words:['bls','cpi']})
  for(const q of ['2026-02-29','2026/13/01','PCE 2026年4月31日']) {
    assert.equal(search.parseCalendarQuery(q).kind,'invalid')
    assert.deepEqual(matches(q),[])
  }
  assert.equal(search.parseCalendarQuery('2024-02-29').kind,'date')
  assert.deepEqual(matches('2024-02-29'),[])
  for(const q of ['','　 ','2026','2026-12','2026-12-','2026年12月','GDP 2026-12','GDP2026/12/23'])
    assert.deepEqual(matches(q),[],q)
})

test('same Beijing day gives two independent IDs; a term on either end narrows by public metadata',()=>{
  for(const q of ['2026-12-23','２０２６／１２／２３','2026年12月23日']) {
    const rows=matches(q)
    assert.deepEqual(ids(rows),pair)
    assert.ok(rows.every(r=>r.page==='calendar'&&r.beijing==='2026-12-23 21:30'&&r.status==='即将公布'&&r.source==='BEA'))
    assert.deepEqual(rows.map(r=>r.importance),['四星','五星'])
  }
  assert.deepEqual(ids(matches('2026-12-23 PCE BEA')),[pair[1]])
  assert.deepEqual(ids(matches('ＧＤＰ BEA 2026/12/23')),[pair[0]])
  assert.deepEqual(matches('2026年11月23日 PCE'),[])
  assert.deepEqual(matches('2026-12-23 gdp pce'),[])
})

test('published instant—not ID date, statistical month or device timezone—picks Beijing day',()=>{
  const q='2027-01-28'
  assert.deepEqual(ids(matches(q)),['auto-fed-2027-01-27','auto-gdp-2027-01-28','auto-pce-2027-01-28'])
  assert.deepEqual(matches(q).map(r=>r.beijing.slice(-5)),['03:00','21:30','21:30'])
  assert.deepEqual(matches('2027-01-27'),[])
  assert.deepEqual(ids(matches('2026-12-10')),['dec26','nov26'])
  assert.deepEqual(matches('2026-12-10').map(r=>r.beijing.slice(-5)),['03:00','21:30'])
  const records=withEvents(event('cross','2026-12-31T17:10:00Z'),event('noon','2027-01-01T12:00:00+08:00'))
  assert.deepEqual(ids(matches('2027-1-1',records)),['cross','noon'])
})

test('historical, lower-star and blind releases expose only scheduled metadata, never read outcomes',()=>{
  const rows=matches('2022-09-13 CPI')
  assert.deepEqual(ids(rows),['us22'])
  assert.equal(rows[0].beijing,'2022-09-13 20:30')
  assert.equal(rows[0].status,'历史日程')
  assert.ok(!JSON.stringify(rows).includes('8.3%'))
  assert.deepEqual(ids(matches('2026-12-16')),['ecec'])
  assert.equal(matches('2026-12-16')[0].importance,'三星')
  const fixture=withEvents(event('opaque','2026-12-23T13:30Z',{before:'beforesecret',forecast:'forecastsecret',
    result:'resultsecret',actual:'actualsecret',delta:'deltasecret',url:'https://fixture.invalid/urlsecret'}))
  for(const key of ['before','forecast','result','actual','delta','url']){
    assert.deepEqual(matches(key+'secret',fixture),[])
    assert.ok(!JSON.stringify(matches('同名',fixture)).includes(key+'secret'))
  }
  assert.deepEqual(matches('opaque',fixture),[],'opaque ID is a route target, not a public keyword')
})

test('first routable timestamp owns an ID before matching; equivalent instants sort by ID; missing source is explicit',()=>{
  const iso='2026-12-23T13:30Z'
  const fixture=withEvents(event('b','bad timestamp'),event('b',iso),event('b','2026-12-24T13:30Z',{title:'另名'}),
    event('first','2026-12-22T09:00Z'),event('first',iso),event('a','2026-12-23T21:30:00+08:00'),
    event('blank',iso,{title:'  '}),event('blank',iso),event('   ',iso),event('',iso),event('invalid','2026-02-30T13:30Z'))
  const expectedInput=[...fixture.calendar]
  const rows=matches('2026-12-23',fixture)
  assert.deepEqual(ids(rows),['a','b'])
  assert.ok(rows.every(r=>r.source==='来源未收录'))
  assert.deepEqual(matches('2026-12-24',fixture),[])
  assert.deepEqual(matches('另名',fixture),[])
  assert.deepEqual(matches('2026-03-02',fixture),[])
  assert.deepEqual(fixture.calendar,expectedInput)
})

test('keyword order separates nearest future then latest past; at equality both rows remain, both statuses change',()=>{
  const iso='2026-12-23T13:30Z',at=Date.parse(iso)
  const fixture=withEvents(event('earlier','2026-12-21T01:00Z'),event('z',iso),event('a',iso),event('later','2027-01-01T13:30Z'))
  for(const timestamp of [at-1,at]) {
    const records={...fixture,now:timestamp},rows=matches('2026-12-23',records)
    assert.deepEqual(ids(rows),['a','z'])
    assert.deepEqual(rows.map(r=>r.status),Array(2).fill(timestamp<at?'即将公布':'历史日程'))
    assert.deepEqual(ids(matches('同名',records)),timestamp<at?['a','z','later','earlier']:['later','a','z','earlier'])
  }
})

test('FOMC refers to monetary decisions, not every Federal Reserve publication',()=>{
  const fixture=withEvents(...full.calendar,event('other','2026-12-23T13:30Z',{source:'美联储',topic:'fed',title:'美联储主席讲话'}),
    event('minutes','2026-12-24T13:30Z',{source:'美联储',topic:'fed',title:'FOMC 会议纪要'}))
  const actual=ids(matches('fOmC',fixture))
  assert.ok(actual.includes('auto-fed-2027-01-27')&&actual.includes('cut24'))
  assert.ok(!actual.includes('other')&&!actual.includes('minutes')&&!actual.includes('ecb26'))
  assert.ok(ids(matches('美联储',fixture)).includes('other'))
  assert.ok(matches('个人收入').every(r=>r.name.includes('个人收入')))
})

test('BEA paging returns all 38 unique real IDs and includes the tail after the first 30',()=>{
  const groups=search.searchGroups(full,'BEA'),expected=items.filter(e=>e.source==='BEA').map(e=>e.id)
  assert.equal(expected.length,38)
  const page=limit=>search.searchLimit(groups,limit).flatMap(g=>ids(g.matches))
  assert.equal(page(30).length,30)
  assert.deepEqual(page(60).sort(),expected.sort())
  assert.deepEqual(page(30),page(60).slice(0,30))
})

test('date results lead; old exact and relative group order, empty and unrelated records remain intact',()=>{
  const legacy={...base,links:[['home','通胀']],series:{btc:{name:'BTC'},qqq:{name:'纳指'},mu:{name:'MU'}},
    indicators:[{id:'cpi',name:'CPI'}],stories:['CPI','CPI 观察','2026-12-23 新闻','2024-02-29 新闻'].map(title=>({title,url:title}))}
  const combined={...legacy,calendar:full.calendar,now}
  for(const q of ['BTC','QQQ','MU','纳指','通胀','CPI','2024-02-29','','　 ']) {
    const old=search.searchGroups(legacy,q),all=search.searchGroups(combined,q)
    assert.deepEqual(all.filter(g=>g.kind!=='calendar'),old)
    if(old.length)assert.deepEqual(all[0].matches[0],old[0].matches[0],q)
  }
  assert.equal(search.searchGroups(combined,'2026-12-23')[0].kind,'calendar')
  const records={...combined,stories:[{url:'gdp',title:'增强 GDP 展望'}]}
  assert.deepEqual(search.searchGroups(records,'GDP').map(g=>g.kind),['calendar','story'])
})

test('BLS annual excerpt displays Beijing clock, statistical month and dated review across DST',()=>{
  for (const [iso,topic,title,word,time] of [
    ['2027-01-05T15:00Z','jolts','美国 2026 年 11 月职位空缺','JOLTS','23:00'],
    ['2027-01-08T13:30Z','jobs','美国 2026 年 12 月非农就业报告','非农','21:30'],
    ['2027-03-30T14:00Z','jolts','美国 2027 年 2 月职位空缺','JOLTS','22:00']
  ]) {
    const [item]=matches('BLS '+word,withEvents(event('auto-'+topic,iso,{title,topic,source:'BLS',
      reviewed:'2026-12-26',fallback:'reviewed'})))
    assert.equal(item.name,title)
    assert.equal(item.beijing,iso.slice(0,10)+' '+time)
    assert.match(item.identity,/2026-12-26 核对 · 非实时/)
  }
})

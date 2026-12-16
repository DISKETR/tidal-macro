import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {bj,events,cpiProfiles} from '../lib/events.ts'
import {cpiIdentity,cpiLabel,releaseDescription,storyAssets,storySelection,storyWindow,storyObservation,pricingContext,calendarSource,scheduleDetail,scheduleOrder} from '../ui/eventContext.js'
import {releaseFacts} from '../ui/cpi.js'

const event=id=>events.find(e=>e.id===id)
const expected=[
  ['us22','2022-08','2022-09-13','整体同比 · 未季调','8.3%','09132022'],
  ['cpi26','2026-10','2026-11-10','整体环比 · 季调','+0.4%','11102026'],
  ['nov26','2026-11','2026-12-10','整体环比 · 季调','−0.1%','12102026']
]

test('E01/E02: CPI period, measure, announcement and pre-release survey stay distinct',()=>{
  for(const [id,period,date,measure,result,archive] of expected) {
    const e=event(id)
    assert.equal(cpiIdentity({...e}),e)
    assert.equal(e.url,'https://www.bls.gov/news.release/archives/cpi_'+archive+'.htm')
    assert.equal(releaseDescription(e),date+' 公布，统计期 '+period+' · 美国 CPI-U · '+measure)
    assert.equal(releaseFacts(e,Date.parse(e.iso)).result,result)
    assert.equal(releaseFacts(e,Date.parse(e.iso)-1),null)
    assert.equal(e.forecastUrl,cpiProfiles[id].surveyUrl)
    assert.notEqual(e.forecastUrl,e.url)
    assert(cpiProfiles[id].date<date)
    for(const patch of [{source:'unknown'},{iso:event('dec26').iso},{topic:'gdp'},{url:'https://www.bls.gov/'}]) {
      assert.equal(cpiIdentity({...e,...patch}),undefined)
    }
    assert.equal(cpiLabel({...e,iso:'2020-01-01T00:00Z'}),'CPI 口径待核实')
  }
})

test('E02: only restore a valid case and asset on the same news entry',()=>{
  const october=event('cpi26'),november=event('nov26')
  const initial=storySelection(october)
  assert.equal(initial.id,'cpi26')
  assert.equal(initial.asset,'btc')
  const saved={...initial,id:'nov26',asset:'gold'}
  assert.deepEqual(storySelection(october,saved),saved)
  assert.deepEqual(storySelection(november,saved),storySelection(november))
  assert.deepEqual(storySelection(october,{...saved,id:'dec26',asset:'bad'}),initial)
  assert.equal(storySelection(event('xm'),saved).id,undefined)
  assert.equal(storySelection(undefined,saved).id,undefined)
})

test('E03/E04: simultaneous publications keep distinct keys; no bucket becomes a scenario by default',()=>{
  const {items}=JSON.parse(readFileSync('public/store/calendar.json','utf8'))
  for (const [id,incorrect] of [['xm','cpi'],['ecec','jobs'],['jobs12','jobs']]) {
    const detail=scheduleDetail(event(id))
    assert.match(detail.scope,/2026-\d\d/)
    assert(!detail.related.some(([key])=>key===incorrect))
  }
  assert.match(scheduleDetail(event('ppi12')).release,/ppi_12152026.htm$/)
  assert(items.some(e=>e.topic==='trade'))
  for(const row of items.filter(e=>e.topic==='trade')) {
    const detail=scheduleDetail(row)
    assert.match(detail.scope,/贸易统计/)
    assert(!detail.related.some(([key])=>key==='trade'))
  }
  const twin=items.find(e=>e.topic==='gdp' && items.some(o=>o.topic==='pce' && o.iso===e.iso))
  assert(twin)
  const other=items.find(e=>e.topic==='pce' && e.iso===twin.iso)
  assert.notEqual(twin.id,other.id)
  assert.notDeepEqual(scheduleDetail(twin),scheduleDetail(other))
  assert.deepEqual([twin,other].sort(scheduleOrder),[other,twin].sort(scheduleOrder))
  assert.equal(scheduleOrder(twin,other,false),scheduleOrder(twin,other,true))
  assert.deepEqual(scheduleDetail({...event('xm'),url:'https://example.org/wrong-release'}).related,[])
  assert.deepEqual(scheduleDetail({id:'unknown',topic:'cpi'}).related,[])
})

test('E02: related daily rows use release UTC day, not Beijing or an alternate replay date',()=>{
  const data=[['2026-10-30',11],['2026-10-31',12],['2026-11-01',13]]
  const at='2026-10-31T23:30:00Z' // 2026-11-01 Beijing, but still October UTC
  assert.deepEqual(storyWindow(data,at),{date:'2026-10-31',points:data,hasDate:true,gapDays:1,cutGap:false})
  assert.deepEqual(storyWindow(data,'2026-11-01T07:30:00+08:00'),storyWindow(data,at))
  const removed=data.filter(([date])=>date!=='2026-10-31')
  assert.deepEqual(storyWindow(removed,at),{date:'2026-10-31',points:removed,hasDate:false,gapDays:2,cutGap:false})
})

test('E02: a missing or malformed asset does not replace the selected case or time',()=>{
  const at=event('cpi26').iso
  const now=Date.parse('2026-11-14T18:20:00Z')
  const data=[['2026-11-09',11],['2026-11-10',12],['2026-11-11',13]]
  const gold={name:'黄金期货',unit:'USD/盎司',source:'Yahoo Finance · GC=F',
    url:'https://finance.yahoo.com/quote/GC=F/',frequency:'日线',
    asOf:'2026-11-11T19:00Z',retrievedAt:'2026-11-14T18:00Z',snapshotAt:'2026-11-14T18:05Z',points:data}
  const check=s=>storyObservation('gold',s,at,now)
  const selected={...storySelection(event('cpi26')),asset:'gold',id:'nov26'}
  for (const source of [undefined,null,[],{},[['2021-09-01',1]],[[null,1],['2026-11-10',NaN],['2026-11-31',5]],
    [data[1],data[0],data[2]]]) {
    const empty=check({...gold,points:source})
    assert.equal(empty.date,'2026-11-10')
    assert.deepEqual(empty.points,[])
    assert.deepEqual(storySelection(event('cpi26'),selected),selected)
  }
  assert.equal(check(undefined).status,'快照暂缺')
  assert.deepEqual(check({...gold,points:[...data,['2026-11-11',1]]}).points,data.slice(0,-1))
  const recovered=check(gold)
  assert.equal(recovered.date,'2026-11-10')
  assert.equal(recovered.hasDate,true)
  assert.deepEqual(recovered.points,data)
  for (const iso of [null,'2026-11-10','2026-11-10T13:30','2026-02-30T12:30Z']) assert.deepEqual(storyWindow(data,iso),{points:[]})
  const late=check({...gold,snapshotAt:'2026-11-15T18:00Z'})
  assert.equal(late.status,'时点待核实')
  assert.deepEqual(late.points,[])
  assert.match(check({...gold,cached:true}).status,/缓存/)
})

test('E02: an isolated observation is not connected across a long no-data gap',()=>{
  const at='2026-11-10T13:30Z'
  const near=['2026-11-10',12]
  const distant=[['2026-01-09',8],['2026-10-25',9],near,['2026-11-29',13]]
  assert.deepEqual(storyWindow(distant,at),{date:'2026-11-10',points:[near],hasDate:true,gapDays:0,cutGap:true})
  const previous=['2026-11-06',11]
  assert.deepEqual(storyWindow([distant[0],previous,near,distant.at(-1)],at),
    {date:'2026-11-10',points:[previous,near],hasDate:true,gapDays:4,cutGap:true})
  assert.deepEqual(storyWindow([distant[0],distant.at(-1)],at),{date:'2026-11-10',points:[]})
})

test('E03/E04: BEA schedules follow the New York publication year, not UTC or the reference period',()=>{
  const origin='https://www.bea.gov/news/schedule'
  const at=Date.parse('2027-01-01T04:00:00Z') // 2026-12-31 23:00 in New York
  const row={source:'BEA',topic:'trade',title:'美国 2026 年 11 月商品与服务贸易',url:origin}
  const thisYear={...row,iso:'2027-01-01T04:30:00Z'}
  const nextYear={...row,iso:'2027-01-01T05:00:00Z'}
  assert.deepEqual(calendarSource(thisYear,at),{href:origin,label:'BEA 2026 年发布日程'})
  assert.deepEqual(calendarSource(nextYear,at),{href:origin+'/next-year',label:'BEA 2027 年发布日程'})
  assert.deepEqual(calendarSource(nextYear,Date.parse('2027-01-01T05:00:00Z')),
    {href:origin,label:'BEA 官方日程入口（不定位该项）'})
  const nextTrade={...row,iso:'2027-01-07T13:30Z',url:origin+'/next-year'}
  assert.deepEqual(calendarSource(nextTrade,Date.parse('2027-01-04T16:00Z')),
    {href:origin,label:'BEA 2027 年发布日程'})
  for(const iso of ['2026-01-01T20:30Z','2028-01-07T13:30Z','2026-02-30T12:30Z','']) {
    assert.deepEqual(calendarSource({...row,iso},at),{href:origin,label:'BEA 官方日程入口（不定位该项）'})
  }
  const archive={...row,iso:'2026-12-23T13:30Z',url:'https://www.bea.gov/news/2026/third-estimate'}
  assert.deepEqual(calendarSource(archive,at,true),{href:archive.url,label:'发布机构原文'})
  assert.deepEqual(calendarSource(archive,at),{href:archive.url,label:'BEA 来源入口'})
  assert.deepEqual(calendarSource(thisYear,at,true),{href:origin,label:'BEA 官方日程入口（不定位该项）'})
  assert.deepEqual(calendarSource(event('xm'),at),{href:event('xm').url,label:'发布机构日程'})
  assert.equal(calendarSource({...row,url:'javascript:void(0)'},at),null)
})

test('E04: all 38 BEA records retain their original data while reader links target the matching year',()=>{
  const {items}=JSON.parse(readFileSync('public/store/calendar.json','utf8'))
  const rows=items.filter(e=>e.source==='BEA')
  const checkAt=Date.parse('2026-12-16T03:00:00Z')
  const original='https://www.bea.gov/news/schedule'
  assert.equal(rows.length,38)
  assert.equal(rows.filter(e=>e.topic==='trade').length,12)
  const counts={}
  for(const row of rows) {
    const releaseYear=row.iso.slice(0,4)
    const {href,label}=calendarSource(row,checkAt)
    assert.equal(href,original+(releaseYear==='2027'?'/next-year':''))
    assert.equal(label,'BEA '+releaseYear+' 年发布日程')
    assert.equal(row.url,original)
    counts[releaseYear]=(counts[releaseYear]||0)+1
  }
  assert.deepEqual(counts,{'2026':2,'2027':36})
})

test('E02: headlines distinguish official actual rates from comparably sourced estimates',()=>{
  const october=event('cpi26')
  assert.equal(october.forecast,'+0.3%')
  assert.match(october.actual,/整体 CPI 季调环比上涨 0.4%.*高 0.1 个百分点/)
  assert.match(october.actual,/BLS.*核心 CPI 季调环比上涨 0.3%.*Bloomberg 核心月率共识 0.2%.*高 0.1 个百分点/)
  assert.doesNotMatch(october.actual,/都比预期|核心.*超出预期/)
  const released=Date.parse(october.iso)
  const memo=pricingContext(october,released)
  assert.match(memo.url,/GMM%20November%2010%2C%202026\.pdf#page=2$/)
  assert.match(memo.text,/市场定价概率.*前一日的 80%.*98%.*不是 IMF 的加息预测/)
  assert.match(memo.label,/共识.*转引 Bloomberg/)
  assert.equal(pricingContext(october,released-1),null)
  assert.equal(pricingContext(event('nov26'),Date.parse(event('nov26').iso)),null)
  assert.equal(pricingContext({...october,iso:event('nov26').iso},Date.parse(event('nov26').iso)),null)
})

test('E02: the shipped story adapter exposes the IMF body independently of a missing related series',()=>{
  const html=readFileSync('public/index.html','utf8')
  const from=html.indexOf('function SR('), through=html.indexOf('var v9=',from)
  assert(from>=0 && through>from)
  const story=event('cpi26')
  const selection=storySelection(story,{...storySelection(story),id:'nov26',asset:'gold'})
  const make=(tag,props)=>({tag,...props})
  const views={
    useStoryCase:current=>({...selection,story:current,assets:storyAssets,change(){}}),
    StoryMarket:'StoryMarket',pricingContext
  }
  const render=vm.runInNewContext(html.slice(from,through)+';SR',{
    views,e2:{jsx:make,jsxs:make,Fragment:'Fragment'},
    ot(){return {}},Qg(){return {}},i0:bj,nt:'Scenario'
  })
  const now=Date.parse('2026-12-16T03:00:00Z')
  const doc=render({go(){},stories:[story],m:{btc:{}},focus:story.url,now})
  function flatten(node) {
    if (Array.isArray(node)) return node.flatMap(flatten)
    return node && typeof node==='object' ? [node,...flatten(node.children)] : []
  }
  const nodes=flatten(doc), section=nodes.find(n=>n.tag==='StoryMarket')
  assert.equal(section.context.asset,'gold')
  assert.equal(section.context.id,'nov26')
  assert.equal(section.story.url,story.url)
  const links=nodes.filter(n=>n.tag==='a')
  const report=pricingContext(story,now)
  const link=links.find(n=>n.href===report.url)
  assert.equal(link?.target,'_blank')
  assert.equal(links.filter(n=>n.href===report.url).length,1)
  assert(links.some(n=>n.href===story.url))
  assert(links.some(n=>n.href===story.forecastUrl))
})

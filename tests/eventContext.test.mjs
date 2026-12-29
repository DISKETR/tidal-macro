import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {bj,events,cpiProfiles} from '../lib/events.ts'
import {atlas} from '../content/atlas.ts'
import {cpiIdentity,cpiLabel,releaseDescription,storyAssets,storySelection,storyWindow,storyObservation,storyRelease,pricingContext,calendarSource,scheduleDetail,scheduleOrder} from '../ui/eventContext.js'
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

test('E02: prior, release and later market evidence have separate matching sources and time gates',()=>{
  const october=event('cpi26')
  const released=Date.parse(october.iso)
  const before=storyRelease(october,released-1)
  assert.equal(before.phase,'pending')
  assert.equal(before.prior.value,'+0.6%')
  assert.equal(before.prior.url,cpiProfiles.cpi26.priorUrl)
  assert.equal(before.consensus.value,'+0.3%')
  assert.equal(before.consensus.date,'2026-11-06')
  assert.equal(before.consensus.url,cpiProfiles.cpi26.surveyUrl)
  assert.equal(before.released,null)
  assert.equal(before.actual,'')
  assert.equal(before.market,null)
  assert.equal(storyRelease(october,Date.parse('2026-10-13T00:00Z')).prior,null)
  const onRelease=storyRelease(october,released)
  assert.equal(onRelease.released.result,'+0.4%')
  assert.equal(onRelease.released.surprise,0.1)
  assert.match(onRelease.actual,/整体 CPI 季调环比上涨 0.4%.*核心 CPI 季调环比上涨 0.3%/)
  assert.doesNotMatch(onRelease.actual,/IMF|共识|80%|98%|条件/)
  assert.equal(onRelease.market,null)
  const recapAt=Date.parse('2026-11-11T05:00Z')
  const memo=pricingContext(october,recapAt)
  assert.equal(pricingContext(october,recapAt-1),null)
  assert.match(memo.url,/GMM%20November%2010%2C%202026\.pdf#page=2$/)
  assert.match(memo.text,/前一交易日（11 月 9 日）为 80%.*CPI 公布后升至 98%.*不是公布前.*不能证明/)
  assert.match(memo.coreComparison,/Bloomberg.*\+0\.2%.*\+0\.3%.*0\.1 个百分点/)
  assert.match(memo.label,/共识.*转引 Bloomberg/)
  assert.equal(pricingContext(event('nov26'),Date.parse(event('nov26').iso)),null)
  assert.equal(pricingContext({...october,iso:event('nov26').iso},recapAt),null)
  for(const removed of [{result:''},{result:'+9.1%'}]) {
    const missing=storyRelease({...october,...removed},recapAt)
    assert.equal(missing.phase,'missing')
    assert.equal(missing.released,null)
    assert.equal(missing.market,null)
    assert.equal(missing.actual,'')
  }
  const noSurvey=storyRelease({...october,forecastUrl:'https://example.org/after'},recapAt)
  assert.equal(noSurvey.released.result,'+0.4%')
  assert.equal(noSurvey.consensus,null)
  assert(Number.isNaN(noSurvey.released.surprise))
  assert.equal(storyRelease({...october,source:'not BLS'},recapAt).phase,'unknown')
})

const make=(tag,props)=>({tag,...props})
function tree(node) {
  if(Array.isArray(node)) return node.flatMap(tree)
  return typeof node==='object' && node ? [node,...tree(node.children)] : []
}
function display(node) {
  if (Array.isArray(node)) return node.map(display).join('')
  if (typeof node==='string' || typeof node==='number') return String(node)
  return typeof node==='object' && node ? display(node.children) : ''
}
const shell=readFileSync('public/index.html','utf8')
function bundled(now,hookValues=[],{globals={},hooks={},pages={}}={}) {
  const source=shell.split('/* TIDAL_UI_START */')[1]?.split('/* TIDAL_UI_END */')[0]
  assert(source)
  class Clock extends Date { static now(){return now} }
  // createLiveSpot reads location.protocol when createViews initializes.
  const ui=vm.runInNewContext(source+';TidalUI',{Date:Clock,URL,URLSearchParams,TextEncoder,
    location:new URL('https://example.org/tidal-macro/'),
    ...globals,
    fetch(){throw new Error('The isolated view test must not fetch.')}})
  const React={Fragment:'Fragment',createElement:(tag,props,...children)=>make(tag,{...props,children}),
    useState:init=>[hookValues.length?hookValues.shift():typeof init==='function'?init():init,()=>{}],
    useRef:current=>({current}),useEffect(){},...hooks}
  return ui.createViews({React,events:ui.events,pages,replay:Object.fromEntries(events.map(e=>[e.id,{iso:e.iso}])),indicators:atlas})
}

test('E02: shipped story adapter keeps the release, survey and later IMF evidence apart, even without the selected asset',()=>{
  const from=shell.indexOf('function SR('), through=shell.indexOf('var v9=',from)
  assert(from>=0 && through>from)
  const october=event('cpi26')
  const now=Date.parse('2026-12-16T03:00:00Z')
  const release=Date.parse(october.iso)
  const actualViews=bundled(now)
  const chosen=storySelection(october,{...storySelection(october),id:'nov26',asset:'gold'})
  const views={...actualViews,useStoryCase:current=>({...chosen,story:current,assets:storyAssets,change(){}})}
  const render=vm.runInNewContext(shell.slice(from,through)+';SR',{
    views,e2:{jsx:make,jsxs:make,Fragment:'Fragment'},
    ot(){return {}},Qg(){return {}},i0:bj,nt:'Scenario',xR:{}
  })
  const build=(story,shownAt)=>{
    // Run the shipped StorySource and its nested actual component.
    const expand=node=>tree(node).flatMap(item=>{
      const {tag,...props}=item
      return typeof tag==='function' ? [item,...expand(tag(props))] : [item]
    })
    const outer=tree(render({go(){},stories:[story],m:{btc:{}},focus:story.url,now:shownAt}))
      .flatMap(item=>item.tag===views.StorySource ? [item,...expand(views.StorySource(item))] : [item])
    const props=outer.find(n=>n.tag===views.StoryRelease)
    return {outer,inner:props ? tree(views.StoryRelease(props)) : []}
  }
  const lesson=tree(views.CpiLesson({id:'us22'}))
  const lessonLinks=lesson.filter(n=>n.tag==='a')
  assert.equal(lessonLinks.length,2)
  assert(lessonLinks.every(n=>n.className==='cpiLessonSource'))
  assert.deepEqual(lessonLinks.map(n=>n.href),[event('us22').url,cpiProfiles.us22.surveyUrl])
  const rendered=build(october,now)
  const section=rendered.outer.find(n=>n.tag===views.StoryMarket)
  assert.equal(section.context.asset,'gold')
  assert.equal(section.context.id,'nov26')
  assert.equal(section.story.url,october.url)
  assert(rendered.outer.some(n=>n.className==='storyHypothesis'))
  assert.match(display(rendered.inner.find(n=>Object.hasOwn(n,'data-release-fact'))),/^发布事实.*核心 CPI.*0.3%/)
  assert.match(display(rendered.inner.find(n=>n['data-release-value']==='surprise')),/公布前一致预期之差：\+0.1 个百分点/)
  const market=rendered.inner.find(n=>n['data-market-phase']==='after')
  assert.match(display(market),/^公布后市场变化.*80%.*公布后升至 98%/)
  const report=pricingContext(october,now)
  const links=[...rendered.outer,...rendered.inner].filter(n=>n.tag==='a')
  assert.equal(links.find(n=>n.href===report.url)?.target,'_blank')
  assert.equal(links.filter(n=>n.href===report.url).length,1)
  assert.equal(rendered.outer.filter(n=>n.tag===views.StorySource).length,1)
  assert(links.some(n=>n.href===october.url))
  assert(links.some(n=>n.href===october.forecastUrl))
  const early=build(october,release-1)
  assert.match(display(early.inner.find(n=>n['data-release-value']==='actual')),/尚未公布/)
  assert(!early.outer.some(n=>n.tag==='Scenario' || n.className==='storyHypothesis' || n.href===october.url))
  assert(!early.outer.some(n=>n.tag===views.StorySource))
  assert(!early.inner.some(n=>n['data-market-phase']==='after' || 'data-release-fact' in n))
  assert.doesNotMatch(display(early.inner[0]),/0\.4%|98%|80%/)
  const unverified=build({...october,result:''},now)
  assert.match(display(unverified.inner.find(n=>n['data-release-value']==='actual')),/缺少可核实的公布读数/)
  assert(!unverified.outer.some(n=>n.tag==='Scenario'))
  assert(!unverified.inner.some(n=>n['data-market-phase']==='after' || 'data-release-fact' in n))
  const headline=build({title:'未核实标题',raw:'Title',url:october.url,source:'BLS',topic:'cpi'},now)
  assert.equal(headline.outer[0].tag,views.Headline)
  assert.equal(headline.inner.length,0)
  const november=build(event('nov26'),now)
  assert.match(display(november.inner.find(n=>n['data-release-value']==='surprise')),/0.0 个百分点.*符合预期/)
  assert(november.inner.some(n=>n['data-market-phase']==='missing'))
  assert(!november.inner.some(n=>n.href===report.url))
})

test('E05: shipped practice prints small positive and negative differences without changing direction math',()=>{
  for(const [actual,prior,re,decision] of [
    ['3.101','3.1',/3\.101 %.*较前值 \+0\.001 个百分点.*高于预期.*\+0\.001 个百分点/,'high'],
    ['3.099','3.1',/3\.099 %.*较前值 -0\.001 个百分点.*低于预期.*-0\.001 个百分点/,'low'],
    ['3.1','3.1',/3\.10 %.*较前值 0\.00 个百分点.*符合预期/,'neutral'],
    ['3.1000000001','3.1',/差值小于 10⁻⁹.*按零差处理/,'neutral']
  ]) {
    const now=Date.parse('2026-12-16T03:00:00Z')
    const views=bundled(now,[null,'fed',[prior,'3.1',actual]],{
      globals:{history:{state:{tidalEntry:'practice'}}},hooks:{useLayoutEffect(){}}})
    const schedule=tree(views.Calendar({go(){},calendar:[],now})).find(node=>typeof node.tag==='function')
    const panel=tree(schedule.tag(schedule)).find(node=>node.tag==='details' && 'data-calendar-practice' in node)
    assert(!panel?.open,'starts closed until the reader chooses to practise')
    assert(panel,'calendar practice disclosure')
    const practice=panel.children.find(node=>typeof node?.tag==='function')
    assert(practice,'practice component inside the disclosure')
    const label=display(practice.tag(practice))
    assert.match(label,re)
    assert.doesNotMatch(label,/[+-]0\.00 个百分点/)
    assert.equal(label.includes('撤销条件'),decision!=='neutral')
  }
})

test('E02: shipped story state follows native history entries even when visiting the exact same URL',()=>{
  const story=event('cpi26')
  const hash='#story/'+encodeURIComponent(story.url)
  const location={hash,href:'https://example.invalid/'+hash}
  const initial=storySelection(story)
  const a={...initial,asset:'gold',id:'nov26'}
  const b={...initial,asset:'eth',id:'us22'}
  const legacy=[null,{}, {storyCase:{...b,id:'dec26',asset:'missing'}},
    {storyCase:{...b,origin:'us22'}}, {storyCase:{...a,url:event('nov26').url}}]
  // Native traversal changes the state but does not change the address. Use
  // the actual app-level route listener to schedule a render, as in the page.
  const entries=[{unrelated:'keep'},{unrelated:'other'},...legacy]
  let position=0,replacements=0
  const history={
    get state(){return entries[position]},
    replaceState(state,_title,url) {
      assert.equal(url,location.href,'the story selection must stay out of the address')
      entries[position]=state
      replacements++
    }
  }
  const listeners=new Map()
  class BrowserWindow extends EventTarget {
    addEventListener(type,listener) {
      assert(!listeners.has(type),'only the router should subscribe to '+type)
      listeners.set(type,listener)
      super.addEventListener(type,listener)
    }
    removeEventListener(type,listener) {
      assert.equal(listeners.get(type),listener)
      listeners.delete(type)
      super.removeEventListener(type,listener)
    }
  }
  const window=new BrowserWindow()
  const body={}
  const document=Object.assign(new EventTarget(),{body,activeElement:body,querySelector:()=>null})
  // Keep hook state by slot and run effects after render. Do not call either
  // hook when reading assertions: otherwise history.state alone hides a
  // missing popstate subscription or an incorrect same-address bailout.
  const slots=[],effects=[]
  let slot=0,dirty=false,renders=0,controls,article=story
  const hooks={
    useState(init) {
      const i=slot++
      if (!(i in slots)) slots[i]=typeof init==='function'?init():init
      return [slots[i],next=>{
        const value=typeof next==='function'?next(slots[i]):next
        if (!Object.is(value,slots[i])) {slots[i]=value;dirty=true}
      }]
    },
    useRef(initial) {
      const i=slot++
      return slots[i] ??= {current:initial}
    },
    useLayoutEffect(run,deps) {
      const i=slot++,previous=slots[i]
      if (previous && deps?.length===previous.deps?.length && deps.every((d,i)=>Object.is(d,previous.deps[i]))) return
      effects.push(()=>{
        previous?.cleanup?.()
        slots[i]={deps,cleanup:run()}
      })
    },
  }
  const views=bundled(Date.parse(story.iso),[],{globals:{window,history,location,document},hooks,pages:{story:true}})
  function render() {
    slot=0;dirty=false;renders++
    const route=views.useRoute({},false)
    assert.equal(route.page,'story')
    assert.equal(route.focus,story.url)
    assert.equal(route.query,'')
    controls=views.useStoryCase(article)
    for (const effect of effects.splice(0)) effect()
  }
  const flush=()=>{if(dirty)render()}
  const current=()=>[controls.asset,controls.id]
  function pop(index) {
    position=index
    window.dispatchEvent(Object.assign(new Event('popstate'),{state:history.state}))
  }
  function traverse(index) {
    const count=renders
    pop(index)
    flush()
    assert.equal(renders,count+1,'native popstate must render even when the address is unchanged')
  }
  function change(asset,id) {
    controls.change({asset,id})
    flush()
    assert.deepEqual(current(),[asset,id])
  }
  assert.equal(replacements,0,'creating views must not read or stamp a browser entry')
  render()
  const first=history.state.tidalEntry
  assert(first)
  assert.deepEqual([...listeners.keys()],['popstate','hashchange'])
  assert.deepEqual(current(),['btc','cpi26'])
  change('gold','nov26')
  assert.equal(history.state.unrelated,'keep')
  assert.deepEqual({...history.state.storyCase},a)
  assert.equal(history.state.tidalEntry,first)
  const stale=controls.change
  traverse(1)
  const second=history.state.tidalEntry
  assert(second)
  assert.notEqual(second,first)
  assert.deepEqual(current(),['btc','cpi26'])
  const untouched=history.state
  stale({asset:'usd',id:'us22'})
  assert.equal(history.state,untouched,'an old callback must not write to a new visit')
  assert.equal(dirty,false)
  change('eth','us22')
  assert.equal(history.state.unrelated,'other')
  assert.deepEqual({...history.state.storyCase},b)
  assert.equal(history.state.tidalEntry,second)
  traverse(0)
  assert.equal(history.state.tidalEntry,first)
  assert.deepEqual(current(),['gold','nov26'])
  article={...story}
  render()
  assert.equal(controls.story,article)
  assert.deepEqual(current(),['gold','nov26'])
  traverse(1)
  assert.equal(history.state.tidalEntry,second)
  assert.deepEqual(current(),['eth','us22'])
  for (const i of legacy.keys()) {
    traverse(i+2)
    assert.deepEqual(current(),['btc','cpi26'])
    assert.notEqual(history.state.tidalEntry,first)
    assert.notEqual(history.state.tidalEntry,second)
  }
  const count=renders,writes=replacements
  for (const entry of slots) entry?.cleanup?.()
  assert.equal(listeners.size,0)
  pop(0)
  assert.equal(dirty,false,'unmounted route must not schedule work for the old visit')
  assert.equal(replacements,writes)
  assert.equal(renders,count)
  assert.deepEqual(current(),['btc','cpi26'])
  assert.equal(location.hash,hash)
})

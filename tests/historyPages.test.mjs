import test from 'node:test'
import assert from 'node:assert/strict'
import {acceptHistory} from '../ui/stockResearch/historyFeed.js'
import {pageUrl,readEarlierWeek,pageSeries,useEarlierWeeks} from '../ui/stockResearch/historyPages.js'
import {hookFixture} from './reactHookFixture.mjs'
import {readArchive,readQuarter} from '../ui/stockResearch/archiveSeries.js'
import {projectWindow,useArchiveWindow} from '../ui/stockResearch/archiveWindow.js'

// Independent NY calendar fixture. Thanksgiving is closed, Nov 27 closes at 13:00.
const days=[
  ['12-14','12-15','12-16','12-17','12-18'],
  ['12-07','12-08','12-09','12-10','12-11'],
  ['11-30','12-01','12-02','12-03','12-04'],
  ['11-23','11-24','11-25','11-27']
]
const clock=n=>'2026-12-19T10:00:00.'+String(100000+n)+'Z'
const date=md=>'2026-'+md
// The nine older weeks cross the November 1 switch back to standard time.
for(let page=4;page<=13;page++){
  days.push(Array.from({length:5},(_,i)=>new Date(Date.UTC(2026,11,14-7*page+i)).toISOString().slice(5,10)))
}
function week(symbol,index,{seen=9,sessions=days[index],short='11-27',exclude=[]}={}){
  const calendar=sessions.map(md=>({tradingDate:date(md),opensAt:date(md)+(md<'11-01'?'T13:30:00Z':'T14:30:00Z'),
    closesAt:date(md)+(md===short?'T18:00:00Z':md<'11-01'?'T20:00:00Z':'T21:00:00Z')}))
  const {tradingDate,closesAt}=calendar.at(-1)
  const start=new Date(Date.parse(tradingDate)-6*86400000).toISOString().slice(0,10)
  const bars=calendar.filter(s=>!exclude.includes(s.tradingDate)).flatMap(({opensAt,closesAt},d)=>{
    const open=Date.parse(opensAt),count=(Date.parse(closesAt)-open)/300000
    return Array.from({length:count},(_,i)=>{
      const price=100+(index<=3?3-index:index)*500+d*100+i
      return {time:new Date(open+i*300000).toISOString(),open:price,high:price+2,low:price-1,
        close:price+1,volume:i+1}
    })
  })
  return {symbol,range:'1W',timeframe:'5Min',source:'alpaca',feed:'iex',adjustment:'raw',
    sessionFilter:'regular',requestedStart:start+(start<='2026-11-01'?'T04:00:00Z':'T05:00:00Z'),requestedEnd:closesAt,tradingDate,
    asOf:clock(seen),fetchedThrough:closesAt,coverageStatus:'provider',isCached:false,refreshError:null,
    isPartial:false,sparse:exclude.length>0,postCloseReconciled:false,historyIntegrityAt:null,
    historyIntegrityPending:false,historyAffectedTradingDates:exclude,historyPendingTradingDates:[],
    regularCalendar:{timeZone:'America/New_York',sessions:calendar},
    regularBarEvidence:{asOf:clock(seen),verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]},bars}
}
function main(symbol,generation=10,opts={}){
  const windows={'1W':week(symbol,0,{seen:generation-1}),'1Y':null,'5Y':null,ALL:null}
  return {version:1,symbol,generatedAt:clock(generation),windows,...opts}
}
function rootFor(symbol,generation,opts,previous){
  const root=acceptHistory(symbol,main(symbol,generation,opts),previous)
  assert.ok(root?.windows['1W'])
  return root
}
function packet(root,page,options){
  return {version:1,symbol:root.symbol,generatedAt:root.generatedAt,baseDate:root.windows['1W'].tradingDate,
    page,window:week(root.symbol,page,options)}
}
function load(root,count=3){
  const pages=[]
  for(let i=1;i<=count;i++)pages.push(readEarlierWeek(root,pages,packet(root,i)))
  return pages
}

function warmFixture(ctx,root,reply){
  const hooks=hookFixture(),instance=hooks.instance(),pans=[]
  const React={...hooks,useRef:current=>hooks.useState(()=>({current}))[0]}
  const old=globalThis.document
  globalThis.document=new EventTarget()
  ctx.after(()=>{
    instance.dispose()
    if(old===undefined)delete globalThis.document
    else globalThis.document=old
  })
  const reads=[]
  ctx.mock.method(globalThis,'fetch',async(url,{signal})=>{
    reads.push({url,signal})
    const page=await reply(reads.length)
    return {ok:true,text:async()=>JSON.stringify(page)}
  })
  function render(mode='1Hour'){
    const api=instance.render(()=>useEarlierWeeks(React,root,mode,true,x=>pans.push(x),()=>{}))
    instance.commit()
    return api
  }
  return {render,pans,reads,settle:()=>new Promise(resolve=>setImmediate(resolve))}
}

for(const [symbol,mode,warm] of [['SKHY','1Hour',true],['FRVO','4Hour',false]]){
  test(mode+' repeated edge releases wait for one commit and only the last pan wins',async ctx=>{
    const root=rootFor(symbol),reply=Promise.withResolvers()
    const {render,pans,reads,settle}=warmFixture(ctx,root,n=>n===1?reply.promise:packet(root,n))
    const frame=()=>render(mode)
    if(warm)frame().warm()
    const first=frame().load({time:1,capacity:40,fraction:.36})
    frame().intent()
    const pan={time:1,capacity:40,fraction:.28}
    const second=frame().load(pan)
    assert.equal(second,first)
    const released=[]
    for(const pending of [first,second])pending.then(()=>released.push([frame().pages.length,pans.length]))
    await settle()
    assert.deepEqual(released,[])
    assert.equal(frame().state,'loading')
    assert.equal(reads.length,1)
    reply.resolve(packet(root,1))
    await Promise.all([first,second])
    assert.deepEqual(released,[[1,1],[1,1]])
    assert.deepEqual(pans,[pan])
    assert.equal(frame().state,'idle')
    assert.equal(reads.filter(r=>r.url.includes('.w1.')).length,1)
  })
}

for(const outcome of ['reset','timeout','failed','intent']){
  test('all repeated edge waits settle once without a stale pan on '+outcome,async ctx=>{
    if(outcome==='timeout')ctx.mock.timers.enable({apis:['setTimeout']})
    const root=rootFor('CRWV'),reply=Promise.withResolvers()
    const {render,pans,reads,settle}=warmFixture(ctx,root,()=>reply.promise)
    render().warm()
    const first=render().load({fraction:.36}),second=render().load({fraction:.28})
    let releases=0
    first.then(()=>releases++)
    second.then(()=>releases++)
    await settle()
    assert.equal(releases,0)
    if(outcome==='timeout')ctx.mock.timers.tick(20000)
    if(outcome==='reset')render().reset()
    if(outcome==='failed')reply.reject(Error('network unavailable'))
    if(outcome==='intent'){
      render().intent()
      reply.resolve(packet(root,1))
    }
    await settle()
    assert.equal(releases,2)
    assert.equal(reads[0].signal.aborted,outcome==='reset'||outcome==='timeout')
    reply.resolve(packet(root,1))
    await settle()
    assert.equal(releases,2)
    assert.equal(reads.length,1)
    assert.deepEqual(pans,[])
    assert.equal(render().state,outcome==='failed'||outcome==='timeout'?'error':'idle')
    assert.equal(render().pages.length,outcome==='intent'?1:0)
  })
}

test('a prefetched page cannot revive an intervening withdrawal at handoff',async ctx=>{
  const root=rootFor('MSTR'),week=packet(root,1)
  const {render,pans,reads,settle}=warmFixture(ctx,root,()=>week)
  render().warm()
  await settle()
  assert.equal(render().pages.length,0)
  assert.equal(readEarlierWeek(root,[],{...week,window:null}),null)
  await render().load({time:1})
  assert.deepEqual([render().state,render().pages.length],['error',0])
  assert.equal(reads.length,1)
  assert.deepEqual(pans,[])
})

test('a confirmed empty speculative response protects a detached quarter even after reset',async ctx=>{
  const root=rootFor('CRCL'),week=packet(root,1)
  const {render,settle}=warmFixture(ctx,root,()=>({...week,window:null}))
  render().warm()
  await settle()
  assert.equal(render().state,'idle')
  render().reset()
  assert.throws(()=>readEarlierWeek(root,[],week))
  const quarter=quarterFor(root,[['2026-12-07',[[0,50,50,50,50,10]]]])
  const view=projectWindow(quarter,'1Hour',pageSeries(root,[],'1Hour'))
  assert.ok(!view.rows.some(b=>b.tradingDate==='2026-12-07'))
})

test('a hidden tab drops its in-flight prefetch and a new URL bucket forces a fresh request',async ctx=>{
  let now=1799999
  ctx.mock.method(Date,'now',()=>now)
  const root=rootFor('SNDK'),week=packet(root,1)
  const pending=Promise.withResolvers()
  const {render,reads,settle}=warmFixture(ctx,root,n=>n===1?pending.promise:week)
  render().warm()
  document.hidden=true
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(reads[0].signal.aborted,true)
  pending.resolve({...week,window:null})
  document.hidden=false
  await settle()
  render().warm()
  await settle()
  now=1800000
  await render().load(null)
  assert.equal(reads.length,3)
  assert.match(reads[1].url,/v=1$/)
  assert.match(reads[2].url,/v=2$/)
  assert.equal(render().pages.length,1)
})

test('4h advances across all twelve weeks one gesture at a time with one shared lookahead',async ctx=>{
  const root=rootFor('NOK'),{render,pans,reads,settle}=warmFixture(ctx,root,n=>packet(root,n))
  const frame=()=>render('4Hour')
  frame().warm()
  await settle()
  assert.equal(frame().pages.length,0)
  for(let page=1;page<=12;page++){
    frame().warm()
    assert.equal(reads.length,page)
    const before=pageSeries(root,frame().pages,'4Hour').rows
    const pan={time:Date.parse(before[0].time),capacity:96,fraction:1}
    const moving=frame().load({...pan,fraction:.5})
    frame().load(pan)
    await moving
    await settle()
    const after=pageSeries(root,frame().pages,'4Hour').rows
    assert.equal(after.length-before.length,page===3?7:10)
    assert.deepEqual(after.slice(-before.length),before)
    assert.deepEqual(pans.at(-1),pan)
    assert.equal(pans.length,page)
    assert.equal(reads.length,Math.min(page+1,12))
    assert.match(reads[page-1].url,new RegExp('NOK[.]w'+page+'[.]json[?]'))
  }
  assert.equal(frame().state,'end')
  frame().warm()
  await frame().load({time:0})
  assert.equal(reads.length,12)
})

test('switching away cancels 4h lookahead and a delayed empty response cannot poison a later handoff',async ctx=>{
  const root=rootFor('SOXL'),week=packet(root,1),pending=Promise.withResolvers()
  const {render,reads,settle}=warmFixture(ctx,root,n=>n===1?pending.promise:week)
  render('4Hour').warm()
  render('15Min').warm()
  assert.equal(reads[0].signal.aborted,true)
  assert.equal(reads.length,1)
  pending.resolve({...week,window:null})
  await settle()
  render('1Hour').warm()
  await render('1Hour').load(null)
  assert.equal(reads.length,2)
  assert.equal(render('1Hour').pages.length,1)
  assert.equal(render('4Hour').pages.length,1)
})

test('page URLs accept only listed US symbols and w1 through w12 with 15-minute cache keys',()=>{
  for(let i=1;i<=12;i++){
    const url='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-history-v1/NVDA.w'+i+'.json?v='
    assert.equal(pageUrl('NVDA',i,1799999),url+'1')
    assert.equal(pageUrl('NVDA',i,1800000),url+'2')
  }
  for(const id of [0,-1,13,1.5,'1','10',NaN])assert.throws(()=>pageUrl('NVDA',id,0))
  for(const symbol of ['../NVDA','000660.KS','nvda',''])assert.throws(()=>pageUrl(symbol,1,0))
})

test('three weeks prepend in date order without merging sessions, losing volume, or advancing root clocks',()=>{
  const root=rootFor('NVDA'),pages=load(root)
  const dates=days.slice(0,4).reverse().flat().map(date)
  const arrivals=pages.map(p=>p.windows['1W'].tradingDate)
  assert.deepEqual(arrivals,['2026-12-11','2026-12-04','2026-11-27'])
  assert.equal(pageSeries(root,[],'5Min').rows.length,390)
  for(const [mode,full,short] of [['5Min',78,42],['15Min',26,14],['1Hour',7,4],['4Hour',2,1]]){
    const {rows,breaks,asOf,affectedDates}=pageSeries(root,pages,mode)
    assert.equal(rows.length,18*full+short)
    assert.equal(asOf,root.windows['1W'].asOf)
    assert.deepEqual(affectedDates,[])
    assert.deepEqual([...new Set(rows.map(b=>b.tradingDate))],dates)
    assert.ok(rows.every((b,i)=>!i||Date.parse(b.time)>Date.parse(rows[i-1].time)))
    assert.deepEqual([...breaks],dates.slice(1).map(d=>Date.parse(d+'T14:30:00Z')))
    for(const date of dates){
      const session=rows.filter(r=>r.tradingDate===date),early=date==='2026-11-27'
      assert.equal(session.length,early?short:full)
      assert.equal(Date.parse(session[0].time),Date.parse(date+'T14:30:00Z'))
      assert.equal(Date.parse(session.at(-1).endTime),Date.parse(date+(early?'T18:00:00Z':'T21:00:00Z')))
      assert.equal(session.reduce((sum,r)=>sum+r.volume,0),early?42*43/2:78*79/2)
      if(mode==='4Hour'||mode==='1Hour')assert.equal(session.at(-1).shortSessionTail,true)
    }
  }
  const first=pageSeries(root,pages,'15Min').rows[0]
  assert.deepEqual([first.open,first.high,first.low,first.close,first.volume],[100,104,99,103,6])
  assert.deepEqual(pages.map(p=>p.windows['1W'].tradingDate),arrivals)
  assert.equal(acceptHistory('NVDA',main('NVDA'),root),root)
  assert.equal(readEarlierWeek(root,pages,{...packet(root,4),window:null}),null)
})

test('the fourth through twelfth weeks cover every session across DST, w13 is outside the archive',()=>{
  const root=rootFor('SPCX'),pages=load(root,12)
  assert.deepEqual(pages.map(p=>p.windows['1W'].tradingDate.slice(5)),
    ['12-11','12-04','11-27','11-20','11-13','11-06','10-30','10-23','10-16','10-09','10-02','09-25'])
  const dates=days.slice(0,13).reverse().flat().map(date)
  assert.equal(dates.length,64)
  for(const [mode,count] of [['5Min',4956],['15Min',1652],['1Hour',445],['4Hour',127]]){
    const {rows,breaks}=pageSeries(root,pages,mode)
    assert.equal(rows.length,count)
    assert.equal(Date.parse(rows[0].time),Date.parse('2026-09-21T13:30Z'))
    assert.equal(Date.parse(rows.at(-1).endTime),Date.parse('2026-12-18T21:00Z'))
    assert.ok(rows.every((b,i)=>!i||Date.parse(b.time)>Date.parse(rows[i-1].time)))
    assert.deepEqual([...new Set(rows.map(b=>b.tradingDate))],dates)
    assert.deepEqual([...breaks],dates.slice(1).map(d=>Date.parse(d+(d<'2026-11-01'?'T13:30Z':'T14:30Z'))))
    assert.equal(rows.reduce((sum,r)=>sum+r.volume,0),63*78*79/2+42*43/2)
  }
  const next=packet(root,13)
  for(const window of [null,next.window])assert.throws(()=>readEarlierWeek(root,pages,{...next,window}))
  assert.throws(()=>readEarlierWeek(root,pages.slice(0,9),packet(root,12)))
  assert.throws(()=>readEarlierWeek(root,pages.slice(0,9),{...packet(root,10),window:packet(root,1).window}))
})

test('a primary refresh cannot erase the oldest page correction or withdrawal',()=>{
  for(const [symbol,withdraw] of [['COHR',false],['SNDK',true]]){
    const first=rootFor(symbol),earlier=load(first,11)
    const raw=packet(first,12)
    if(withdraw)raw.window=null
    readEarlierWeek(first,earlier,raw)
    const newer=rootFor(symbol,12,{},first),pages=load(newer,11)
    const stale=packet(newer,12,{seen:withdraw?10:8})
    assert.throws(()=>readEarlierWeek(newer,pages,stale))
    const changed=packet(newer,12)
    changed.window.bars[0].close++
    assert.throws(()=>readEarlierWeek(newer,pages,changed))
    assert.ok(readEarlierWeek(newer,pages,packet(newer,12,{seen:11})))
  }
})

test('identity, generation, base date and index are required even for the end marker',()=>{
  const root=rootFor('AAPL'),raw=packet(root,1)
  for(const change of [{symbol:'NVDA'},{version:2},{generatedAt:clock(9)},{generatedAt:clock(11)},
    {baseDate:'2026-12-17'},{page:0},{page:2},{page:'1'},{extra:true}]){
    for(const window of [null,raw.window])assert.throws(()=>readEarlierWeek(root,[],{...raw,window,...change}))
  }
  assert.throws(()=>readEarlierWeek(root,[],{...raw,window:week('NVDA',1)}))
  assert.throws(()=>readEarlierWeek(root,[],{...raw,window:week('AAPL',2)}))
  const page=readEarlierWeek(root,[],raw)
  assert.throws(()=>readEarlierWeek(root,[page],raw))
  assert.throws(()=>readEarlierWeek(root,[page],{...raw,page:2}))
  assert.equal(readEarlierWeek(root,[page],{...raw,page:2,window:null}),null)
  assert.equal(readEarlierWeek(root,[],{...raw,window:null}),null)
  assert.throws(()=>readEarlierWeek(root,[],raw))
})

test('a null weekly page requires new evidence after its cutoff, including after tab reload',async ctx=>{
  const previous=globalThis.sessionStorage,storage=new Map()
  globalThis.sessionStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)}
  ctx.after(()=>previous===undefined?delete globalThis.sessionStorage:globalThis.sessionStorage=previous)
  const first=rootFor('ORCL'),page=readEarlierWeek(first,[],packet(first,1,{seen:9}))
  assert.equal(pageSeries(first,[page],'5Min').rows.length,780)
  const stop=rootFor('ORCL',12,{},first)
  assert.equal(readEarlierWeek(stop,[],{...packet(stop,1),window:null}),null)
  const {acceptHistory:reload,verifyOlderWeek:verify}=await import('../ui/stockResearch/historyFeed.js?reload-archive')
  const resumed=reload('ORCL',main('ORCL',14))
  const newer=rootFor('ORCL',14,{},stop)
  for(const seen of [9,11,12]){
    const raw=packet(newer,1,{seen})
    assert.throws(()=>verify(resumed,raw.window,raw.window.tradingDate))
    assert.throws(()=>readEarlierWeek(newer,[],raw))
  }
  assert.ok(readEarlierWeek(newer,[],packet(newer,1,{seen:13})))
})

test('missing sessions, duplicate bars, missing evidence and incomplete coverage fail closed',()=>{
  const root=rootFor('MU')
  for(const mutate of [
    h=>h.bars.splice(1,0,h.bars[0]),
    h=>h.regularBarEvidence.verifiedTimes.pop(),
    h=>h.regularBarEvidence.conflictingTimes.push(h.bars[0].time),
    h=>h.regularCalendar.sessions.splice(1,0,h.regularCalendar.sessions[0]),
    h=>h.feed='sip',
    h=>h.fetchedThrough='2026-12-11T20:59:00Z',
    h=>h.requestedEnd=h.fetchedThrough='2026-12-11T21:01:00Z',
    h=>h.historyAffectedTradingDates=['2026-12-08']
  ]){
    const raw=packet(root,1)
    mutate(raw.window)
    assert.throws(()=>readEarlierWeek(root,[],raw))
  }
  for(const options of [{sessions:days[1].slice(1)},{short:'12-10'}])
    assert.throws(()=>readEarlierWeek(root,[],packet(root,1,options)))
  const pages=load(root,2)
  for(const options of [{sessions:['11-23','11-24','11-25','11-26','11-27']},{short:null}])
    assert.throws(()=>readEarlierWeek(root,pages,packet(root,3,options)))
  assert.ok(readEarlierWeek(root,pages,packet(root,3)))
})

test('an active affected date excludes the whole day even on a later page, other sessions remain usable',()=>{
  const day='2026-12-09',root=rootFor('GOOG',10,{affectedAt:{[day]:clock(4)}})
  assert.throws(()=>readEarlierWeek(root,[],packet(root,1)))
  const page=readEarlierWeek(root,[],packet(root,1,{exclude:[day]}))
  const series=pageSeries(root,[page],'15Min')
  assert.deepEqual(series.affectedDates,[day])
  assert.ok(series.rows.every(b=>b.tradingDate!==day))
  assert.equal(series.rows.length,9*26)
  assert.ok(series.breaks.has(Date.parse('2026-12-10T14:30:00Z')))
  const fresh=rootFor('GOOG',12,{},root)
  assert.throws(()=>readEarlierWeek(fresh,[],packet(fresh,1,{seen:4})))
  assert.ok(readEarlierWeek(fresh,[],packet(fresh,1,{seen:11})))
})

test('a prior withdrawal applies to the first ever request for that week, down to a microsecond',()=>{
  const active=rootFor('AMZN',10,{affectedAt:{'2026-12-08':clock(8)}})
  const recovered=rootFor('AMZN',12,{},active)
  for(const seen of [7,8])assert.throws(()=>readEarlierWeek(recovered,[],packet(recovered,1,{seen})))
  assert.ok(readEarlierWeek(recovered,[],packet(recovered,1,{seen:9})))
})

test('a sparse older day keeps its actual volume and breaks at both sides of a partial aggregate',()=>{
  const root=rootFor('INTC'),raw=packet(root,1),h=raw.window
  h.sparse=true
  h.bars.splice(4,1)
  h.regularBarEvidence.verifiedTimes.splice(4,1)
  const page=readEarlierWeek(root,[],raw),pages=[page]
  assert.equal(pageSeries(root,pages,'5Min').rows.length,779)
  const {rows,breaks}=pageSeries(root,pages,'15Min')
  assert.equal(rows.length,260)
  assert.equal(rows[1].volume,4+6)
  assert.equal(rows[1].slotsMissing,true)
  for(const i of [1,2,130])assert.ok(breaks.has(Date.parse(rows[i].time)))
})

test('earlier weeks cannot attach to an unaccepted, superseded or withdrawn main window',()=>{
  const pending=main('TSLA')
  assert.throws(()=>readEarlierWeek(pending,[],packet(pending,1)))
  const root=acceptHistory('TSLA',pending)
  const raw=packet(root,1)
  const stopped=main('TSLA',12)
  stopped.windows['1W']=null
  const empty=acceptHistory('TSLA',stopped,root)
  assert.throws(()=>readEarlierWeek(root,[],raw))
  assert.throws(()=>readEarlierWeek(empty,[],raw))
  const recovered=rootFor('TSLA',14,{},empty)
  for(const seen of [11,12])assert.throws(()=>readEarlierWeek(recovered,[],packet(recovered,1,{seen})))
  assert.ok(readEarlierWeek(recovered,[],packet(recovered,1,{seen:13})))
})

test('per-week clocks reject rollback or same-generation edits without poisoning a later correction',()=>{
  const root=rootFor('AMD'),raw=packet(root,1,{seen:7})
  assert.ok(readEarlierWeek(root,[],raw))
  assert.ok(readEarlierWeek(root,[],structuredClone(raw)))
  for(const seen of [6,7,8]){
    const change=packet(root,1,{seen})
    if(seen>=7)change.window.bars[0].volume++
    assert.throws(()=>readEarlierWeek(root,[],change))
  }
  const next=rootFor('AMD',12,{},root)
  assert.throws(()=>readEarlierWeek(root,[],raw))
  assert.throws(()=>readEarlierWeek(next,[],packet(next,1,{seen:6})))
  const corrected=packet(next,1,{seen:11})
  corrected.window.bars[0].volume++
  assert.ok(readEarlierWeek(next,[],corrected))
})

test('neither appending nor rendering can mix previously accepted pages from different roots',()=>{
  const primary=rootFor('META'),pages=load(primary,2)
  const current=rootFor('META',12,{},primary)
  assert.throws(()=>readEarlierWeek(current,pages,packet(current,3)))
  assert.throws(()=>pageSeries(current,pages,'5Min'))
  assert.throws(()=>pageSeries(primary,pages.reverse(),'1Hour'))
})

test('overlapping days retain corrections and withdrawal cutoffs when the week rolls forward',()=>{
  for(const [s,withdraw] of [['AVGO',false],['ASTS',true]]){
    const prior=main(s,10)
    prior.windows['1W']=week(s,0,{sessions:['12-11','12-14','12-15','12-16','12-17']})
    const old=acceptHistory(s,prior)
    const raw=packet(old,1,{sessions:['12-04','12-07','12-08','12-09','12-10'],seen:9})
    if(withdraw)raw.window=null
    readEarlierWeek(old,[],raw)
    const next=rootFor(s,12,{},old)
    for(const seen of [8,9])assert.throws(()=>readEarlierWeek(next,[],packet(next,1,{seen})))
    if(withdraw)assert.throws(()=>readEarlierWeek(next,[],packet(next,1,{seen:10})))
    assert.ok(readEarlierWeek(next,[],packet(next,1,{seen:11})))
  }
})

function quarterFor(root,days,seen=8){
  const header={version:1,symbol:root.symbol,feed:'iex',adjustment:'raw',asOf:clock(seen)}
  const quarter='2026-10'
  const manifest=readArchive(root.symbol,{...header,first:'2021-12-01',last:'2026-12-18',daily:[],quarters:[quarter]})
  const file=readQuarter(manifest,{...header,quarter,days})
  return {root,manifest,file,quarter,daily:false}
}

test('the oldest validated page owns its full window, including missing leading bars and affected days',()=>{
  const root=rootFor('TSM'),first=readEarlierWeek(root,[],packet(root,1))
  const affected='2026-12-01',raw=packet(root,2,{exclude:[affected]})
  // The first day has no rows. This does not give the archive permission to fill it in.
  raw.window.bars.splice(0,78)
  raw.window.regularBarEvidence.verifiedTimes.splice(0,78)
  const pages=[first,readEarlierWeek(root,[first],raw)]
  const quarter=quarterFor(root,['11-27','11-30','12-01','12-02','12-07','12-14'].map(md=>
    [date(md),[[0,50,50,50,50,50]]]))
  for(const mode of ['5Min','15Min','1Hour','4Hour']){
    const live=pageSeries(root,pages,mode),view=projectWindow(quarter,mode,live)
    assert.equal(live.requestedStart,raw.window.requestedStart)
    assert.equal(view.rows[0].tradingDate,'2026-11-27')
    assert.equal(view.rows[1].tradingDate,'2026-12-02')
    assert.deepEqual(view.rows.slice(1),live.rows)
    assert.deepEqual(view.affectedDates,[affected])
  }
})

test('a detached quarter cannot revive a revoked day or displace a corrected day after reset or reload',async ctx=>{
  const old=globalThis.sessionStorage,memory=new Map()
  globalThis.sessionStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)}
  ctx.after(()=>old===undefined?delete globalThis.sessionStorage:globalThis.sessionStorage=old)
  const root=rootFor('PLTR'),raw=packet(root,1,{exclude:['2026-12-08']})
  const page=readEarlierWeek(root,[],raw)
  const same=raw.window.bars.slice(0,78).map((b,i)=>[5*i,b.open,b.high,b.low,b.close,b.volume])
  const days=[['2026-12-07',same],['2026-12-08',[[0,50,50,50,50,50]]],['2026-12-09',[[0,40,40,40,40,40]]]]
  for(const seen of [8,9]){
    const quarter=quarterFor(root,days,seen)
    const merged=projectWindow(quarter,'5Min',pageSeries(root,[page],'5Min'))
    assert.equal(merged.rows.find(r=>r.tradingDate==='2026-12-09').close,raw.window.bars[78].close)
    assert.deepEqual(merged.affectedDates,['2026-12-08'])
    const detached=projectWindow(quarter,'5Min',pageSeries(root,[],'5Min'))
    assert.equal(detached.rows.filter(r=>r.tradingDate==='2026-12-07').length,78)
    assert.ok(detached.rows.every(r=>!['2026-12-08','2026-12-09'].includes(r.tradingDate)))
    const {archiveExclusions}=await import('../ui/stockResearch/historyFeed.js?quarter-reload-'+seen)
    const blocked=archiveExclusions(root,clock(seen),false,quarter.file)
    assert.ok(blocked.has('2026-12-08')&&blocked.has('2026-12-09')&&!blocked.has('2026-12-07'))
  }
  const next=rootFor('PLTR',12,{},root)
  const fixed=readEarlierWeek(next,[],packet(next,1,{seen:11}))
  const recovered=projectWindow(quarterFor(next,days),'5Min',pageSeries(next,[fixed],'5Min'))
  assert.equal(recovered.rows.filter(r=>r.tradingDate==='2026-12-08').length,78)
  assert.deepEqual(recovered.affectedDates,[])
})

test('a new viewport gesture or hidden tab cancels a pending quarter even if its reply still arrives',async ctx=>{
  const old=globalThis.document
  const doc=globalThis.document=new EventTarget()
  const root=rootFor('MRVL'),live=pageSeries(root,[],'15Min')
  const {manifest,file}=quarterFor(root,[['2026-11-27',[[0,50,50,50,50,50]]]])
  const changes=[],updates=[]
  let clean,reply
  const React={useMemo:f=>f(),useState:v=>[v,x=>updates.push(x)],useRef:current=>({current}),
    useLayoutEffect:fn=>{clean=fn()}}
  const api=useArchiveWindow(React,root,'15Min',true,live,x=>changes.push(x))
  ctx.after(()=>{
    clean()
    if(old===undefined)delete globalThis.document
    else globalThis.document=old
  })
  const response=data=>({ok:true,text:async()=>JSON.stringify(data)})
  ctx.mock.method(globalThis,'fetch',async(url,{signal})=>{
    if(url.endsWith('/MRVL.json'))return response(manifest)
    reply.started.resolve(signal)
    return reply.end.promise
  })
  for(const reason of ['gesture','hide','finish']){
    reply={started:Promise.withResolvers(),end:Promise.withResolvers()}
    const pending=api.load(),signal=await reply.started.promise
    if(reason==='gesture')api.intent()
    if(reason==='hide'){doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));doc.hidden=false}
    assert.equal(signal.aborted,reason!=='finish')
    reply.end.resolve(response(file))
    await pending
    assert.equal(updates.at(-1),'idle')
    assert.deepEqual(changes,reason==='finish'?['first']:[])
  }
})

test('a refreshed root keeps the same quarter, reapplies corrections and hides it on withdrawal',()=>{
  const first=rootFor('SMCI')
  const quarter=quarterFor(first,['11-27','12-07'].map(md=>[date(md),[[0,50,50,50,50,50]]]))
  const render=root=>{
    const React={useState:v=>[v??quarter,()=>{}],useMemo:f=>f(),useRef:current=>({current}),useLayoutEffect(){}}
    return useArchiveWindow(React,root,'5Min',true,pageSeries(root,[],'5Min'),()=>{})
  }
  const prior=render(first)
  assert.equal(prior.data.rows.length,392)
  const packet=main(first.symbol,12,{affectedAt:{'2026-12-07':clock(11)}})
  packet.windows['1W'].bars[0].close++
  const next=acceptHistory(first.symbol,packet,first)
  const changed=render(next)
  assert.equal(changed.current.root,next)
  assert.equal(changed.current.file,quarter.file)
  assert.equal(changed.data.rows.length,391)
  assert.equal(changed.data.rows[0].tradingDate,'2026-11-27')
  assert.equal(changed.data.rows[1].close,packet.windows['1W'].bars[0].close)
  const stop=main(first.symbol,14)
  stop.windows['1W']=null
  const hidden=render(acceptHistory(first.symbol,stop,next))
  assert.equal(hidden.current,null)
  assert.equal(hidden.data,null)
  assert.equal(render(rootFor('TEM')).current,null)
})

test('4h long pull commits only enough consecutive weeks including a short week',async ctx=>{
  const root=rootFor('SPCX'),reply=Promise.withResolvers()
  const {render,pans,reads,settle}=warmFixture(ctx,root,n=>n===2?reply.promise:packet(root,n))
  const frame=()=>render('4Hour')
  frame().warm()
  const pan={time:1,capacity:47,fraction:.58,requiredBars:28}
  const first=frame().load(pan)
  await settle()
  assert.equal(reads.length,2)
  assert.equal(frame().pages.length,0)
  assert.equal(frame().load(pan),first)
  reply.resolve(packet(root,2))
  await first
  await settle()
  assert.equal(frame().pages.length,4) // 10 + 10 + 7 is one short.
  assert.deepEqual(pans,[pan])
  assert.equal(reads.length,5) // includes just one lookahead
  const tail=frame().load({...pan,requiredBars:96})
  await tail
  assert.equal(frame().state,'end')
  assert.equal(frame().pages.length,12)
  assert.equal(reads.length,12)
})

test('a new intent during a 4h multi-week pull stops chaining and suppresses the pan',async ctx=>{
  const root=rootFor('NVDA'),reply=Promise.withResolvers()
  const {render,pans,reads,settle}=warmFixture(ctx,root,n=>n===2?reply.promise:packet(root,n))
  const frame=()=>render('4Hour')
  const pending=frame().load({time:1,capacity:47,fraction:.58,requiredBars:28})
  await settle()
  frame().intent()
  reply.resolve(packet(root,2))
  await pending
  assert.equal(frame().pages.length,2)
  assert.deepEqual(pans,[])
  assert.equal(reads.length,2)
})

test('repeated hourly swipes consume each verified batch and wait for the active contact',async ctx=>{
  const root=rootFor('SPCX'),held=Promise.withResolvers(),reply=Promise.withResolvers()
  const {render,pans,reads,settle}=warmFixture(ctx,root,n=>n===2?reply.promise:packet(root,n))
  const frame=()=>render('1Hour')
  const pan={time:1,capacity:70,fraction:42/69,requiredBars:42,span:69}
  const pending=frame().load(pan)
  frame().intent(held.promise)
  await settle()
  assert.equal(reads.length,1)
  assert.equal(frame().pages.length,0)
  held.resolve()
  assert.equal(frame().load(pan),pending)
  await settle()
  assert.equal(frame().pages.length,1)
  assert.equal(pans[0].completion,pending)
  assert.ok(Math.abs(pans[0].remaining-7/69)<1e-8)
  reply.resolve(packet(root,2))
  await pending
  assert.equal(frame().pages.length,2)
  assert.equal(pans.length,2)
  assert.equal(pans[1].requiredBars,7)
  assert.equal(pans[1].fraction,pans[0].remaining)
})

test('the network timeout does not discard a complete week during a long press',async ctx=>{
  ctx.mock.timers.enable({apis:['setTimeout']})
  const root=rootFor('NVDA'),held=Promise.withResolvers()
  const {render,settle,pans}=warmFixture(ctx,root,n=>packet(root,n))
  const pending=render().load({time:1,capacity:40,fraction:.1})
  render().intent(held.promise)
  await settle()
  ctx.mock.timers.tick(21000)
  assert.equal(render().state,'loading')
  // Simulate pointercancel. No replacement pan is submitted.
  held.resolve()
  await pending
  assert.equal(render().pages.length,1)
  assert.deepEqual(pans,[])
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {acceptHistory} from '../ui/stockResearch/historyFeed.js'
import {pageUrl,readEarlierWeek,pageSeries} from '../ui/stockResearch/historyPages.js'

// Independent NY calendar fixture. Thanksgiving is closed, Nov 27 closes at 13:00.
const days=[
  ['12-14','12-15','12-16','12-17','12-18'],
  ['12-07','12-08','12-09','12-10','12-11'],
  ['11-30','12-01','12-02','12-03','12-04'],
  ['11-23','11-24','11-25','11-27']
]
const clock=n=>'2026-12-19T10:00:00.'+String(100000+n)+'Z'
const date=md=>'2026-'+md
function week(symbol,index,{seen=9,sessions=days[index],short='11-27',exclude=[]}={}){
  const calendar=sessions.map(md=>({tradingDate:date(md),opensAt:date(md)+'T14:30:00Z',
    closesAt:date(md)+(md===short?'T18:00:00Z':'T21:00:00Z')}))
  const {tradingDate,closesAt}=calendar.at(-1)
  const start=new Date(Date.parse(tradingDate)-6*86400000).toISOString().slice(0,10)
  const bars=calendar.filter(s=>!exclude.includes(s.tradingDate)).flatMap(({opensAt,closesAt},d)=>{
    const open=Date.parse(opensAt),count=(Date.parse(closesAt)-open)/300000
    return Array.from({length:count},(_,i)=>{
      const price=100+(3-index)*500+d*100+i
      return {time:new Date(open+i*300000).toISOString(),open:price,high:price+2,low:price-1,
        close:price+1,volume:i+1}
    })
  })
  return {symbol,range:'1W',timeframe:'5Min',source:'alpaca',feed:'iex',adjustment:'raw',
    sessionFilter:'regular',requestedStart:start+'T05:00:00Z',requestedEnd:closesAt,tradingDate,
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

test('page URLs are restricted to listed US symbols and the three 15-minute cache keys',()=>{
  for(let i=1;i<=3;i++){
    const url='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-history-v1/NVDA.w'+i+'.json?v='
    assert.equal(pageUrl('NVDA',i,1799999),url+'1')
    assert.equal(pageUrl('NVDA',i,1800000),url+'2')
  }
  for(const id of [0,-1,4,1.5,'1',NaN])assert.throws(()=>pageUrl('NVDA',id,0))
  for(const symbol of ['../NVDA','000660.KS','nvda',''])assert.throws(()=>pageUrl(symbol,1,0))
})

test('three weeks prepend in date order without merging sessions, losing volume, or advancing root clocks',()=>{
  const root=rootFor('NVDA'),pages=load(root)
  const dates=days.slice().reverse().flat().map(date)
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
  assert.throws(()=>readEarlierWeek(root,pages,{...packet(root,3),page:4,window:null}))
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

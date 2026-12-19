import test from 'node:test'
import assert from 'node:assert/strict'
import {readSessions,sessionSeries,sessionWeek,sessionMeans} from '../ui/stockResearch/sessionModel.js'

const minute=60000
const at=(time,n)=>new Date(Date.parse(time)+n*minute).toISOString()
const names=['overnight','pre','regular','post']
const point=(time,i=0)=>({time,open:99+i,high:101+i,low:98+i,close:100+i,volume:i})
function sample(tradeDate='2026-12-18',previousDate='2026-12-17',offset=5,early=false){
  const midnight=tradeDate+'T00:00:00.000Z'
  const et=hour=>at(midnight,(hour+offset)*60)
  return {version:1,symbol:'NVDA',tradeDate,previousDate,previousClose:100,
    generatedAt:at(et(early?17:20),16),nightStart:et(-4),preStart:et(4),open:et(9.5),
    close:et(early?13:16),end:et(early?17:20),through:et(early?17:20),reference:null,
    sessions:{overnight:[],pre:[],regular:[],post:[]}}
}
function full(p=sample()){
  const times=[p.nightStart,p.preStart,p.open,p.close,p.end]
  for(const [i,key] of names.entries()){
    const length=(Date.parse(times[i+1])-Date.parse(times[i]))/minute
    p.sessions[key]=Array.from({length},(_,n)=>point(at(times[i],n),n))
  }
  return p
}

test('validates ET calendars across DST, Monday nights, holidays and paired early closes',()=>{
  for(const p of [sample(),sample('2026-03-09','2026-03-06',4),sample('2026-11-02','2026-10-30'),
    sample('2026-11-27','2026-11-25',5,true)]){
    assert.equal(readSessions('NVDA',p),p)
    const early=p.close.includes('T18:00:')
    full(p)
    for(const [mode,counts] of Object.entries({line:[1440,1260],intraday:[1440,1260],
      '5Min':[288,252],'15Min':[96,84],'1Hour':[25,22],'4Hour':[7,6]})){
      const {rows,breaks,summary}=sessionSeries(p,'all',mode)
      assert.equal(rows.length,counts[Number(early)])
      assert.deepEqual([...breaks],[p.preStart,p.open,p.close].map(t=>Date.parse(t)))
      assert.ok(rows.every(r=>r.tradingDate===p.tradeDate&&!r.inProgress&&!r.slotsMissing))
      assert.equal(rows[0].time,p.nightStart)
      assert.equal(rows[0].feed,'boats')
      assert.ok(rows.filter(r=>r.session!=='overnight').every(r=>r.feed==='sip'))
      assert.equal(rows.at(-1).endTime,p.end)
      assert.equal(summary.time,at(p.end,-1))
      assert.equal(summary.volume,Object.values(p.sessions).flat().reduce((sum,b)=>sum+b.volume,0))
      assert.equal(rows.reduce((sum,b)=>sum+b.volume,0),summary.volume)
    }
  }
})

test('sparse observed minutes determine OHLCV, boundaries, exact breaks and the summary',()=>{
  const p=sample()
  p.sessions.overnight=null
  p.sessions.pre=[point(at(p.open,-1),7)]
  p.sessions.regular=[point(at(p.open,2),4),point(at(p.open,4),1),point(at(p.open,15),3)]
  p.sessions.post=null
  const {rows,summary,breaks}=sessionSeries(p,'all','5Min')
  assert.deepEqual(summary,{time:at(p.open,15),open:106,price:103,high:108,low:99,volume:15,change:3,percent:3})
  assert.deepEqual(rows.map(r=>[r.time,r.volume]),[[at(p.open,-5),7],[p.open,5],[at(p.open,15),3]])
  assert.deepEqual([rows[1].open,rows[1].high,rows[1].low,rows[1].close],[103,105,99,101])
  assert.equal(rows[1].firstSourceTime,at(p.open,2))
  assert.equal(rows[1].lastSourceTime,at(p.open,4))
  assert.ok(rows.every(r=>r.slotsMissing))
  assert.deepEqual([...breaks],[Date.parse(p.open),Date.parse(at(p.open,15))])
  const line=sessionSeries(p,'regular','line')
  assert.deepEqual(line.rows.map(r=>r.time),p.sessions.regular.map(r=>r.time))
  assert.equal(line.summary.volume,8)
  assert.equal(line.breaks.size,2)
  assert.deepEqual(sessionSeries(p,'post','intraday'),{rows:[],breaks:new Set(),summary:null})
  assert.equal(sessionSeries(p,'overnight','5Min').summary,null)
  p.previousClose=null
  assert.equal(sessionSeries(p,'regular','line').summary.percent,null)
  assert.equal(sessionSeries(p,'regular','line').summary.change,null)
})

test('16-minute delay floors through, accepts the last ended minute, and flags unfinished aggregates',()=>{
  const p=sample()
  p.through=at(p.open,27)
  p.generatedAt=at(p.through,16).replace('00.000Z','59.999Z')
  p.sessions.regular=Array.from({length:27},(_,i)=>point(at(p.open,i),i))
  const {rows,summary}=sessionSeries(p,'regular','5Min')
  assert.equal(rows.length,6)
  const tail=rows.at(-1)
  assert.equal(tail.inProgress,true)
  assert.equal(tail.intervalEnded,false)
  assert.equal(tail.slotsMissing,false)
  assert.deepEqual([tail.baseSlotsElapsed,tail.baseSlotsExpected,tail.baseSlotsObserved],[2,5,2])
  assert.equal(tail.volume,51)
  assert.equal(summary.time,at(p.open,26))
  assert.equal(sessionMeans(rows,5).segments[0].length,1)
  p.sessions.regular.push(point(p.through))
  assert.throws(()=>readSessions('NVDA',p))
  p.sessions.regular.pop()
  p.through=at(p.through,1)
  assert.throws(()=>readSessions('NVDA',p))
})

test('overnight reference is not a trade, even between the delayed through boundary and generation',()=>{
  const p=sample()
  p.generatedAt=at(p.nightStart,3)
  p.through=p.nightStart
  p.reference={bid:450,ask:451,time:at(p.nightStart,1).replace('.000Z','.321Z')}
  assert.equal(readSessions('NVDA',p),p)
  assert.equal(sessionSeries(p,'all','line').summary,null)
  for(const bad of [{bid:452},{ask:null},{bid:0},{time:at(p.nightStart,-1)},{time:at(p.generatedAt,1)},{feed:'sip'}])
    assert.throws(()=>readSessions('NVDA',{...p,reference:{...p.reference,...bad}}))
  const late=sample()
  late.reference={...p.reference,time:late.preStart}
  assert.throws(()=>readSessions('NVDA',late))
})

test('session boundaries, missing minutes and short tails restart the price and volume windows',()=>{
  const p=full()
  const hourly=sessionSeries(p,'all','1Hour').rows
  assert.deepEqual(hourly.filter(r=>r.shortSessionTail).map(r=>[r.session,r.endTime]),[['pre',p.open],['regular',p.close]])
  assert.deepEqual(sessionMeans(hourly,5).segments.map(s=>s.length),[4,1,2])
  const line=sessionSeries(p,'all','line').rows
  assert.deepEqual(sessionMeans(line,5).segments.map(s=>s.length),[476,326,386,236])
  assert.deepEqual(sessionMeans(line,10,'volume').segments[0][0],{time:Date.parse(at(p.nightStart,9)),value:4.5})
  assert.equal(sessionMeans(line,20).segments[0][0].value,109.5)
  p.sessions.regular.splice(26,1)
  const partial=sessionSeries(p,'regular','5Min')
  assert.equal(partial.rows[5].slotsMissing,true)
  assert.deepEqual([...partial.breaks],[Date.parse(at(p.open,25)),Date.parse(at(p.open,30))])
  assert.deepEqual(sessionMeans(partial.rows,5).segments.map(s=>s.length),[1,68])
})

test('five-day results preserve day boundaries and never use an older daily summary for an empty final day',()=>{
  const days=Array.from({length:5},(_,i)=>sample('2026-12-'+(14+i),'2026-12-'+(i?13+i:11)))
  for(const p of days)p.sessions.regular=Array.from({length:30},(_,i)=>point(at(p.open,i),i))
  const week=sessionWeek(days,'regular','5Min')
  assert.equal(week.rows.length,30)
  assert.deepEqual([...week.breaks],days.slice(1).map(p=>Date.parse(p.open)))
  assert.deepEqual(sessionMeans(week.rows,5).segments.map(s=>s.length),[2,2,2,2,2])
  assert.deepEqual(week.summary,sessionSeries(days.at(-1),'regular','line').summary)
  days.at(-1).sessions.regular=null
  const empty=sessionWeek(days,'regular','5Min')
  assert.equal(empty.rows.length,24)
  assert.equal(empty.summary,null)
  assert.equal(sessionWeek(days,'regular','line').rows.length,0)
  assert.throws(()=>sessionWeek([...days,days[0]],'regular','5Min'))
  assert.throws(()=>sessionWeek([days[0],days[0]],'regular','5Min'))
  assert.throws(()=>sessionWeek([days[1],days[0]],'regular','5Min'))
  assert.throws(()=>sessionWeek([days[0],{...days[1],symbol:'AAPL'}],'regular','5Min'))
})

test('strict document, date, venue, time and OHLCV checks reject invalid or private fields',()=>{
  function fails(edit){
    const p=sample()
    p.sessions.regular=[point(p.open),point(at(p.open,1),1)]
    edit(p,p.sessions.regular[0])
    assert.throws(()=>readSessions('NVDA',p))
  }
  for(const change of [{version:2},{symbol:'AAPL'},{tradeDate:'2026-12-19'},{previousDate:'2026-12-13'},
    {previousDate:'2026-02-30'},{previousDate:'2026-12-18'},{previousClose:0},{previousClose:Infinity},
    {previousClose:'50'},{source:'alpaca'},{generatedAt:'2026-12-19T01:16:00.000000Z'}])
    fails(p=>Object.assign(p,change))
  for(const key of ['nightStart','preStart','open','close','end','through'])fails(p=>p[key]=at(p[key],-1))
  fails(p=>p.close=at(p.close,-180))
  fails(p=>p.generatedAt=at(p.nightStart,-1))
  fails(p=>delete p.sessions.post)
  fails(p=>p.sessions.extra=[])
  fails(p=>p.sessions.pre={})
  fails(p=>p.sessions.regular.reverse())
  fails(p=>p.sessions.pre=[point(p.open)])
  fails(p=>p.sessions.post=[point(p.end)])
  fails((p,b)=>b.time=at(p.open,1))
  fails((p,b)=>b.time=p.open.replace('.000Z','.010Z'))
  fails((p,b)=>b.time=p.open.replace('.000Z','Z'))
  fails((p,b)=>b.time=at(p.open,-1))
  for(const change of [{low:100},{open:0},{high:NaN},{close:Infinity},{volume:3.1},{volume:-1},
    {volume:null},{volume:Number.MAX_SAFE_INTEGER},{id:'internal'},{provisional:true}]){
    fails((p,b)=>Object.assign(b,change))
  }
  assert.throws(()=>readSessions('000660.KS',{...sample(),symbol:'000660.KS'}))
})

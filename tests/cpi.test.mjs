import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {events, bj} from '../lib/events.ts'
import evidence from '../content/cpi-evidence.json' with {type:'json'}
import {candleSeries,intervalText,markerGroups,markerTime,measure} from '../ui/candles.js'
import {cpiAudit, marketWindow, chartRows, priorFacts, releaseFacts, verdict, windows} from '../ui/cpi.js'

const html=readFileSync('public/index.html','utf8')
const raw=html.split('var ty=')[1].split('};')[0]+'}'
const replay=JSON.parse(raw.replace(/([{,])(\w+):/g,'$1"$2":'))
const event=id=>events.find(e=>e.id===id)
const us=event('us22')
const now=Date.parse('2026-12-15T04:35Z')
const anchor=Date.parse(us.iso)
const read=(record=replay.us22,manifest=evidence,when=now)=>cpiAudit(us,record,5,when,false,manifest)

test('visible candles keep their archived widths and never depend on future prices or endpoints',()=>{
  for (const [id,record] of Object.entries(replay)) {
    const e=event(id), at=Date.parse(e.iso)
    for (const [n,width] of [[5,1],[60,5],[240,15],[1440,120],[10080,504]]) {
      const before=candleSeries(e,record,n,now,false)
      assert.equal(before.length,20)
      assert.equal(before[0].start,at-20*width*60000)
      assert.equal(before.at(-1).end,at)
      const open=candleSeries(e,record,n,now,true)
      const count=Math.min(record.marks[n].candles.length,20+Math.floor(n/width))
      assert.equal(open.length,count,id+' '+n)
      assert.deepEqual(open.slice(0,20),before)
      assert(open.every(b=>b.end-b.start===width*60000 && b.end<=at+n*60000))
      const changed=structuredClone(record)
      changed.marks[n].to=null
      changed.marks[n].candles=changed.marks[n].candles.filter(([offset])=>offset<0)
      assert.deepEqual(candleSeries(e,changed,n,now,false),before)
      assert.deepEqual(markerGroups(events,[],id,before,false),[])
    }
  }
})

test('measure the selected closes and exclude the unfinished minute even after reveal',()=>{
  const bars=candleSeries(us,replay.us22,5,now,true)
  assert.equal(intervalText(bars[19]),'2022-09-13 20:29 至 20:30')
  assert.equal(intervalText(bars[24]),'2022-09-13 20:34 至 20:35')
  assert.equal(measure(bars.slice(19)).toFixed(2),'-3.52')
  assert.equal(measure(bars.slice(18)).toFixed(2),'-3.54')
  assert.deepEqual(candleSeries(us,replay.us22,5,anchor+299999,true),bars.slice(0,-1))
  assert.deepEqual(candleSeries(us,replay.us22,5,anchor+300000,true),bars)
  assert(Number.isNaN(measure(bars.slice(0,1))))
  assert(Number.isNaN(measure([bars[0],bars[2]])))
  assert(Number.isNaN(measure([bars[0],{...bars[1],close:0}])))
  const late=candleSeries(event('nov26'),replay.nov26,10080,now,true)
  assert.equal(late.length,24)
  assert.equal(intervalText(late.at(-1)),'2026-12-11 22:42 至 2026-12-12 07:06')
  assert(Number.isFinite(measure(late)))
  assert.equal(marketWindow(event('nov26'),replay.nov26,10080,now,true).to,undefined)
})

test('gaps, duplicates, invalid OHLC, inconsistent endpoints and missing archives cannot create a return',()=>{
  for (const damage of [
    m=>m.candles.shift(), m=>m.candles.splice(24,1), m=>{m.candles[24][2]=null},
    m=>m.candles.splice(1,1), m=>m.candles.splice(4,0,m.candles[4]),
    m=>{m.candles[3][0]=-2.5}, m=>{m.candles[1][2]=null}, m=>{m.candles[2][3]=m.candles[2][4]+1},
    m=>{m.candles[19][2]-=0.01}, m=>{m.candles[24][2]+=0.01}, m=>{m.to=null},
  ]) {
    const record=structuredClone(replay.us22)
    damage(record.marks[5])
    assert.deepEqual(candleSeries(us,record,5,now,true),[])
  }
  const damaged=structuredClone(evidence)
  delete damaged.archives['BTCUSDT-1m-2026-12-09']
  assert.deepEqual(candleSeries(event('nov26'),replay.nov26,10080,now,true,damaged),[])
  const ambiguous={...event('cut24'),iso:'2024-09-18T18:00'}
  assert.deepEqual(candleSeries(ambiguous,{...replay.cut24,iso:ambiguous.iso},5,now,true),[])
})

test('cluster only visible events and retain every time and source, including coincident schedule entries',()=>{
  const bars=candleSeries(us,replay.us22,5,now,true)
  const scheduled=(iso,source,url='https://example.org/'+source)=>({iso,title:'schedule',source,url})
  const extra=[
    scheduled('2022-09-13T20:30:30.125+08:00','later'),
    scheduled('2022-09-13T12:35Z','exclusive'),scheduled('2022-09-13T12:09Z','too early'),
    scheduled('2022-09-13T12:30','ambiguous'),scheduled('2022-09-13T12:10Z','first'),
    scheduled('2022-09-13T12:30Z','second','javascript:invalid'),
    scheduled('2022-09-13T08:30:00.000-04:00','third'),
  ]
  const groups=markerGroups(events,extra,us.id,bars,true)
  assert.deepEqual(groups.map(g=>[g.label,g.slot]),[['1',0],['事件',20]])
  const rows=groups.flatMap(g=>g.items)
  assert.deepEqual(rows.map(r=>r.source),['first','BLS','second','third','later'])
  assert.deepEqual(rows.map(r=>r.url),[extra[4].url,us.url,null,extra[6].url,extra[0].url])
  assert.equal(rows.at(-1).stamp,anchor+30125)
  assert.equal(markerTime(rows.at(-1).stamp),'2022-09-13 20:30:30.125')
  assert.deepEqual(markerGroups(events,extra,us.id,bars.slice(1,20),true),[])
  assert.deepEqual(markerGroups(events,extra,us.id,bars,false),[])
  const dense=candleSeries(event('nov26'),replay.nov26,10080,now,true)
  const [group]=markerGroups(events,[],'nov26',dense,true)
  assert.deepEqual(group.items.map(r=>r.url),[event('dec26').url,event('nov26').url])
})

test('the 2022 release uses a prior survey and separates YoY change from surprise',()=>{
  assert.equal(bj(us.iso),'2022-09-13 20:30')
  assert.equal(priorFacts(us).profile.date,'2022-09-09')
  assert.equal(us.forecastUrl,'https://www.scotiabank.com/content/dam/scotiabank/sub-brands/scotiabank-economics/english/documents/the-global-week-ahead/globalweekahead20220909.pdf#page=5')
  assert.equal(priorFacts(us).profile.survey,'Scotiabank Economics · The Global Week Ahead · 第 5 页')
  assert.equal(priorFacts(us).forecast,'8.1%')
  assert.equal(priorFacts(us).profile.prior,'8.5%')
  assert.deepEqual(read().cards[0].links[0],[priorFacts(us).profile.survey,us.forecastUrl])
  assert.equal(releaseFacts(us,anchor-1),null)
  assert.equal(priorFacts(us,Date.parse('2022-09-08')).forecast,null)
  assert.deepEqual(releaseFacts(us,anchor),{result:'8.3%',priorChange:-0.2,surprise:0.2})
  for (const patch of [{forecastUrl:undefined},{url:undefined},{result:'8.3'},{forecast:'8.1'},
      {source:'other'},{forecastUrl:us.url},{iso:'2022-09-13T12:31Z'}]) {
    assert.equal(cpiAudit({...us,...patch},replay.us22,5,now).cards[0].status,'数据不足')
  }
})

test('pre-event and post-event returns use the exact last complete minute in each of the five windows',()=>{
  const expected=[-3.52,-6.07,-8.70,-11.01,-16.03]
  for (const [i,n] of Object.keys(windows).map(Number).entries()) {
    const data=marketWindow(us,replay.us22,n,now,true)
    assert.equal(data.base.value,22713.69)
    assert.equal(data.base.stamp,'2022-09-13T12:29Z')
    for (const [point,offset] of [[data.from,-n],[data.to,n],[data.ethTo,n]]) {
      assert.equal(Date.parse(point.stamp),anchor+(offset-1)*60000)
      assert.match(point.url,/^https:\/\/data.binance.vision\/data\/spot\/monthly\/klines\/(BTC|ETH)USDT\/1m\//)
    }
    assert.equal(+((data.to.value/data.base.value-1)*100).toFixed(2),expected[i])
    assert.equal(marketWindow(us,replay.us22,n,anchor+n*60000-1,true).to,undefined)
    assert.equal(marketWindow(us,replay.us22,n,anchor+n*60000,true).to.value,data.to.value)
    assert.equal(marketWindow(us,replay.us22,n,now,false).to,undefined)
  }
})

test('a selloff is a price observation only, with four unobserved intermediate steps',()=>{
  const audit=read()
  assert.deepEqual(audit.cards.map(c=>c.status),['符合','数据不足','数据不足','数据不足','数据不足','符合'])
  assert.match(audit.cards[4].detail,/09:30/)
  assert.equal(audit.control.move.toFixed(2),'-3.83')
  assert.match(audit.cards[5].after,/21,913\.52.*20:34/)
  const reverse=cpiAudit(us,replay.us22,5,now,true)
  assert.equal(reverse.cards[5].status,'背离')
  assert.match(reverse.summary,/背离出现在整体 CPI/)
  assert.equal(verdict(1,0),'待确认')
  assert.equal(verdict(-1,5),'背离')
  assert.equal(verdict(-1,NaN),'数据不足')
})

test('missing archives, wrong clocks, unmatched or unavailable endpoints cannot be scored',()=>{
  for (const damage of [
    m=>{m.archives={}}, m=>{delete m.cases.us22.BTCUSDT[0]},
    m=>{m.cases.us22.BTCUSDT[5][0]='2022-09-13'},m=>{m.cases.us22.iso='2022-09-13'},
    m=>{m.cases.us22.BTCUSDT[5][1]+=1},m=>{m.cases.us22.BTCUSDT[0][0]='2022-09-13T12:30Z'},
  ]) {
    const manifest=structuredClone(evidence)
    damage(manifest)
    assert.equal(read(replay.us22,manifest).cards[5].status,'数据不足')
  }
  const record=structuredClone(replay.us22)
  record.marks[5].to=null
  for (const r of [record,null,{marks:replay.us22.marks},replay.nov26]) {
    assert.equal(read(r).cards[5].status,'数据不足')
  }
  assert.equal(read(replay.us22,evidence,anchor+299999).cards[5].status,'数据不足')
})

test('the full replay catalog stays blind before reveal, including straddling or unfinished bars',()=>{
  assert.equal(Object.keys(replay).length,8)
  for (const [id,record] of Object.entries(replay)) {
    assert.equal(record.iso,event(id).iso)
    for (const n of Object.keys(windows).map(Number)) {
      const before=chartRows(event(id),record,n,now,false)
      const step=before[1][0]-before[0][0]
      assert.equal(before.length,20)
      assert(chartRows(event(id),record,n,now,true).every(([offset])=>offset+step<=n))
      assert(before.every(([offset])=>offset+step<=0))
      assert.equal(before.at(-1)[2],record.marks[n].base)
      assert.equal(chartRows(event(id),record,n,Date.parse(record.iso),true).length,20)
    }
  }
  const record=structuredClone(replay.us22)
  record.marks[60].candles[19][0]=-1
  assert.equal(chartRows(us,record,60,now,false).length,19)
})

test('monthly releases retain their distinct basis and the unavailable seven-day endpoint',()=>{
  for (const id of ['cpi26','nov26']) {
    const e=event(id)
    assert.match(priorFacts(e).profile.measure,/环比/)
    assert.match(bj(e.iso),/21:30$/)
    for (const n of Object.keys(windows).map(Number)) {
      const {cards}=cpiAudit(e,replay[id],n,now)
      assert.equal(cards[0].status,id==='nov26'?'待确认':'符合')
      assert.equal(cards[5].status,id==='nov26' && n===10080?'数据不足':'符合')
    }
  }
  assert.equal(cpiAudit(event('xm'),replay.us22,5,now),null)
})

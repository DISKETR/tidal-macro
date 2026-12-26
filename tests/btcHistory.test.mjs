import test from 'node:test'
import assert from 'node:assert/strict'
import snapshot from '../public/store/market.json' with {type:'json'}
import {readMarketSeries} from '../ui/market.js'
import {btcHistory} from '../ui/btcHistory.js'

const batch='2026-12-26T12:16:08Z', now=Date.parse(batch)
const d1='2026-12-22',d2='2026-12-23',d3='2026-12-24',d4='2026-12-25',d5='2026-12-26'
const dates=[d1,d2,d3,d4,d5]
const tftc={
  name:'美国现货 BTC ETF 净流量（TFTC 对照）',frequency:'美股交易日',unit:'百万美元',
  source:'The Commoner Bitcoin ETF Tracker by TFTC · Data provided by SoSoValue',
  url:'https://www.tftc.io/bitcoin-etf-flows',
  delay:'TFTC 合计 · CC BY 4.0 · 截取近期交易日，美元换算为百万美元并四舍五入，可能修订，不计入归因'
}

function fixture(errors={}) {
  const series={}
  function put(key,values,time='') {
    const {name,unit,url,source,frequency,delay}=key==='etfTftc'?tftc:snapshot.series[key]
    const points=values.map((v,i)=>[dates[i],v])
    series[key]={name,unit,url,source,frequency,delay,points,asOf:points.at(-1)[0]+time,retrievedAt:batch}
  }
  put('btc',[80,100,105,84,999],'T12:10:00Z')
  put('real',[-.25,0,.25])
  put('usd',[100,99,100],'T23:04:34Z')
  put('nasdaq',[150,200,220],'T18:00:00Z')
  put('etf',[2,0,-25])
  put('etfTftc',[-1,27,0])
  put('stable',[90,100,105,126,170])
  put('fear',[11,12,0,26,20])
  put('oi',[18,20,19,33],'T16:00:00Z')
  put('netflow',[4,0,-3,6])
  put('inflow',[10,8,7,11])
  put('outflow',[6,8,10,5])
  series.netflow.derived=true
  return readMarketSeries({series,errors,asOf:batch})
}
const cells=m=>btcHistory(m,now).rows
const good=(point,value)=>assert.deepEqual(point,{value,issue:''})
function gap(point,reason) {
  assert.equal(point.value,null)
  assert.ok(point.issue)
  if (reason) assert.match(point.issue,reason)
}

test('calendar windows exclude the BTC tail and retain unrounded directional measurements',()=>{
  const m=fixture(),prior=structuredClone(m)
  const {rows,end,issue}=btcHistory(m,now)
  assert.equal(end,d4)
  assert.equal(issue,'')
  assert.deepEqual(rows.map(r=>r.date),[d4,d3,d2,d1,'2026-12-21','2026-12-20','2026-12-19'])
  assert.deepEqual(Object.keys(rows[0]),'date btc real usd nasdaq etf etfTftc stable netflow oi fear'.split(' '))
  const [fri,thu,wed]=rows
  good(fri.btc,-20)
  good(thu.btc,5)
  good(thu.real,25)
  good(wed.real,25)
  good(wed.usd,-1)
  good(thu.nasdaq,10)
  good(thu.etf,-25)
  good(wed.etf,0)
  good(thu.etfTftc,0)
  good(fri.stable,20)
  good(thu.netflow,-3)
  good(thu.oi,-5)
  good(fri.fear,26)
  good(thu.fear,-12)
  gap(thu.usd,/末点/)
  gap(fri.oi,/末点/)
  gap(fri.nasdaq,/交易日/)
  const month=btcHistory(m,now,30)
  assert.equal(month.rows.length,30)
  assert.equal(month.rows.at(-1).date,'2026-11-26')
  assert.deepEqual(month.rows.slice(0,7),rows)
  assert.deepEqual(m,prior)
  m.btc.points[2][1]=100.00000001
  assert.ok(cells(m)[1].btc.value>0)
})

test('invalid anchor, future batch, partial clocks and spoofed observations cannot set the window',()=>{
  const m=fixture()
  for (const bad of [null,undefined,Infinity,NaN,now-1,String(now),1e16]) assert.equal(btcHistory(m,bad).rows.length,0)
  for (const days of [0,8,31,'7',null]) assert.equal(btcHistory(m,now,days).rows.length,0)
  for (const patch of [{points:null},{points:[[d5,0]]},{points:[[d5,1,1]]},{points:[[d5,NaN]]},
    {points:[[d5,2],[d5,3]]},{points:[[d4,1],[d3,2],[d5,1]]},{asOf:d5},
    {asOf:'2026-02-29T00:00:00Z'},{asOf:d4+'T20:00:00Z'},{asOf:'2026-12-26T12:16:08.000001Z'},
    {source:'Unknown'},{name:'ETH'},{url:m.usd.url},{unit:'BTC'},{frequency:'分钟'},{derived:true},
    {cached:true},{cached:'false'},{failedYears:['2026']},{failedYears:42},{snapshotAt:undefined},
    {snapshotAt:'2026-12-26T12:16:08.000001Z'},{retrievedAt:d4+'T23:00:00Z'}]) {
    const h=btcHistory({...m,btc:{...m.btc,...patch}},now)
    assert.deepEqual(h.rows,[],JSON.stringify(patch))
    assert.equal(h.end,null)
    assert.ok(h.issue)
  }
  const old=btcHistory(m,now+10*86400000)
  assert.match(old.issue,/2026-12-25/)
  assert.deepEqual(old.rows,cells(m))
})

test('unavailable BTC pairs keep dates and independently valid factor readings',()=>{
  for (const change of [
    p=>p.splice(2,1),p=>p.splice(2,0,[d3,100]),p=>p[2]=[d3,null],p=>p[2]=[d3,0],
    p=>p[2]=[d3,'105'],p=>p[2]=[d3,105,9],p=>p[2]=['2026-02-31',105],
  ]) {
    const m=fixture()
    change(m.btc.points)
    const [fri,thu,wed]=cells(m)
    gap(fri.btc,/前日/)
    gap(thu.btc)
    good(wed.btc,25)
    good(fri.netflow,6)
    good(thu.stable,5)
  }
})

test('no bridging weekends or gaps, no waiting for unreconciled endpoints to mature',()=>{
  const m=fixture()
  m.usd.points=[['2026-12-18',98],['2026-12-20',99],['2026-12-21',100],[d3,101]]
  m.nasdaq.points=[['2026-12-18',98],['2026-12-21',99],[d2,100],[d3,110]]
  m.nasdaq.asOf=d3+'T17:59:59Z'
  const rows=btcHistory(m,now+5*86400000).rows
  gap(rows[1].nasdaq,/末点/)
  gap(rows[2].nasdaq,/前日/)
  gap(rows[4].nasdaq,/前日/)
  gap(rows[4].usd,/周末/)
  gap(rows[5].usd,/周末/)
  gap(rows[1].usd,/末点/)
  gap(rows[0].oi,/末点/)
  m.real.retrievedAt=d3+'T21:59:59Z'
  gap(cells(m)[1].real,/时点/)
  good(cells(m)[2].real,25)
  m.real.retrievedAt=d3+'T22:00:00Z'
  good(cells(m)[1].real,25)
})

test('ETF receipts remain independent and only complete, noncached days are eligible',()=>{
  const m=fixture()
  m.etf.points.pop()
  m.etf.asOf=d2
  gap(cells(m)[1].etf,/仅至/)
  good(cells(m)[1].etfTftc,0)
  m.etfTftc.retrievedAt=d3+'T21:59:59Z'
  gap(cells(m)[1].etfTftc)
  good(cells(m)[2].etf,0)
  for (const patch of [{source:m.etf.source},{points:[[d3,.01]]},{raw:1},{cached:true},
    {points:[[d2,2],[d2,3],[d3,4]]},{points:[[d3,2],[d4,1]],asOf:d4}]) {
    const x=fixture()
    Object.assign(x.etfTftc,patch)
    gap(cells(x)[1].etfTftc)
    good(cells(x)[1].etf,-25)
  }
  good(cells(fixture({etfnew:'failed'}))[1].etfTftc,0)
  good(cells(fixture({etfTftc:'failed'}))[1].etf,-25)
})

test('all factors bind identity and batch and reject failed feeds independently',()=>{
  for (const key of Object.keys(fixture()).filter(k=>k!=='btc')) {
    const id=['inflow','outflow'].includes(key)?'netflow':key
    for (const patch of [{unit:'wrong'},{source:'wrong'},{frequency:'wrong'},{url:'wrong'},{name:'wrong'},
      {retrievedAt:'2026-12-26T12:16:08.000001Z'},{snapshotAt:'2026-12-26T12:16:07Z'},
      {cached:true},{failedYears:42},{points:[]},{derived:id!=='netflow'||key!=='netflow'}]) {
      const m=fixture()
      Object.assign(m[key],patch)
      const result=cells(m)[2]
      gap(result[id])
      good(result.btc,25)
    }
  }
  for (const [feed,key] of [['us','usd'],['okxoi','oi'],['ddpcm2','netflow'],['real2026','real'],
    ['etfnew','etf'],['etfTftc','etfTftc'],['stable','stable'],['fear','fear']])
    gap(cells(fixture({[feed]:'failed'}))[2][key],/缓存/)
  good(cells(fixture({real2025:'failed'}))[2].real,25)
})

test('flow requires same-day legs, original clocks and exact three-satoshi tolerance',()=>{
  for (const alter of [m=>delete m.inflow,m=>m.outflow.points.splice(2,1),
    m=>m.inflow.points.splice(2,0,[d3,7]),m=>m.inflow.points[2][1]=-1,
    m=>m.netflow.points[2][1]=-3.00000004,m=>m.netflow.retrievedAt=d4+'T23:00:00Z',
    m=>m.netflow.derived=false]) {
    const m=fixture()
    alter(m)
    gap(cells(m)[1].netflow)
  }
  const m=fixture()
  m.outflow.retrievedAt=d4+'T23:59:59Z'
  gap(cells(m)[0].netflow,/未结束/)
  m.netflow.points[2][1]=-3.00000003
  good(cells(m)[1].netflow,-3.00000003)
  good(cells(m)[2].netflow,0)
})

test('zero, invalid levels and pre-midnight samples have distinct outcomes',()=>{
  const m=fixture()
  m.stable.retrievedAt=d4+'T23:59:59Z'
  m.stable.asOf=d4
  m.stable.points.pop()
  gap(cells(m)[0].stable,/未结束/)
  good(cells(m)[1].stable,5)
  m.stable.retrievedAt=d5+'T00:00:00Z'
  good(cells(m)[0].stable,20)
  for (const [key,value] of [['fear',101],['fear',-1],['fear',1.5],['oi',0],['stable',-1],['usd',0],
    ['real',NaN],['nasdaq',Infinity],['netflow','0']]) {
    const copy=fixture()
    copy[key].points[1][1]=value
    gap(cells(copy)[2][key])
  }
  m.fear.points[3][1]=0
  good(cells(m)[0].fear,0)
  m.netflow.points[1][1]=1
  gap(cells(m)[2].netflow,/未对平/)
})

test('original BTC and factor cutoffs are independent of when a reader opens the page',()=>{
  const m=fixture()
  m.btc.points.pop()
  m.btc.asOf=d4+'T12:00:00Z'
  const h=btcHistory(m,now)
  assert.equal(h.end,d3)
  assert.match(h.issue,/2026-12-24/)
  good(h.rows[0].btc,5)
  const delayed=btcHistory(m,now+86400000)
  assert.deepEqual(delayed.rows,h.rows)
  assert.equal(delayed.end,d3)
  gap(delayed.rows[0].usd,/末点/)
})

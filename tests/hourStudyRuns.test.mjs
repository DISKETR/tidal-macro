import test from 'node:test'
import assert from 'node:assert/strict'
import {hourStudyRuns} from '../ui/stockResearch/hourStudyRuns.js'
import {readLongHistory,longSeries,longMeans} from '../ui/stockResearch/longPeriods.js'
import {acceptHistory} from '../ui/stockResearch/historyFeed.js'
import {pageSeries,readEarlierWeek} from '../ui/stockResearch/historyPages.js'
import {chartIndicators,hourlyStudies} from '../ui/stockResearch/chartIndicators.js'

const minute=60000,day=1440*minute
const iso=n=>new Date(n).toISOString()
const december=['12-14','12-15','12-16','12-17','12-18']
const hours=['1Hour','4Hour']
// Independent 2026 exchange fixtures. The two clock changes occur on
// March 8 and November 1, after midnight and before Monday's opening.
const summer=date=>date>'2026-03-08'&&date<='2026-11-01'
function history(dates,omit=[]){
  const sessions=dates.map(md=>{
    const tradingDate='2026-'+md
    const opensAt=tradingDate+(summer(tradingDate)?'T13:30:00Z':'T14:30:00Z')
    const closesAt=iso(Date.parse(opensAt)+(md==='11-27'?210:390)*minute)
    return {tradingDate,opensAt,closesAt}
  })
  const {tradingDate,closesAt}=sessions.at(-1)
  const first=iso(Date.parse(tradingDate)-6*day).slice(0,10)
  const bars=sessions.flatMap(({opensAt,closesAt},d)=>{
    const open=Date.parse(opensAt),count=(Date.parse(closesAt)-open)/(5*minute)
    return Array.from({length:count},(_,i)=>{
      const price=100+d*100+i
      return {time:iso(open+i*5*minute),open:price,high:price+2,low:price-1,close:price+1,volume:i+1}
    })
  }).filter((_,i)=>!omit.includes(i))
  const asOf='2026-12-19T12:00:00Z'
  const h={symbol:'TSLA',range:'1W',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'5Min',
    sessionFilter:'regular',requestedStart:first+(summer(first)?'T04:00:00Z':'T05:00:00Z'),
    requestedEnd:closesAt,fetchedThrough:closesAt,tradingDate,asOf,bars,coverageStatus:'provider',
    refreshError:null,isCached:false,isPartial:false,sparse:omit.length>0,postCloseReconciled:false,
    historyIntegrityPending:false,historyIntegrityAt:null,historyAffectedTradingDates:[],historyPendingTradingDates:[],
    regularCalendar:{timeZone:'America/New_York',sessions},
    regularBarEvidence:{asOf,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}}
  return readLongHistory(h.symbol,{version:1,symbol:h.symbol,generatedAt:asOf,
    windows:{'1W':h,'1Y':null,'5Y':null,ALL:null}})
}
const week=history(december)
const rows=(frame,data=week)=>longSeries(data,frame,'1W').rows
test('disabling price studies preserves volume and switching presets keeps the same verified bars',()=>{
  for(const frame of hours){
    const series=rows(frame)
    const {price,volume}=hourlyStudies(series,{kind:null})
    assert.deepEqual(price,[])
    for(const line of volume){
      assert.deepEqual(line.segments.flat(),series.slice(line.n-1).map((b,i)=>({
        time:Date.parse(b.time),value:series.slice(i,i+line.n).reduce((s,r)=>s+r.volume,0)/line.n
      })))
    }
    const sma=hourlyStudies(series,{kind:'SMA',5:true,10:false,20:false})
    assert.deepEqual(sma.volume,volume)
    assert.deepEqual(sma.price.map(x=>x.n),[5])
    assert.deepEqual(sma.price[0].segments,hourlyStudies(series,{kind:'MA',MA:[5]}).price[0].segments)
    for(const kind of ['EMA','BOLL','VWAP']){
      const lines=hourlyStudies(series,{kind,[kind]:[7]}).price
      assert.equal(lines.length,kind==='BOLL'?3:1)
      for(const line of lines)assert.deepEqual(line.segments.flat().map(p=>p.time),series.slice(6).map(r=>Date.parse(r.time)))
    }
  }
})
function verify(input,groups,message){
  const runs=hourStudyRuns(input)
  assert.deepEqual(runs.map(run=>run.length),groups.map(g=>g.length),message)
  for(const [i,group] of groups.entries()){
    for(const [j,row] of group.entries()){
      const sample=runs[i][j]
      assert.equal(sample.row,row,message)
      assert.equal(sample.time,Date.parse(row.time),message)
    }
  }
}

test('regular hourly studies count the closing stub exactly once without merging overnight',()=>{
  for(const mode of hours){
    const series=rows(mode),count=mode==='1Hour'?7:2
    assert.equal(series.length,5*count)
    verify(series,[series])
    for(let i=0;i<5;i++){
      const session=series.slice(i*count,(i+1)*count)
      const last=session.at(-1)
      assert.equal(last.shortSessionTail,true)
      assert.equal(last.baseSlotsObserved,count===7?6:30)
      assert.equal(Date.parse(last.endTime),Date.parse('2026-'+december[i]+'T21:00Z'))
      assert.equal(session[0].open,100+i*100)
      assert.equal(last.close,178+i*100)
      assert.equal(session.reduce((sum,r)=>sum+r.volume,0),78*79/2)
    }
    // No implicit opt-in for existing single-day calculations.
    assert.deepEqual(chartIndicators(series,'MA',{periods:[7]})[0].segments,[])
    assert.equal(longMeans(series,5).segments.flat().length,count===7?10:0)
  }
})

test('Thanksgiving, the Friday 13:00 close and the following weekend are continuous across pages',()=>{
  const root=acceptHistory('TSLA',history(['11-30','12-01','12-02','12-03','12-04']))
  const page=readEarlierWeek(root,[],{version:1,symbol:root.symbol,generatedAt:root.generatedAt,
    page:1,baseDate:root.windows['1W'].tradingDate,window:history(['11-23','11-24','11-25','11-27']).windows['1W']})
  for(const mode of hours){
    const {rows:series}=pageSeries(root,[page],mode)
    const early=series.filter(b=>b.tradingDate==='2026-11-27')
    assert.equal(early.length,mode==='1Hour'?4:1)
    assert.equal(early.at(-1).shortSessionTail,true)
    assert.equal(early.at(-1).baseSlotsObserved,mode==='1Hour'?6:42)
    assert.equal(Date.parse(early.at(-1).endTime),Date.parse('2026-11-27T18:00Z'))
    assert.equal(early.reduce((sum,r)=>sum+r.volume,0),42*43/2)
    assert.equal(series.length,mode==='1Hour'?60:17)
    verify(series,[series])
    const before=series.filter(b=>b.tradingDate<'2026-11-27')
    const after=series.filter(b=>b.tradingDate>'2026-11-27')
    verify(before.concat(after),[before,after],'missing early close is a real gap')
  }
})

test('both US clock changes keep verified Friday tails and Monday openings consecutive',()=>{
  for(const dates of [['03-06','03-09'],['10-30','11-02']]){
    const data=history(dates)
    for(const mode of hours){
      const series=rows(mode,data),monday=series[series.length/2]
      assert.equal(Date.parse(monday.time)-Date.parse(series[0].time),
        (dates[0]==='03-06'?71:73)*60*minute)
      verify(series,[series])
    }
  }
})

test('a missing five-minute trade slot breaks the study even inside a closing stub',()=>{
  for(const index of [4,77]){
    const sparse=history(december.slice(0,3),[78+index])
    for(const mode of hours){
      const series=rows(mode,sparse),gap=series.findIndex(b=>b.slotsMissing)
      assert(gap>0)
      assert.equal(series[gap].shortSessionTail,index===77)
      verify(series,[series.slice(0,gap),series.slice(gap+1)])
    }
  }
})

test('unobserved hours, absent tails, late openings and skipped trading dates split runs',()=>{
  for(const mode of hours){
    const series=rows(mode),n=series.length/5
    for(const [from,to] of [[1,2],[n-1,n],[n,n+1],[n,2*n]]){
      const left=series.slice(0,from),right=series.slice(to)
      verify(left.concat(right),[left,right])
    }
  }
})

test('unverified, incomplete, non-IEX and malformed samples are excluded and interrupt the run',()=>{
  const [a,b,c]=rows('1Hour')
  const mutations=[{origin:'provider_bar'},{feed:'sip'},{session:'pre'},{timeframe:'15Min'},
    {source:'unknown'},{symbol:'000660.KS'},{adjustment:'split'},{range:'1D'},{baseTimeframe:'1Min'},
    {isMock:true},{historyIntegrityPending:true},{withdrawn:true},{invalidateQuote:true},{tradeUpdate:true},
    {intervalEnded:false},{inProgress:true},{provisional:true},{formingTrade:true},{coverageLag:true},
    {slotsMissing:true},{unusableCloseFraction:true},{shortSessionTail:true},
    {volume:-1},{volume:1.5},{volume:2**53},{open:0},{high:1},{low:Infinity},{close:NaN},
    {baseSlotsExpected:11},{baseSlotsObserved:11},{baseSlotsElapsed:11},
    {baseSlotsExpected:60,baseSlotsElapsed:60,baseSlotsObserved:60},
    {firstSourceTime:iso(Date.parse(b.time)+5*minute)},{lastSourceTime:b.endTime},
    {tradingDate:'2026-12-15'},{time:'invalid'},{endTime:b.time},{nominalEndTime:b.time}]
  for(const fields of mutations)verify([a,{...b,...fields},c],[[a],[c]],Object.keys(fields).join(','))
  const zero={...b,volume:0}
  verify([a,zero,c],[[a,zero,c]])
  verify([],[])
  for(const mode of ['5Min','15Min'])verify(rows(mode),[])
})

test('provider and period boundaries never join samples, even if the timestamps meet',()=>{
  const [a,b,c,d]=rows('1Hour'),next=rows('4Hour')[1]
  const tsla={...a,symbol:'TSLA'},other={...b,symbol:'NVDA'}
  verify([tsla,other],[[tsla],[other]])
  verify([a,b,c,d,next],[[a,b,c,d],[next]])
  const split={...b,gapBefore:true}
  verify([a,split,c],[[a],[split,c]])
})

test('complete-looking counts cannot turn a partial close or a non-trading date into a verified candle',()=>{
  const [first,tail]=rows('4Hour')
  for(const key of ['nominalEndTime','firstSourceTime','lastSourceTime','shortSessionTail',
    'baseSlotsExpected','baseSlotsElapsed','baseSlotsObserved']){
    const missing={...tail}
    delete missing[key]
    verify([first,missing],[[first]],key)
  }
  verify([first,{...tail,nominalEndTime:tail.endTime}],[[first]],'the nominal 4h end is later than 16:00')
  const cut={...tail,endTime:iso(Date.parse(tail.endTime)-5*minute),
    lastSourceTime:iso(Date.parse(tail.lastSourceTime)-5*minute),
    baseSlotsExpected:29,baseSlotsElapsed:29,baseSlotsObserved:29}
  verify([first,cut],[[first]])
  function move(row,ms){
    const changed={...row}
    for(const field of ['time','endTime','nominalEndTime','firstSourceTime','lastSourceTime'])
      changed[field]=iso(Date.parse(row[field])+ms)
    changed.tradingDate=changed.time.slice(0,10)
    return changed
  }
  verify([move(first,-day)],[],'Sunday')
  verify([move(first,-18*day)],[],'Thanksgiving')
  verify([move(first,-17*day)],[],'full four-hour bar exceeds the early close')
  verify([move(first,60*minute)],[],'misaligned first bucket')
})

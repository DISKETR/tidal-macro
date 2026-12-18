import assert from 'node:assert/strict'
import {test} from 'node:test'
import {chartWindowSlots} from '../ui/watchChartWindow.js'
import {defaults,findPeriod,periodChange,suggestedWindow,periodPresentation,regularBreaks,nativeLegacyPoints} from '../ui/watchPeriodPresentation.js'
const window=defaults, opt=findPeriod('intraday')
test('default 1m never relabels raw 5m or an unproven interval; a proved same range is reused',()=>{
  assert.deepEqual(opt.windows.map(x=>x.id),['1D'])
  assert.equal(periodChange('intraday','1W',window,{}),null)
  assert.equal(periodChange('15Min','1D',window,{}),null)
  const scope={periodId:'5Min',windowId:'1W'}
  assert.equal(suggestedWindow(findPeriod('15Min'),scope),'1W')
  assert.deepEqual(periodChange('15Min','1W',scope,{'15Min':{status:'available'}}),
    {periodId:'15Min',windowId:'1W',backendRange:'1W'})
  assert.deepEqual(periodChange('15Min','1D',{periodId:'15Min',windowId:'1W'},{}),
    {periodId:'15Min',windowId:'1D',backendRange:'1D'})
  assert.equal(periodChange('15Min','1Y',{periodId:'15Min',windowId:'1D'},{}),null)
})
test('data shape is fenced and old native compatibility does not mint wider history',()=>{
  const symbol='NVDA', history={symbol,range:'1D',timeframe:'1Min',source:'alpaca',feed:'iex',adjustment:'raw',
    sessionFilter:'regular',requestedStart:'2026-11-27T14:30:00Z',requestedEnd:'2026-11-27T18:00:00Z',fetchedThrough:'2026-11-27T17:00:00Z',asOf:'2026-11-27T17:00:00Z',tradingDate:'2026-11-27',bars:[{time:'2026-11-27T14:30:00Z',close:100}]}
  const box={symbol,selection:window,history,result:{reason:'regular_calendar_unverified',status:'unavailable'}}
  const older=periodPresentation(box)
  assert.equal(older.mode,'partial')
  assert.equal(periodPresentation({...box,history:{...history,bars:[{time:'2026-11-27T17:01:00Z',close:100}]}}).shown,false)
  assert.equal(periodPresentation({...box,history:{...history,asOf:'2026-11-27T14:29:59Z'}}).shown,false)
  assert.equal(periodPresentation({...box,history:{...history,bars:[history.bars[0],history.bars[0]]}}).shown,false)
  const bar={symbol,source:'alpaca',feed:'iex',session:'regular',tradingDate:'2026-11-27',bar:{time:'2026-11-27T14:31:00Z',close:102}}
  const ghost={...bar,tradingDate:'2026-11-28',bar:{time:'2026-11-28T14:31:00Z',close:2000}}
  assert.deepEqual(nativeLegacyPoints({history,domain:older.domain,live:[bar,ghost]}).map(r=>r.close),[100,102])
  assert.equal(periodPresentation({...box,history:{...history,regularCalendar:{}}}).shown,false)
  assert.equal(periodPresentation({...box,history:{...history,timeframe:'5Min'}}).shown,false)
  assert.equal(periodPresentation({...box,symbol:'TSLA',history}).shown,false)
  assert.equal(periodPresentation({...box,selection:{periodId:'15Min',windowId:'1D'}}).shown,false)
  assert.equal(periodPresentation({...box,history:{...history,displayUnverifiedCalendarWindow:true}}).shown,false)
})
test('exact chart seam uses actual endDate and withdrawn buckets, not request-range minutes',()=>{
  const stamp=t=>new Date(t).toISOString(), op=Date.parse('2026-11-27T14:30:00Z')
  const rows=[0,60,120,180].map((m,i)=>({time:stamp(op+m*60000),
    endTime:stamp(op+(i===3?210:m+60)*60000),tradingDate:'2026-11-27'}))
  const ts=rows.map(r=>Date.parse(r.time))
  assert.equal(chartWindowSlots(ts,'1D',false,[]).discontinuity.size,3)
  const exact=regularBreaks(rows)
  assert.equal(chartWindowSlots(ts,'1D',false,[],exact).discontinuity.size,0)
  const withheld=regularBreaks(rows.slice(0,1).concat(rows.slice(2)),[rows[1].time])
  assert.deepEqual([...withheld],[ts[2]])
  assert.deepEqual([...regularBreaks(rows.map((x,i)=>i===1?{...x,inProgress:true}:x))],[ts[2]])
  assert.equal(regularBreaks([...rows,{time:stamp(op+210*60000),tradingDate:'2026-11-30'}]).size,1)
})

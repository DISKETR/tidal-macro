import test from 'node:test'
import assert from 'node:assert/strict'
import samples from './headlines.json' with {type:'json'}
import {site, now, stories} from './site.mjs'
import {reviewStory, reviewArchive} from '../lib/news.js'
import {common, association} from '../lib/research.ts'
import {comparisonState, readRoute, routeHash, calendarValues, dailyQuote, replayAxis, paired, rangeSuggestion} from '../ui/state.js'
import {riskContext, observations, cpiSteps} from '../ui/insights.js'

test('cached topics are hints only, regardless of the old score',()=>{
  for (const [raw,topic,score] of samples) {
    const story=reviewStory({topic:'oi', score:4, raw, title:raw})
    assert.deepEqual([story.topic,story.score],[topic,score],raw)
    assert.equal(!!story.check,['liquidations','oi','funding','etf','regulation'].includes(topic))
    assert.deepEqual(reviewStory(story),story)
  }
  assert.equal(reviewStory({topic:'btc',title:'A new bitcoin product'}).check,'')
  assert.equal(reviewStory({topic:'oi',title:'A company leverages new technology'}).check,'')
  assert.equal(reviewStory({topic:'cpi',source:'CoinDesk',title:'CPI opinion'}).check,'')
  assert.match(reviewStory({topic:'cpi',source:'BLS',title:'Consumer price index'}).check,/环比/)
})

test('report generation and archived entries use the same checks without changing historical files',()=>{
  const {read,cleanup}=site()
  try {
    const report=read('report').reports[0]
    assert.equal(report.sections.length,7)
    const rows=report.sections[1].rows
    assert.equal(rows.length,5)
    for (const item of stories) {
      const story=reviewStory(item)
      const row=rows.find(entry=>entry.links[0].url===item.url)
      assert.equal(row.title,story.title)
      assert(row.body.includes(story.label))
      assert(row.body.includes(story.score+'/5'))
      assert.equal(row.check,story.check ? '核验要点 · '+story.check : '')
    }
    const old={title:stories[0].raw,body:'北京时间 · CoinDesk · 4/5 重要度。依据标题，未核验全文。',
      check:'推演 · 未平仓合约 OI',links:[{url:stories[0].url}]}
    const archived={sections:[{title:'重点消息',rows:[old]}]}
    const corrected=reviewArchive(archived,stories).sections[0].rows[0]
    assert.match(corrected.body,/公司清盘/)
    assert.doesNotMatch(corrected.body,/4\/5/)
    assert.equal(corrected.check,'')
    assert.match(old.check,/OI/)
    assert.deepEqual(reviewArchive(report,stories),report)
  } finally { cleanup() }
})

test('quote time is source time, not retrieval time, and cached prices never imply a close',()=>{
  const input={points:[['2026-12-13',1],['2026-12-15',2]],asOf:'2026-12-15T03:01:02Z',retrievedAt:'2026-12-15T04:30:00Z',cached:true}
  assert.deepEqual(dailyQuote(input),{day:'2026-12-15',prior:'2026-12-13',time:'2026-12-15 11:01:02 北京时间',status:'采集时未收盘'})
  const unknown=dailyQuote({...input,asOf:'2026-12-15',retrievedAt:undefined})
  assert.equal(unknown.time,'报价时刻未收录')
  assert.equal(unknown.status,'收盘状态未确认')
})

test('adjacent axis labels survive tight and broad price ranges',()=>{
  for (const step of [300,10,.25,.001,.000005]) {
    const values=[0,1,2,3,4].map(i=>74000+i*step)
    const axis=replayAxis({splitNumber:4},[[0,...values]])
    assert.equal(new Set(values.map(axis.axisLabel.formatter)).size,values.length)
  }
})

const points=(days,price)=>Array.from({length:days},(_,i)=>[new Date(Date.UTC(2026,11,14-days+1+i)).toISOString().slice(0,10),price(i)])
const trading=([date])=>![0,6].includes(new Date(date).getUTCDay())
const market={
  btc:{points:points(90,i=>100+i*i)},
  nasdaq:{asOf:'2026-12-14T21:30:00Z',points:points(90,i=>200-i).filter(trading)},
  us10y:{unit:'%',points:points(90,i=>5-i*.01).filter(trading)},
  vix:{asOf:'2026-12-14T21:20:00Z',points:points(90,i=>10+i).filter(trading)},
  m2:{points:[['2026-11-01',3]]}
}
test('range, hidden series, order, window and lag round-trip safely with encoded story URLs',()=>{
  const state={assets:['btc','nasdaq','m2'],hidden:['m2'],days:30,window:10,lag:-3}
  for(const [page,id] of [['home',''],['cross','nasdaq'],['story',stories[0].url]]) {
    const route=readRoute(routeHash(page,id,state))
    assert.deepEqual(route.slice(0,2),[page,id])
    assert.deepEqual(comparisonState(...route,market),state)
  }
  assert.deepEqual(readRoute('#story/%ZZ'),['home','',''])
  assert.deepEqual(comparisonState('cross','__proto__','days=-1&assets=btc,btc,constructor,nasdaq&hidden=btc,nasdaq&lag=55',market),
    {assets:['btc','nasdaq'],hidden:[],days:365,window:20,lag:0})
})
test('small samples, unavailable and usable rolling ranges, constant values and lags',()=>{
  const state=comparisonState('cross','nasdaq','days=7',market)
  const result=paired(market,state.assets,state)
  assert.equal(result.count,5)
  assert(Number.isFinite(result.value))
  assert(!result.rolling.some(Number.isFinite))
  assert.equal(paired(market,state.assets,{...state,lag:-2}).count,3)
  assert.equal(paired(market,state.assets,{...state,lag:2}).count,3)
  assert.equal(paired(market,state.assets,{...state,window:5}).rolling.filter(Number.isFinite).length,1)
  assert(rangeSuggestion(market,state.assets,state).count>=20)
  assert.equal(rangeSuggestion(market,['btc','m2'],state),undefined)
  assert.equal(association([1,2,0,3,4],[1,2,3,4,5],5,0).count,3)
  assert(Number.isNaN(association([1,1,1,1],[1,2,3,4],3,0).value))
  assert.equal(common([{points:[['2026-12-14',null]]}],7).dates.length,0)
})
test('calendar distinguishes missing data, pending results, non-comparable events and zero',()=>{
  const future={iso:'2026-12-16T00:00Z'}
  const past={iso:'2026-12-14T00:00Z'}
  assert.deepEqual(calendarValues(future,now),{forecast:'未收录',result:'未公布',delta:'不适用'})
  assert.equal(calendarValues({...future,forecast:'2%'},now).delta,'未公布')
  assert.equal(calendarValues(past,now).result,'未收录')
  assert.equal(calendarValues({...past,id:'etp24'},now).forecast,'不适用')
  assert.deepEqual(calendarValues({...past,forecast:0,result:0,delta:0},now),{forecast:0,result:0,delta:0})
})

test('only compare aligned, uncached, recent market intervals',()=>{
  assert.match(riskContext(market,now).summary,/股指回落/)
  const signal=observations(market,now)[0]
  assert(signal.matches>0 && signal.valid===signal.streak && signal.matches===signal.valid)
  for(const other of [{...market.us10y,cached:true},{points:market.us10y.points.slice(0,-1)}]){
    assert(!observations({...market,us10y:other},now)[0].hit)
  }
  assert(!observations(market,now+86400000*6)[0].hit)
})
test('CPI audit requires comparable surprise data and refuses to substitute daily closes',()=>{
  const event={topic:'cpi',forecast:'8.1%',result:'8.3%'}
  assert.deepEqual(cpiSteps({...event,forecast:undefined},{}),[])
  assert.deepEqual(cpiSteps({...event,result:'8.1%'},{}),[])
  const steps=cpiSteps(event,{base:100,to:101})
  assert.equal(steps.filter(([,status])=>status==='数据不足').length,4)
  assert.equal(steps.at(-1)[1],'背离')
  assert.equal(cpiSteps(event,{base:100,to:null}).at(-1)[1],'数据不足')
})

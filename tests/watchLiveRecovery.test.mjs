import assert from 'node:assert/strict'
import test from 'node:test'
import {hookFixture} from './reactHookFixture.mjs'
import {createHistoryHook} from '../ui/watchHistoryHook.js'
import {mergeLiveQuote} from '../ui/watchLivePeriod.js'

const day='2025-11-25',tomorrow='2025-11-26',id='NVDA'
const at=(n,d=day)=>d+'T14:'+n+':00Z'
const bar=(n,d=day)=>({time:at(n,d),open:100,high:101,low:99,close:100,volume:1})
const msg=(n,d=day)=>({type:'bar',source:'alpaca',feed:'iex',session:'regular',symbol:id,tradingDate:d,bar:bar(n,d)})
const history=(d=day,n=32)=>{
 const bars=Array.from({length:n-30},(_,i)=>bar(30+i,d))
 return {source:'alpaca',feed:'iex',symbol:id,range:'1D',timeframe:'1Min',adjustment:'raw',sessionFilter:'regular',
  historyAffectedTradingDates:[],historyPendingTradingDates:[],historyIntegrityPending:false,coverageStatus:'provider',
  isPartial:false,tradingDate:d,requestedStart:at(30,d),requestedEnd:at(n,d),fetchedThrough:at(n,d),asOf:at(n,d),
  bars,regularCalendar:{timeZone:'America/New_York',sessions:[{tradingDate:d,opensAt:at(30,d),closesAt:d+'T21:00:00Z'}]},
  regularBarEvidence:{asOf:at(n,d),verifiedTimes:bars.map(x=>x.time),conflictingTimes:[]}}
}
const wait=ms=>new Promise(r=>setTimeout(r,ms))
async function mounted(t,h=history(),extra={}){
 const react=hookFixture(),app=react.instance(),useHistory=createHistoryHook(react)
 t.after(()=>app.dispose())
 const requests=[],client={detail:(symbol,kind,range,signal)=>new Promise((resolve,reject)=>requests.push({symbol,range,signal,resolve,reject}))}
 const props={key:id,id,client,range:'1D',recovery:0,...extra}
 const render=(patch={})=>{
  Object.assign(props,patch)
  const out=app.render(()=>useHistory(props))
  app.commit()
  return out
 }
 render();await wait(0)
 requests[0].resolve(h);await wait(0)
 assert.equal(render().data,h)
 return {render,requests}
}

test('stream recovery coalesces bursts, retains the chart and cancels a late reply on navigation',async t=>{
 const {render,requests}=await mounted(t)
 for(const recovery of [1,2,3])assert.equal(render({recovery}).data.bars.length,2)
 await wait(220)
 assert.equal(requests.length,2)
 assert.equal(render().data.bars.length,2)
 requests[1].resolve(history(day,35));await wait(0)
 assert.equal(render().data.bars.length,5)
 render({recovery:4});await wait(220)
 assert.equal(render({key:'TSLA',id:'TSLA'}).data,null)
 assert.equal(requests[2].signal.aborted,true)
 requests[2].resolve(history(day,36));await wait(0)
 assert.equal(render().data,null)
})

test('new regular day asks REST for the next calendar and waits before replacing prior day',async t=>{
 const {render,requests}=await mounted(t)
 const trade={...msg(30,tomorrow),type:'trade',eventTime:at(30,tomorrow),receivedAt:at(30,tomorrow),price:100,currency:'USD',venueCode:'V'}
 const quote=mergeLiveQuote(null,trade)
 assert.equal(render({quote}).data.tradingDate,day)
 await wait(220);assert.equal(requests.length,2)
 requests[1].resolve(history(tomorrow));await wait(0)
 assert.equal(render().data.tradingDate,tomorrow)
})

test('gap waits for out-of-order bars, throttles sparse sessions and stops on forbidden',async t=>{
 const {render,requests}=await mounted(t)
 render({live:[msg(33)]});render({live:[msg(33),msg(32)]});await wait(220)
 assert.equal(requests.length,1)
 render({live:[msg(32),msg(34)]});await wait(220)
 requests[1].resolve(history());await wait(0)
 render({live:[msg(32),msg(34),msg(35)]});await wait(220)
 assert.equal(requests.length,2)
 render({recovery:1});await wait(220)
 requests[2].reject({status:403});await wait(0)
 const out=render();assert.equal(out.data,null);assert.match(out.error,/历史访问权限/)
})

test('old API, conflict and list views do not subscribe to recovery requests',async t=>{
 const bad=history();bad.regularBarEvidence.conflictingTimes.push(bad.bars[0].time)
 await Promise.all([[{...history(),regularCalendar:null},{}],[bad,{}],[history(),{recovery:undefined}]].map(async([h,opts])=>{
  const {render,requests}=await mounted(t,h,opts)
  render({recovery:21,live:[msg(30,tomorrow)]});await wait(220)
  assert.equal(requests.length,1)
 }))
})

test('invalid repairs cannot regress a verified series, while a genuine withdrawal hides it',async t=>{
 const h=history()
 const {render,requests}=await mounted(t,h)
 let recovery=0
 for(const value of [null,history(day,31),{...h,symbol:'TSLA'},{...h,feed:'sip'},
    {...h,regularBarEvidence:null},{...h,historyIntegrityPending:true,historyPendingTradingDates:[day]}]){
  render({recovery:++recovery});await wait(220)
  requests.at(-1).resolve(value);await wait(0)
  const out=render()
  if(value?.historyIntegrityPending){
    assert.deepEqual(out.data.bars,[])
    assert.equal(out.recoveryWarning,null)
  }else{
    assert.equal(out.data,h)
    assert.match(out.recoveryWarning,/补查失败/)
  }
 }
})

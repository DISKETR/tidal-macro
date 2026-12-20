import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {afterHoursQuote} from '../ui/stockResearch/afterHoursQuote.js'
import {sessionSeries} from '../ui/stockResearch/sessionModel.js'

const symbol='SPCX'
const seed=JSON.parse(readFileSync(new URL('../content/stock-iex-start.json',import.meta.url)))[symbol]
const offset=(t,m)=>new Date(Date.parse(t)+m*60000).toISOString()
const bar=(time,price,volume)=>({time,open:price,high:price+1,low:price-1,close:price,volume})
function sample(tradeDate='2026-12-18',previousDate='2026-12-17',early=false,dst=false){
  const at=h=>offset(tradeDate+'T00:00:00Z',(h+(dst?4:5))*60)
  const close=at(early?13:16),end=at(early?17:20)
  const data={version:1,symbol,tradeDate,previousDate,previousClose:100,
    nightStart:at(-4),preStart:at(4),open:at(9.5),close,end,through:end,generatedAt:offset(end,16),
    reference:null,sessions:{overnight:null,pre:[bar(at(9),150,5000)],
      regular:[bar(offset(close,-2),80,1000),bar(offset(close,-1),103,1200)],
      post:[bar(close,105,20),bar(offset(close,8),99,30),bar(offset(end,-10),102,40)]}}
  const q={...seed.quote,tradingDate:tradeDate,baselineDate:previousDate,session:'regular',
    eventTime:offset(close,-1).replace(':00.000Z',':59.999999Z'),receivedAt:close}
  return {symbol,q,data,state:'ready',now:Date.parse(data.generatedAt)}
}

test('the later SIP trade, its price statistics and its close are independent of the IEX chart',()=>{
  const args=sample(),{data}=args
  const answer=afterHoursQuote(args)
  assert.deepEqual(answer.values,{price:102,time:offset(data.end,-10),open:105,
    high:106,low:98,volume:90,change:2,percent:2,baseline:100,baselineDay:data.previousDate})
  const summary=sessionSeries(data,'post','intraday').summary
  assert.deepEqual(answer.values,{...summary,change:2,percent:2,baseline:100,baselineDay:data.previousDate})
  assert.deepEqual(answer.reference,{label:'收盘',source:'SIP',price:103,time:offset(data.close,-1)})
  assert.deepEqual(afterHoursQuote({...args,now:Date.parse('2026-12-20T15:00Z')}),answer)
})

test('a null SIP previous close suppresses the daily move but preserves today’s close',()=>{
  const args=sample()
  args.data.previousClose=null
  const {values,reference}=afterHoursQuote(args)
  assert.equal(values.price,102)
  assert.equal(reference.price,103)
  assert.equal(values.change,null)
  assert.equal(values.percent,null)
  delete args.data.previousClose
  assert.equal(afterHoursQuote(args),null)
})

test('the first completed minute needs the full delay, also on half days and in summer',()=>{
  for(const args of [sample(),sample('2026-11-27','2026-11-25',true),
    sample('2026-07-01','2026-06-30',false,true)]){
    const {data}=args
    data.sessions.post.length=1
    data.through=offset(data.close,1)
    data.generatedAt=offset(data.close,17)
    args.now=Date.parse(data.generatedAt)
    assert.equal(afterHoursQuote(args).values.time,data.close)
    assert.equal(afterHoursQuote({...args,now:args.now-1}),null)
    data.generatedAt=new Date(args.now-1).toISOString()
    assert.equal(afterHoursQuote(args),null)
    data.through=data.close
    assert.equal(afterHoursQuote(args),null)
  }
})

test('only a verified regular IEX event is eligible, including microsecond and phase boundaries',()=>{
  const args=sample(),{q,data}=args
  assert.equal(afterHoursQuote(),null)
  for(const state of [null,'idle','loading','offline','older','initial','synced'])
    assert.equal(afterHoursQuote({...args,state}),null)
  for(const now of [NaN,Infinity,null,'2026-12-21',1e20])
    assert.equal(afterHoursQuote({...args,now}),null)
  for(const override of [{session:'post',eventTime:data.close},{session:'pre',eventTime:data.preStart},
    {eventTime:data.close},{eventTime:data.preStart},{receivedAt:offset(data.generatedAt,1)},
    {receivedAt:data.generatedAt.replace('.000Z','.000001Z')},{symbol:'AAPL'},{feed:'sip'},
    {session:'unknown'},{withdrawn:true},{isStale:true},{isCached:true},{isMock:true},
    {tradeUpdate:'canceled'},{venueCode:'P'},{price:NaN},{quoteIntegrity:'unverified'}])
    assert.equal(afterHoursQuote({...args,q:{...q,...override}}),null,JSON.stringify(override))
  assert.equal(afterHoursQuote({...args,q:null}),null)
})

test('a different session date, symbol, calendar or untrusted response cannot advance the quote',()=>{
  const args=sample(),{data}=args
  for(const invalid of [null,sample('2026-12-17','2026-12-16').data,
    {...data,symbol:'AAPL'},{...data,previousDate:'2026-12-16'},{...data,withdrawn:true},
    {...data,previousClose:0},{...data,generatedAt:'invalid'},{...data,feed:'boats'},
    {...data,through:offset(data.end,1)},{...data,sessions:null}])
    assert.equal(afterHoursQuote({...args,data:invalid}),null)
  assert.equal(afterHoursQuote(sample('2026-12-18','2026-12-17',true)),null)
})

test('both the exact final regular minute and positive-volume post trades must be present',()=>{
  const args=sample(),{data}=args,{post,regular}=data.sessions
  for(const overrides of [{regular:null},{regular:[]},{regular:regular.slice(0,-1)},
    {regular:[{...regular.at(-1),volume:0}]},{post:null},{post:[]},{post:[{...post[0],volume:0}]},
    {post:[{...post[0],volume:0},post[1]]},{post:[post[0],post[0]]},{post:[...post].reverse()},
    {post:[{...post[0],time:data.end}]},{post:[regular.at(-1)]},{post:[{...post[0],close:0}]},
    {post:[{...post[0],withdrawn:true}]},{post:[{...post[0],feed:'iex'}]}]){
    const sessions={...data.sessions,...overrides}
    assert.equal(afterHoursQuote({...args,data:{...data,sessions}}),null,JSON.stringify(overrides))
  }
})

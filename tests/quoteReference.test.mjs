import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {readIex} from '../ui/stockResearch/publicIexModel.js'
import {readSessions,sessionSeries} from '../ui/stockResearch/sessionModel.js'
import {needsPreviousSession,quoteReference as ref} from '../ui/stockResearch/quoteReference.js'

const seed=JSON.parse(readFileSync(new URL('../content/stock-iex-start.json',import.meta.url)))
const symbol='AAPL',session='regular'
const offset=(t,m)=>new Date(Date.parse(t)+m*60000).toISOString()
const bar=(time,close)=>({time,open:close,high:close,low:close,close,volume:100})
const missing=label=>({label,price:null,source:'',time:null})
const expected=(label,source,b)=>({label,source,time:b.time,price:b.close})
function sample(tradeDate='2026-12-18',previousDate='2026-12-17',early=false,dst=false){
  const t=n=>offset(tradeDate+'T00:00:00Z',(n+(dst?4:5))*60)
  const close=t(early?13:16),end=t(early?17:20)
  return readSessions(symbol,{version:1,symbol,tradeDate,previousDate,previousClose:10,
    nightStart:t(-4),preStart:t(4),open:t(9.5),close,end,through:end,generatedAt:offset(end,16),
    reference:{time:t(3.9),bid:90,ask:91},sessions:{
      overnight:[bar(t(3.5),21)],pre:[bar(t(9.25),31)],
      regular:[bar(offset(close,-2),40),bar(offset(close,-1),41)],post:[bar(offset(end,-7),51)]}})
}
function input(data,session,days){
  const {summary}=sessionSeries(data,session,'4Hour')
  return {symbol,session,data,summary,days}
}
const iex={symbol,session,...readIex(symbol,seed.AAPL)}
const qAt=(session,eventTime)=>({...iex.q,session,eventTime,tradingDate:eventTime.slice(0,10)})

test('public IEX close is the reconciled final regular minute, independent of SIP and previous close',()=>{
  for(const code of ['AAPL','MU','INTC']){
    const {q,history}=readIex(code,seed[code])
    const post={...q,session:'post',eventTime:history.regularCalendar.sessions[0].closesAt}
    assert.deepEqual(ref({symbol:code,session,q:post,history,data:sample()}),
      expected('收盘','IEX',history.bars.at(-1)))
  }
})
test('no earlier close or alternate source on missing, masked, partial or unverified IEX history',()=>{
  const h=iex.history,proof=h.regularBarEvidence
  for(const history of [null,{...h,withdrawn:true},{...h,symbol:'MU'},{...h,feed:'sip'},
    {...h,tradingDate:'2026-12-17'},{...h,isPartial:true},{...h,postCloseReconciled:false},
    {...h,historyIntegrityPending:true},{...h,historyAffectedTradingDates:[h.tradingDate]},
    {...h,displayMaskAll:true},{...h,regularBarEvidence:null},{...h,bars:h.bars.slice(0,-1)},
    {...h,regularBarEvidence:{...proof,verifiedTimes:proof.verifiedTimes.slice(0,-1)}},
    {...h,regularBarEvidence:{...proof,conflictingTimes:[h.bars.at(-1).time]}},
    {...h,fetchedThrough:h.bars.at(-1).time},{...h,bars:[{...h.bars.at(-1),close:NaN}]}])
    assert.deepEqual(ref({...iex,history,data:sample()}),missing('收盘'))
})
test('IEX pre and regular trades use their own trade date and require a completed delayed phase',()=>{
  const data=sample(),regular=qAt('regular',data.open),pre=qAt('pre',data.preStart)
  assert.deepEqual(ref({...iex,data,q:regular}),expected('盘前','SIP',data.sessions.pre[0]))
  assert.deepEqual(ref({...iex,data,q:pre}),expected('夜盘','BOATS',data.sessions.overnight[0]))
  for(const [q,label,key,cut] of [[regular,'盘前','pre',data.open],[pre,'夜盘','overnight',data.preStart]]){
    for(const invalid of [null,{...data,symbol:'MU'},{...data,tradeDate:'2026-12-17'},
      {...data,sessions:{...data.sessions,[key]:null}},{...data,through:offset(cut,-1)}])
      assert.deepEqual(ref({...iex,q,data:invalid}),missing(label))
    assert.deepEqual(ref({...iex,q,data:{...data,through:cut}}),ref({...iex,q,data}))
  }
})
test('half day and DST closes use actual calendar boundaries including sub-second ticks',()=>{
  for(const data of [sample('2026-11-27','2026-11-25',true),sample('2026-03-09','2026-03-06',false,true)]){
    const h=iex.history,b=data.sessions.regular.at(-1),asOf=data.end
    const history={...h,tradingDate:data.tradeDate,bars:[b],asOf,
      regularCalendar:{timeZone:'America/New_York',sessions:[{tradingDate:data.tradeDate,opensAt:data.open,closesAt:data.close}]},
      requestedStart:data.open,requestedEnd:data.close,fetchedThrough:data.close,
      regularBarEvidence:{verifiedTimes:[b.time],conflictingTimes:[],asOf}}
    const q=qAt('post',data.close)
    assert.deepEqual(ref({...iex,q,history}),expected('收盘','IEX',b))
    assert.deepEqual(ref(input(data,'post')),expected('收盘','SIP',b))
    const before=offset(data.close,-1).replace(':00.000Z',':59.999999Z')
    for(const eventTime of [before,data.end])assert.equal(ref({...iex,q:{...q,eventTime},history}),null)
  }
})
test('all uses the actual final trade, even in a coarse chart, with no indicative overnight fallback',()=>{
  const data=sample(),s=data.sessions
  assert.deepEqual(ref(input(data,'all')),expected('收盘','SIP',s.regular.at(-1)))
  s.post=[]
  assert.equal(ref(input(data,'post')),null)
  assert.deepEqual(ref(input(data,'all')),expected('盘前','SIP',s.pre[0]))
  s.regular=null
  assert.deepEqual(ref(input(data,'all')),expected('夜盘','BOATS',s.overnight[0]))
  s.overnight=[]
  assert.deepEqual(ref(input(data,'pre')),missing('夜盘'))
  s.pre=[]
  assert.equal(ref(input(data,'all')),null)
  assert.equal(needsPreviousSession('overnight',data),false)
})
test('the SIP post trade and summary must agree and refer to a complete eligible minute',()=>{
  const data=sample(),args=input(data,'post'),{summary}=args
  for(const replacement of [null,{...summary,price:1},{...summary,time:data.close},{...summary,feed:'boats'}])
    assert.equal(ref({...args,summary:replacement}),null)
  assert.equal(ref({...args,data:{...data,through:summary.time}}),null)
  assert.equal(ref({...args,data:{...data,symbol:'MU'}}),null)
  for(const regular of [[],null,data.sessions.regular.slice(0,-1),[{...data.sessions.regular.at(-1),feed:'iex'}]]){
    assert.deepEqual(ref({...args,data:{...data,sessions:{...data.sessions,regular}}}),missing('收盘'))
  }
})
test('overnight only uses the immediately preceding exchange day, including a holiday weekend',()=>{
  const prior=sample('2026-11-27','2026-11-25',true),data=sample('2026-11-30','2026-11-27')
  prior.reference=null
  assert.equal(needsPreviousSession('all',data),false)
  assert.equal(needsPreviousSession('overnight',data),true)
  assert.equal(needsPreviousSession('overnight',data,null),false)
  for(const day of ['pre','regular','post'])data.sessions[day]=[]
  for(const view of ['all','overnight']){
    const args=input(data,view,[prior,data])
    assert.equal(needsPreviousSession(view,data,args.summary),true)
    assert.deepEqual(ref(args),expected('盘后','SIP',prior.sessions.post[0]))
    for(const days of [null,[data],[prior,prior,data],[{...prior,symbol:'MU'},data],
      [{...prior,through:offset(prior.end,-1)},data],[{...prior,sessions:{...prior.sessions,post:null}},data]])
      assert.deepEqual(ref({...args,days}),missing('盘后'))
    const skipped=sample('2026-11-25','2026-11-24')
    assert.deepEqual(ref({...args,data:{...data,previousDate:skipped.tradeDate},days:[skipped,data]}),missing('盘后'))
  }
})
test('no price is inferred without a known, valid primary trade',()=>{
  for(const q of [null,{...iex.q,session:'unknown'},{...iex.q,invalidateQuote:true},
    {...iex.q,venueCode:'P'},{...iex.q,price:0},{...iex.q,feed:'sip'},{...iex.q,symbol:'MU'}])
    assert.equal(ref({...iex,q}),null)
  assert.equal(ref(),null)
})
test('a zero-share bar cannot supply a reference or trigger a previous-day request',()=>{
  const history=structuredClone(iex.history)
  history.bars.at(-1).volume=0
  assert.deepEqual(ref({...iex,history}),missing('收盘'))
  const data=sample(),s=data.sessions
  s.regular.at(-1).volume=0
  assert.deepEqual(ref(input(data,'post')),missing('收盘'))
  s.pre[0].volume=0
  assert.deepEqual(ref({...iex,q:qAt('regular',data.open),data}),missing('盘前'))
  s.overnight[0].volume=0
  assert.deepEqual(ref({...iex,q:qAt('pre',data.preStart),data}),missing('夜盘'))
  s.regular=s.pre=s.post=[]
  for(const view of ['all','overnight']){
    const args=input(data,view)
    assert.equal(ref(args),null)
    assert.equal(needsPreviousSession(view,data),false)
    assert.equal(needsPreviousSession(view,data,args.summary),false)
  }
  s.overnight[0].volume=1
  const previous=sample('2026-12-17','2026-12-16')
  previous.sessions.post[0].volume=0
  assert.deepEqual(ref(input(data,'overnight',[previous,data])),missing('盘后'))
})

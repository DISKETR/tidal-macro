import test from 'node:test'
import assert from 'node:assert/strict'
import {mergeQuote,symbolOK,streamStatus,mergeIntraday,validList,move,safeNews,normalBars,privateMode} from '../ui/watchlist.js'
import {readRoute,routeHash} from '../ui/state.js'
test('private watch routes never inherit macro query state',()=>{
 assert.equal(privateMode(),false)
 assert.equal(routeHash('watchlist','',{}),'#watchlist')
 assert.equal(routeHash('stock','BRK.B',{}),'#stock?symbol=BRK.B')
 assert.deepEqual(readRoute('#stock?symbol=brk.b'),['stock','BRK.B',''])
 assert.equal(readRoute('#stock?symbol=..%2Fsecret')[1],'')
})
test('quotes refuse fabricated or out-of-order data and compute same-source returns',()=>{
 const q={symbol:'AA',feed:'iex',source:'alpaca',price:90,previousClose:100,eventTime:'2020-01-01T15:00:00Z'}
 const row=mergeQuote(null,q);assert.equal(row.changePercent,-10)
 assert.equal(mergeQuote(row,{...q,price:95,eventTime:'2020-01-01T14:00:00Z'}),row)
 assert.equal(mergeQuote(row,{...q,price:5,isMock:true}),row)
 assert.equal(mergeQuote(row,{...q,previousClose:0}).change,null)
 assert.equal(mergeQuote(row,{...q,source:'other',previousClose:undefined}).change,null)
 assert.equal(mergeQuote(null,{...q,price:NaN}),null)
})
test('valid versioned edits, guarded links and chronological corrected bars',()=>{
 assert(validList({version:0,symbols:[]}));assert(!validList({version:1,symbols:['AA','AA']}))
 assert.deepEqual(move(['A','B'],1,0),['B','A']);assert.equal(safeNews('javascript:alert(1)'),null)
 const a={time:'2020-01-01T00:00:01Z',close:4},b={time:'2020-01-01T00:00:02Z',close:8}
 assert.deepEqual(normalBars([b,a,{...b,close:9},{time:'bad',close:10}]),[a,{...b,close:9}])
})
test('real-shaped failure/fresh quotes, versioned 100-symbol limit and offline ACKs',()=>{
 const s={symbol:'AA',feed:'iex',source:'alpaca',price:100,previousClose:125,eventTime:'2020-01-02T16:00:00Z',error:'upstream_error'}
 const cached=mergeQuote(null,s)
 assert.equal(cached.price,100);assert.equal(cached.source,'alpaca');assert.equal(cached.changePercent,-20);assert(cached.isStale&&cached.unavailable)
 assert(!symbolOK('A..B'));assert(!symbolOK('A-'));assert(!validList({version:1,symbols:Array.from({length:101},(_,i)=>'A'+i)}))
 const ids=new Set(['AA'])
 let st=streamStatus({active:[]},{type:'status',stream:'offline'},ids)
 st=streamStatus(st,{type:'ack',active:[],pending:['AA']},ids);assert.equal(st.label,'行情源离线');assert.deepEqual(st.active,[])
 st=streamStatus(st,{type:'status',stream:'connecting'},ids)
 st=streamStatus(st,{type:'ack',active:['AA']},ids);assert.deepEqual(st.active,[])
 st=streamStatus(st,{type:'status',stream:'live'},ids)
 st=streamStatus(st,{type:'ack',active:['AA','BB']},ids);assert.deepEqual(st.active,['AA'])
})
test('intraday trade without volume is provisional; official minute replaces it exactly once',()=>{
 const day='2020-01-02',t=day+'T16:01:10Z',src={source:'alpaca',feed:'iex'},old={time:day+'T16:00:00Z',close:10,volume:5}
 const hist={...src,range:'1D',bars:[old]},q={...src,price:14,eventTime:t,tradingDate:day,session:'regular'}
 let rows=mergeIntraday(hist,[],q);assert.equal(rows.length,2);assert.deepEqual([rows[1].close,rows[1].volume,rows[1].provisional],[14,null,true])
 const b={...src,tradingDate:day,session:'regular',bar:{time:day+'T16:01:00Z',open:13,high:16,low:12,close:15,volume:8}}
 rows=mergeIntraday(hist,[b,b],q);assert.equal(rows.length,2);assert.equal(rows[1].volume,8);assert.equal(rows[1].close,15);assert(!rows[1].provisional)
 assert.deepEqual(mergeIntraday(hist,[{...b,session:'post'}],{...q,session:'pre'}),[old])
 assert.deepEqual(mergeIntraday({...hist,range:'1W'},[b],q),[old])
 assert.deepEqual(mergeIntraday(hist,[{...b,feed:'sip'}],{...q,feed:'sip'}),[old])
})

test('first trade of a new New York trading date does not inherit prior OHLCV or baseline',()=>{
 const base={symbol:'AA',source:'alpaca',feed:'iex',name:'A',exchange:'X',currency:'USD',price:140,previousClose:130,
  baselineDate:'2026-12-15',eventTime:'2026-12-16T20:59:01Z',tradingDate:'2026-12-16',open:125,high:145,low:122,volume:50000,
  regularClose:141,regularCloseDate:'2026-12-15',isCached:true,error:'upstream_error'}
 const first={type:'trade',symbol:'AA',source:'alpaca',feed:'iex',price:155,previousClose:null,tradingDate:'2026-12-17',eventTime:'2026-12-17T10:00:20Z',session:'pre'}
 const q=mergeQuote(mergeQuote(null,base),first)
 for(const k of ['open','high','low','volume','regularClose','baselineDate'])assert.equal(q[k],undefined,k)
 assert.equal(q.change,null);assert.equal(q.name,'A');assert.equal(q.isCached,false);assert.equal(q.unavailable,false)
 const s=mergeQuote(q,{...first,open:156,high:158,low:155,volume:300,eventTime:'2026-12-17T14:30:00Z',session:'regular'})
 const nxt=mergeQuote(s,{...first,price:157,eventTime:'2026-12-17T14:30:02Z',session:'regular'})
 assert.deepEqual([nxt.open,nxt.high,nxt.low,nxt.volume],[156,158,155,300])
})

test('cancel immediately removes last trade and derived/session data; older revisions never restore or cancel a verified replacement',()=>{
 const first={symbol:'AA',price:471,eventTime:'2025-12-01T21:12:00Z',source:'alpaca',feed:'iex',currency:'USD',previousClose:420,high:480,volume:900,sessionQuotes:{post:{price:471}},regularClose:460}
 const original=mergeQuote(null,first), voided=mergeQuote(original,{symbol:'AA',invalidateQuote:true,quoteRevision:9,error:'provider_cancel'})
 assert(voided.invalidateQuote);for(const k of ['price','eventTime','regularClose','high','volume','previousClose','change','sessionQuotes'])assert.equal(voided[k],undefined)
 const good={...first,price:317,quoteRevision:10,quoteIntegrity:'verified',eventTime:'2025-12-01T21:00:00Z'};delete good.high;delete good.sessionQuotes;delete good.previousClose
 for(const suspect of [first,{...good,quoteRevision:8},{...good,quoteRevision:9},{...good,error:'http_error'},{...good,quoteIntegrity:'cached'}])
  assert.equal(mergeQuote(voided,suspect).price,undefined)
 const pending=mergeQuote(voided,{...good,error:'not_verified_yet'});assert(pending.unavailable);assert.equal(pending.price,undefined);assert.equal(mergeQuote(pending,first),pending)
 const recovered=mergeQuote(pending,{...good,isCached:true})
 assert.equal(recovered.price,317);assert.equal(recovered.change,null);assert.equal(recovered.high,undefined);assert.equal(recovered.sessionQuotes,undefined);assert(!recovered.invalidateQuote)
 for(const rev of [3,9,10])assert.equal(mergeQuote(recovered,{symbol:'AA',quoteRevision:rev,invalidateQuote:true}),recovered)
 const laterError=mergeQuote(recovered,{...good,price:471,error:'failed_refresh'});assert.equal(laterError.price,317);assert(laterError.isStale)
 assert.equal(mergeQuote(recovered,first),recovered);assert.equal(mergeQuote(original,good).price,317)
})

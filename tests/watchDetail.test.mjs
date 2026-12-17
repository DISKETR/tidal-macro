import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {mergeQuote,mergeIntraday} from '../ui/watchlist.js'
import {regularReference,extendedChange,historyCoverage,closeSyncKey} from '../ui/watchDetailModel.js'
const base={symbol:'AA',source:'alpaca',feed:'iex',price:102,session:'post',tradingDate:'2020-01-03',eventTime:'2020-01-03T22:00:00Z',
 regularClose:100,regularCloseReconciled:true,regularCloseAsOf:'2020-01-03T21:00:00Z',regularCloseDate:'2020-01-03',regularCloseBasis:'iex_last_regular_minute',regularClosePriceTime:'2020-01-03T20:59:00Z'}
test('regular close reference cannot be labelled consolidated or mixed across feeds',()=>{
 assert.match(regularReference(base).basis,/IEX/);assert.equal(regularReference({...base,feed:'sip'}),null)
 assert.equal(regularReference({...base,regularCloseBasis:'unverified'}),null)
 assert.equal(regularReference({...base,regularClosePriceTime:'invalid'}),null)
})
test('separate pre and post comparable anchors; reject a different day or future close',()=>{
 assert(Math.abs(extendedChange(base).value-2)<1e-8)
 assert.equal(extendedChange({...base,regularCloseDate:'2020-01-02'}),null)
 assert.equal(extendedChange({...base,regularClosePriceTime:'2020-01-03T23:00:00Z'}),null)
 assert.equal(extendedChange({...base,regularCloseReconciled:false}),null)
 assert.equal(extendedChange({...base,regularCloseAsOf:'2020-01-03T22:01:00Z'}),null)
 assert.match(regularReference({...base,regularCloseBasis:'last_known_iex_regular_minute'}).basis,/未核实/)
 const pre={...base,session:'pre',previousClose:85,baselineDate:'2020-01-02'}
 assert(Math.abs(extendedChange(pre).value-20)<1e-8)
 assert.equal(extendedChange({...pre,baselineDate:base.tradingDate}),null)
 assert.equal(extendedChange({...pre,feed:'other'}),null)
})
test('coverage, sparse gaps and freshness stay independent',()=>{
 const info=historyCoverage({coverageStatus:'cached_on_error',isPartial:true,sparse:true,postCloseReconciled:false})
 assert(info.some(s=>s.includes('部分覆盖')));assert(info.some(s=>s.includes('缺点不等于断线')))
 assert(!info.some(s=>s.includes('已做收盘')))

})

test('sparse early regular minutes never masquerade as a close; history withdrawal is independent of latest-price time',()=>{
  const old={...base,regularClosePriceTime:'2020-01-03T17:00:00Z'}
  assert(regularReference(old));assert.equal(extendedChange(old),null)
  const displayed=mergeQuote(null,{...base,currency:'USD'})
  const withdrawn=mergeQuote(displayed,{...base,eventTime:'2020-01-03T21:05:00Z',price:101,regularCloseUnavailableReason:'history_trade_reverification_pending',regularCloseIntegrityAt:'2020-01-03T22:02:00Z'})
  assert.equal(withdrawn.price,102);assert.equal(withdrawn.regularClose,undefined);assert.equal(regularReference(withdrawn),null)
  const next=mergeQuote(withdrawn,{...base,eventTime:'2020-01-03T22:01:00Z'})
  assert.equal(regularReference(next),null)
  const verified={...base,regularCloseUnavailableReason:null,regularClosePriceTime:'2020-01-03T20:59:00Z',regularClose:99}
  assert.equal(mergeQuote(next,{...verified,regularCloseIntegrityAt:'2020-01-03T22:01:00Z'}).regularClose,undefined)
  assert.equal(mergeQuote(next,{...verified,regularCloseIntegrityAt:'2020-01-03T22:02:00Z'}).regularClose,undefined)
  const fixed=mergeQuote(next,{...verified,regularCloseIntegrityAt:'2020-01-03T22:03:00Z'})
  assert.equal(fixed.regularClose,99);assert.equal(fixed.eventTime,next.eventTime)
  const late=mergeQuote(fixed,{...base,regularCloseUnavailableReason:'history_trade_reverification_pending',regularCloseIntegrityAt:'2020-01-03T22:02:00Z'})
  assert.equal(late.regularClose,99);assert(!late.regularCloseUnavailableReason)
  assert.match(historyCoverage({historyIntegrityPending:true})[0],/重新核验/)
  assert.deepEqual(mergeIntraday({historyIntegrityPending:true,range:'1D',bars:[{time:base.eventTime,close:102}]},[],base),[])
})

test('pure history control on snapshot.items survives a missing quote or a nonzero trade revision',()=>{
  const notice={symbol:'AA',regularCloseUnavailableReason:'history_trade_reverification_pending',regularCloseIntegrityAt:'2020-01-03T22:30:00Z'}
  const first=mergeQuote(null,notice);assert.equal(first.price,undefined);assert.equal(first.regularCloseUnavailableReason,notice.regularCloseUnavailableReason)
  const priced={...base,quoteRevision:8,currency:'USD',quoteIntegrity:'verified'}
  const active=mergeQuote(null,priced),masked=mergeQuote(active,notice);assert.equal(masked.price,active.price);assert.equal(masked.regularClose,undefined)
  const stale=mergeQuote(first,priced);assert.equal(stale.regularClose,undefined);assert.equal(stale.price,priced.price)
  const voided=mergeQuote(masked,{symbol:'AA',quoteRevision:9,invalidateQuote:true})
  assert(voided.invalidateQuote);assert.equal(voided.regularCloseIntegrityAt,notice.regularCloseIntegrityAt)
  const replacement=mergeQuote(voided,{...priced,quoteRevision:10});assert.equal(replacement.regularClose,undefined)
  const fresh=mergeQuote(replacement,{...priced,quoteRevision:10,regularCloseUnavailableReason:null,regularCloseIntegrityAt:'2020-01-03T22:31:00Z'})
  assert.equal(fresh.regularClose,base.regularClose)
})

test('canonical microseconds, both arrival orders, invalid and absent control clocks',()=>{
 const price={...base,price:102}
 const at='2020-01-03T22:30:00.'
 const pending={symbol:'AA',regularCloseUnavailableReason:'history_trade_reverification_pending',regularCloseIntegrityAt:at+'010100Z'}
 const confirmed={...price,regularClose:99,regularCloseUnavailableReason:null,regularCloseIntegrityAt:at+'010700Z'}
 const a=mergeQuote(mergeQuote(null,price),pending);assert.equal(a.regularClose,undefined)
 const c=mergeQuote(a,confirmed);assert.equal(c.regularClose,99);assert.equal(mergeQuote(c,pending).regularClose,99)
 const newer={...pending,regularCloseIntegrityAt:at+'010900Z'}
 const retired=mergeQuote(c,newer);assert.equal(retired.regularClose,undefined);assert.equal(mergeQuote(retired,confirmed).regularClose,undefined)
 for(const missing of [null,undefined,'broken','2020-02-31T22:30:00Z','2020-01-03T22:30:00+00:00']){
  assert.equal(mergeQuote(c,{...price,...pending,regularCloseIntegrityAt:missing}).regularClose,99)
 }
 const simultaneous={...pending,regularCloseIntegrityAt:confirmed.regularCloseIntegrityAt}
 assert.equal(mergeQuote(c,simultaneous).regularClose,undefined)
 assert.equal(mergeQuote(mergeQuote(c,simultaneous),confirmed).regularClose,undefined)
})

test('pure unknown-minute closing control retires formerly verified close without clearing price; stale full response cannot revive percentages',()=>{
 const snapshot={...base,regularCloseUnavailableReason:null,regularCloseIntegrityAt:'2020-01-03T22:30:00.010100Z'}
 const prior=mergeQuote(null,snapshot)
 const control={symbol:base.symbol,regularCloseUnavailableReason:'history_original_minute_unverified',regularCloseIntegrityAt:'2020-01-03T22:30:00.010700Z'}
 const blocked=mergeQuote(prior,control)
 assert.equal(blocked.regularClose,undefined);assert.equal(blocked.price,102);assert.equal(extendedChange(blocked),null)
 assert.equal(mergeQuote(blocked,snapshot).regularClose,undefined)
 const confirmed=mergeQuote(blocked,{...snapshot,regularClose:99,regularCloseIntegrityAt:'2020-01-03T22:30:00.011000Z'})
 assert.equal(confirmed.regularClose,99)
})

test('history states the supplied historical NY year/date, bucket count and session/adjustment evidence, never a listing-to-date claim',()=>{
 const h={range:'ALL',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'1Month',sessionFilter:'provider_bar',coverageStatus:'cached',bars:[
  {time:'2024-05-01T04:00:00Z',close:101},{time:'2017-12-01T05:00:00Z',close:99},{time:'2001-02-03T00:00:00Z',close:null},{time:'2017-12-01T05:00:00Z',close:100}]}
 const s=historyCoverage(h).join('；');assert.match(s,/2017-12-01 至 2024-05-01/);assert.match(s,/月线 2 根/);assert.match(s,/未按常规盘另行筛选/);assert.match(s,/未复权/);assert.match(s,/不代表上市以来/)
 for(const range of ['1D','1W','1M','3M','6M','YTD','1Y','5Y','ALL']){
   const regular=['1D','1W'].includes(range),x=historyCoverage({...h,range,sessionFilter:regular?'regular':'provider_bar'}).join(' ')
   assert(x.includes(regular?'仅常规交易时段':'未按常规盘另行筛选'));assert.equal(x.includes('不代表上市以来'),range==='ALL')
 }
 const incomplete=historyCoverage({...h,feed:'unverified'}).join(' ');assert(!incomplete.includes('IEX'));assert(!incomplete.includes('未复权'))
 assert.match(historyCoverage({...h,sessionFilter:null,adjustment:'unknown',bars:[]}).join(' '),/时段口径未核实.*复权口径未核实.*没有可展示的数据桶/)
})

test('only a newer same-symbol verified 1D regular history permits one targeted closing-quote reread',()=>{
 const h={symbol:'AA',source:'alpaca',feed:'iex',range:'1D',sessionFilter:'regular',timeframe:'1Min',coverageStatus:'provider',isPartial:false,
    postCloseReconciled:true,historyIntegrityPending:false,tradingDate:base.tradingDate,asOf:'2020-01-03T22:01:00.000101Z',bars:[{time:base.regularClosePriceTime,close:100}]}
 const q={...base,regularCloseIntegrityAt:'2020-01-03T22:01:00.000100Z'}
 assert.match(closeSyncKey('AA',h,q),/AA\|2020-01-03/);assert.equal(closeSyncKey('AA',h,{...q,regularCloseIntegrityAt:h.asOf}),null)
 for(const m of [{symbol:'AB'},{range:'ALL'},{sessionFilter:'provider_bar'},{postCloseReconciled:false},{historyIntegrityPending:true},{isPartial:true},{bars:[]},{coverageStatus:'stale_calendar'},{feed:'sip'}])assert.equal(closeSyncKey('AA',{...h,...m},q),null)
 for(const m of [{symbol:'AB'},{session:'pre'},{invalidateQuote:true},{feed:'sip'},{tradingDate:'2020-01-04'}])assert.equal(closeSyncKey('AA',h,{...q,...m}),null)
})

test('a next-day live bar changes the plotted day without mislabeling REST history as visible chart rows',()=>{
 const h={symbol:'AA',range:'1D',source:'alpaca',feed:'iex',adjustment:'raw',timeframe:'1Min',sessionFilter:'regular',
   coverageStatus:'cached',tradingDate:'2025-11-28',postCloseReconciled:true,bars:[
     {time:'2025-11-28T17:58:00Z',close:99},{time:'2025-11-28T17:59:00Z',close:100}]}
 const newest={source:'alpaca',feed:'iex',session:'regular',tradingDate:'2025-12-01',bar:{time:'2025-12-01T15:10:00Z',close:103}}
 assert.deepEqual(mergeIntraday(h,[newest],null),[newest.bar])
 const info=historyCoverage(h).join('；')
 assert.match(info,/历史接口数据（不含实时追加）：1分钟线 2 根.*2025-11-28 至 2025-11-28/)
 assert.doesNotMatch(info,/当前可见|2025-12-01/)
})

test('plot selection binds ticker, range, kind and original time instead of position or stale OHLC',async()=>{
 const {outputFiles:[file]}=await build({entryPoints:[fileURLToPath(new URL('../ui/watchChart.jsx',import.meta.url))],
   bundle:true,format:'esm',write:false})
 const {createStockChart}=await import('data:text/javascript;base64,'+Buffer.from(file.contents).toString('base64'))
 const same=(a,b)=>a&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]))
 const state=[],deps=[],effects=[];let cursor=0
 const React={Fragment:Symbol('Fragment'),createElement:(tag,props,...children)=>({tag,props,children}),
   useState(init){const i=cursor++;if(!(i in state))state[i]=init;return [state[i],x=>{state[i]=typeof x==='function'?x(state[i]):x}]},
   useMemo:fn=>fn(),useEffect(fn,ns){const i=cursor++;if(!same(deps[i],ns)){deps[i]=ns;effects.push(fn)}}}
 const Chart=createStockChart(React)
 const flatten=value=>Array.isArray(value)?value.flatMap(flatten):value&&typeof value==='object'?[value,...flatten(value.children)]:[]
 const caption=v=>Array.isArray(v)?v.map(caption).join(''):typeof v==='string'?v:v&&typeof v==='object'?caption(v.children):''
 const bar=(minute,close)=>({time:new Date(Date.UTC(2025,10,28,17,minute)).toISOString(),open:close-1,close,high:close+2,low:close-3,volume:1234})
 const A=bar(57,97),B=bar(58,99),C=bar(59,101),X=bar(56,95)
 const main={symbol:'AA',range:'1D'}
 const redrawn=(bars,o={})=>{cursor=0;const tree=flatten(Chart({bars,...main,...o}));while(effects.length)effects.shift()()
   return {svg:tree.find(e=>e.tag==='svg'),text:caption(tree.find(e=>e.tag==='small')?.children),
     type:(label)=>tree.find(e=>e.tag==='button'&&e.children.includes(label)).props.onClick()}}
 const press=(view,key)=>view.svg.props.onKeyDown({key,preventDefault(){}})
 let ui=redrawn([A,B,C]);press(ui,'ArrowLeft');assert.match(redrawn([A,B,C]).text,/12:58:00 美东 · 收 99\.00/)
 const updated={...bar(58,100),time:'2025-11-28T17:58:00+00:00'}
 assert.match(redrawn([X,A,updated,C]).text,/12:58:00 美东 · 收 100\.00/)
 ui=redrawn([X,A,updated,C]);press(ui,'ArrowLeft');assert.match(redrawn([X,A,updated,C]).text,/12:57:00 美东 · 收 97\.00/)
 ui=redrawn([X,updated,C]);assert.doesNotMatch(ui.text,/收 /);assert.match(ui.text,/所选数据点已不可用/)
 ui=redrawn([X,A,updated,C]);assert.doesNotMatch(ui.text,/收 /);assert.match(ui.text,/所选数据点已不可用/) // no implicit reselection
 ui=redrawn([A,B,C]);press(ui,'ArrowLeft');assert.doesNotMatch(redrawn([A,B,C],{range:'1W'}).text,/收 /)
 assert.doesNotMatch(redrawn([A,B,C]).text,/收 /)
 ui=redrawn([A,B,C]);press(ui,'ArrowLeft');assert.doesNotMatch(redrawn([A,B,C],{symbol:'BB'}).text,/收 /)
 assert.doesNotMatch(redrawn([A,B,C]).text,/收 /)
 ui=redrawn([A,B,C]);press(ui,'ArrowLeft');redrawn([A,B,C]).type('K线')
 ui=redrawn([A,B,C]);assert.doesNotMatch(ui.text,/收 /);press(ui,'ArrowLeft')
 assert.match(redrawn([X,A,updated,C]).text,/开 99\.00 · 高 102\.00 · 低 97\.00 · 收 100\.00/)
 ui=redrawn([X,A,updated,C]);press(ui,'Escape');assert.doesNotMatch(redrawn([X,A,updated,C]).text,/收 /)
 // The picked aggregate must keep both original-time bounds; an insertion
 // that regrouped raw candles may not inherit a former aggregate's selection.
 redrawn([A,B,C]).type('折线')
 // #50 keeps the first raw point separately, so use an odd count to make
 // the last plotted bucket a two-point aggregate under this policy.
 const many=Array.from({length:353},(_,i)=>bar(i,100+i))
 ui=redrawn(many);press(ui,'ArrowRight');assert.match(redrawn(many).text,/收 452\.00.*按段聚合/)
 const changedStart=[...many.slice(0,-2),{...many.at(-2),time:new Date(Date.parse(many.at(-2).time)+1000).toISOString()},many.at(-1)]
 assert.doesNotMatch(redrawn(changedStart).text,/收 /)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {mergeQuote,validList,move,safeNews,normalBars,privateMode} from '../ui/watchlist.js'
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

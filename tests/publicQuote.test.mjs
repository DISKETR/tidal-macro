import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {boardRows,initialBoard,signed} from '../ui/stockResearch/boardModel.js'
import {selectPublicQuote,sessionValues} from '../ui/stockResearch/publicQuote.js'
import {acceptPostDirectory,compactPost,currentPost,readPostDirectory,rememberPost} from '../ui/stockResearch/postDirectory.js'
import {sessionSeries} from '../ui/stockResearch/sessionModel.js'
import {directorySeed,readDirectory} from '../ui/stockResearch/directoryFeed.js'

const seed=JSON.parse(readFileSync(new URL('../content/stock-iex-start.json',import.meta.url)))
const now=Date.parse('2026-12-20T12:00:00Z')
const quote=(symbol,extra={})=>selectPublicQuote({symbol,q:seed[symbol].quote,
  history:seed[symbol].history,now,...extra})
const close=bar=>({time:bar.time,price:bar.close,volume:bar.volume})
const bar=(time,price)=>({time,open:price,high:price+1,low:price-1,close:price,volume:190})
function session(symbol='SPCX'){
  return {symbol,version:1,generatedAt:'2026-12-19T01:16:00.000Z',tradeDate:'2026-12-18',
    previousDate:'2026-12-17',previousClose:152.41,nightStart:'2026-12-18T01:00:00.000Z',
    preStart:'2026-12-18T09:00:00.000Z',open:'2026-12-18T14:30:00.000Z',
    close:'2026-12-18T21:00:00.000Z',end:'2026-12-19T01:00:00.000Z',
    through:'2026-12-19T01:00:00.000Z',reference:null,sessions:{overnight:[],
      pre:[bar('2026-12-18T12:00:00.000Z',151.43)],regular:[bar('2026-12-18T20:59:00.000Z',153.98)],
      post:[bar('2026-12-18T21:00:00.000Z',154),bar('2026-12-19T00:59:00.000Z',154.5934)]}}
}
function packet(){
  return {version:2,rows:Object.fromEntries(Object.keys(seed).map(s=>[s,compactPost(session(s))]))}
}
function v2(){
  const rows=structuredClone(directorySeed(seed))
  for(const [symbol,row] of Object.entries(rows))row.regularClose=close(seed[symbol].history.bars.at(-1))
  return {version:2,rows}
}

test('all 29 symbols select the same source, timestamp, price and basis on the board and the detail',t=>{
  t.mock.method(Date,'now',()=>now)
  const rows=readDirectory(v2()),posts=readPostDirectory(packet(),now)
  for(const [symbol,row] of Object.entries(rows))row.postRow=posts[symbol]
  const board=boardRows(rows,initialBoard,[])
  assert.equal(board.length,29)
  for(const {symbol,values,selected,feed} of board){
    const detail=quote(symbol,{data:session(symbol),state:'synced',delayedState:'ready'})
    assert.deepEqual(selected,detail,symbol)
    assert.equal(values,selected.values)
    assert.equal(selected.source,seed[symbol].quote.session==='post'?'IEX':'SIP')
    assert.equal(values.baselineDay,session().previousDate)
    assert.equal(values.baseline,selected.source==='IEX'?feed.quote.previousClose:session().previousClose)
    assert.deepEqual(feed.quote,seed[symbol].quote)
  }
  const spcx=board.find(r=>r.symbol==='SPCX').selected
  assert.equal(spcx.values.price,154.5934)
  assert.equal(spcx.values.baseline,152.41)
  assert.equal(signed(spcx.values.change),'+2.18')
  assert.equal(signed(spcx.values.percent,'%'),'+1.43%')
  for(const [symbol,delta] of [['AMD','+5.19'],['ANT','+17.69'],['AAPL','+8.88'],['MU','-57.88']])
    assert.equal(signed(quote(symbol).values.change),delta)
})

test('the daily move requires the correct previous day, independent of the same-day close proof',()=>{
  const {rows}=v2(),symbol='AAPL',row=rows.AAPL
  for(const change of [d=>delete d.regularClose,d=>d.regularClose.price+=0.1,
    d=>d.regularClose.volume=0,d=>d.regularClose.source='sip',d=>d.history=null,
    d=>d.generatedAt='2099-01-01T00:00:00Z',
    d=>d.history.points.pop(),d=>d.regularClose.time=d.history.points[0][0]]){
    const packet=v2()
    change(packet.rows[symbol])
    assert.throws(()=>readDirectory(packet),/directory/)
  }
  for(const directory of [directorySeed(seed).AAPL,{...row,regularClose:null},rows.MU]){
    const {values,reference}=quote(symbol,{directory,q:row.quote})
    assert.equal(values.price,row.quote.price)
    assert.equal(signed(values.percent),'+2.70')
    assert.equal(values.baseline,row.quote.previousClose)
    assert.equal(reference.price,null)
  }
  assert.equal(quote(symbol,{history:null}).values.change,8.88)
  assert.equal(quote(symbol,{q:{...row.quote,baselineDate:'2026-12-16'}}).values.percent,null)
  assert.equal(quote(symbol,{q:null,postRow:compactPost(session(symbol))}).values.price,null)
  assert.equal(quote('SPCX').values.baseline,seed.SPCX.quote.previousClose)
})

test('a compact SIP directory requires the entire watchlist, precise delayed timestamps and matched symbols',()=>{
  for(const change of [d=>delete d.rows.MU.previousClose,d=>d.rows.MU.previousClose=0,d=>delete d.rows.MU,d=>d.rows.MU.symbol='NVDA',d=>d.rows.MU.extra=true,
    d=>d.rows.MU.previousDate='2026-12-16',d=>d.rows.MU.close='2026-12-18T18:00:00.000Z',
    d=>d.rows.MU.generatedAt='2026-12-19T01:15:59.999Z',d=>d.rows.MU.generatedAt='2027-01-01T00:00:00.000Z',
    d=>d.rows.MU.regularClose.volume=0,d=>d.rows.MU.regularClose.time=d.rows.MU.close,
    d=>d.rows.MU.post.time=d.rows.MU.end,d=>d.rows.MU.post.price=999,d=>d.rows.MU.post.volume=-1,
    d=>d.rows.MU.post.time=d.rows.MU.regularClose.time,d=>d.rows.MU.post.bid=1]){
    const doc=packet()
    change(doc)
    assert.throws(()=>readPostDirectory(doc,now),/post directory/,String(change))
  }
})

test('the previous regular close applies across phases even when the same-day close is missing',()=>{
  const data=session(),symbol=data.symbol
  data.sessions.overnight=[bar(data.nightStart,150)]
  for(const session of ['post','all','pre','regular','overnight']){
    const {summary}=sessionSeries(data,session,'4Hour')
    const values=sessionValues({symbol,session,data,summary})
    assert.equal(values.baseline,152.41)
    assert.equal(values.volume,summary.volume)
    assert.equal(values.change,Number((summary.price-152.41).toFixed(4)))
  }
  data.sessions.regular=null
  const {summary}=sessionSeries(data,'post','4Hour')
  assert.equal(sessionValues({symbol,session:'post',data,summary}).change,2.1834)
  assert.equal(quote(symbol,{data,state:'synced',delayedState:'ready'}).source,'IEX')
  data.previousClose=null
  assert.equal(sessionValues({symbol,session:'post',data,summary}).percent,null)
  assert.equal(sessionValues({symbol,data,session:'post',summary:null}),null)
})

test('the shared publication survives the handoff, while a newer explicit null blocks stale replays',()=>{
  const data=session(),symbol=data.symbol,postRow=compactPost(data)
  assert(rememberPost(postRow,now))
  for(const state of ['initial','synced','older']){
    assert.equal(quote(symbol,{postRow,state,delayedState:'loading'}).values.price,154.5934)
  }
  assert.equal(quote(symbol,{postRow,state:'offline'}).source,'IEX')
  assert.equal(quote('GOOG',{postRow,state:'synced'}).source,'IEX')
  const removed={...data,generatedAt:'2026-12-19T01:17:00.000Z',sessions:{...data.sessions,post:null}}
  const live={state:'synced',delayedState:'ready'}
  assert.equal(quote(symbol,{...live,postRow,data:removed}).source,'IEX')
  assert.equal(quote(symbol,{...live,postRow:compactPost(removed),data}).source,'IEX')
  assert.equal(quote(symbol,{...live,postRow:{...postRow,post:null},data}).source,'IEX')
  const fresh=packet()
  const row=fresh.rows[symbol]
  row.generatedAt='2026-12-19T01:17:00.000Z'
  row.post=null
  assert.equal(acceptPostDirectory(fresh,now),'synced')
  assert(!rememberPost(postRow,now))
  assert(!rememberPost({...postRow,generatedAt:row.generatedAt},now))
  assert.equal(quote(symbol,{postRow:currentPost(symbol,now)}).source,'IEX')
  assert(rememberPost({...postRow,generatedAt:'2026-12-19T01:18:00.000Z'},now))
  assert.equal(quote(symbol,{postRow:currentPost(symbol,now)}).source,'SIP')
})

test('legacy SIP rows carry no daily baseline and cannot replace newer proof or a withdrawal',()=>{
  const doc=packet(),symbol='SPCX'
  doc.version=1
  for(const row of Object.values(doc.rows))delete row.previousClose
  const postRow=readPostDirectory(doc,now)[symbol]
  const result=quote(symbol,{postRow})
  assert.equal(result.source,'SIP')
  assert.equal(result.values.percent,null)
  assert.equal(result.reference.price,153.98)
  const fresh={...postRow,generatedAt:'2026-12-19T01:20:00.000Z'}
  assert(rememberPost(fresh,now))
  assert(rememberPost({...fresh,previousClose:null},now))
  assert(!rememberPost({...fresh,previousClose:152.41},now))
  assert(!rememberPost(fresh,now))
  assert.equal(currentPost(symbol,now).previousClose,null)
})

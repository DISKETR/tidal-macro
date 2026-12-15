import test from 'node:test'
import assert from 'node:assert/strict'
import {boardKey,available,boardStatus,boardStore,cardIds,cardName,defaultCards,defaults,editBoard} from '../ui/dashboard.js'
import {readMarketSeries} from '../ui/market.js'
import market from '../public/store/market.json' with {type:'json'}

function fixture(raw=null) {
  const data=new Map([[boardKey,raw],['signals:us22','untouched']])
  const writes=[]
  const storage={
    getItem:key=>data.get(key) ?? null,
    setItem(key,value) { writes.push(key); data.set(key,value) },
  }
  return {data,writes,storage,board:boardStore(()=>storage)}
}

test('initial layout matches the original ticker order without probing or writing other keys',()=>{
  const {board,data,writes}=fixture()
  assert.deepEqual(board.read(),{layout:{cards:['btc','eth','nasdaq','spx','gold','usd','us10y','vix'],pinned:[],days:90}})
  assert.deepEqual(writes,[])
  assert(cardIds.every(id=>typeof cardName(id)==='string'))
  const layout={cards:['mu','qqq','real'],pinned:['mu'],days:30}
  board.save({...layout,prices:market.series.btc,notes:'unrelated'})
  assert.deepEqual(writes,[boardKey])
  assert.deepEqual(JSON.parse(data.get(boardKey)),{version:1,...layout})
  assert.deepEqual(board.read(),{layout})
  assert.equal(data.get('signals:us22'),'untouched')
})

test('legacy lists, unavailable symbols, intentional empty preferences and unsafe identifiers',()=>{
  for (const raw of [['mu','btc','btc','__proto__',null,'constructor','<svg>'],{version:0,cards:['mu','btc']}]) {
    const {board,writes}=fixture(JSON.stringify(raw))
    assert.deepEqual(board.read().layout,{cards:['mu','btc'],pinned:[],days:90})
    assert.deepEqual(writes,[])
  }
  const raw=JSON.stringify({version:1,cards:['qqq','sndk','soxx','btc'],pinned:['mu','soxx','sndk','sndk'],days:-9})
  assert.deepEqual(fixture(raw).board.read().layout,{cards:['sndk','soxx','qqq','btc'],pinned:['sndk','soxx'],days:90})
  const {board}=fixture()
  board.save({cards:[],pinned:[],days:365})
  assert.deepEqual(board.read().layout,{cards:[],pinned:[],days:365})
})

test('corrupt, oversized and unknown versions default safely without automatic migration',()=>{
  for (const raw of ['{','null','x'.repeat(4097),'{"version":1,"cards":"btc"}','["toString"]',
    '{"version":999,"cards":["mu"]}','{}']) {
    const {board,data,writes}=fixture(raw)
    assert.deepEqual(board.read(),{layout:defaults(),invalid:true})
    assert.equal(data.get(boardKey),raw)
    assert.deepEqual(writes,[])
  }
})

test('blocked storage or quota failure retains edits across routes, then allows a successful retry',()=>{
  const {storage}=fixture('["gold"]')
  const layout={cards:['real','nasdaq'],pinned:['real'],days:7}
  const blocked=()=>{throw Error('storage denied')}
  const privateMode=boardStore(blocked)
  assert(privateMode.read().temporary)
  assert.deepEqual(privateMode.save(layout),{layout,temporary:true})
  assert.deepEqual(privateMode.read().layout,layout)
  let full=true
  const app=boardStore(()=>full ? {...storage,setItem:blocked} : storage)
  assert.deepEqual(app.read().layout.cards,['gold'])
  assert.equal(app.save(layout).temporary,true)
  assert.deepEqual(app.read().layout,layout)
  full=false
  assert.deepEqual(app.save(layout),{layout})
  assert.deepEqual(boardStore(()=>storage).read(),{layout})
})

test('editing keeps pinned cards first and distinct without changing the original selection',()=>{
  const base=defaults()
  let state=base
  for (const [id,action] of [['real','add'],['real','pin'],['gold','pin'],['real','down'],['btc','up']])
    state=editBoard(state,id,action)
  assert.deepEqual(state.pinned,['gold','real'])
  assert.deepEqual(state.cards.slice(0,3),['gold','real','btc'])
  assert.equal(editBoard(state,'btc','up'),state)
  assert.equal(editBoard(state,'real','down'),state)
  assert.equal(editBoard(state,'real','add'),state)
  assert.equal(editBoard(state,'bogus','add'),state)
  state=editBoard(state,'gold','pin')
  assert.deepEqual(state.pinned,['real'])
  assert.deepEqual(state.cards.slice(0,3),['real','gold','btc'])
  state=editBoard(state,'real','hide')
  assert.deepEqual(state.pinned,[])
  for (const id of cardIds) state=editBoard(state,id,'hide')
  assert.deepEqual(state.cards,[])
  assert.deepEqual(base.cards,defaultCards)
})

test('dashboard distinguishes missing, cached, outdated and unverified observations',()=>{
  const now=Date.parse(market.asOf)
  const m=readMarketSeries(market)
  assert(available(m.qqq))
  for (const input of [undefined,{points:[]},{points:[['bad',1]]},{points:[['2026-12-11',null]]}])
    assert.equal(available(input),false)
  assert(boardStatus('qqq',m.qqq,now).usable)
  assert.equal(boardStatus('qqq',m.qqq,now+3*86400000).label,'采集已过期')
  for (const patch of [{source:'other'},{unit:'%'},{snapshotAt:undefined},
      {retrievedAt:new Date(now+1000).toISOString()},{asOf:'2099-01-01T21:00:00Z'}]) {
    const status=boardStatus('qqq',{...m.qqq,...patch},now)
    assert.equal(status.usable,false)
    assert(status.unverified)
  }
  const fallback=readMarketSeries({...market,errors:{qqq:'failed',treas2026:'failed'}})
  for (const id of ['qqq','us2y','us10y']) {
    assert.match(boardStatus(id,fallback[id],now).label,/缓存/)
    assert.equal(boardStatus(id,fallback[id],now).usable,false)
  }
  assert.equal(boardStatus('real',fallback.real,now).usable,true)
})

test('US stocks and VIX retain their separate New York session boundaries',()=>{
  const now=Date.parse(market.asOf)
  const m=readMarketSeries(market)
  for (const [id,at,usable] of [['qqq','20:59:59',false],['qqq','21:00:00',true],['vix','21:08:00',false],['vix','21:15:00',true]]) {
    const s={...m[id],asOf:'2026-12-11T'+at+'Z'}
    assert.equal(boardStatus(id,s,now).usable,usable)
  }
})

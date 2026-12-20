import test from 'node:test'
import assert from 'node:assert/strict'
import {initialBoard,changeSort,boardRows,rangePosition,boardInfo,shortName,
  boardSteps,boardSearch,createBoardState,validFavorites} from '../ui/stockResearch/boardModel.js'
import {STOCK_CODES,filterStockDirectory} from '../ui/stockDirectory.js'

const newest='2026-12-18',middle='2026-12-17',oldest='2026-12-16'
function entry(symbol,tradingDate,price,previousClose,volume,eventTime=tradingDate+'T16:30:00Z'){
  return {quote:{symbol,tradingDate,eventTime,price,previousClose,volume,baselineDate:tradingDate===newest?middle:tradingDate===middle?oldest:'2026-12-15',
    source:'alpaca',feed:'iex',currency:'USD',isMock:false}}
}
// Include a New York after-hours trade on the following UTC date. Within its
// trading day, its value should determine rank, irrespective of event time.
const source={
  AAPL:entry('AAPL',oldest,500,400,4),
  INTC:entry('INTC',oldest,1,2,3000),
  AMD:entry('AMD',middle,35,50,90000),
  GOOG:entry('GOOG',middle,150,100,2),
  NVDA:entry('NVDA',newest,100,100,150,'2026-12-19T00:30:00Z'),
  TSLA:entry('TSLA',newest,120,160,0),
  RAM:{quote:null},
  MU:entry('MU',newest,40,20,700,'2026-12-17T16:30:00Z')
}
const missing=['SPCX','MU','RAM']
const favorites=[...Object.keys(source),'SPCX','000660.KS']
const settings={...initialBoard,filter:'favorites'}
const descending={
  price:['TSLA','NVDA','GOOG','AMD','AAPL','INTC'],
  percent:['NVDA','TSLA','GOOG','AMD','AAPL','INTC'],
  volume:['NVDA','TSLA','AMD','GOOG','INTC','AAPL']
}
for(const [key,expected] of Object.entries(descending)){
  test(key+' keeps newest days first, sorts only within days and puts missing fields last both ways',()=>{
    const partial=entry('SPCX',newest,200,100,300)
    delete partial.quote[key==='percent'?'previousClose':key]
    const data={...source,SPCX:partial}
    const down=changeSort(settings,key),up=changeSort(down,key)
    const ascending=[expected[1],expected[0],expected[3],expected[2],expected[5],expected[4]]
    for(const [order,want] of [[down,expected],[up,ascending]]){
      const rows=boardRows(data,order,favorites)
      assert.deepEqual(rows.slice(0,6).map(r=>r.symbol),want)
      assert.deepEqual(rows.slice(6).map(r=>r.symbol).sort(),[...missing].sort())
      assert.deepEqual(boardInfo(order,favorites).map(r=>r.symbol),['000660.KS'])
      assert.ok(rows.slice(6).every(r=>!Number.isFinite(r.values[key])))
    }
    assert.deepEqual(changeSort(up,key),settings)
  })
}

const codes=rows=>rows.map(r=>r.symbol)
const instruments=STOCK_CODES.filter(s=>s!=='000660.KS')
test('market scopes separate information, ETFs, US stocks and depositary shares',()=>{
  const select=(filter,query='')=>codes(boardRows(source,{...initialBoard,filter,query},favorites))
  assert.deepEqual(select('all'),instruments)
  assert.deepEqual(select('etf'),['SOXL','RAM'])
  assert.deepEqual(select('us'),instruments.filter(s=>!select('etf').includes(s)))
  assert.deepEqual(select('us','ADS'),['TSM','SKHY','NOK'])
  assert.deepEqual(select('etf','TSLA'),[])
  assert.deepEqual(select('all','海力士'),['SKHY'])
  assert.deepEqual(codes(boardInfo({...initialBoard,query:'海力士'},[])),['000660.KS'])
  assert.deepEqual(boardInfo({...initialBoard,filter:'us'},[]),[])
  assert.deepEqual(boardInfo(settings,[]),[])
  assert.deepEqual(validFavorites('["NVDA","000660.KS","NVDA","other"]'),['NVDA','000660.KS'])
})

test('the displayed alias, official company name and normalized ticker reach the same record',()=>{
  for(const [symbol,name] of [['SOXL','半导体 3×'],['RAM','DRAM 2×'],['SPCX','SpaceX'],['META','Meta']]){
    const row=filterStockDirectory(name).find(r=>r.symbol===symbol)
    assert.equal(shortName(row),name)
  }
  assert.deepEqual(codes(filterStockDirectory('Ｓｐｃｘ')),['SPCX'])
  assert.deepEqual(codes(filterStockDirectory('Space Exploration Technologies')),['SPCX'])
})

test('direct opens capture visible rows at selection and discard stale favorites on each entry',()=>{
  const store=createBoardState(),entry='visit'
  let current={...settings,column:'trend',sort:'code'},items=['AAPL','NVDA','TSLA','TSM']
  const search=()=>boardSearch({store,entry,settings:current,source,favorites:items,
    rows:boardRows(source,current,items),update:value=>{current=value}})
  search().open('NVDA')
  assert.deepEqual(store.get(entry).order,items)
  items=items.filter(s=>s!=='NVDA')
  search().open('AAPL')
  assert.deepEqual(store.get(entry).order,items)
  assert.equal(boardSteps(store.get(entry).order,'TSLA').next,'TSM')
  assert.equal(search().inScope('AMD'),false)
  search().open('AMD')
  assert.deepEqual(current,{...initialBoard,sort:'code',column:'trend'})
  assert.deepEqual(store.get(entry).order,[...instruments].sort().concat('000660.KS'))
  assert.equal(search().open('UNKNOWN'),false)
  assert.equal(store.get('other'),undefined)
})

test('search filter preserves scope, direct open outside the empty result explicitly uses all',()=>{
  const store=createBoardState(),entry='list'
  let current={...initialBoard,filter:'etf',sort:'volume',direction:-1}
  const search=()=>boardSearch({store,entry,settings:current,source,favorites:[],
    rows:boardRows(source,current,[]),update:value=>{current=value}})
  search()('TSLA')
  assert.deepEqual(current,{...initialBoard,filter:'etf',query:'TSLA',sort:'volume',direction:-1})
  assert(!search().inScope('TSLA'))
  search().open('TSLA')
  assert.equal(current.query,'')
  assert.equal(current.filter,'all')
  assert.deepEqual(store.get(entry).order,codes(boardRows(source,current,[])).concat('000660.KS'))
})

test('held ordering and reference-only items never become extra market neighbors',()=>{
  const store=createBoardState(),entry='list'
  const rows=boardRows(source,settings,['AAPL','NVDA','TSLA']).reverse()
  const snapshot=boardSearch({store,entry,settings,source,favorites,rows,update:assert.fail})
  snapshot.open('NVDA')
  rows.reverse()
  const {order}=store.get(entry)
  assert.deepEqual(order,['TSLA','NVDA','AAPL','000660.KS'])
  assert.equal(boardSteps(order,'000660.KS'),null)
  assert.deepEqual(boardSteps(order,'NVDA',['TSLA','AAPL']),{position:'—',count:2,previous:'TSLA',next:'AAPL'})
  assert.equal(boardSteps(order,'AAPL',['TSLA','AAPL']).previous,'TSLA')
  assert.equal(boardSteps(order,'NVDA',[]),null)
})

test('regular trades map to exact endpoints, intermediate positions or a flat midpoint',()=>{
  for(const [price,position] of [[20,0],[21,12.5],[24,50],[26,75],[28,100]])
    assert.equal(rangePosition({price,low:20,high:28},'regular'),position)
  assert.equal(rangePosition({price:1.11,low:1,high:1.11},'regular'),100)
  assert.equal(rangePosition({price:15.25,low:15.25,high:15.25},'regular'),50)
})

test('an out-of-range price is never clamped to an endpoint, including a flat range',()=>{
  for(const price of [19.99,28.01])assert.equal(rangePosition({price,low:20,high:28},'regular'),null)
  assert.equal(rangePosition({price:20.01,low:20,high:20},'regular'),null)
  assert.equal(rangePosition({price:21,low:22,high:20},'regular'),null)
})

test('range markers exclude other sessions and missing, nonnumeric or nonpositive inputs',()=>{
  const row={price:21,low:20,high:28}
  for(const session of ['pre','post','closed','unknown','REGULAR',null,undefined])
    assert.equal(rangePosition(row,session),null)
  for(const field of Object.keys(row)){
    for(const invalid of [null,undefined,NaN,Infinity,-Infinity,'21',false,0,-1])
      assert.equal(rangePosition({...row,[field]:invalid},'regular'),null,field+' '+String(invalid))
  }
  assert.equal(rangePosition({price:0,high:0,low:0},'regular'),null)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {candleMetrics} from '../ui/stockResearch/candleMetrics.js'

const source=JSON.parse(readFileSync(new URL('../content/stock-iex-start.json',import.meta.url)))
const row={time:'2026-12-18T14:30:00.000000Z',open:100,high:113,low:91,close:105,volume:123456}

test('open-based change, percent and amplitude ignore the previous close, including extended sessions',()=>{
  const data=candleMetrics({...row,session:'overnight',previousClose:30})
  assert.deepEqual(data,{time:'2026-12-18 09:30',status:'',open:'100.00',high:'113.00',low:'91.00',
    close:'105.00',change:'+5.00',percent:'+5.00%',amplitude:'22.00%',tone:'up',volume:'123,456 股',amount:'—'})
  const down=candleMetrics({...row,open:137.5,high:137.5,low:136.31,close:136.34})
  assert.equal(down.tone,'down')
  assert.deepEqual([down.change,down.percent,down.amplitude],['-1.16','-0.84%','0.87%'])
  const flat=candleMetrics({...row,close:100,volume:0})
  assert.deepEqual([flat.tone,flat.change,flat.percent,flat.volume],['flat','0.00','0.00%','0 股'])
})

test('real offline minute samples keep exact prices and share counts, never estimate dollar turnover',()=>{
  for(const symbol of ['AAPL','NVDA']){
    const bars=source[symbol].history.bars
    assert.ok(bars.length)
    for(const b of bars){
      const result=candleMetrics(b)
      for(const key of ['open','high','low','close'])assert.equal(Number(result[key].replaceAll(',','')),b[key])
      assert.equal(result.volume,b.volume.toLocaleString('en-US')+' 股')
      assert.equal(result.amount,'—')
    }
  }
  const tiny=candleMetrics({...row,open:100.0001,close:100.0002,volume:987654321})
  assert.equal(tiny.change,'+0.0001')
  assert.notEqual(tiny.percent,'+0.00%')
  assert.equal(tiny.volume,'987,654,321 股')
})

test('New York wall clock uses the observed instant, including overnight dates and daylight saving time',()=>{
  for(const [time,expected] of [
    ['2026-07-07T00:30:00Z','2026-07-06 20:30'],
    ['2026-12-18T01:30:00Z','2026-12-17 20:30'],
    ['2026-03-09T13:30:00.000Z','2026-03-09 09:30'],
    ['2026-11-02T14:30:00Z','2026-11-02 09:30'],
    ['2026-12-18T14:30:09Z','2026-12-18 09:30:09']
  ]){
    const sample={...row,time,tradingDate:'2026-12-18'}
    assert.equal(candleMetrics(sample).time,expected)
    for(const bucket of ['1日','1周','1月'])assert.equal(candleMetrics(sample,bucket).time,expected.slice(0,10))
  }
  assert.equal(candleMetrics({...row,time:'invalid'}).time,'—')
})

test('incomplete and provisional rows clearly suppress open-based calculations',()=>{
  for(const flag of ['provisional','formingTrade','inProgress','coverageLag','slotsMissing','unusableCloseFraction']){
    const r=candleMetrics({...row,[flag]:true})
    assert.ok(r.status)
    assert.deepEqual([r.change,r.percent,r.amplitude,r.tone],['—','—','—','flat'])
    if(flag==='provisional')assert.deepEqual([r.open,r.high,r.low,r.close,r.volume],['—','—','—','105.00','—'])
  }
  for(const invalid of [{open:0},{high:99},{low:Infinity},{close:null}]){
    const r=candleMetrics({...row,...invalid})
    assert.deepEqual([r.change,r.percent,r.amplitude],['—','—','—'])
  }
  for(const volume of [null,-1,.5,Infinity,Number.MAX_SAFE_INTEGER+1])assert.equal(candleMetrics({...row,volume}).volume,'—')
  assert.equal(candleMetrics({...row,shortSessionTail:true}).change,'+5.00')
})

test('candle info keeps the real timestamp and anchors opposite the selected x coordinate',async()=>{
  const {outputFiles:[compiled]}=await build({bundle:true,write:false,format:'esm',target:'es2022',
    entryPoints:[fileURLToPath(new URL('../ui/stockResearch/candleInfo.jsx',import.meta.url))]})
  const {createCandleInfo}=await import('data:text/javascript;base64,'+Buffer.from(compiled.text).toString('base64'))
  const Info=createCandleInfo({createElement:(type,props,...children)=>({type,props,children})})
  assert.equal(Info({row:null,x:0}),null)
  for(const [session,title] of Object.entries({overnight:'夜盘',pre:'盘前',regular:'盘中',post:'盘后'})){
    const node=Info({row:{...row,session},x:0}).children.find(el=>el?.props?.className==='candle-units')
    assert.equal(node.children[1].props['data-candle-session'],session)
    assert.equal(node.children[1].children[0],title)
  }
  for(const x of [0,.49,.5,.8,1]){
    const {props}=Info({row,x})
    assert.equal(props['data-bucket-time'],row.time)
    assert.equal(props['data-side'],x<.5?'right':'left')
    assert.equal(props.style['--candle-space'],Math.max(x,1-x))
    assert.match(props['aria-label'],/本根开盘价/)
  }
})

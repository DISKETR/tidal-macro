import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import source from '../content/cpi-evidence.json' with {type:'json'}
import {events} from '../lib/events.ts'
import {candleSeries} from '../ui/candles.js'
import {marketWindow} from '../ui/cpi.js'
import {withWeekEvidence,withWeekRecord} from '../ui/cpiWeek.js'

const raw=readFileSync('public/index.html','utf8').split('var ty=')[1].split('};')[0]+'}'
const replay=JSON.parse(raw.replace(/([{,])(\w+):/g,'$1"$2":'))
const evidence=withWeekEvidence(source)
const n=10080
const event=id=>events.find(e=>e.id===id)
const end=e=>Date.parse(e.iso)+n*60000

// Digests of JSON arrays from all 20,160 Binance spot minutes per case,
// grouped independently as 40 consecutive 504-minute OHLC bins.
for (const [id,prefix,price,hash] of [
  ['dec26',26,43400.82,'0e71d298fdf5e14216d69bab6ccf8e586653c176ebe0f9c990fde9406292c935'],
  ['nov26',24,45601.82,'77d7d6df5de09ddbfc03c677d885a4cf829aa77824f27a319e74ffde3f078096'],
]) {
  test(id+' joins the original prefix only at the disclosed seven-day close',()=>{
    const e=event(id),original=replay[id],at=end(e)
    for (const [time,opened] of [[at,false],[at-1,true],[NaN,true],[Infinity,true],[at,'false']]) {
      assert.equal(withWeekRecord(e,original,time,opened),original)
    }
    const record=withWeekRecord(e,original,at,true)
    assert.equal(original.marks[n].to,null)
    assert.equal(original.marks[n].candles.length,prefix)
    assert.equal(record.marks[240],original.marks[240])
    assert.equal(record.marks[n].to,price)
    assert.equal(withWeekRecord(e,record,at,true),record)
    const bars=candleSeries(e,record,n,at,true,evidence)
    assert.equal(bars.length,40)
    assert.equal(bars.at(-1).end,at)
    assert.equal(bars.at(-1).close,price)
    assert.equal(createHash('sha256').update(JSON.stringify(bars.map(b=>b.row))).digest('hex'),hash)
    assert.equal(candleSeries(e,record,n,at,false,evidence).length,20)
    assert.equal(marketWindow(e,record,n,at,false,evidence).to,undefined)
    assert.equal(marketWindow(e,record,n,at-1,true,evidence).to,undefined)
    assert.equal(marketWindow(e,record,n,at,true,evidence).to.value,price)
    for (const offset of [-n,0,n]) {
      const [stamp,value]=evidence.cases[id].BTCUSDT[offset]
      assert.equal(Date.parse(stamp),Date.parse(e.iso)+(offset-1)*60000)
      assert.equal(value,record.marks[n][offset===0?'base':offset===n?'to':'from'])
      assert.match(evidence.archives['BTCUSDT-1m-'+stamp.slice(0,10)],/^[a-f0-9]{64}$/)
    }
  })
}

test('reject a shifted release, revised boundary, incomplete prefix or conflicting archive',()=>{
  const e=event('nov26'),at=end(e)
  for (const change of [
    r=>r.iso=e.iso.slice(0,10)+'T13:31Z',
    r=>r.marks[n].base++,
    r=>r.marks[n].candles.at(-1)[2]++,
    r=>r.marks[n].candles.splice(3,1),
    r=>r.marks[n].candles[2][0]++,
    r=>r.marks[n].to=1,
  ]) {
    const r=structuredClone(replay.nov26)
    change(r)
    assert.equal(withWeekRecord(e,r,at,true),r)
  }
  const revised=structuredClone(source)
  revised.archives['BTCUSDT-1m-2026-12-10']='0'.repeat(64)
  assert.equal(withWeekEvidence(revised),revised)
  assert.equal(source.cases.nov26.BTCUSDT[n],undefined)
  assert.equal(source.cases.nov26.ETHUSDT,undefined)
})

test('December CPI ETH control uses the last completed spot minute at every cutoff',()=>{
  const e=event('nov26')
  const record=withWeekRecord(e,replay.nov26,end(e),true)
  for (const [span,value] of [[5,1468.11],[60,1472.96],[240,1474.79],[1440,1450.29],[n,1440.62]]) {
    const at=Date.parse(e.iso)+span*60000
    const {ethBase,ethTo}=marketWindow(e,record,span,at,true,evidence)
    assert.equal(ethBase.value,1478.93)
    assert.equal(ethTo.value,value)
    assert.equal(Date.parse(ethTo.stamp),at-60000)
    assert.match(ethTo.url,/\/spot\/daily\/klines\/ETHUSDT\/1m\//)
    assert.equal(marketWindow(e,record,span,at-1,true,evidence).ethTo,undefined)
    assert.equal(marketWindow(e,record,span,at,false,evidence).ethTo,undefined)
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {STOCK_CODES} from '../ui/stockDirectory.js'
import {parseStockArchive,intervals} from '../ui/stockResearch/archive.mjs'
const data=JSON.parse(readFileSync(new URL('../content/stock-display-archive.json',import.meta.url)))
const asOf=Date.parse(data.retrieved)
const archive=parseStockArchive(data,asOf)
const one=changes=>({...data,panels:{NVDA:{...data.panels.NVDA,...changes}}})
test('historical display is limited to the fixed American securities, missing US data stays missing',()=>{
  assert.deepEqual(Object.keys(data.panels).sort(),STOCK_CODES.filter(x=>x!=='000660.KS').sort())
  assert.equal(archive.priced,29)
  for(const s of ['A','000660.KS','__proto__','nvda','NVDA/..'])assert.equal(archive.find(s),null)
  assert.equal(parseStockArchive({...data,panels:{'000660.KS':data.panels.SKHY}},asOf),null)
  assert.equal(parseStockArchive(one({tag:null}),asOf).find('NVDA').tag,null)
  assert.equal(parseStockArchive(one({images:{}}),asOf).find('NVDA').volume,null)
  assert.equal(parseStockArchive({...data,version:2},asOf),null)
})
test('raw feed fields, arbitrary URL, HTML, untrusted timestamps and future captures never supply prices',()=>{
  for(const extra of [{price:1},{p:2},{trades:[]},{open:1,high:2},{auth:'none'}])assert.equal(parseStockArchive(one(extra),asOf),null)
  for(const extra of [{tag:'https://invalid.test/s.svg'},{tag:'<svg/>'},{stamp:'not a date'},{stamp:data.retrieved},{type:'live'},{stamp:'2026-01-01T12:30:30Z'}])
    assert.equal(parseStockArchive(one(extra),asOf).find('NVDA').tag,null)
  assert.equal(parseStockArchive(data,asOf-180000),null)
  assert.equal(parseStockArchive(one({images:{'1m':'javascript:illegal'}}),asOf).find('NVDA').images['1m'],undefined)
})
test('provenance stays attached to every raster and all 4 periods match a known symbol',()=>{
  const periods=intervals.map(([id])=>id).sort()
  for(const s of Object.keys(data.panels)){
    const row=archive.find(s)
    assert.ok(['盘后成交','交易中心收盘'].includes(row.kind))
    assert.equal(row.stamp,data.panels[s].stamp)
    assert.match(row.time,/^\d\d:\d\d:\d\d$/)
    assert.deepEqual(Object.keys(row.images).sort(),periods)
    for(const b of [row.tag,row.volume,...Object.values(row.images)]){
      const bytes=Buffer.from(b,'base64')
      assert.equal(bytes.toString('ascii',0,4),'RIFF')
      assert.equal(bytes.toString('ascii',8,16),'WEBPVP8L')
      assert.equal(bytes.readUInt32LE(4),bytes.length-8)
      assert.equal(bytes.toString('base64'),b)
    }
  }
})

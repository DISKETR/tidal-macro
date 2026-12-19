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

import {createStockFrames} from '../ui/stockResearch/archive.mjs'
const synchronized={...data,version:2,through:data.end}
test('Mac image refresh is independent from macro time, never rolls back or pollutes the offline frame',()=>{
  const store=createStockFrames(data)
  let notices=0
  const off=store.subscribe(()=>notices++)
  assert.equal(store.accept(synchronized,asOf),true)
  assert.equal(store.accept(synchronized,asOf),false)
  assert.equal(store.get().synced,true)
  assert.equal(store.get().through,'16:00')
  assert.equal(store.get().find('NVDA').tag,data.panels.NVDA.tag)
  assert.equal(store.accept({...synchronized,retrieved:new Date(asOf-10000).toISOString()},asOf),false)
  assert.equal(store.accept({...synchronized,retrieved:new Date(asOf+10000).toISOString(),through:'14:00:00'},asOf),false)
  assert.equal(store.accept(undefined,asOf),false)
  assert.equal(notices,1)
  off()
  assert.equal(store.accept({...synchronized,retrieved:new Date(asOf+10000).toISOString()},asOf+10000),true)
  assert.equal(notices,1)
})
test('invalid image headers, unknown time windows and wrong session labels are suppressed',()=>{
  const refresh=flags=>({...synchronized,panels:{NVDA:{...data.panels.NVDA,...flags}}})
  assert.equal(parseStockArchive(refresh({tag:'UklGR'+('A'.repeat(63))}),asOf).find('NVDA').tag,null)
  assert.equal(parseStockArchive({...synchronized,through:'09:30:00'},asOf),null)
  assert.equal(parseStockArchive({...synchronized,through:'16:01:00'},asOf),null)
  assert.equal(parseStockArchive(refresh({type:'regular'}),asOf).find('NVDA').tag,null)
  assert.equal(parseStockArchive(refresh({type:'centerClose',stamp:'2026-12-18T15:00:02Z'}),asOf).find('NVDA').tag,null)
})
test('synthetic regular-session boundary: no immature bars, missing prices never filled with closes',()=>{
  const retrieved='2026-12-18T16:16:07.000Z',now=Date.parse(retrieved)
  const frame={...synchronized,through:'11:01:00',retrieved,panels:{NVDA:{...data.panels.NVDA,type:'regular',stamp:'2026-12-18T16:00:58Z'}}}
  const result=parseStockArchive(frame,now)
  assert.equal(result.find('NVDA').kind,'盘中成交')
  assert.equal(result.complete,false)
  assert.equal(parseStockArchive({...frame,through:'11:02:00'},now),null)
  for(const stamp of ['2026-12-18T15:59:07Z','2026-12-18T16:01:08Z']){
    const bad={...frame,panels:{NVDA:{...frame.panels.NVDA,stamp}}}
    assert.equal(parseStockArchive(bad,now).find('NVDA').tag,null)
  }
})

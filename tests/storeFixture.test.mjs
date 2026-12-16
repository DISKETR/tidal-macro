import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {storeFixture} from './storeFixture.mjs'

const old='2026-12-16T03:00:00.000Z'
const recent='2026-12-16T03:15:00.000Z'
const bytes=value=>Buffer.from(JSON.stringify(value,null,2)+'\n')
const names=['market','news','calendar','report']
const raw={
  market:bytes({asOf:old,series:{}}),news:bytes({checked:old,items:[{title:'初稿'}]}),
  calendar:bytes({checked:old,items:[]}),report:bytes({reports:[{title:'历史'}]})
}
const base='http://127.0.0.1:24519/tidal-macro/'
const sha=b=>createHash('sha256').update(b).digest('hex')

test('fixture version and release digest bind the exact bytes including unchanged file formatting',()=>{
  const fixture=storeFixture({raw,meta:{built:recent}})
  const first=JSON.parse(fixture.body('version'))
  const verify=version=>{
    assert.equal(version.hash,sha(Buffer.concat(names.map(fixture.body))))
    assert.deepEqual(version.files,Object.fromEntries(names.slice(0,-1).map(k=>[k,sha(fixture.body(k))])))
    assert.equal(version.reportHash,sha(fixture.body('report')))
    assert.equal(version.built,recent)
  }
  verify(first)
  assert.deepEqual(fixture.body('market'),raw.market)
  fixture.set('news',{checked:old,items:[{title:'同时间的新内容'}]})
  const second=JSON.parse(fixture.body('version'))
  verify(second)
  assert.equal(second.newsAt,first.newsAt)
  assert.notEqual(second.files.news,first.files.news)
  assert.notEqual(second.hash,first.hash)
  assert.equal(second.reportHash,first.reportHash)
  fixture.set('market',{asOf:recent,series:{}})
  const third=JSON.parse(fixture.body('version'))
  assert.equal(third.marketAt,recent)
  assert.equal(third.freshAt,old)
  verify(third)
  fixture.reset('news')
  fixture.reset('market')
  assert.deepEqual(JSON.parse(fixture.body('version')),first)
  fixture.setBuilt(new Date(Date.parse(recent)+1000).toISOString())
  const republished=JSON.parse(fixture.body('version'))
  assert.equal(republished.hash,first.hash)
  assert.equal(republished.reportHash,first.reportHash)
  assert(republished.built>first.built)
})

test('only the intended local store requests are routed, preserving deliberate errors or untouched responses',async()=>{
  const fixture=storeFixture({raw,meta:{built:old}})
  fixture.set('report',{reports:[{title:'新一期'}]})
  let testUrl,handle
  await fixture.install({route:(match,callback)=>{testUrl=match;handle=callback}},base)
  const send=name=>{
    const url=new URL('store/'+name+'.json?test=1',base)
    assert(testUrl(url))
    return handle({request:()=>({url:()=>String(url)}),fulfill:v=>v,fallback:()=>null})
  }
  assert.equal(send('market'),null)
  assert.equal(send('report').body,fixture.body('report'))
  assert.equal(send('version').body,fixture.body('version'))
  assert.equal(testUrl(new URL('https://example.invalid/tidal-macro/store/version.json')),false)
  assert.equal(testUrl(new URL('store/not-published.json',base)),false)
  assert.equal(testUrl(new URL('/another/store/version.json',base)),false)
  const prior=fixture.body('report')
  fixture.set('report',{reports:[{title:'再一期'}]})
  assert.match(prior.toString(),/新一期/)
  assert.match(fixture.body('report').toString(),/再一期/)
})

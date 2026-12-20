import test from 'node:test'
import assert from 'node:assert/strict'
import {newsCoverage} from '../ui/newsCoverage.js'

const feed={sources:{BLS:{ok:false},BEA:{ok:true,count:0},SEC:{ok:false,at:'2026-12-12T08:00:00Z'},other:{}},
  items:[{source:'BLS'}]}

test('historical headlines do not override failed subscriptions or implicate other sources',()=>{
  assert.match(newsCoverage(feed,'synced'),/BLS、SEC 本批未更新.*历史收录.*不代表最新/)
  assert.match(newsCoverage(feed,'synced','BLS'),/^BLS 本批未更新/)
  assert.equal(newsCoverage(feed,'synced','BEA'),'')
  assert.equal(newsCoverage(feed,'synced','other'),'')
  assert.equal(newsCoverage({},'synced'),'')
  assert.equal(newsCoverage({sources:{BLS:{ok:true}}},'synced'),'')
})

test('a retained or pending snapshot cannot confirm a new fetch failure',()=>{
  for (const state of ['pending','local']) assert.doesNotMatch(newsCoverage(feed,state),/本批未更新/)
  assert.doesNotMatch(newsCoverage(feed,'pending'),/BLS|SEC/)
  assert.match(newsCoverage(feed,'local'),/保留快照.*BLS、SEC.*历史收录/)
  assert.match(newsCoverage(feed,'local','BEA'),/快照/)
})

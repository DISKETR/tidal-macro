import assert from 'node:assert/strict'
import test from 'node:test'
import {events} from '../lib/events.ts'
import {reviewStory} from '../lib/news.js'
import {newsDepth,newsDepthOptions} from '../ui/newsDepth.js'

const cpi=events.find(item=>item.id==='cpi26')
const pce=reviewStory({source:'BEA',topic:'pce',iso:'2026-11-25T13:30:00Z',
  raw:'Personal Income and Outlays, October 2026',
  url:'https://www.bea.gov/news/2026/personal-income-and-outlays-october-2026'})
const now=Date.parse(pce.iso)
const media={source:'CoinDesk',raw:'Markets await the FOMC',score:4,
  url:'https://www.coindesk.com/markets/',iso:pce.iso}

test('P9-139: options and labels expose no result, estimate or replay content',()=>{
  const stories=[cpi,pce,media,{...media,score:3}]
  const expected=[
    {id:'event',label:'内置事件'},{id:'release',label:'发布研究'},
    {id:'analysis',label:'条件推演'},{id:'headline',label:'仅标题'}
  ]
  assert.deepEqual(newsDepthOptions,expected)
  assert.deepEqual(stories.map(story=>newsDepth(story,now)),expected)
})

test('P9-139: event route requires verified identity, title and published facts',()=>{
  for (const id of ['cpi26','dec26']) {
    const story=events.find(item=>item.id===id)
    const at=Date.parse(story.iso)
    assert.equal(newsDepth({...story,score:1},at).id,'event')
    for (const patch of [{source:'BEA'},{url:pce.url},{iso:'2020-01-01T00:00Z'},
      {topic:'other'},{title:'other'},{result:undefined},{result:'wrong'},{id:'other'}]) {
      assert.equal(newsDepth({...story,...patch},at).id,'headline')
    }
  }
  const scheduled=events.find(item=>item.id==='ppi12')
  assert.equal(newsDepth({...scheduled,result:'wrong'},Date.parse(scheduled.iso)).id,'headline')
  assert.equal(newsDepth({...pce,id:'bea-pce-2026-11-25'},now).id,'headline')
})

test('P9-139: release takes precedence over analysis only for the matching edition',()=>{
  for (const score of [1,5]) {
    const story={...pce,score,iso:'2026-11-25T21:30+08:00'}
    assert.equal(newsDepth(story,now).id,'release')
    for (const patch of [{source:'BLS'},{topic:'gdp'},{url:pce.url+'?x'},
      {iso:'2026-11-25T13:29Z'},{raw:'Personal Income and Outlays, September 2026'}]) {
      assert.equal(newsDepth({...story,...patch},now).id,score===5?'analysis':'headline')
    }
  }
  assert.equal(newsDepth({...media,raw:'  ',score:5},now).id,'headline')
})

test('P9-139: no evidence label before publication or when time is unverified',()=>{
  for (const story of [cpi,pce,media]) {
    const at=Date.parse(story.iso)
    for (const time of [at-1,NaN,Infinity,undefined]) {
      assert.equal(newsDepth(story,time).id,'headline')
    }
    assert.equal(newsDepth({...story,iso:'2026-02-30T12:00Z'},now).id,'headline')
  }
  assert.equal(newsDepth(null,now).id,'headline')
})

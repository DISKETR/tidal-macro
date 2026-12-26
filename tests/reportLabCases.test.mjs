import test from 'node:test'
import assert from 'node:assert/strict'
import {version} from '../ui/version.js'
import {parseResearchAnswer} from '../ui/reportLab.js'
import {researchCases} from '../ui/reportLabCases.js'

// Fixed public issue digests and their admitted observations. Never substitute
// the current site's rolling publication for these two editions.
const records=[
  {
    issued:'2026-12-23T15:58:57.122Z',
    hash:'0a2b73b5088bc8358330b933b148ddf56c46748bdabe05cc6419ac96c06ae92a',
    rows:[
      ['btc','比特币','46,271.68','USD','-3.57%','2026-12-23','2026-12-23T15:43:01Z'],
      ['eth','以太坊','1,487.15','USD','-3.74%','2026-12-23','2026-12-23T15:42:57Z'],
      ['nasdaq','纳斯达克综合','24,823.27','点','+0.31%','2026-12-23','2026-12-23T15:43:02Z'],
      ['spx','标普 500','7,327.57','点','+0.13%','2026-12-23','2026-12-23T15:43:04Z'],
      ['gold','黄金期货','3,594.00','USD/盎司','-0.37%','2026-12-23','2026-12-23T15:33:05Z'],
      ['usd','美元指数 DXY','106.43','点','+0.29%','2026-12-23','2026-12-23T15:33:05Z'],
      ['us10y','美国10年期国债收益率','5.02%','%','0.00 bp','2026-12-22','2026-12-22'],
      ['vix','VIX','17.02','点','-1.90%','2026-12-23','2026-12-23T15:28:01Z'],
    ]
  },
  {
    issued:'2026-12-25T15:58:23.661Z',
    hash:'da52908d465163eeb8d58ed0a8ef44ba58469ef92199fb157402684bef0e5059',
    rows:[
      ['btc','比特币','49,273.07','USD','+0.17%','2026-12-25','2026-12-25T15:42:31Z'],
      ['eth','以太坊','1,567.45','USD','+0.48%','2026-12-25','2026-12-25T15:42:35Z'],
      ['nasdaq','纳斯达克综合','25,187.15','点','+0.63%','2026-12-24','2026-12-24T19:15:59Z'],
      ['spx','标普 500','7,430.93','点','+0.71%','2026-12-24','2026-12-24T21:00:00Z'],
      ['gold','黄金期货','3,646.70','USD/盎司','+0.78%','2026-12-24','2026-12-24T18:44:57Z'],
      ['usd','美元指数 DXY','106.06','点','-0.29%','2026-12-24','2026-12-24T23:04:34Z'],
      ['us10y','美国10年期国债收益率','5.04%','%','+1.00 bp','2026-12-24','2026-12-24'],
      ['vix','VIX','14.82','点','-5.48%','2026-12-24','2026-12-24T18:15:00Z'],
    ]
  },
]
const tasks=records.map(({hash,rows,issued})=>{
  const facts=rows.map(([key,name,value,unit,move,date,asOf])=>({key,name,value,unit,move,date,asOf}))
  return {id:version('report-lab-v1',[hash,facts]),facts,issued}
})

test('each retrospective binds to its signed issue and admitted figures, never to the day alone',()=>{
  assert.equal(researchCases.length,2)
  for(const task of tasks){
    const sample=researchCases.find(c=>c.id===task.id)
    assert(sample,task.issued)
    const text=JSON.stringify(sample)
    assert.deepEqual(parseResearchAnswer(text,task),sample)
    assert.equal(sample.views.length,2)
    for(const view of sample.views){
      const cited=view.refs.map(key=>task.facts.find(f=>f.key===key))
      assert.equal(new Set(cited.map(f=>f.date)).size,1)
      assert(cited.every(f=>Date.parse(f.asOf)<=Date.parse(task.issued)))
      assert.equal(new Set([view.inference,view.confirm,view.refute,view.limit]).size,4)
    }
    const other=tasks.find(t=>t.id!==task.id)
    assert.throws(()=>parseResearchAnswer(text,other))
    const changed=version('report-lab-v1',[other.id,task.facts])
    assert.throws(()=>parseResearchAnswer(text,{...task,id:changed}))
    const missing=task.facts.filter(f=>f.key!==sample.views[0].refs[0])
    assert.throws(()=>parseResearchAnswer(text,{...task,facts:missing}))
  }
})

test('keep equity and crypto windows separate when their observation days differ',()=>{
  const views=tasks.map(t=>researchCases.find(c=>c.id===t.id).views)
  assert.deepEqual(views[0].map(v=>v.refs),[['btc','eth','nasdaq','spx'],['usd','gold']])
  assert.deepEqual(views[1].map(v=>v.refs),[['eth','btc'],['spx','nasdaq','vix']])
  assert.match(views[1][1].inference,/前一交易日/)
  assert.match(views[1][1].limit,/早于当期币价/)
  assert.match(views[0][0].limit,/尚未收盘/)
})

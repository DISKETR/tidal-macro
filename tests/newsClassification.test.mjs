import test from 'node:test'
import assert from 'node:assert/strict'
import {reviewStory,reviewArchive} from '../lib/news.js'
import {site,stories} from './site.mjs'

const binance="Binance responds to Coinbase's Armstrong: What looked like noise was actually progress in technology"
const crypto="Speculation isn't dying, it's relocating, crypto execs tell Coinbase CEO Armstrong"
const definition='It’s time to update the store-of-value definition in the age of AI and hacking'

test('reviewing a retained RSS title corrects its stale topic and score without rewriting the record',()=>{
  for (const [topic,score,lines] of [
    ['other',2,[binance,definition,'Xmstr','MSTR2','MSTRategy','microstrategyx','deficit','indefinite',
      'Trading strategy buys shares','Strategy raises questions', 'Strategy raises 5 concerns','corporate cuts']],
    ['btc',3,[crypto,'Armstrong on bitcoin','看DeFi协议']],
    ['mstr',4,['NASDAQ:MSTR','持有$mstr股份','MicroStrategy’s results','Strategy buys more bitcoin',
      'Strategy sells 120 BTC', 'Strategy buys back preferred shares','Saylor’s Strategy raises $1 billion','Strategy raises capital']],
    ['oi',4,['Armstrong says Bitcoin open interest falls']],
    ['funding',4,['MSTR funding rates']],
    ['fed',5,['MSTR shares after FOMC statement']],
    ['corporate',2,['MSTR insolvency']],
    ['etf',4,['Bitcoin ETF and MSTR']],
  ]) for (const raw of lines) {
    const item=Object.freeze({...stories[0],raw,title:'旧译',topic:topic==='mstr'?'other':'mstr',score:topic==='mstr'?2:4})
    const story=reviewStory(item)
    assert.deepEqual([story.topic,story.score],[topic,score],raw)
    for (const key of ['raw','source','url','iso']) assert.equal(story[key],item[key])
    assert.deepEqual(reviewStory(story),story)
  }
})

test('source priority survives ticker mentions and malformed old tags',()=>{
  for (const [source,raw,topic,score] of [
    ['SEC','MSTR asks whether to file','sec',1],['SEC','MSTR and Ether','sec',3],
    ['欧洲央行','Monetary policy decisions','ecb',4],['联储讲话','Strategy buys bitcoin','speech',3],
    ['美联储','FOMC statement','fed',5],['BLS','Consumer Price Index','cpi',5],
  ]) {
    const story=reviewStory({source,raw,topic:'mstr',score:4})
    assert.deepEqual([story.topic,story.score],[topic,score],raw)
  }
})

test('new daily report ranks the corrected items, preserving originals and previously issued rows',()=>{
  const feed=[binance,crypto,definition,'MicroStrategy buys 10 BTC','Strategy raises capital']
    .map((raw,i)=>({...stories[i],title:'旧译',raw,score:i<3?4:2,topic:i<3?'mstr':'other'}))
  const {read,cleanup}=site(null,feed)
  try {
    const report=read('report').reports[0]
    const rows=report.sections[1].rows
    assert.deepEqual(rows.map(r=>r.links[0].url),[3,4,1,0,2].map(i=>feed[i].url))
    for (const [i,score] of [2,3,2,4,4].entries()) {
      const row=rows.find(r=>r.links[0].url===feed[i].url)
      assert.ok(row.body.includes(score+'/5 重要度'))
      assert.ok(row.title===feed[i].raw || row.body.includes(feed[i].raw))
    }
    const snapshot=structuredClone(report)
    assert.deepEqual(reviewArchive(report,feed.map(s=>({...s,raw:'Later revision'}))),snapshot)
    assert.deepEqual(report,snapshot)
  } finally { cleanup() }
})

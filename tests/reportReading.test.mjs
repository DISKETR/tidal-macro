import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {reportReading} from '../ui/reportReading.js'

function entry(title,source='CoinDesk') {
  return Object.freeze({kind:'报道',title,
    body:'2026-12-26 10:00 北京时间 · '+source+' · 3/5 重要度 · 仅收录标题，全文待核验',
    links:Object.freeze([{name:'消息原文',url:'https://www.coindesk.com/'}])})
}

test('five dated report headlines receive distinct, conditional prompts without rewriting the issue',()=>{
  const cases=[
    ['Japan’s biggest power company sold its bitcoin miner business. An onsen may give it a second life.',/温泉/,'btc',/算力/,/转让/],
    ['Inside Venice, bitcoin pioneer Erik Voorhees’ $1 billion private AI company',/Venice/,'nasdaq',/收入/,/融资/],
    ['It’s time to update the store-of-value definition in the age of AI and hacking',/价值/,'btc',/黄金/,/黄金/],
    ['The SEC is breaking down the barriers between Wall Street and crypto',/华尔街/,'btc',/生效/,/征求意见/],
    ['Sanctioned Russian banking giant Sberbank rolls out bitcoin trading to all clients',/制裁/,'btc',/衍生品/,/合约/]
  ]
  for(const [raw,heading,id,check,challenge] of cases) {
    const row=entry(raw)
    const before=JSON.stringify(row)
    const reading=reportReading(row)
    assert.match(reading.translation,heading)
    assert.equal(reading.metric,id)
    assert.match(reading.signal,check)
    assert.match(reading.counterexample,challenge)
    assert.equal(JSON.stringify(row),before)
    // A newly generated issue may already have a translated headline.
    const translated={...row,title:reading.translation,body:row.body+' · 英文原题　'+raw}
    const saved=reportReading(translated)
    assert.equal(saved.translation,undefined)
    assert.equal(saved.untranslated,false)
    assert.equal(saved.signal,reading.signal)
  }
})

test('a rolling report uses its original level even when another update exists',()=>{
  const row=entry('Live updates: Bitcoin slips back to $46,000 as inflation data points to more rate hikes')
  const reading=reportReading(row)
  assert.match(reading.translation,/4\.6 万|46,000/)
  assert.doesNotMatch(reading.translation,/4\.7 万|47,000/)
  assert.equal(reportReading({...row,title:row.title+'?'}).translation,undefined)
  assert.equal(reportReading(entry(row.title,'BEA')).translation,undefined)
})

test('an unknown headline can give a reading hint but never claims a full translation',()=>{
  const unknown=reportReading(entry('Bitcoin question that remains unresolved'))
  assert.equal(unknown.translation,undefined)
  assert.equal(unknown.untranslated,true)
  assert.match(unknown.guide,/比特币/)
  assert.equal(reportReading(entry('Unclassified fragment')).guide,'')
  assert.equal(reportReading({kind:'事实',title:'暂无符合时间窗口的报道'}),undefined)
  assert.equal(reportReading(entry('')),undefined)
})

test('retained report editions and the embedded first issue remain byte-for-byte unchanged',()=>{
  for(const path of ['content/report-editions/136.json','content/report-editions/137.json','public/store/report.json']) {
    const file=JSON.parse(readFileSync(new URL('../'+path,import.meta.url)))
    const issue=file.reports?.[0] || file
    const snapshot=JSON.stringify(issue)
    const rows=issue.sections.find(section=>section.title==='重点消息').rows
    assert.equal(rows.length,5)
    for(const row of rows) {
      const aid=reportReading(row)
      assert(aid && !aid.untranslated)
      assert.match(aid.translation || row.title,/\p{Script=Han}/u)
    }
    assert.equal(JSON.stringify(issue),snapshot)
  }
})

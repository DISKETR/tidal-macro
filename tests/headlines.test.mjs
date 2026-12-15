import test from 'node:test'
import assert from 'node:assert/strict'
import {translateHeadline,headlineTerms} from '../lib/headlines.js'
import {reviewStory,reviewArchive} from '../lib/news.js'
import {bj} from '../lib/events.ts'
import {site,stories} from './site.mjs'

const live='Live news: bitcoin rebounds to $45,000 as dollar eyes eighth weekly gain'
const request='Kalshi asks SCOTUS not to step in yet: State of Crypto'
const state='Real Personal Consumption Expenditures by State and Real Personal Income by State'
const proposal='SEC Proposes Amendments to Reduce Burdens and Streamline Reporting of Securities Loans, Short Positions'

test('preserve direction, attribution, conditional wording, amounts and legal posture',()=>{
  for (const [source,raw,meaning] of [
    ['CoinDesk',live,/反弹至 \$45,000，美元有望连续第八周上涨/],
    ['CoinDesk',request,/Kalshi 请求美国最高法院暂勿介入/],
    ['CoinDesk','Bitcoin’s forced selling is over, says analyst who called the crash from $126,000',
      /\$126,000.*分析师称.*被迫抛售已经结束/],
    ['CoinDesk','Bitcoin rebounds toward $48,000 as it closes in on snapping nine-week slide',/逼近 \$48,000.*有望结束连续九周/],
    ['CoinDesk','A bitcoin miner scoops up $1.1 million in misplaced BTC after apparent transfer error',/疑似.*110 万美元/],
    ['CoinDesk','DeFi protocol collected $2.68 million in fees as a hack wiped out $9.9 million in its deposits',
      /损失 990 万美元存款.*收取 268 万美元费用/],
    ['CoinDesk','Bitcoin trades at 33% below its long-term trend, other assets are faring worse',/比长期趋势水平低 33%/],
    ['SEC',proposal,/提议.*证券借贷和空头头寸/],
    ['SEC','SEC Charges Nasdaq for Failure to Comply With Listing Rule in Its Review of Microcap IPO Applications',/指控纳斯达克.*未遵守/],
    ['联储讲话','Barr, Some Potential Financial Stability Implications of Artificial Intelligence',/Barr.*可能/],
    ['欧洲央行','Boris Vujčić: Interview with Kurier',/Boris Vujčić 接受 Kurier 采访/],
  ]) {
    assert.match(translateHeadline(source,raw),meaning)
    assert.equal(translateHeadline('Other',raw),undefined)
    assert.equal(translateHeadline(source,raw+' (corrected)'),undefined)
  }
})

test('an old substring label, ticker, source mismatch or unchanged URL cannot supply a translation',()=>{
  for (const [source,raw] of [
    ['CoinDesk',live.replace('rebounds to','slides below')],
    ['CoinDesk',request.replace('not ','')],
    ['CoinDesk',live.replace('45,000','45,001')],
    ['SEC',proposal.replace('Proposes','Withdraws')],
    ['美联储','Federal Reserve does not issue FOMC statement'],
    ['联储讲话','Cook, Opening Remarks'],
    ['欧洲央行','Boris Vujcic: Interview with Kurier'],
    ['BEA',state+' and Territory, 2025'],
    ['Other',request],
  ]) {
    const input={...stories[0],source,raw,title:'旧版概括'}
    const story=reviewStory(input)
    assert.equal(story.title,raw)
    assert.equal(story.raw,raw)
    assert.equal(story.iso,input.iso)
    assert.equal(story.url,input.url)
    assert.equal(story.source,source)
    assert.deepEqual(reviewStory(story),story)
  }
  for (const raw of [null,undefined,'  ',{}]) assert.equal(reviewStory({raw,title:'存档标题'}).title,'存档标题')
})

test('BEA years, geographic scopes and valid quarter ordinals stay distinct',()=>{
  const bea=raw=>translateHeadline('BEA',raw)
  assert.equal(bea(state+', 2025'),'美国 2025 年各州实际个人消费支出和实际个人收入')
  assert.equal(bea(state+' and Metropolitan Area, 2023'),'美国 2023 年各州实际个人消费支出，以及各州和都市区实际个人收入')
  assert.equal(bea('GDP, (Second Estimate) and Corporate Profits, 3rd Quarter 2026'),'美国 2026 年第 3 季度 GDP（第二次估算）和企业利润')
  for (const [i,ordinal] of ['1st','2nd','3rd','4th'].entries()) {
    assert.equal(bea('U.S. International Transactions, '+ordinal+' Quarter 2025'),'美国 2025 年第 '+(i+1)+' 季度 国际交易')
  }
  for (const bad of ['3th Quarter 2025','5th Quarter 2025','3rd Quarter 20','3rd Quarter 2025 revised','2025']) {
    assert.equal(bea('U.S. International Transactions, '+bad),undefined)
  }
  assert.equal(bea(state+', 1st Quarter 2025'),undefined)
  assert.equal(translateHeadline('BLS',state+', 2025'),undefined)
})

test('the dateline never supplies an unstated year or replaces a meeting date',()=>{
  const raw='Federal Reserve Board and Federal Open Market Committee release economic projections from the December 8-9 FOMC meeting'
  const input={source:'美联储',raw,title:'美联储发布经济与利率预测',iso:'2026-12-09T19:00:00Z'}
  const meeting=reviewStory(input)
  assert.match(meeting.title,/12 月 8 至 9 日 FOMC 会议的经济预测/)
  assert.doesNotMatch(meeting.title,/2026|利率/)
  assert.equal(bj(meeting.iso),'2026-12-10 03:00')
  assert.match(reviewStory({...input,raw:'Minutes of the Federal Open Market Committee, October 27-28, 2026'}).title,/10 月 27 至 28 日会议纪要/)
})

test('terms explain exact original tokens once and leave untranslated headlines and classifications alone',()=>{
  const raw='SEC, PCAOB and SEC discuss AI-powered research'
  const s=reviewStory({source:'SEC',raw,title:'片段概括',topic:'sec',score:1})
  assert.equal(s.title,raw)
  assert.equal(s.check,'')
  assert.equal(headlineTerms(s),'SEC 美国证券交易委员会 · PCAOB 美国公众公司会计监督委员会 · AI 人工智能')
  assert.equal(headlineTerms({raw:'Sec sec AIX SECTOR AT_SEC xPCAOB SEC2 $SEC 新SEC名 DeFiX',title:raw}),'')
  assert.equal(headlineTerms({raw:'OCC options',source:'CoinDesk'}),'')
  assert.equal(headlineTerms(stories[2]),'OCC 美国货币监理署')
  assert.equal(headlineTerms({raw,id:'event'}),'')
  assert.equal(headlineTerms({raw:undefined}),'')
})

test('report preserves the issue’s English originals and source links without borrowing later titles',()=>{
  const long='Market coverage '.repeat(14)+'has not resumed'
  const feed=[live,request,request.replace('not ',''),long,'x'.repeat(513)].map((raw,i)=>({
    ...stories[i],raw,title:'旧版概括'
  }))
  const {read,cleanup}=site(null,feed)
  try {
    const report=read('report').reports[0]
    for (const [i,item] of feed.entries()) {
      const row=report.sections[1].rows.find(row=>row.links[0]?.url===item.url)
      assert(row.body.includes(bj(item.iso)+' 北京时间 · CoinDesk'))
      assert.equal(row.body.includes('标题译文'),i<2)
      if (i<2) assert(row.body.endsWith('英文原题　'+item.raw))
      else assert(!row.body.includes('英文原题'))
      assert.equal(row.title,i===4?'标题过长，请查看消息原文':reviewStory(item).title)
    }
    const revised=feed.map(s=>({...s,raw:'Unrelated newer headline at the same URL'}))
    assert.deepEqual(reviewArchive(report,revised),report)
  } finally { cleanup() }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {translateHeadline,headlineTerms} from '../lib/headlines.js'
import {reviewStory,headlineStatus} from '../lib/news.js'

const live="Live updates: Bitcoin trading near $45,000, recovering from overnight plunge"
const enforcement="Federal Reserve Board announces termination of enforcement action with Allegiant United Holdings, LLC, Nano Financial Holdings, Inc., and Nano Banc"

test('reviewed headlines retain amounts, attribution, status of allegations and source boundaries',()=>{
  for (const [source,raw,meaning] of [
    ['CoinDesk',"Treasury's financial surveillance dragnet just hit a wall",/^观点｜.*金融监控.*阻力/],
    ['CoinDesk',"Kraken pulls backing from $345 million SPAC that relied on its crypto industry connections",/撤回.*3\.45 亿美元 SPAC/],
    ['CoinDesk',"Australia sold half its gold, and that makes bitcoin's future at central banks look shakier",/澳大利亚央行.*近一半黄金储备.*CoinDesk 认为/],
    ['CoinDesk',"Bitcoin users warned to move funds from older Ledger wallets after reports of stolen coins",/有报道称.*较旧 Ledger 钱包软件.*部分用户.*提醒/],
    ['CoinDesk',"Saylor's Strategy acknowledges mistakes: 'We did over-issue STRC'",/Strategy 公司承认失误.*过量发行了 STRC/],
    ['SEC',"SEC Charges Recently Extradited Russian National in $40 Million Fake CD Investment Scheme",/指控.*涉嫌.*4000 万美元.*虚假存单/],
    ['SEC',"SEC Charges Indianapolis-Based Backward Hat Capital and Its Co-Founders With $560 Million Dollar Offering Fraud and Obtains Emergency Relief",/指控.*涉嫌 5\.6 亿美元.*法院紧急救济/],
    ['SEC',"Two Entities Charged in $130 Million Fraud Scheme That Used False SEC Filings to Boost Investor Confidence",/两家实体被控.*1\.3 亿美元.*涉嫌/],
    ['SEC',"SEC Issues Exemptive Relief from Treasury Clearing Requirements for Certain Inter-Affiliate and Non-U.S. Repo Transactions",/部分关联企业间回购.*涉及非美国交易对手的部分回购.*美债清算豁免/],
    ['SEC',"SEC, FSA Hold Autumn Financial Regulatory Dialogue",/美国证监会与日本金融厅/],
    ['美联储',"Federal Reserve Board issues enforcement action with former employee of First Security Bancorp",/一名前雇员采取执法行动/],
    ['美联储',enforcement,/终止对.*Nano Banc 的执法行动/],
    ['美联储',"Federal Reserve Board announces pricing, effective January 1, 2027, for payment services the Federal Reserve Banks provide to banks and credit unions, and changes to streamline and adjust their check services",/支付服务.*2027 年 1 月 1 日生效.*支票服务/],
    ['联储讲话',"Bowman, Introductory Remarks",/鲍曼.*开场辞/],
    ['欧洲央行',"Philip R. Lane: The next decade of the EU’s economic governance framework: the role of independent fiscal institutions (IFIs)",/独立财政机构（IFIs）/],
  ]) {
    assert.match(translateHeadline(source,raw),meaning)
    assert.equal(translateHeadline('Other',raw),undefined)
    assert.equal(translateHeadline(source,raw+' (corrected)'),undefined)
  }
  assert.equal(translateHeadline('美联储',enforcement.replace('termination','initiation')),undefined)
})

test('a reused live URL is not a price, direction or translation key',()=>{
  const story=reviewStory({source:'CoinDesk',raw:live,title:'旧标题',url:'https://example.org/slides-below',iso:'2026-12-15T10:46:49Z'})
  assert.match(story.title,/回升.*\$45,000 附近/)
  assert.equal(story.raw,live)
  assert.match(headlineStatus(story),/标题译文 · 仅收录标题，全文待核验/)
  for (const raw of [live.replace('45,000','44,950'),live.replace('near','below'),live.replace('recovering','not recovering')]) {
    const changed=reviewStory({...story,raw})
    assert.equal(changed.title,raw)
    assert.equal(changed.url,story.url)
    assert.equal(changed.iso,story.iso)
    assert.doesNotMatch(headlineStatus(changed),/标题译文/)
    assert.match(headlineStatus(changed),/全文待核验/)
  }
})

test('BEA annual series keep national and territorial scopes separate from release dates',()=>{
  const bea=raw=>translateHeadline('BEA',raw)
  assert.equal(bea("Gross Domestic Product for Puerto Rico, 2023"),'波多黎各 2023 年国内生产总值')
  assert.equal(bea("Gross Domestic Product for the Commonwealth of the Northern Mariana Islands, 2021 and 2022"),'北马里亚纳群岛自由邦 2021 年和 2022 年国内生产总值')
  assert.equal(bea("Outdoor Recreation Economic Statistics, U.S. and States, 2025"),'美国 2025 年全国及各州户外休闲经济统计')
  assert.equal(bea('Outdoor Recreation Satellite Account, U.S. and States, 2024'),'美国 2024 年全国及各州户外休闲卫星账户')
  assert.equal(bea('Arts and Cultural Production Satellite Account, U.S. and States, 2023'),'美国 2023 年全国及各州艺术和文化生产卫星账户')
  assert.equal(bea('Marine Economy Satellite Account, 2022'),'美国 2022 年海洋经济卫星账户')
  assert.equal(bea('Outdoor Recreation Satellite Account, States, 2024'),undefined)
  assert.equal(bea('Marine Economy Satellite Account, 2022 and 2023'),undefined)
  assert.equal(bea('Gross Domestic Product for Puerto Rico, 2023 (Revised)'),undefined)
})

test('the glossary does not expand ambiguous agencies, common substrings or tickers',()=>{
  assert.equal(headlineTerms({raw:'SPAC CFO and CFO agree on MOU'}),'SPAC 特殊目的收购公司 · CFO 首席财务官 · MOU 谅解备忘录')
  assert.equal(headlineTerms({raw:'$SPAC SPACs CFOS MOUSE IFIs AMF FSA CD STRC'}),'')
})

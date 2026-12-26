import assert from 'node:assert/strict'
import test from 'node:test'
import {classifyNvda} from '../ui/nvdaSignals.js'
import {nvdaFinancials} from '../ui/nvdaFinancials.js'

const signal=(title,source='nvidia')=>classifyNvda({source,title})
const pairs=[
  ['company','NVIDIA wins a major GPU contract','NVIDIA loses a major GPU contract'],
  ['company','NVIDIA starts shipping Blackwell GPUs','NVIDIA delays Blackwell GPU shipments'],
  ['earnings','NVIDIA raises revenue guidance','NVDA cuts revenue guidance'],
  ['earnings','NVIDIA beats earnings estimates','NVIDIA misses earnings estimates'],
  ['earnings','Nvidia’s Q1 revenue beats expectations','Nvidia Q1 revenue misses expectations'],
  ['policy','U.S. approves Nvidia H200 exports to China','US bans Nvidia H200 exports to China'],
  ['policy','BIS eases export controls on NVIDIA AI chips','BIS tightens export controls on NVIDIA AI chips'],
  ['supply','Micron expands HBM capacity for NVIDIA','Micron cuts HBM capacity for NVIDIA'],
  ['supply','TSMC doubles CoWoS capacity for NVIDIA','TSMC halts CoWoS production for NVIDIA'],
  ['supply','Meta deploys 100,000 NVIDIA GPUs','Meta cancels orders for NVIDIA GPUs']
]
for (const [category,up,down] of pairs) {
  test('whole headline and its opposite: '+up,()=>{
    const positive=signal(up),negative=signal(down)
    for (const [s,expected] of [[positive,1],[negative,-1]]) {
      assert.equal(s?.category,category)
      assert.equal(s.direction,expected)
      assert.match(s.reason,/\p{Script=Han}/u)
      assert.match(s.topic,/^[a-z-]+$/)
    }
    assert.equal(negative.topic,positive.topic)
  })
}

test('qualifiers and extra sentences cannot inherit a direction',()=>{
  for (const title of pairs.flatMap(row=>row.slice(1))) {
    for (const altered of [title+'?',title+' if approved',title+' last year','Rumor: '+title,
      'Not true: '+title,title+' — sources',title+'. Company denies it',title+' but faces risks',
      title+' amid a probe','Report: '+title+' in 2021','What if '+title,title+' (unconfirmed)']) {
      assert.ok(!signal(altered)?.direction,altered)
    }
  }
})

test('no trade, price, analyst, historical, indirect or unrelated inference',()=>{
  for (const title of [
    'Nvidia stock rises as NVIDIA cuts guidance','Analyst raises Nvidia price target',
    'NVIDIA upgrades', 'NVIDIA partner wins AI contract','NVIDIA rival AMD beats expectations',
    'NVIDIA supplier Micron reports record revenue','AMD raises guidance','TSMC expands capacity',
    'Micron reports record earnings','OpenAI raises guidance after buying NVIDIA GPUs',
    'Meta orders AMD GPUs, NVIDIA cuts guidance','NVIDIA denies it will cut guidance',
    'NVIDIA does not raise guidance','NVIDIA won a contract last month',
    'US considers easing Nvidia export curbs','US denies proposal to ban NVIDIA GPU exports',
    'NVIDIA cuts guidance? Analysts think so','NVIDIA raises guidance. AMD cuts guidance.',
    'NVIDIA launches faster GPUs','NVIDIA schedules earnings call',null,'',{},42
  ]) assert.ok(!signal(title)?.direction,String(title))
  assert.equal(classifyNvda(null),null)
})

test('earnings beat and lower guidance preserve opposing mechanisms',()=>{
  const result=signal('NVIDIA beats earnings estimates but cuts guidance')
  assert.equal(result.direction,0)
  assert.equal(result.category,'earnings')
  assert.match(result.reason,/超过预期/)
  assert.match(result.reason,/下调指引/)
})

test('a financial release alone is insufficient, market data is ignored',()=>{
  const title='NVIDIA Announces Financial Results for Fourth Quarter and Fiscal 2026'
  assert.equal(signal(title).direction,0)
  for (const price of [0,100,200]) {
    assert.deepEqual(classifyNvda({title,source:'nvidia',price,nvda:price-100}),signal(title))
  }
})

test('confirmed year-over-year revenue is distinct from a surprise',()=>{
  for (const [title,expected] of [['NVIDIA revenue grows 32% YoY',1],['NVIDIA revenue falls 4% year over year',-1]]) {
    const s=signal(title,'media')
    assert.equal(s.direction,expected)
    assert.match(s.reason,/同比/)
    assert.doesNotMatch(s.reason,/超预期|低于预期/)
  }
})

test('publisher suffix is stripped only on verified wire articles',()=>{
  for (const publisher of ['Reuters','Bloomberg.com','CNBC','WSJ','Financial Times','AP News','Yahoo Finance',"Tom's Hardware"]) {
    const title='NVIDIA raises revenue guidance'
    assert.deepEqual(signal(title+' - '+publisher,'wire'),signal(title))
    assert.ok(!signal(title+' - '+publisher,'media')?.direction)
    assert.ok(!signal(title+' if approved - '+publisher,'wire')?.direction)
  }
  assert.equal(signal('NVIDIA raises guidance - Fake','wire'),null)
})

test('policy process, supplier disclosures and third party charges are context only',()=>{
  for (const [source,title,category] of [
    ['wire','House passes bill to tighten AI export controls after Nvidia hearing - AP News','policy'],
    ['wire','AI chip curbs passed by Congress after Nvidia hearing - Bloomberg.com','policy'],
    ['wire','Regulator to charge another company over Nvidia chips - Reuters','policy'],
    ['micron','Micron reports record results for first quarter','supply'],
    ['sk','SK hynix unveils HBM platform','supply']
  ]) {
    const s=signal(title,source)
    assert.equal(s.category,category)
    assert.equal(s.direction,0)
  }
  assert.equal(signal('Additions and Revisions to the Entity List','policy'),null)
})

test('official statement, fiscal period, amount and outlook are bound together',()=>{
  const release=nvdaFinancials.find(v=>v.iso==='2026-11-17T21:20:00Z')
  assert.deepEqual(release.facts,{revenueM:115844,yoyPct:103,outlookM:130000})
  assert.equal(Math.round((release.facts.revenueM/57006-1)*100),release.facts.yoyPct)
  const result=classifyNvda(release)
  assert.equal(result.direction,1)
  assert.match(result.reason,/1158.44.*同比增长103%.*指引中点.*1300/)
  for (const yoyPct of [-30,0,3]) {
    const s=classifyNvda({...release,facts:{...release.facts,yoyPct}})
    assert.equal(s.direction,Math.sign(yoyPct))
  }
  for (const patch of [{source:'media'},{title:release.title+' preview'},{facts:{yoyPct:2}},
    {facts:{revenueM:20,yoyPct:'3'}},{facts:{revenueM:20,yoyPct:1,outlookM:-2}}])
    assert.ok(!classifyNvda({...release,...patch})?.direction)
})

test('issuer credit actions are distinct from stock calls, opinions and pending reviews',()=>{
  for (const [title,direction] of [
    ['S&P Lowers Nvidia’s Credit Rating',-1],['NVIDIA credit rating cut by S&P',-1],
    ['S&P downgrades NVIDIA by one notch',-1],["Moody’s raises NVIDIA’s issuer credit rating",1],
    ["Nvidia's credit rating upgraded by Fitch",1]
  ]) {
    const s=signal(title+' - Reuters','wire')
    assert.equal(s.topic,'credit')
    assert.equal(s.category,'company')
    assert.equal(s.direction,direction)
    assert.match(s.reason,/融资/)
  }
  for (const t of ['S&P lowers Nvidia stock rating','S&P lowers Nvidia’s rating','S&P 500 lowers Nvidia’s credit rating',
    'S&P lowers Nvidia partner’s credit rating','S&P lowers Nvidia Cloud’s credit rating',
    'How Nvidia credit rating cut could impact OpenAI','Fitch may lower Nvidia credit rating',
    'S&P does not lower Nvidia credit rating','S&P lowers Nvidia credit rating outlook',
    'S&P lowers Nvidia credit rating?','S&P lowers Nvidia credit rating if demand slows',
    'S&P lowers Nvidia credit rating last year','S&P lowers Nvidia credit rating, rumor denied',
    'Analyst upgrades NVDA to buy','S&P lowers Nvidia price target','NVIDIA credit rating unchanged'])
    assert.ok(!signal(t,'media')?.direction,t)
  assert.ok(!signal('S&P lowers NVIDIA credit rating','blog')?.direction)
})

test('restrictive export vote signals risk, without asserting implementation',()=>{
  for (const t of ['Senate approves AI chip export control bills amid Nvidia scandal, sends to House',
    'House votes 331-0 to restrict chip exports after Nvidia scandal',
    'Congress passes bill restricting Nvidia chip exports',
    'AI chip curbs passed by Congress in wake of Nvidia scandal']) {
    const s=signal(t+' - CNBC','wire')
    assert.equal(s.topic,'legislation')
    assert.equal(s.direction,-1)
    assert.match(s.reason,/尚不能.*生效/)
  }
  assert.equal(signal('President vetoes bill restricting Nvidia chip exports','media').direction,1)
  for (const t of ['Senate votes against restricting Nvidia chip exports',
    'Senate could pass AI chip export restrictions','Senate passes bill easing Nvidia chip exports',
    'Senate passes bill restricting Nvidia chip exports?','Senate fails to pass bill restricting Nvidia chip exports',
    'Senate passes bill restricting Nvidia chip exports last year','Trump to sign bill restricting Nvidia chip exports',
    'Trump decides whether to veto bill restricting Nvidia chip exports','House passes bill on Nvidia',
    'House passes bill restricting AMD chip exports','House passes bill restricting Nvidia partner chip exports'])
    assert.ok(!signal(t,'media')?.direction,t)
})

test('reported future purchase remains unconfirmed',()=>{
  const lead=signal('SpaceX to buy $250 billion in Nvidia chips in 2027: Report - CNBC','wire')
  assert.equal(lead.direction,0)
  assert.equal(lead.category,'supply')
  assert.match(lead.reason,/若落实.*待核实/)
})

test('rolling vote coverage with a later executive handoff is not backfilled',()=>{
  assert.equal(signal('House passes AI export control bills, sending them to Trump amid Nvidia scandal fallout - CNBC','wire'),null)
  assert.ok(!signal('Congress passes AI chip export restrictions','media')?.direction)
})

test('a pending signature and third-party charges describe separate risks',()=>{
  const checks=[
    ['President to sign bill restricting AI chips to China','signature',/签署或否决.*交付/],
    ['President must sign, veto or ignore AI chip export restrictions','signature',/签署或否决.*交付/],
    ['Former Nvidia partner faces criminal charges','enforcement',/第三方.*尚不能认定/],
    ['Prosecutor to charge reseller over Nvidia chip-smuggling','enforcement',/第三方.*尚不能认定/],
    ['Nvidia halts China shipments of GPUs, sources say','shipment',/若暂停对华出货.*收入.*待核/],
    ['Nvidia reportedly suspends exports to China','shipment',/期限待核/],
    ['Regulator probes Nvidia board over export compliance','compliance',/核查成本/],
    ['Nvidia creates interim team for business continuity','management',/连续性/]
  ]
  const byTopic=new Map()
  for (const [title,topic,detail] of checks) {
    const s=signal(title+' - Reuters','wire')
    assert.equal(s?.topic,topic,title)
    assert.equal(s.direction,0)
    assert.match(s.reason,detail)
    if (byTopic.has(topic)) assert.equal(s.reason,byTopic.get(topic))
    byTopic.set(topic,s.reason)
  }
})

test('client financing, adoption, deferred terms and upstream news do not establish new orders',()=>{
  const checks=[
    ['Oracle in talks for $5 billion financing to buy NVIDIA GPUs, sources say','financing',/订单均待确认/],
    ['Anthropic seeks $7 billion for NVIDIA chips: Sources','financing',/融资/],
    ['Nvidia nears chip sale to a customer in financing talks','financing',/融资/],
    ['NVIDIA offers Microsoft 90 days to pay for GPUs','receivables',/回款/],
    ['NVIDIA gives AWS a buy now, pay later deal on chips','receivables',/账期/],
    ['NVIDIA provided customer financing, report says','equipment',/还款/],
    ['AI model trained on Nvidia, Huawei chips','usage',/新增采购/],
    ['New model runs on Nvidia GPUs','usage',/新增采购/],
    ['NVIDIA proposes revenue sharing with cloud providers','terms',/分成/],
    ['TSMC faces supply shortage affecting Nvidia','production',/交付/]
  ]
  for (const [title,topic,detail] of checks) {
    const s=signal(title,'media')
    assert.equal(s?.topic,topic,title)
    assert.equal(s.direction,0)
    assert.match(s.reason,detail)
  }
  assert.equal(signal('Oracle deploys NVIDIA GPUs','media').direction,1)
  assert.equal(signal('Micron reports record results','micron').topic,'supplier-results')
  assert.equal(signal('SK hynix unveils HBM4 platform','sk').topic,'supplier')
})

test('rejected funding, other borrowers, false links and incidental mentions stay outside',()=>{
  for (const t of [
    'Amazon refuses loan for Nvidia chips','Google declined financing to buy Nvidia GPUs',
    'Anthropic denies financing to purchase NVIDIA chips','Nvidia-backed firm seeks AI financing',
    'Meta seeks financing for AMD chips despite Nvidia rivalry',
    'Cloud firm seeks $10 billion for data centers, Nvidia responds',
    'Oracle seeks financing for construction, Nvidia CEO comments',
    'AWS refuses to buy Nvidia chips','Microsoft will not deploy Nvidia GPUs',
    'Nvidia shareholder offers deferred payment to Amazon for chips',
    'NVIDIA unveils cloud demo','Huawei deal with Nvidia-backed startup',
    'Nvidia’s former partner raises funding for a new lab',
    'Nvidia stock up after company halts China shipments',
    'US AI chip export bill awaits vote, stock analysts eye Nvidia',
    'NVIDIA-backed startup signs deals as financing dries up'
  ]) assert.equal(signal(t,'media'),null,t)
})

test('annual headline accepts a quarterly figure only for the precise fourth-quarter form',()=>{
  const facts={revenueM:10000,yoyPct:-8,outlookM:12000}
  const classify=(period,data)=>classifyNvda({source:'nvidia',facts:data,
    title:'NVIDIA Announces Financial Results for '+period+' Fiscal 2026'})
  for (const period of ['First Quarter','Second Quarter','Third Quarter','Fourth Quarter','Fourth Quarter and']) {
    assert.equal(classify(period).direction,0)
    const result=classify(period,facts)
    assert.equal(result.topic,'results')
    assert.equal(result.direction,-1)
    assert.match(result.reason,/本季营收 100 亿美元，同比下降8%/)
  }
  for (const period of ['First Quarter and','Second Quarter and','Third Quarter and','Fourth Quarter and and','Fourth Quarter and Full Year'])
    assert.ok(!classify(period,facts)?.direction,period)
})

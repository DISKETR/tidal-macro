// Independent scenario runner: node --experimental-strip-types tests/chartContext.browser.mjs
// Optional CHROMIUM_PATH. The HTTPS providers and production store are not contacted.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chartLegacyFixture} from './chartLegacyFixture.mjs'
import {chromium} from 'playwright'
import {clock,sample} from './observationFixtures.mjs'
import {bjTime} from '../ui/freshness.js'
import {cohortClock,cohortFrom,cohortMarket,cohortTo} from './chartCohortFixture.mjs'

const base='http://127.0.0.1:3188/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const assets='#home'+query
const html=readFileSync('public/index.html')
const market=sample(false)
Object.assign(market.series.totaloi,{
  asOf:'2026-12-16T02:36:58Z',retrievedAt:'2026-12-16T02:41:04Z',
  // Frozen 2026-12-16 02:56:02Z public market snapshot (9731034).
  points:[['2026-12-12',35969.2552373],['2026-12-14',34527.0388674],['2026-12-15',34015.26397953],['2026-12-16',34466.27812016]],
})
Object.assign(market.series.us10y,{
  asOf:'2026-12-15',retrievedAt:'2026-12-16T01:24:08Z',
  points:[...market.series.us10y.points,['2026-12-14',4.86],['2026-12-15',4.84]],
})

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
try {
 for(const width of [1440,390]){
  const mobile=width===390
  const page=await browser.newPage({viewport:{width,height:mobile?844:900},isMobile:mobile,hasTouch:mobile})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.clock.setFixedTime(new Date(clock))
  const fixture=chartLegacyFixture()
  fixture.set('market',market)
  let heldMarket
  await page.route('**/*',async route=>{
    const url=route.request().url()
    if (!url.startsWith(base)) return route.abort()
    const name=url.slice(base.length) || 'index.html'
    if (name==='index.html') return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
    const key=/^store\/(version|news|calendar|market|report)\.json$/.exec(name)?.[1]
    if (key==='market' && heldMarket) {
      const gate=heldMarket
      heldMarket=null
      await gate
    }
    return key ? fixture.fulfill(route,key) : route.abort()
  })
  const press=loc=>mobile ? loc.tap() : loc.press('Enter')
  const click=(name,root=page)=>press(root.getByRole('button',{name,exact:typeof name==='string'}))
  const compare=page.locator('.compare'), correlation=page.locator('.correlation')
  const rolling=correlation.getByRole('combobox',{name:'滚动窗口'})
  async function focused(locator) {
    const node=await locator.elementHandle()
    try {await page.waitForFunction(el=>document.activeElement===el,node)}
    finally {await node.dispose()}
  }
  const basis=compare.locator('.chartBasis')
  const range=(from,to,days=7,samples=6)=>basis.filter({hasText:new RegExp(days+' 个自然日窗口 · '+samples+' 个共同观测日')})
    .filter({hasText:from+' 至 '+to})
  const legend=key=>compare.locator('.legend button').filter({hasText:key})
  async function open(hash) {
    await page.goto(base+hash,{waitUntil:'domcontentloaded'})
    await page.locator('.status[data-state=synced]').waitFor()
  }
  const noOverflow=async scope=>assert.deepEqual(await page.evaluate(scope=>[...document.querySelectorAll(scope)]
    .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className||e.tagName),scope),[],width+'px')
  const oldStart='2026-12-08',oldEnd='2026-12-15'
  await open(assets)
  await range(oldStart,oldEnd).waitFor()
  assert.match(await legend('比特币').innerText(),/-6\.4%/)
  await press(legend('纳斯达克'))
  await range('2026-12-09','2026-12-16').waitFor()
  assert.match(await compare.locator('.chartLock').innerText(),/基准 2026-12-08 → 2026-12-09.*不是报价更新/)
  assert.match(await legend('比特币').innerText(),/-11\.2%/)
  await click('锁定原窗口',compare)
  await range(oldStart,oldEnd).waitFor()
  assert.match(page.url(),/chartFrom=2026-12-08&chartTo=2026-12-15/)
  await page.reload()
  await range(oldStart,oldEnd).waitFor()
  assert.equal(await legend('纳斯达克').getAttribute('aria-pressed'),'false')
  assert.match(await legend('比特币').innerText(),/-6\.4%/)
  await click('解除窗口锁定',compare)
  await range('2026-12-09','2026-12-16').waitFor()
  await press(legend('纳斯达克'))
  await range(oldStart,oldEnd).waitFor()
  await click('锁定原窗口',compare)
  await click('1月',compare)
  assert(!page.url().includes('chartFrom='))
  await click('7日',compare)

  const daily=compare.locator('.dailyReader')
  await press(daily.locator('summary'))
  const dailySlider=daily.getByRole('slider')
  await dailySlider.press('Home')
  assert.equal(await dailySlider.getAttribute('aria-valuetext'),oldStart+' · 第 1 / 6 期')
  await dailySlider.press('ArrowRight')
  assert.equal(await dailySlider.getAttribute('aria-valuetext'),'2026-12-09 · 第 2 / 6 期')
  assert.equal(await daily.locator('b').first().innerText(),'+6.6021%')
  await press(daily.locator('summary'))
  const expand=compare.getByRole('button',{name:'放大图表'})
  await press(expand)
  const chart=page.getByRole('dialog',{name:'多资产联动大图'})
  const windowKey=chart.locator('.windowKey')
  await click('放大',chart)
  assert.match(await windowKey.innerText(),/2026-12-11 至 2026-12-15[\s\S]*-5\.69%/)
  assert.equal(await chart.locator('.curveBasis').textContent(),'相对 '+oldStart)
  assert.equal(await chart.locator('td').nth(1).textContent(),'-6.4238%')
  const finish=chart.getByRole('slider',{name:'终点'})
  assert.equal(await finish.getAttribute('aria-valuetext'),oldEnd+' · 第 6 / 6 期')
  await finish.press('ArrowLeft')
  assert.match(await chart.locator('.chartPeriod').textContent(),/2026-12-11 至 2026-12-14 · 2 个观测日/)
  await click('复位',chart)
  assert.match(await chart.locator('.chartPeriod').textContent(),/2026-12-08 至 2026-12-15 · 6 个观测日/)
  await noOverflow('.chartSheet,.windowKey,.chartBounds')
  if (mobile) await click('关闭大图',chart)
  else await page.keyboard.press('Escape')
  await chart.waitFor({state:'hidden'})
  assert(await expand.evaluate(el=>el===document.activeElement))

  await click(/相关性分析/,compare)
  await correlation.waitFor()
  await compare.getByLabel('添加联动指标').selectOption('cpi')
  await basis.filter({hasText:'0 个共同观测日'}).waitFor()
  assert.match(await correlation.locator('.coefficient').innerText(),/有效配对 5 组/)
  await click(/仅配对扩至1月/,correlation)
  await correlation.locator('.rollControls').filter({hasText:'1 个有效滚动值'}).waitFor()
  assert(page.url().includes('days=7') && page.url().includes('pairDays=30'))
  assert.match(await basis.innerText(),/0 个共同观测日/)
  await click(/主图扩至1年/,compare)
  await basis.filter({hasText:'365 个自然日窗口 · 6 个共同观测日'}).waitFor()
  assert.match(await basis.innerText(),/区间标准分/)
  assert.match(await compare.locator('.chartUnitNote').innerText(),/σ 不是涨跌幅/)
  assert.match(await correlation.locator('.pairCoverage').innerText(),/向前 30 个自然日[\s\S]*样本不同/)
  await click('7日',compare)
  await click(/移除低频项/,compare)
  await range(oldStart,oldEnd).waitFor()
  await click('配对改回主图区间',correlation)
  assert(!page.url().includes('pairDays='))
  await compare.getByLabel('添加联动指标').selectOption('walcl')
  await range('2026-12-02','2026-12-09',7,2).waitFor()
  assert.match(await correlation.locator('.pairCoverage').innerText(),/2026-12-08 至 2026-12-15/)
  assert.match(await correlation.locator('.pairCoverage').innerText(),/与主图的日期或样本不同/)
  await click('移除美联储总资产',compare)
  await compare.getByLabel('添加联动指标').selectOption('us10y')
  await basis.filter({hasText:'标准分'}).waitFor()
  await open('#cross/us10y?days=7&assets=btc%2Cus10y')
  assert.match(await correlation.locator('.desc').innerText(),/百分点/)
  await open('#cross/m2?days=7&assets=btc%2Cm2')
  await basis.filter({hasText:'1 个共同观测日'}).waitFor()
  await click(/仅配对扩至3年/,correlation)
  await correlation.locator('.rollControls').filter({hasText:'16 个有效滚动值'}).waitFor()
  assert.match(await correlation.locator('.coefficient').innerText(),/有效配对 35 组/)
  assert.match(await basis.innerText(),/1 个共同观测日/)
  await click(/主图扩至1月/,compare)
  await basis.filter({hasText:'2 个共同观测日'}).waitFor()

  // A real keyboard traverses the disappearing reset in both viewports.
  // The original mobile tap path above also stays in the suite.
  const reset=correlation.getByRole('button',{name:'配对改回主图区间'})
  await rolling.focus()
  await page.keyboard.press('Shift+Tab')
  await focused(reset)
  await page.keyboard.press('Enter')
  await reset.waitFor({state:'detached'})
  await focused(rolling)
  assert(!new URL(page.url()).hash.includes('pairDays='))
  await basis.filter({hasText:'30 个自然日窗口 · 2 个共同观测日'}).waitFor()
  await page.keyboard.press('Tab')
  await focused(correlation.locator('.rollControls').getByRole('slider'))

  // The flow leg has no denominator. The first common observation is
  // needed only for the BTC return, not for the reported flow coverage.
  await open('#cross/etf?days=7&assets=btc%2Cetf&window=5')
  const coverage=correlation.locator('.pairCoverage')
  const legs=coverage.locator('span').filter({hasText:'实际用到：'})
  const total=correlation.locator('.coefficient'), controls=correlation.locator('.rollControls')
  const offset=controls.getByRole('slider')
  async function checkFlow(count,btc,flow) {
    await total.filter({hasText:'有效配对 '+count+' 组'}).waitFor()
    if (count) {
      const text=(name,span)=>name+' 2026-12-'+span[0]+' 至 2026-12-'+span[1]
      assert.equal(await legs.innerText(),'实际用到：'+text('比特币',btc)+'；'+text('BTC ETF 净流量',flow))
    } else assert.equal(await legs.count(),0)
    if (count<3) assert.match(await total.innerText(),/全段 r = —.*数据不足/)
    if (count<5) assert.match(await controls.innerText(),/0 个有效滚动值/)
  }
  await checkFlow(5,['04','11'],['07','11'])
  assert.match(await total.innerText(),/全段 r = 0\.370/)
  assert.match(await controls.innerText(),/1 个有效滚动值 · 2026-12-11 · 每窗 5 组/)
  assert.match(await correlation.innerText(),/仅一个有效窗口，r = 0\.370/)
  await offset.press('ArrowLeft')
  await checkFlow(4,['04','10'],['08','11'])
  await offset.press('ArrowRight')
  await offset.press('ArrowRight')
  await checkFlow(4,['07','11'],['07','10'])
  await offset.press('ArrowRight')
  await offset.press('ArrowRight')
  await checkFlow(2,['09','11'],['07','08'])
  await offset.press('ArrowRight')
  await checkFlow(1,['10','11'],['07','07'])
  await offset.press('ArrowRight')
  await checkFlow(0)
  await open('#cross/ibitFlow?days=7&assets=etf%2CibitFlow&window=5')
  await legs.filter({hasText:'IBIT 净流量'}).waitFor()
  assert.equal(await legs.innerText(),'实际用到：BTC ETF 净流量 2026-12-07 至 2026-12-11；IBIT 净流量 2026-12-07 至 2026-12-11')
  assert.match(await controls.innerText(),/1 个有效滚动值 · 2026-12-11 · 每窗 5 组/)
  await noOverflow('.pairCoverage,.rollControls')

  const history=page.locator('.historyChart')
  const span=history.locator('.historySpan')
  async function ticks(scope) {
    const labels=(await scope.locator('svg text[text-anchor=end]').allTextContents()).filter(x=>/^-?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?$/.test(x))
    assert(labels.length>=2,'not enough numeric ticks: '+labels)
    assert.equal(new Set(labels).size,labels.length,labels)
    const values=labels.map(x=>Number(x.replaceAll(',','')))
    assert(values.every((x,i)=>i===0||x>values[i-1]) || values.every((x,i)=>i===0||x<values[i-1]),labels)
  }
  async function yearsOnAxis(scope,expected) {
    const axis=scope.locator('svg text[text-anchor=middle]').filter({hasText:/^20\d\d(?:-\d\d(?:-\d\d)?)?$/})
    await axis.filter({hasText:new RegExp('^'+expected[0]+'(?:-|$)')}).waitFor()
    assert.deepEqual((await axis.allTextContents()).map(value=>value.slice(0,4)),expected)
    const axisIndex=scope.locator('ol[aria-label="横轴观测年份"]')
    assert.deepEqual(await axisIndex.locator('li').allTextContents(),expected)
    if(mobile && await axisIndex.isVisible()) await noOverflow('.historyYearAxis')
  }
  const m2Years=['2021','2022','2023','2024','2025','2026']
  for(const key of ['btcSupply','totaloi','globalm2','m2']){
    await open('#asset/'+key+query)
    await history.locator('svg text').first().waitFor()
    if(key==='totaloi'){
      assert.equal(await page.locator('.historyPeriods button').count(),1)
      assert.match(await span.innerText(),/实际 4 期.*2026-12-12 至 2026-12-16.*百万美元/)
    }else{
      await click('30 期',page.locator('.historyPeriods'))
      assert.match(await span.innerText(),/实际 30 期/)
      if(key==='m2'){
        await click(/90–1800 期/,page.locator('.historyPeriods'))
        assert.match(await span.innerText(),/实际 70 期 \/ 请求 1800 期/)
        await yearsOnAxis(history,m2Years)
      }
    }
    await ticks(history)
    await noOverflow('html,.historyChart,.historyPeriods')
  }
  // X03: a dense SVG category grid need not align to every physical pointer
  // pixel. Read the identical observed rows through the separate exact reader.
  await open('#asset/btcSupply'+query)
  await click('1800 期',page.locator('.historyPeriods'))
  await span.filter({hasText:'实际 1800 期'}).waitFor()
  const readings=history.locator('.historyReadings'), summary=readings.locator('summary')
  const reading=readings.locator('.historyExact'), ordinal=readings.getByRole('slider',{name:'观测期次'})
  assert.equal(await reading.count(),0)
  await press(summary)
  await reading.filter({hasText:'2026-12-11 · 第 1800 / 1800 期 · 20,124,054.19613669 BTC'}).waitFor()
  if (mobile) {
    await click('首期',readings)
    await reading.filter({hasText:'2022-01-07 · 第 1 / 1800 期 · 18,922,750.0413164 BTC'}).waitFor()
    await click('下一期',readings)
  } else {
    await page.keyboard.press('Tab')
    await focused(ordinal)
    await page.keyboard.press('Home')
    await reading.filter({hasText:'2022-01-07 · 第 1 / 1800 期 · 18,922,750.0413164 BTC'}).waitFor()
    await page.keyboard.press('ArrowRight')
    await focused(ordinal)
  }
  assert.equal(await ordinal.getAttribute('aria-valuetext'),'2022-01-08 · 第 2 / 1800 期')
  const lookup=readings.getByRole('textbox',{name:'观测日期或期号'})
  async function exactLookup(value) {
    await lookup.fill(value)
    if (mobile) await click('查找',readings)
    else await lookup.press('Enter')
  }
  await exactLookup('2024-07-05')
  await reading.filter({hasText:'2024-07-05 · 第 911 / 1800 期 · 19,721,321.11691133 BTC'}).waitFor()
  await exactLookup('911')
  assert.match(await reading.innerText(),/^2024-07-05 .*19,721,321\.11691133 BTC$/)
  await exactLookup('2026-07-05')
  await reading.filter({hasText:'2026-07-05 · 第 1641 / 1800 期 · 20,052,535.51434563 BTC'}).waitFor()
  await exactLookup('2024-06-29')
  await reading.filter({hasText:'2024-06-29 · 第 905 / 1800 期 · 19,718,771.11694415 BTC'}).waitFor()
  assert.equal(await readings.locator('time').count(),1)
  assert.equal(new URL(page.url()).hash,'#asset/btcSupply'+query)
  await noOverflow('html,.historyReadings,.historyLookup,.historyExact')

  async function publishSupply(mode,seconds,focus='range') {
    const batch=structuredClone(market)
    batch.asOf=new Date(clock+seconds*1000).toISOString()
    const item=batch.series.btcSupply
    if (mode==='date-missing') item.points=item.points.filter(([d])=>d!=='2024-06-29')
    else if (mode==='single') item.points=item.points.filter(([d])=>d==='2024-06-29')
    else if (mode==='empty') item.points=[]
    else if (mode==='absent') delete batch.series.btcSupply
    await page.clock.setFixedTime(new Date(clock+(seconds+1)*1000))
    fixture.set('market',batch)
    let release
    heldMarket=new Promise(resolve=>{release=resolve})
    const marketURL=request=>new URL(request.url()).pathname.endsWith('/store/market.json')
    const received=page.waitForRequest(marketURL)
    const incoming=page.waitForResponse(marketURL)
    let control
    try {
      await click('同步缓存')
      await received
      if(focus==='range') {
        await readings.getByRole('button',{name:'首期',exact:true}).focus()
        await page.keyboard.press('Shift+Tab')
        await focused(ordinal)
      } else if(focus==='lookup') {
        await lookup.focus()
        await focused(lookup)
      } else if(focus==='summary') {
        await summary.focus()
        await focused(summary)
      } else {
        await page.keyboard.press('Shift+Tab')
        assert(await page.evaluate(()=>document.activeElement!==document.body && !document.activeElement.closest('.historyReadings')))
      }
      control=await page.evaluateHandle(()=>document.activeElement)
    } finally {release()}
    const response=await incoming
    assert(response.ok())
    assert.deepEqual(await response.body(),fixture.body('market'))
    return mustKeep=>control.evaluate((el,expected)=>el.isConnected && (document.activeElement===el)===expected,mustKeep)
      .finally(()=>control.dispose())
  }
  let keep=await publishSupply('date-missing',1)
  await reading.filter({hasText:'原选观测已不在本窗口'}).waitFor()
  assert(await keep(true),'the originally active range was not detached or refocused after response')
  assert.equal(await ordinal.inputValue(),'0')
  assert.match(await ordinal.getAttribute('aria-valuetext'),/^未选定/)
  assert.equal(await readings.locator('time').count(),0)
  await exactLookup('2024-06-29')
  await readings.locator('.historyReadingNotice').filter({hasText:'此日期没有可唯一定位的观测'}).waitFor()
  keep=await publishSupply('restored',2)
  await reading.filter({hasText:'2024-06-29 · 第 905 / 1800 期 · 19,718,771.11694415 BTC'}).waitFor()
  assert(await keep(true))
  assert.equal(await readings.locator('.historyReadingNotice').count(),0)
  keep=await publishSupply('single',3)
  await reading.filter({hasText:'2024-06-29 · 第 1 / 1 期 · 19,718,771.11694415 BTC'}).waitFor()
  assert(await keep(true),'one unchanged observation must retain the real range element')
  assert.equal(await ordinal.getAttribute('aria-disabled'),'true')
  assert.equal(await ordinal.inputValue(),'1')
  keep=await publishSupply('empty',4,'lookup')
  await reading.filter({hasText:'本窗口暂无观测，未显示任何读数。'}).waitFor()
  assert(await keep(true),'a focused lookup must remain mounted and active in an empty window')
  assert.equal(await lookup.getAttribute('readonly'),'')
  assert.equal(await lookup.inputValue(),'2024-06-29')
  assert.equal(await ordinal.inputValue(),'0')
  assert.equal(await readings.locator('time,strong').count(),0)
  keep=await publishSupply('absent',5)
  await page.getByText('本批未收录此标的，暂无可核对的读数或变化。',{exact:true}).waitFor()
  assert(await keep(true),'whole-series loss must retain the same active range node in the same view')
  assert.equal(await ordinal.getAttribute('aria-valuetext'),'暂无观测')
  assert.equal(await page.getByRole('button',{name:'导出历史 CSV',exact:true}).count(),0)
  keep=await publishSupply('restored',6,'outside')
  await reading.filter({hasText:'2024-06-29 · 第 905 / 1800 期 · 19,718,771.11694415 BTC'}).waitFor()
  assert(await keep(true),'outside reader focus is never stolen when observations recover')
  keep=await publishSupply('date-missing',7)
  await reading.filter({hasText:'原选观测已不在本窗口'}).waitFor()
  assert(await keep(true))
  await page.keyboard.press('ArrowRight')
  await reading.filter({hasText:'第 1 / 1800 期'}).waitFor()
  const picked=await reading.locator('time').innerText()
  assert.notEqual(picked,'2024-06-29')
  keep=await publishSupply('restored',8)
  await span.filter({hasText:'2022-01-07 至 2026-12-11'}).waitFor()
  assert(await keep(true))
  // The 1800-point window may drop the temporary extra leading date when
  // the removed day returns. A second explicit lookup then restores the anchor.
  if (picked!=='2022-01-07') {
    await reading.filter({hasText:'原选观测已不在本窗口'}).waitFor()
  } else assert.equal(await reading.locator('time').innerText(),picked)
  await exactLookup('2024-06-29')
  await reading.filter({hasText:'2024-06-29 · 第 905 / 1800 期 · 19,718,771.11694415 BTC'}).waitFor()
  await press(summary)
  await reading.waitFor({state:'detached'})
  keep=await publishSupply('absent',9,'summary')
  await page.getByText('本批未收录此标的，暂无可核对的读数或变化。',{exact:true}).waitFor()
  assert(await keep(true),'a closed focused summary survives a gap without opening itself')
  assert.equal(await reading.count(),0)
  await press(summary)
  await reading.filter({hasText:'本窗口暂无观测，未显示任何读数。'}).waitFor()
  keep=await publishSupply('restored',10,'summary')
  await reading.filter({hasText:'2024-06-29'}).waitFor()
  assert(await keep(true))

  await click('30 期',page.locator('.historyPeriods'))
  assert.equal(await reading.count(),0)
  await press(summary)
  await reading.filter({hasText:'第 30 / 30 期 · 20,124,054.19613669 BTC'}).waitFor()
  assert.equal(await lookup.inputValue(),'')
  fixture.set('market',market)
  await page.clock.setFixedTime(new Date(clock))
  await open('#fed'+query)
  const fed=page.locator('.panel').filter({has:page.getByRole('heading',{name:'美元流动性'})})
  await fed.locator('select').selectOption('globalm2')
  const fc=fed.locator('.historyChart')
  await fc.locator('svg text').first().waitFor()
  assert.match(await fc.locator('.historySpan').innerText(),/实际 90 期.*十亿美元/)
  await ticks(fc)
  await open('#atlas/globalm2'+query)
  const atlas=page.locator('.atlasDetail'), mini=atlas.locator('.historyChart')
  await mini.locator('svg text').first().waitFor()
  assert.match(await mini.locator('.historySpan').innerText(),/实际 80 期.*十亿美元/)
  await ticks(mini)
  await click(/^美国广义货币 M2/,page.locator('.atlas aside'))
  assert.match(page.url(),/#atlas\/m2\?days=7/)
  assert.match(await mini.locator('.historySpan').innerText(),/实际 70 期.*2021-01-01 至 2026-10-01.*十亿美元/)
  await yearsOnAxis(mini,m2Years)
  await noOverflow('html,.atlasDetail,.atlasDetail .historyChart')
  await open('#asset/btc'+query)
  await click('1800 期',page.locator('.historyPeriods'))
  assert.match(await span.innerText(),/实际 1800 期/)
  await yearsOnAxis(history,['2022','2023','2024','2025','2026'])
  await ticks(history)
  await click(/与纳指比较/)
  await correlation.getByText(/比特币 \/ 纳斯达克/).waitFor()
  assert.match(page.url(),/#cross\/nasdaq\?days=7&assets=btc%2Cnasdaq/)
  await open('#asset/eth'+query)
  await click(/与 BTC 比较/)
  await correlation.getByText(/比特币 \/ 以太坊/).waitFor()
  assert.match(page.url(),/#cross\/eth\?days=7&assets=btc%2Ceth/)
  // Expiry only changes trust, not values from the frozen data or units.
  await open(assets)
  await page.clock.setFixedTime(new Date(clock+3*86400000))
  await click('同步缓存')
  await compare.locator('.trustNote').filter({hasText:'过期快照，截止 2026-12-15'}).waitFor()
  // The #25 Pages response may omit a selected non-BTC series. Keep
  // the same share link and hidden legend through replacement and recovery.
  const lockedCohort=assets+'&hidden=gold&chartFrom='+cohortFrom+'&chartTo='+cohortTo
  const initial=cohortMarket('complete',1)
  await page.clock.setFixedTime(new Date(cohortClock))
  fixture.set('market',initial)
  await page.reload()
  await open(lockedCohort)
  await range(cohortFrom,cohortTo,7,2).waitFor()
  const goldLegend=legend('黄金')
  const initialBtc=await legend('比特币').innerText()
  assert.equal(await goldLegend.getAttribute('aria-pressed'),'false')
  const paused=compare.locator('.mainEmpty').getByRole('status')
  const expandAction=compare.getByRole('button',{name:'放大图表'})
  async function publish(mode,release,prepare) {
    const batch=cohortMarket(mode,release)
    prepare?.(batch)
    fixture.set('market',batch)
    const incoming=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/store/market.json'))
    await click('同步缓存')
    const response=await incoming
    assert(response.ok())
    assert.deepEqual(await response.body(),fixture.body('market'))
    const stamp='快照 '+bjTime(batch.asOf)+' 北京时间'
    const current=page.locator('.conditions .head small').filter({hasText:new RegExp('^'+stamp+'$')})
    await current.waitFor()
    assert.equal(await current.innerText(),stamp)
  }
  async function expectLockPause() {
    await paused.filter({hasText:/锁定资产组缺少 黄金 的有效读数/}).waitFor()
    assert.equal(await expandAction.count(),0)
    assert.equal(await compare.locator('.dailyReader').count(),0)
    assert.equal(await goldLegend.getAttribute('aria-pressed'),'false')
    assert.match(await goldLegend.innerText(),/缺少有效读数/)
    assert.equal(new URL(page.url()).hash,lockedCohort)
    assert.match(await compare.locator('.chartLock').innerText(),/2026-12-08 至 2026-12-10.*待核实/)
    await noOverflow('html,.compare,.chartLock,.mainEmpty')
  }
  await publish('missing',2)
  await expectLockPause()
  await page.reload()
  await expectLockPause()
  await publish('empty',3)
  await expectLockPause()
  await click('解除窗口锁定',compare)
  await expandAction.waitFor()
  assert.equal(await goldLegend.getAttribute('aria-pressed'),'false')

  // The same controlled missing leg removes the whole lock group. A real
  // Enter hands off to the selected main range; the next Tab is local.
  await open(lockedCohort)
  await expectLockPause()
  const lostUnlock=compare.getByRole('button',{name:'解除窗口锁定'})
  await lostUnlock.focus()
  await page.keyboard.press('Enter')
  await compare.locator('.chartLock').waitFor({state:'detached'})
  await focused(compare.getByRole('button',{name:'7日',exact:true}))
  assert(!new URL(page.url()).hash.includes('chartFrom='))
  assert.equal(await goldLegend.getAttribute('aria-pressed'),'false')
  await page.keyboard.press('Tab')
  await focused(compare.getByRole('button',{name:'1月',exact:true}))
  await expandAction.waitFor()
  await press(goldLegend)
  await paused.filter({hasText:/当前选择缺少 黄金 的有效读数/}).waitFor()
  assert.equal(await expandAction.count(),0)
  await open('#home?days=7&assets=gold')
  await paused.filter({hasText:/当前选择缺少 黄金 的有效读数/}).waitFor()
  assert.equal(await compare.locator('.legend button').count(),1)
  assert.equal(await goldLegend.getAttribute('aria-pressed'),'true')
  await open(lockedCohort)
  await expectLockPause()
  await publish('endpoint',4)
  await paused.filter({hasText:/锁定端点缺少共同读数/}).waitFor()
  assert.equal(await expandAction.count(),0)
  await publish('complete',5)
  await range(cohortFrom,cohortTo,7,2).waitFor()
  await expandAction.waitFor()
  assert.equal(await goldLegend.getAttribute('aria-pressed'),'false')
  assert.equal(await legend('比特币').innerText(),initialBtc)
  assert.equal(new URL(page.url()).hash,lockedCohort)
  await publish('complete',6,batch=>{batch.series.gold.cached=true})
  await range(cohortFrom,cohortTo,7,2).waitFor()
  const dependency=compare.locator('[data-calendar-dependency="locked"]')
  await dependency.filter({hasText:/黄金 仅约束锁定日历.*缓存历史/}).waitFor()
  const audit=compare.locator('.quoteAudit')
  if (!await audit.evaluate(el=>el.open)) await press(audit.locator('summary'))
  await audit.getByText('未绘制 · 仅约束锁定日历',{exact:true}).waitFor()
  await press(expandAction)
  const sheet=page.getByRole('dialog',{name:'多资产联动大图'})
  await sheet.locator('.trustNote').filter({hasText:/黄金 仅约束锁定日历.*缓存历史/}).waitFor()
  await press(sheet.getByRole('button',{name:'关闭大图'}))
  const liveUnlock=compare.getByRole('button',{name:'解除窗口锁定'})
  await liveUnlock.focus()
  const retainedUnlock=await liveUnlock.elementHandle()
  try {
    await click('解除窗口锁定',compare)
    await focused(compare.getByRole('button',{name:'锁定原窗口'}))
    assert(await retainedUnlock.evaluate(el=>el.isConnected && document.activeElement===el))
  } finally {await retainedUnlock.dispose()}
  assert.equal(await dependency.count(),0)
  assert.equal(await audit.getByText('未绘制 · 仅约束锁定日历',{exact:true}).count(),0)
  await compare.locator('.chartLock').filter({hasText:/首末日不变，中间共同观测日有变；共同观测 5 → 6 期/}).waitFor()

  // C04: accepted synthetic ETF levels preserve one-ULP movement. The
  // first rolling window is truly constant; the last five pairs are not.
  const flowRoute='#cross/ibitFlow?days=30&assets=etf%2CibitFlow&window=5'
  const flowDays=[7,8,9,10,11,14,15].map(day=>'2026-12-'+String(day).padStart(2,'0'))
  const flowA=[0,...Array(5).fill(3.88),3.8800000000000003]
  await open(flowRoute)
  for(const [release,flowB,fullR,rollingR] of [
    [7,[0,2,2,2,2,2,3],'1.000','1.000'],
    [8,[0,2,2,3,2,2,2],'-0.200','-0.250'],
  ]) {
    const exact=cohortMarket('complete',release)
    for(const [key,row] of [['etf',flowA],['ibitFlow',flowB]]) {
      exact.series[key]={...exact.series[key],asOf:flowDays.at(-1),retrievedAt:'2026-12-16T02:41:04Z',
        points:flowDays.map((date,i)=>[date,row[i]])}
    }
    fixture.set('market',exact)
    const incoming=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/store/market.json'))
    await page.reload()
    const response=await incoming
    assert(response.ok())
    assert.deepEqual(await response.body(),fixture.body('market'))
    const coefficient=correlation.locator('.coefficient').filter({hasText:'全段 r = '+fullR})
    await coefficient.waitFor()
    assert.match(await coefficient.innerText(),/有效配对 6 组/)
    await correlation.getByText('仅一个有效窗口，r = '+rollingR+'，无法形成趋势。',{exact:true}).waitFor()
    await correlation.getByText(/1 个有效滚动值.*2026-12-15.*每窗 5 组/).waitFor()
  }
  assert.deepEqual(errors,[])
  console.log(width+'px: lock/share/refresh, seven-day rebase, zoom dual endpoints and keyboard, independent CPI/M2 recovery, Fed and four asset axes/units, BTC & ETH destinations, expiry')
  await page.close()
 }
} finally { await browser.close() }

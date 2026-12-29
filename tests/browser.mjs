import assert from 'node:assert/strict'
import http from 'node:http'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright'
import {checkSpot} from './spot.browser.mjs'
import {checkTouch} from './touch.browser.mjs'
import {checkStudy} from './study.browser.mjs'
import {checkStudyTools} from './studyTools.browser.mjs'
import {checkRelative} from './relative.browser.mjs'
import {checkStartup} from './loading.browser.mjs'
import {checkGoldDollar} from './goldDollar.browser.mjs'
import {checkHeadlines} from './headlines.browser.mjs'
import {checkEvidence} from './evidence.browser.mjs'
import {checkSources} from './sources.browser.mjs'
import {checkReplayControls} from './replay.browser.mjs'
import {checkReplayScroll} from './replayScroll.browser.mjs'
import {site} from './site.mjs'
import {storedPublication,storeFixture} from './storeFixture.mjs'
import {checkDesk} from './desk.browser.mjs'
import {checkDashboard,checkBoardFallbacks} from './dashboard.browser.mjs'
import {checkHomeDrilldownReturn} from './homeDrilldownReturn.browser.mjs'
import {checkSimilarDateDraft} from './similarDateDraft.browser.mjs'
import {checkCalendarReturn} from './calendarReturn.browser.mjs'
import {observations, riskContext} from '../ui/insights.js'
import {readMarketSeries} from '../ui/market.js'
import {analogs} from '../ui/analogs.js'
import {bjTime} from '../ui/freshness.js'
import {dailyQuote, paired} from '../ui/state.js'
import {reviewStory} from '../lib/news.js'
import {bj,cpiProfiles} from '../lib/events.ts'
import evidence from '../content/cpi-evidence.json' with {type:'json'}

const snapshot=process.env.TIDAL_SNAPSHOT
const {root,read,clock,cleanup}=site(snapshot)
const publication=storedPublication(root)
const market=read('market')
const series=readMarketSeries(market)
const reports=read('report').reports
const report=reports[0]
const cases=read('news').items.filter(s=>!snapshot || /BitMart/.test(s.raw)).map(reviewStory)
const server=http.createServer((req,res)=>{
  const file=req.url.slice('/tidal-macro/'.length) || 'index.html'
  if (!req.url.startsWith('/tidal-macro/') || !/^(index\.html|store\/(market|news|calendar|version|report)\.json)$/.test(file)) {
    res.writeHead(404).end()
    return
  }
  res.setHeader('Content-Type',file==='index.html'?'text/html; charset=utf-8':'application/json')
  res.end(readFileSync(join(root,'public',file)))
})
// The fallback must be safe on the very first commit, even before effects
// run or the HTTP refresh completes. Record both DOM changes and paint frames.
async function checkFirstRender(browser,base) {
  const page=await browser.newPage({viewport:{width:320,height:900},isMobile:true,hasTouch:true})
  try {
    const client=await page.context().newCDPSession(page)
    await client.send('Emulation.setCPUThrottlingRate',{rate:5})
    await page.clock.setFixedTime(new Date('2026-12-18T13:00:00Z'))
    await page.route('**/*',route=>route.request().isNavigationRequest() ? route.continue() : route.abort())
    await page.addInitScript(()=>{
      const samples=window.homeSamples={updates:[],frames:[]}
      function record(list) {
        const labor=document.querySelector('[data-condition=labor] summary')
        if (labor) list.push(labor.textContent)
      }
      new MutationObserver(()=>record(samples.updates)).observe(document,{childList:true,subtree:true,characterData:true})
      function frame() {
        record(samples.frames)
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
    await page.goto(base+'#home')
    await page.waitForFunction(()=>window.homeSamples.frames.length>=3 &&
      window.homeSamples.frames.at(-1).includes('采集已过期'))
    const samples=await page.evaluate(()=>window.homeSamples)
    for (const [phase,readings] of Object.entries(samples)) {
      assert(readings.length>0)
      for (const text of new Set(readings)) {
        assert.match(text,/采集已过期/,phase+' showed '+text)
        assert.doesNotMatch(text,/分歧|相对高位|相对低位/)
      }
    }
    assert.equal(new URL(page.url()).hash,'#home')
    console.log('320px OK · embedded snapshot expired from first render, offline, 5× CPU slowdown')
  } finally {
    await page.close()
  }
}

let browser
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const useWebKit=process.argv.includes('--webkit-touch')
  const touchOnly=useWebKit || process.argv.includes('--touch')
  browser=useWebKit ? await webkit.launch({executablePath:process.env.WEBKIT_PATH || undefined})
    : await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
  const base='http://127.0.0.1:'+server.address().port+'/tidal-macro/'
  await checkStudy(browser,base)
  await checkStudyTools(browser,base)
  await checkRelative(browser,base,publication)
  await checkStartup(browser,base,root,market,snapshot,publication)
  await checkSpot(browser,base,clock,root)
  await checkHeadlines(browser,base,read('news'),clock,publication)
  await checkTouch(browser,base,market,reports,clock,publication)
  await checkReplayControls(browser,base,clock)
  if (!useWebKit) await checkReplayScroll(browser,base,clock)
  await checkEvidence(browser,base,market,reports,clock,publication)
  if (!touchOnly) await checkSources(browser,base,{market,report,news:read('news'),clock,publication})
  await checkGoldDollar(browser,base,market,publication)
  await checkDesk(browser,base,market,publication)
  if (!snapshot && !touchOnly) {
    await checkFirstRender(browser,base)
    await checkSimilarDateDraft(browser,base,publication)
    await checkCalendarReturn(browser,base,clock)
    for(const nativeMode of ['entry-missing','mixed','late-loss'])
      await checkCalendarReturn(browser,base,clock,{nativeMode,onlyCompatibility:true})
    await checkBoardFallbacks(browser,base,market,clock,publication)
  }
  for(const width of touchOnly ? [] : [1440,390,768,320]) {
    const page=await browser.newPage({viewport:{width,height:900},isMobile:width<768,hasTouch:width<1024})
    const errors=[]
    page.setDefaultTimeout(6500)
    page.on('pageerror',error=>errors.push(error.message))
    // Anchor the date to this snapshot but let Date.now() advance so async
    // ticker responses can trigger React renders between refreshes.
    await page.clock.install({time:new Date(clock)})
    // Deterministic ticker contract test only. Synthetic values never reach public/store.
    await page.route('https://www.okx.com/**',route=>{
      const instId=new URL(route.request().url()).searchParams.get('instId')
      const ts=clock-(instId==='BTC-USDT'?5000:95000)
      return route.fulfill({json:{code:'0',data:[{instType:'SPOT',instId,ts,last:'123.45'}]}})
    })
    const button=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
    const nav=async name=>{
      if(await button('打开菜单').isVisible()) await button('打开菜单').click()
      await button(name,page.locator('.side')).click()
    }
    const layout=async name=>{
      await page.evaluate(()=>document.fonts.ready)
      const bad=await page.evaluate(()=>{
        const over=[]
        if(document.documentElement.scrollWidth>innerWidth+1) over.push('document '+document.documentElement.scrollWidth)
        for(const el of document.querySelectorAll('main .tile,main .factor,.newsline,.agenda article,.brief,.coefficient,.liveSpot a,.liveSpot button,.rp-entry,.rp-asof,.rp-quotes>*,.evidence,.evidence dd,.audit li,.hypPath li,.caseHeader,.outcome,.sourceLedger>div,.sectors,.sectorGroups button,.sectorRows article,.sectorSources li,.sectorChoices,.sectorCursor,.matches .panel,.matchRow summary,.returnGrid>div,.gapList li,.matchFilters,.matchFacts>div,.matchSources li,.signals,.observation,.nextEvent,.conditions,.conditions *,.dashboard,.dashboard *')) {
          if(el.clientWidth && el.scrollWidth>el.clientWidth+2) over.push(el.className+': '+el.scrollWidth+'/'+el.clientWidth)
        }
        return over
      })
      assert.deepEqual(bad,[],name+' at '+width+'px '+bad.join(', '))
      assert.deepEqual(errors,[],name)
    }
    await page.goto(base+'#home')
    const card=page.locator('.marketCards .tile').first()
    const quote=dailyQuote(series.btc)
    await card.getByText(quote.time,{exact:true}).waitFor()
    const body=await card.textContent()
    for(const token of ['BTC/USD','Yahoo Finance','日线快照',quote.status,quote.prior]) assert(body.includes(token),token)
    const live=page.locator('.liveSpot')
    await live.getByText('已过期').waitFor()
    assert.match(await live.innerText(),/OKX 现货最新成交价/)
    assert.match(await live.innerText(),/BTC\/USDT/)
    assert((await live.textContent()).includes(bj(clock-5000,true)))
    assert.equal(await page.locator('.factor small').first().evaluate(el=>getComputedStyle(el).fontSize),'14px')
    await layout('home')
    const conditions=page.getByRole('region',{name:'宏观与市场观察'})
    const group=id=>conditions.locator('[data-condition='+id+']')
    await conditions.getByText('快照 '+bjTime(market.asOf)+' 北京时间',{exact:true}).waitFor()
    assert.equal(await conditions.locator('.condition').count(),6)
    const jobSummary=group('labor').locator('summary')
    await jobSummary.focus()
    await page.keyboard.press('Enter')
    await group('labor').locator('.conditionBody').waitFor()
    const jobs=group('labor').locator('.conditionEvidence[data-metric=jobs]')
    assert.equal(await jobs.locator('a').getAttribute('href'),series.jobs.url)
    assert((await jobs.innerText()).includes(bjTime(series.jobs.retrievedAt)))
    if (snapshot) {
      assert.match(await jobSummary.innerText(),/统计月 2026-11/)
      assert.match(await jobSummary.innerText(),/分歧 · 同降/)
      assert.match(await jobs.innerText(),/2026-08 基准 186千人。变化 -192千人/)
      assert.match(await jobs.innerText(),/历史分位 29.17%/)
      assert.match(await group('funds').innerText(),/生效日 2026-12-11/)
      assert.match(await group('balance').innerText(),/2026-12-09/)
      assert.match(await group('equity').innerText(),series.vix.cached ? /沿用缓存/ : /纳指降、VIX升/)
    } else {
      // The fixture's clock is more than 48 hours ahead of its retrievals.
      assert.match(await jobSummary.innerText(),/采集已过期/)
      assert.doesNotMatch(await conditions.innerText(),/相对高位|相对低位|分歧 ·/)
    }
    await layout('keyboard-open labor data')
    await page.keyboard.press('Space')
    await group('labor').locator('.conditionBody').waitFor({state:'hidden'})
    const activate=async loc=>width<768 ? loc.tap() : loc.click()
    const prices=group('prices')
    await activate(prices.locator('summary'))
    await prices.locator('.conditionBody').waitFor()
    if (snapshot) {
      assert.match(await prices.innerText(),/2026-10 缺测，暂停比较/)
      assert.match(await prices.innerText(),/方向待确认/)
      assert.match(await prices.innerText(),/有效 20 期/)
    }
    await activate(conditions.locator('.conditionMethod summary'))
    await conditions.getByText(/历史分位 =/).waitFor()
    await layout('observation methods and gaps')
    await activate(conditions.locator('.conditionMethod summary'))
    await activate(prices.locator('summary'))
    await checkDashboard(page,base,width,market,layout)
    if (!snapshot && (width===1440 || width===390)) {
      await checkHomeDrilldownReturn(page,base,width)
      await page.goto(base+'#home')
      await page.locator('header.top .status[data-state=synced]').waitFor()
    }
    const brief=page.locator('.brief')
    const rationale=brief.locator('.assessment details')
    await rationale.locator('summary').click()
    await rationale.locator('p').last().waitFor()
    assert((await brief.locator('.assessment').innerText()).includes(riskContext(series,clock).summary))
    await rationale.locator('summary').click()
    assert.equal(await rationale.evaluate(el=>el.open),false)
    assert((await brief.locator('[data-series=etf].observation').innerText()).includes('已披露交易日 '+series.etf.points.at(-1)[0]))
    await brief.locator('.provenance summary').click()
    const ledger=page.locator('.sourceLedger')
    assert((await ledger.locator('[data-series=m2]').innerText()).includes('统计月 '+series.m2.points.at(-1)[0].slice(0,7)))
    const etf=ledger.locator('[data-series=etf]')
    assert.equal(await etf.locator('a').getAttribute('href'),series.etf.url)
    assert((await etf.innerText()).includes(bjTime(series.etf.retrievedAt)))
    assert.doesNotMatch(await etf.innerText(),/源端时刻/)
    await layout('sources and ages')
    await brief.locator('.provenance summary').click()
    await brief.locator('.observation[data-series=nasdaq]').click()
    await page.waitForURL(/#asset\/nasdaq/)
    await page.locator('.evidence dl').waitFor()
    await layout('homepage observation')
    await page.goBack()
    await brief.waitFor()
    const matches=observations(series,clock).filter(r=>r.hit)
    await page.getByText('查看日线筛选规则与未触发原因',{exact:true}).click()
    assert.equal(await page.locator('.signalState').count(),3)
    assert.equal(await page.locator('.divergence').count(),matches.length)
    await layout('alert coverage')
    if (matches.length) {
      const first=matches[0]
      const alert=page.locator('.divergence').first()
      const observation=await alert.innerText()
      assert(observation.includes(first.start+' → '+first.end))
      assert(observation.includes('触发 '+first.matches+' 次'))
      await button(/查看同期比较图/,alert).click()
      await page.locator('.cutoff').waitFor()
      await page.reload()
      assert((await page.locator('.cutoff').innerText()).includes(first.end))
      assert(page.url().includes('assets='+encodeURIComponent(first.keys.join(','))))
      await page.locator('.correlation .desc').filter({hasText:first.end}).waitFor()
      await button('恢复最新').click()
      assert(!page.url().includes('through='))
      await page.goto(base+'#home')
      await brief.waitFor()
    }

    const compare=page.locator('.compare')
    await button('1月',compare).click()
    await compare.locator('.legend button').filter({hasText:'黄金'}).click()
    await button(/相关性分析/).click()
    await page.locator('.correlation').waitFor()
    const selected=async label=>assert.equal(await button(label,compare).getAttribute('aria-pressed'),'true')
    await selected('1月')
    assert.match(page.url(),/#cross\/nasdaq\?days=30&assets=btc%2Cnasdaq%2Cgold%2Cusd&hidden=gold/)
    await page.getByLabel('添加联动指标').selectOption('vix')
    await button('移除美元指数').click()
    assert(page.url().includes('hidden=gold'))
    assert(!page.url().includes('%2Cusd'))
    await page.getByLabel('滚动窗口').selectOption('10')
    await page.reload()
    await selected('1月')
    assert.equal(await page.getByLabel('滚动窗口').inputValue(),'10')
    assert.equal(await compare.locator('.legend button').filter({hasText:'黄金'}).first().getAttribute('aria-pressed'),'false')
    await page.goBack()
    await page.locator('.brief').waitFor()
    await selected('1月')
    await page.goForward()
    await page.locator('.correlation').waitFor()
    await button('移除恐慌指数').waitFor()
    await nav('市场总览')
    await page.locator('.brief').waitFor()
    await page.reload()
    await selected('1月')
    assert.match(await compare.locator('.legend').innerText(),/恐慌指数/)

    // Enter from the user's home chart. Sector settings are separate from
    // the normal comparison, including when a ticker is absent on an old Mac.
    const sectors=page.locator('.sectors')
    const selectSector=async label=>activate(button(label,sectors))
    const period=sectors.locator('.sectorPeriod')
    const list=sectors.locator('.sectorRows')
    const cursor=sectors.locator('#sector-day')
    await activate(button(/美股行业对照/,compare))
    await sectors.locator('.sectorNote').filter({hasText:'行情快照'}).waitFor()
    assert.equal(await button('快照区间',sectors).getAttribute('aria-pressed'),'true')
    await selectSector('2026-11-10 CPI')
    await period.filter({hasText:'2026-11-09 → 2026-11-16'}).waitFor()
    assert.match(page.url(),/#cross\/sectors/)
    assert.deepEqual(await list.locator('article').evaluateAll(nodes=>nodes.map(n=>n.dataset.symbol)),['MU','SNDK','SOXX','QQQ'])
    assert.match(await list.locator('[data-symbol=MU]').innerText(),/较 SOXX \+1\.85 个百分点/)
    assert.match(await list.locator('[data-symbol=SNDK]').innerText(),/-8\.73%/)
    await layout('industry event preview')
    await selectSector('第 20 日')
    await page.reload()
    await period.filter({hasText:'2026-12-08'}).waitFor()
    assert.equal(await button('第 20 日',sectors).getAttribute('aria-pressed'),'true')
    await list.getByText(/2026-11-20 拆股 8:1/).waitFor()
    await sectors.locator('svg text').first().waitFor()
    await selectSector('前一日')
    assert.equal(await cursor.getAttribute('aria-valuetext'),'2026-12-07')
    await selectSector('后一日')
    assert.equal(await cursor.getAttribute('aria-valuetext'),'2026-12-08')
    await cursor.scrollIntoViewIfNeeded()
    if (width<768) {
      const box=await cursor.boundingBox()
      await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2)
      assert.equal(await cursor.getAttribute('aria-valuetext'),'2026-11-23')
    } else {
      await cursor.press('Home')
      assert.equal(await cursor.getAttribute('aria-valuetext'),'2026-11-09')
      assert.equal(await sectors.locator('[aria-live] span').filter({hasText:'0.00%'}).count(),4)
    }
    await activate(sectors.locator('.sectorSources summary'))
    assert.equal(await sectors.locator('.sectorSources li a').count(),4)
    await layout('sector split, cursor and price sources')
    await selectSector('2026-12-10 CPI')
    await sectors.getByRole('status').filter({hasText:'不能计算第 20 日'}).waitFor()
    assert.equal(await list.count(),0)
    await selectSector('公布日')
    await period.filter({hasText:'2026-12-09 → 2026-12-10'}).waitFor()
    await selectSector('快照区间')
    if (!series.sndk) {
      await sectors.getByRole('status').filter({hasText:'SNDK · 快照未收录'}).waitFor()
      assert.equal(await list.count(),0)
      await layout('legacy snapshot coverage')
    }
    await selectSector(/科技与算力/)
    await selectSector('1月')
    await period.filter({hasText:series.qqq.points.at(-1)[0]}).waitFor()
    assert.equal(await list.locator('article').count(),3)
    assert(page.url().includes('basis=snapshot') && page.url().includes('group=tech'))
    await page.reload()
    await period.filter({hasText:series.qqq.points.at(-1)[0]}).waitFor()
    assert.match(await list.innerText(),/NVDA/)
    await layout('industry daily snapshot')
    await selectSector(/加密相关/)
    await selectSector('5年')
    await sectors.getByRole('status').filter({hasText:'共同历史不足'}).waitFor()
    await selectSector('1月')
    const ibit=list.locator('article[data-symbol="IBIT"]')
    await ibit.waitFor()
    assert.equal(await ibit.locator('b').textContent(),'IBIT 比特币现货 ETF')
    const [start,end]=(await period.locator('b').innerText()).match(/\d{4}-\d{2}-\d{2}/g)
    const change=key=>{
      const prices=new Map(series[key].points)
      return 100*(prices.get(end)/prices.get(start)-1)
    }
    const relative=change('mstr')-change('ibit')
    assert(Number.isFinite(relative))
    assert((await list.locator('article[data-symbol="MSTR"]').innerText())
      .includes('较 IBIT '+(relative>0?'+':'')+relative.toFixed(2)+' 个百分点'))
    await selectSector(/返回多资产联动/)
    await selected('1月')
    assert(page.url().includes('hidden=gold'))
    assert.equal(await page.getByLabel('滚动窗口').inputValue(),'10')
    await activate(button(/美股行业对照/,compare))
    await sectors.waitFor()
    await page.goBack()
    await compare.waitFor()

    await page.goto(base+'#cross/nasdaq')
    await button('7日',compare).click()
    const pair=paired(series,['btc','nasdaq'],{days:7,window:20,lag:0})
    const coefficient=page.locator('.coefficient.limited')
    await coefficient.getByText(/小样本/).waitFor()
    const text=await coefficient.innerText()
    assert(text.includes('有效配对 '+pair.count+' 组') && text.includes(pair.value.toFixed(3)),text)
    assert.match(await page.locator('.rollNotice').innerText(),/需要 20 组/)
    await layout('cross')
    await button(/扩至/).click()
    await page.locator('.correlation svg').waitFor()
    const presetSelect=compare.getByRole('combobox',{name:'更换组合',exact:true})
    if (await presetSelect.isVisible()) {
      await presetSelect.selectOption({label:'QQQ / NVDA / XLK / BTC'})
      assert.equal(await compare.locator('.chartPresetSelect span').innerText(),'QQQ / NVDA / XLK / BTC')
    } else await button(/QQQ \/ NVDA/,compare).click()
    assert.match(await page.locator('.correlation h2').innerText(),/纳指 100 ETF \/ 英伟达/)

    await nav('财经新闻')
    assert(cases.length,'No BitMart fixture in snapshot')
    if(snapshot) {
      const original="Twenty-four U.S. states sue CFTC over prediction markets 'public interest' rule"
      const query=page.getByPlaceholder('搜索中文主题、标题、英文原文')
      await query.fill(original)
      const row=page.locator('.newsline').filter({hasText:'美国 24 州'})
      await row.click()
      await page.locator('.story summary').click()
      assert((await page.locator('.story').innerText()).includes(original))
      await button(/返回财经新闻/,page.locator('.story')).click()
    }
    for(const item of cases) {
      const row=page.locator('.newsline').filter({hasText:item.title})
      await row.waitFor()
      assert((await row.innerText()).includes(item.label))
      assert.equal(await row.locator('.stars').textContent(),'★'.repeat(item.score))
      await layout('news')
      await row.click()
      const story=page.locator('.story')
      await story.getByText(item.label,{exact:true}).waitFor()
      assert.equal(await story.locator('a').getAttribute('href'),item.url)
      if(item.raw!==item.title) {
        await story.locator('summary').click()
        assert((await story.innerText()).includes(item.raw))
      }
      if(item.check) assert((await story.innerText()).includes(item.check))
      else assert.doesNotMatch(await story.innerText(),/条件推演|核验要点|合约持仓|强平|保证金|OI|传导图/)
      await layout('story')
      await button(/返回财经新闻/,story).click()
    }

    await nav('每日研报')
    await page.locator('.rp-tools option').filter({hasText:report.day}).waitFor({state:'attached'})
    const entries=page.locator('#rp-block-1 article')
    for(const item of cases) {
      const entry=entries.filter({hasText:item.title})
      if(snapshot && !await entry.count()) continue // rank can exclude lower priority stories
      assert((await entry.innerText()).includes(item.label))
      assert.equal(await entry.locator('.rp-check').count(),item.check?1:0)
    }
    await layout('report')
    const download=page.waitForEvent('download')
    await button('导出 Markdown').click()
    const md=readFileSync(await (await download).path(),'utf8')
    assert(md.includes(report.day))
    assert(md.includes('来源页可能已更新') && md.includes(report.metrics[0].value))
    if(!snapshot) {
      assert(md.includes('公司清盘') && md.includes('合约强平'))
      const translated=cases.find(item=>item.title!==item.raw)
      assert(md.includes('英文原题　'+translated.raw) && md.includes(translated.url))
    }
    await page.locator('#quote-0').click()
    const stored=page.locator('.daily-report .evidence')
    assert((await stored.innerText()).includes(report.metrics[0].value))
    await layout('archived quote')
    await page.goBack()
    await page.locator('.rp-quotes').waitFor()

    await nav('经济日历')
    const agenda=page.locator('.agenda')
    await agenda.getByText(/实际\s+未公布/).first().waitFor()
    await button('历史回放').click()
    await agenda.getByRole('heading',{name:'2022 年',level:3,exact:true}).waitFor()
    const years=await agenda.locator('.year').allTextContents()
    assert.deepEqual(years,[...new Set(years)].sort().reverse())
    assert.match(await agenda.innerText(),/未收录/)
    assert.match(await agenda.innerText(),/不适用/)
    for(const date of await agenda.locator('time').allTextContents()) assert.match(date,/^\d{4}-\d\d-\d\d/)
    await layout('calendar')
    // Enter the 2022 history from the calendar and keep the graph blind.
    const usRow=agenda.locator('article').filter({hasText:'2022-09-13'})
    assert.doesNotMatch(await usRow.innerText(),/8\.3%|0\.2 个百分点/)
    const survey=cpiProfiles.us22
    assert.equal(await usRow.getByRole('link',{name:/预期来源/}).getAttribute('href'),survey.surveyUrl)
    await button('揭晓公布值',usRow).click()
    assert.match(await usRow.innerText(),/8\.3%/)
    await button('隐藏公布值',usRow).click()
    await button(/传导图/,usRow).click()
    const graphCase=page.getByLabel('核验 CPI 事件')
    const currentCase=page.locator('.casePage')
    const memo=page.getByLabel('预判和失效条件')
    const blind=async ()=>{
      await currentCase.waitFor()
      assert.equal(await currentCase.locator('.outcome,.audit').count(),0)
      assert.equal(await currentCase.getByRole('link',{name:survey.survey}).getAttribute('href'),survey.surveyUrl)
      assert.doesNotMatch(await currentCase.innerText(),/8\.3%|0\.2 个百分点|21,913\.52|-3\.52%|20:34|窗口收益/)
      assert.equal(await currentCase.locator('a[href*="09132022"], a[href*="binance.vision"]').count(),0)
    }
    await blind()
    assert.equal(await graphCase.inputValue(),'us22')
    assert.match(await currentCase.innerText(),/2022-09-13 20:30/)
    assert.match(await currentCase.innerText(),/8\.1%/)
    assert.equal(await currentCase.locator('.hypPath li').count(),6)
    assert.equal(await currentCase.locator('.conditional [aria-pressed=true]').count(),0)
    await button('低于预期',currentCase).click()
    const originatingHypothesis=page.url()
    assert.doesNotMatch(originatingHypothesis,/hypothesis=/)
    await button(/返回日历/,currentCase).click()
    await usRow.waitFor()
    assert.doesNotMatch(page.url(),/hypothesis/)
    await button(/行情复盘/,agenda.locator('article').filter({hasText:'2026-11-10'})).click()
    await page.getByLabel('选择历史事件').waitFor()
    assert.equal(await page.getByLabel('选择历史事件').inputValue(),'cpi26')
    assert.equal(await currentCase.locator('.conditional [aria-pressed=true]').count(),0)
    await page.goBack()
    await usRow.waitFor()
    await page.goBack()
    await blind()
    assert.equal(page.url(),originatingHypothesis)
    assert.equal(await button('低于预期',currentCase).getAttribute('aria-pressed'),'true')
    await currentCase.getByLabel('美元指数',{exact:true}).check()
    await currentCase.getByLabel('BTC/USDT',{exact:true}).check()
    await memo.fill('若利率预期不升，重新检查判断')
    await button('1 小时',currentCase).click()
    await button('低于预期',currentCase).click()
    await layout('blind graph')
    await button(/在历史 K 线上验证/,currentCase).click()
    await page.getByLabel('选择历史事件').waitFor()
    await blind()
    assert.equal(await button('1 小时',currentCase).getAttribute('aria-pressed'),'true')
    assert.equal(await button('低于预期',currentCase).getAttribute('aria-pressed'),'true')
    assert.match(await memo.inputValue(),/重新检查/)
    const expandReplay=button('放大图表',currentCase)
    const large=page.getByRole('dialog',{name:'复盘 K 线大图'})
    const inlineHeight=await currentCase.getByRole('img',{name:/分钟聚合/}).evaluate(el=>el.clientHeight)
    await expandReplay.press('Enter')
    await large.locator('svg text').first().waitFor()
    assert(await large.getByRole('img',{name:/分钟聚合/}).evaluate(el=>el.clientHeight)>inlineHeight)
    assert.match(await large.innerText(),/美国 CPI.*2022-09-13 20:30.*1 小时/)
    assert.equal(await large.getByRole('slider',{name:'终点'}).getAttribute('max'),'19')
    assert.equal(await large.locator('.candleEvents,.pending').count(),0)
    await button('关闭大图',large).click()
    await large.waitFor({state:'detached'})
    await blind()
    assert(await expandReplay.evaluate(el=>el===document.activeElement))
    assert.equal(await currentCase.locator('input:checked').count(),2)
    await button('提交盲测并核验',currentCase).click()
    assert.match(await page.locator('.audit .assessment').innerText(),/背离出现在整体 CPI/)
    await button('隐藏后续行情').click()
    await blind()
    await button('高于预期',currentCase).click()
    await button(/返回日历/).click()
    await usRow.waitFor()
    assert.equal(await usRow.getAttribute('aria-current'),'true')
    assert.doesNotMatch(await usRow.innerText(),/8\.3%/)

    await button(/行情复盘/,agenda.locator('article').filter({hasText:'2026-11-10'})).click()
    const chart=page.getByRole('img',{name:/分钟聚合/})
    for(const revealed of [false,true]) {
      if(revealed) await button(/揭晓实际/).click()
      for (const interval of ['5 分钟','1 小时','4 小时','24 小时','7 天']) {
        await button(interval).click()
        await chart.locator('svg text').first().waitFor()
        const ticks=await chart.locator('svg text').evaluateAll(nodes=>nodes.map(el=>{
          const rect=el.getBoundingClientRect()
          return {text:el.textContent,left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom}
        }))
        const labels=ticks.filter(el=>/^\d+,\d{3}(\.\d+)?$/.test(el.text))
        assert(labels.length>=2 && new Set(labels.map(x=>x.text)).size===labels.length,JSON.stringify(ticks))
        const event=ticks.find(el=>el.text==='事件')
        assert.equal(!!event,revealed)
        if(event) assert(labels.every(t=>t.right<event.left||t.bottom<event.top||t.top>event.bottom))
        assert(labels.every(t=>t.left>=0 && t.right<=width))
      }
    }
    await layout('replay')
    await page.getByLabel('选择历史事件').selectOption('us22')
    assert.equal(await page.locator('.audit').count(),0)
    await button('5 分钟').click()
    await button('高于预期',currentCase).click()
    await button('提交盲测并核验',currentCase).click()
    const releaseCard=page.locator('.audit [data-node="0"]')
    const btcCard=page.locator('.audit [data-node="5"]')
    assert.equal(await releaseCard.getByRole('link',{name:survey.survey}).getAttribute('href'),survey.surveyUrl)
    assert.deepEqual(await releaseCard.locator('dd').allTextContents(),['8.1%','8.3%'])
    assert.match(await releaseCard.innerText(),/较前值 -0\.2 个百分点，较预期 \+0\.2 个百分点/)
    assert.match(await releaseCard.locator('a').last().getAttribute('href'),/bls\.gov.*09132022/)
    assert.match(await btcCard.innerText(),/22,713\.69.*20:29/)
    assert.match(await btcCard.innerText(),/21,913\.52.*20:34/)
    assert.match(await btcCard.innerText(),/-3\.52%/)
    assert.match(await btcCard.locator('a').getAttribute('href'),/BTCUSDT-1m-2022-09\.zip$/)
    assert.match(await page.locator('.audit .control').innerText(),/ETH\/USDT/)
    assert.equal(await page.locator('.audit .picked').count(),2)
    await layout('replay evidence cards')
    assert.equal(await page.locator('.audit li').filter({hasText:'数据不足'}).count(),4)
    await button(/核对失效条件/).click()
    await page.locator('.graph').waitFor()
    await layout('graph')
    assert.equal(await page.getByLabel('核验 CPI 事件').inputValue(),'us22')
    await releaseCard.waitFor()
    assert.equal(await page.locator('.audit .picked').count(),2)
    assert.equal(await button('5 分钟',currentCase).getAttribute('aria-pressed'),'true')
    await button('1 小时',page.locator('.historical')).click()
    await page.locator('.historical .audit').getByText(/公布后 1 小时/).waitFor()
    await button('查看BTC/USDT证据',currentCase).click()
    assert.equal(await btcCard.evaluate(el=>el===document.activeElement),true)
    await layout('graph history')
    await graphCase.selectOption('nov26')
    assert.equal(await currentCase.locator('.audit').count(),0)
    await button('7 天',currentCase).click()
    // Keep the directional null-surprise check, this time with an explicit
    // prediction. A neutral forecast is a different hypothesis for this case.
    await button('高于预期',currentCase).click()
    await currentCase.getByLabel('美元指数',{exact:true}).check()
    await currentCase.getByLabel('BTC/USDT',{exact:true}).check()
    await memo.fill('预计高于共识；符合预期则方向假设未确认')
    await button('提交盲测并核验',currentCase).click()
    assert.match(await releaseCard.innerText(),/待确认/)
    assert.match(await btcCard.innerText(),/数据不足/)
    await button('隐藏后续行情',currentCase).click()
    assert.equal(await currentCase.locator('.audit').count(),0)
    assert.equal(await currentCase.locator('.conditional [aria-pressed=true]').count(),0)
    assert.equal(await currentCase.locator('input:checked').count(),2)
    await button('符合预期',currentCase).click()
    await memo.fill('预计与共识相同，仍检查利率和现货变化')
    await button('提交盲测并核验',currentCase).click()
    assert.match(await releaseCard.innerText(),/符合/)
    assert.match(await page.locator('.audit .assessment').innerText(),/不据此预判其他资产方向/)
    assert.match(await btcCard.innerText(),/数据不足/)
    await button(/在历史 K 线上验证/,currentCase).click()
    await page.getByLabel('选择历史事件').waitFor()
    assert.equal(await page.getByLabel('选择历史事件').inputValue(),'nov26')
    assert.match(await currentCase.locator('.caseHeader .tag').innerText(),/已提交盲测/)
    assert.equal(await button('7 天',currentCase).getAttribute('aria-pressed'),'true')
    assert.equal(await button('符合预期',currentCase).getAttribute('aria-pressed'),'true')
    await page.goBack()
    assert.equal(await graphCase.inputValue(),'nov26')
    await releaseCard.waitFor()
    await button('隐藏后续行情',currentCase).click()
    assert.equal(await currentCase.locator('.conditional [aria-pressed=true]').count(),0)
    await page.goForward()
    await page.getByLabel('选择历史事件').waitFor()
    assert.equal(await currentCase.locator('.outcome,.audit').count(),0)
    await page.goBack()
    await graphCase.waitFor()
    await graphCase.selectOption('us22')
    await blind()
    await button('5 分钟',currentCase).click()
    await button('仅查看 · 揭晓历史数据').click()
    await page.reload()
    await blind()
    await button(/在历史 K 线上验证/).click()
    assert.equal(await page.getByLabel('选择历史事件').inputValue(),'us22')
    await blind()

    // Verify the production reader fails closed when the proof is missing.
    if (width===1440 || width===320) {
      const archive=evidence.archives['BTCUSDT-1m-2022-09']
      const html=readFileSync(join(root,'public','index.html'),'utf8')
      assert(html.includes(archive))
      await page.route(base,route=>route.fulfill({body:html.replace(archive,''),contentType:'text/html; charset=utf-8'}))
      await page.reload()
      await blind()
      assert.equal(await page.locator('.replayChart').count(),0)
      assert.equal(await expandReplay.count(),0)
      await button(/揭晓实际/).click()
      assert.equal(await page.locator('.candleReadout').count(),0)
      assert.match(await btcCard.innerText(),/数据不足/)
      assert.doesNotMatch(await btcCard.innerText(),/-3\.52%/)
      await page.unroute(base)
    }
    // The five non-CPI cases retain their chart, reveal state and note keys.
    if (width===1440) {
      for (const id of ['etp24','cut24','tariff','hike26','dec26']) {
        await page.getByLabel('选择历史事件').selectOption(id)
        await chart.locator('svg text').first().waitFor()
        assert.equal(await page.locator('.outcome,.audit').count(),0)
        if (id==='tariff') assert.doesNotMatch(await currentCase.textContent(),/去杠杆|清算放大|100%/)
        await button(/揭晓实际/).click()
        assert.equal(await page.locator('.outcome .results>div').count(),5)
        assert.equal(await page.locator('.audit').count(),0)
      }
    }

    // Exercise the actual research path, including an older query with
    // complete history even when the latest fixed fixture has no analogs.
    await page.goto(base+'#home')
    await card.getByText(quote.time,{exact:true}).waitFor()
    await button(/历史相似行情/,compare).click()
    const query=page.locator('.matchQuery')
    const anchor=query.locator('.matchAnchor')
    const rows=page.locator('.matchRow')
    const dateInput=query.getByLabel(/观测日/)
    const chooseDate=async date=>{
      await dateInput.fill(date)
      await button('按此日匹配',query).click()
      assert(page.url().includes('date='+date))
    }
    // The legacy 34c5b08e snapshot deliberately exercises cached VIX.
    const btcOnly=!!series.vix.cached
    if (btcOnly) {
      await query.locator('[role=status]').filter({hasText:'^VIX · 快照沿用缓存'}).waitFor()
      assert.equal(await rows.count(),0)
      await button('仅 BTC',query).click()
    }
    const auto=analogs(series,clock,{btcOnly})
    await anchor.filter({hasText:auto.target.date}).waitFor()
    assert.equal(await rows.count(),auto.rows.length)
    if (!auto.rows.length) await page.getByText('没有达到门槛的相似案例').waitFor()
    await chooseDate('2026-10-30')
    const history=analogs(series,clock,{btcOnly,matchDate:'2026-10-30'})
    await anchor.filter({hasText:'2026-10-30'}).waitFor()
    assert.equal(await rows.count(),10)
    assert.deepEqual(await rows.evaluateAll(list=>list.map(el=>el.dataset.date)),history.rows.map(r=>r.date))
    assert.match(await page.locator('.matchDistribution').innerText(),/不能当作未来概率/)
    for (const d of history.distributions) {
      const slot=page.locator('.returnGrid [data-days="'+d.days+'"]')
      const details=await slot.innerText()
      assert(details.includes('有效 '+d.n+' 例'))
      assert(details.includes(d.up+'/'+d.n))
      assert(details.includes(d.median.toFixed(2)+'%'))
      assert(details.includes(d.worst.toFixed(2)+'%'))
      assert.equal(await slot.locator('i').count(),d.n)
    }
    await query.locator('summary').click()
    assert.equal(await query.locator('.matchSources a').count(),btcOnly?1:3)
    assert.equal(await query.locator('.matchSources a').first().getAttribute('href'),series.btc.url+'history/')
    await rows.first().locator('summary').click()
    assert.equal(await rows.first().locator('.gapList li').count(),btcOnly?3:5)
    assert.match(await rows.first().innerText(),/差距最大/)
    await layout('historical cases and distribution')
    await button(/查看截至当日/,rows.first()).click()
    await page.locator('.cutoff').filter({hasText:history.rows[0].date}).waitFor()
    await button(/历史相似行情/,compare).click()
    assert.equal(await dateInput.inputValue(),history.rows[0].date)
    if (!btcOnly) await anchor.filter({hasText:history.rows[0].date}).waitFor()
    await chooseDate('2026-12-05') // Saturday, never carry Friday's equity quote.
    await query.locator('[role=status]').waitFor()
    assert.equal(await rows.count(),0)
    await button('仅 BTC',query).click()
    await anchor.filter({hasText:'2026-12-05'}).waitFor()
    assert.equal(await page.locator('.matchFacts b').count(),3)
    await page.reload()
    await anchor.filter({hasText:'2026-12-05'}).waitFor()
    assert.equal(await button('仅 BTC',query).getAttribute('aria-pressed'),'true')
    assert.equal(await dateInput.inputValue(),'2026-12-05')
    await button('最近完整日',query).click()
    await anchor.filter({hasText:analogs(series,clock,{btcOnly:true}).target.date}).waitFor()
    assert(!page.url().includes('date='))
    await layout('BTC-only replay')
    await button(/返回事件回放/,query).click()
    await page.getByLabel('选择历史事件').waitFor()
    assert.equal(await page.locator('.outcome,.audit').count(),0)
    await button(/历史相似行情/,page.locator('.caseHeader')).click()
    await query.waitFor()
    if (btcOnly) await button('仅 BTC',query).click()
    await chooseDate('2022-02-01')
    await page.getByText('历史样本不足',{exact:true}).waitFor()
    await layout('sparse history')

    // Replay both review failures through the real market.json reader. The
    // embedded fallback and HTTP can contain the same fixture, so advance
    // only the envelope timestamp to exercise the incoming snapshot.
    await page.goto(base+'#home')
    const checkTime=Date.parse(market.asOf)+2000
    await page.clock.setSystemTime(new Date(checkTime))
    const proof=storeFixture(publication)
    await proof.install(page,base)
    const ratesAlert=page.locator('.divergence').filter({hasText:'10 年期美债收益率与纳指同跌'})
    for (const key of ['vix','nasdaq']) {
      const response=structuredClone(market)
      response.asOf=new Date(checkTime-1000).toISOString()
      delete response.series[key].cached
      if (key==='vix') {
        // Both December Mac snapshots report VIX at 21:15:01Z (16:15 ET).
        const s=response.series.vix
        s.asOf=s.asOf.replace(/:\d\d:\d\dZ$/,':08:00Z')
      } else {
        response.errors={...response.errors,nasdaq:'刷新失败 URLError，沿用上次可用观测'}
      }
      proof.set('market',response)
      await page.reload()
      const observation=brief.locator('.observation[data-series='+key+']')
      await observation.filter({hasText:key==='vix'?'盘中读数':'缓存'}).waitFor()
      const assessment=brief.locator('.assessment'), headline=assessment.locator('h3')
      const details=assessment.locator('details'), disclosure=details.locator('summary')
      assert.equal(await disclosure.innerText(),'依据与反证')
      assert.equal(await details.evaluate(el=>el.open),false)
      await disclosure.click()
      await details.locator('p').last().waitFor()
      // An unverified equity input must not displace an independent nominal spread.
      // Some archived snapshots lack a verified yield pair and lead with the risk summary.
      if(!snapshot || await assessment.locator('#brief-curve').count()){
        const {us10y,us2y}=response.series
        const spread=i=>+((us10y.points.at(i)[1]-us2y.points.at(i)[1])*100).toFixed(8)
        const current=spread(-1),delta=+(current-spread(-2)).toFixed(8)
        const move=delta===0?'持平':(delta>0?'走阔 ':'收窄 ')+Math.abs(delta)+' bp'
        const text=(await headline.innerText()).replaceAll('\u00a0',' ')
        assert(text.startsWith('美债 10 年与 2 年名义利差'+move),text)
        assert(text.includes('10Y '+us10y.points.at(-1)[1]+'% − 2Y '+us2y.points.at(-1)[1]+'% = '+current+' bp'),text)
        assert.equal((await details.locator('p').last().innerText()).split('。')[0],'风险偏好待确认')
      }else assert.equal(await headline.innerText(),'风险偏好待确认')
      await disclosure.click()
      assert.equal(await details.evaluate(el=>el.open),false)
      const equity=group('equity').locator('summary')
      assert.match(await equity.innerText(),/方向待确认/)
      assert.match(await equity.innerText(),key==='vix'?/盘中读数/:/沿用缓存/)
      assert.match(await group('labor').locator('summary').innerText(),/分歧 · 同降/)
      // A VIX issue alone cannot invalidate a Treasury/Nasdaq comparison.
      const expected=key==='vix' && observations(series,checkTime)[0].hit ? 1 : 0
      assert.equal(await ratesAlert.count(),expected)
      await layout('source fallback '+key)
      await button(/历史相似行情/,compare).click()
      if (key==='vix') {
        // The next morning's Beijing timestamp can contain the rejected
        // date, so compare the UTC trading date itself.
        const expectedDay=analogs(readMarketSeries(response),checkTime).target.date
        assert(expectedDay<market.series.vix.points.at(-1)[0])
        assert((await anchor.locator('span').innerText()).startsWith(expectedDay))
      } else {
        await query.locator('[role=status]').filter({hasText:'未通过核验'}).waitFor()
        assert.equal(await rows.count(),0)
      }
      await page.goto(base+'#home')
    }
    await page.close()
    console.log(width+'px OK · home, dashboard/order/pins/preferences, conditions/keyboard/gaps, VIX cutoff, cache fallback, navigation, correlation, news, story, report/export/evidence, calendar, replay ×10, CPI graph/notes/hidden results, historical analogs/sparse dates/gaps, sectors/splits/cursor')
  }
} finally {
  await browser?.close()
  server.close()
  cleanup()
}

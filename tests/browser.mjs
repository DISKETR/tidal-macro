import assert from 'node:assert/strict'
import http from 'node:http'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {site} from './site.mjs'
import {observations, riskContext} from '../ui/insights.js'
import {readMarketSeries} from '../ui/market.js'
import {bjTime} from '../ui/freshness.js'
import {dailyQuote, paired} from '../ui/state.js'
import {reviewStory} from '../lib/news.js'
import {bj} from '../lib/events.ts'

const snapshot=process.env.TIDAL_SNAPSHOT
const {root,read,clock,cleanup}=site(snapshot)
const market=read('market')
const series=readMarketSeries(market)
const report=read('report').reports[0]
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
let browser
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
  const base='http://127.0.0.1:'+server.address().port+'/tidal-macro/'
  for(const width of [1440,390,768,320]) {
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
        for(const el of document.querySelectorAll('main .tile,main .factor,.newsline,.agenda article,.brief,.coefficient,.liveSpot a,.rp-entry,.audit li,.sourceLedger>div,.signals,.observation,.nextEvent')) {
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
    const brief=page.locator('.brief')
    assert((await brief.innerText()).includes(riskContext(series,clock).summary))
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
    await page.goBack()
    await brief.waitFor()
    const matches=observations(series,clock).filter(r=>r.hit)
    await page.locator('.signals summary').click()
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
    await button(/QQQ \/ NVDA/).click()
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
      await button(/新闻中心/,page.locator('.story')).click()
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
      await button(/新闻中心/,story).click()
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
    if(!snapshot) assert(md.includes('公司清盘') && md.includes('合约强平'))

    await nav('经济日历')
    const agenda=page.locator('.agenda')
    await agenda.getByText(/实际\s+未公布/).first().waitFor()
    await button('历史回放').click()
    await agenda.getByText('2022 年').waitFor()
    const years=await agenda.locator('.year').allTextContents()
    assert.deepEqual(years,[...new Set(years)].sort().reverse())
    assert.match(await agenda.innerText(),/未收录/)
    assert.match(await agenda.innerText(),/不适用/)
    for(const date of await agenda.locator('time').allTextContents()) assert.match(date,/^\d{4}-\d\d-\d\d/)
    await layout('calendar')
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
    await button(/揭晓实际/).click()
    await page.locator('.audit').getByText(/8.1% → 8.3%/).waitFor()
    assert.equal(await page.locator('.audit li').filter({hasText:'数据不足'}).count(),4)
    await button(/核对失效条件/).click()
    await page.locator('.graph').waitFor()
    await layout('graph')
    assert.equal(await page.getByLabel('核验 CPI 事件').inputValue(),'us22')
    await button('揭晓历史数据并逐项核验').click()
    await button('1 小时',page.locator('.historical')).click()
    await page.locator('.historical .audit').getByText(/公布后 1 小时/).waitFor()
    await layout('graph history')
    await button(/在历史 K 线上验证/).click()
    assert.equal(await page.getByLabel('选择历史事件').inputValue(),'us22')
    // Replay both review failures through the real market.json reader. The
    // embedded fallback and HTTP can contain the same fixture, so advance
    // only the envelope timestamp to exercise the incoming snapshot.
    await page.goto(base+'#home')
    const checkTime=Date.parse(market.asOf)+2000
    await page.clock.setSystemTime(new Date(checkTime))
    let response
    await page.route('**/store/market.json*',r=>r.fulfill({json:response}))
    const ratesAlert=page.locator('.divergence').filter({hasText:'10 年期美债收益率与纳指同跌'})
    for (const key of ['vix','nasdaq']) {
      response=structuredClone(market)
      response.asOf=new Date(checkTime-1000).toISOString()
      delete response.series[key].cached
      if (key==='vix') {
        // Both December Mac snapshots report VIX at 21:15:01Z (16:15 ET).
        const s=response.series.vix
        s.asOf=s.asOf.replace(/:\d\d:\d\dZ$/,':08:00Z')
      } else {
        response.errors={...response.errors,nasdaq:'刷新失败 URLError，沿用上次可用观测'}
      }
      await page.reload()
      const observation=brief.locator('.observation[data-series='+key+']')
      await observation.filter({hasText:key==='vix'?'盘中读数':'缓存'}).waitFor()
      assert.equal(await brief.locator('h3').first().innerText(),'风险偏好待确认')
      // A VIX issue alone cannot invalidate a Treasury/Nasdaq comparison.
      const expected=key==='vix' && observations(series,checkTime)[0].hit ? 1 : 0
      assert.equal(await ratesAlert.count(),expected)
      await layout('source fallback '+key)
    }
    await page.close()
    console.log(width+'px OK · home, VIX cutoff, cache fallback, navigation, correlation, news, story, report/export, calendar, replay ×10, graph')
  }
} finally {
  await browser?.close()
  server.close()
  cleanup()
}

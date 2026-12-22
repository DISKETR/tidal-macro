// Run: node --experimental-strip-types tests/observation.browser.mjs
// A private browser context per viewport. No external fetch, writes to the
// production store or changes to the user's own storage or sync process.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {storeFixture} from './storeFixture.mjs'
import {chromium} from 'playwright'
import {stocks} from '../ui/market.js'
import {clock,closes,sample} from './observationFixtures.mjs'

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
const base='http://127.0.0.1:3188/tidal-macro/'
const home=base+'#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const html=readFileSync('public/index.html')
try {
  for (const width of [1440,390]) {
    const phone=width===390
    const page=await browser.newPage({viewport:{width,height:phone?844:900},isMobile:phone,hasTouch:phone})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    let market=sample()
    const fixture=storeFixture()
    fixture.set('market',market)
    await page.clock.setFixedTime(new Date(clock))
    await page.route('**/*',route=>{
      const url=route.request().url()
      if (!url.startsWith(base)) return route.abort()
      const name=url.slice(base.length) || 'index.html'
      if (name==='index.html') return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      const key=/^store\/(version|news|calendar|market)\.json$/.exec(name)?.[1]
      return key ? fixture.fulfill(route,key) : route.abort()
    })
    const press=async loc=>phone ? loc.tap() : loc.press('Enter')
    const click=(label,scope=page)=>press(scope.getByRole('button',{name:label,exact:typeof label==='string'}))
    const fit=async section=>assert.deepEqual(await page.evaluate(()=>{
      const items=['html','.assetReading','.quoteProvenance','.sectorSources','.compare','.dashboard','.chartSheet']
      return [...document.querySelectorAll(items.join(','))].filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className)
    }),[],section+' '+width+'px')
    const sync=()=>{
      fixture.set('market',market)
      return click('同步缓存')
    }
    const board=page.locator('.dashboard'), compare=page.locator('.compare'), sector=page.locator('.sectors')
    const quote=key=>board.locator('[data-asset='+key+']')
    await page.goto(home)
    await page.locator('.status[data-state=synced]').waitFor()
    await compare.locator('.chartBasis').filter({hasText:'2026-12-08 至 2026-12-15'}).waitFor()
    await click('自定义看板',board)
    await click('全部隐藏',board)
    for (const key in stocks) await press(board.locator('[data-add='+key+']'))
    await click('保存看板',board)
    for (const [key,[,,,move]] of Object.entries(closes)) {
      const tile=quote(key)
      await tile.filter({hasText:'缓存'}).waitFor()
      assert.equal(await tile.locator('.num,.spark').count(),0)
      await press(tile)
      const reading=page.locator('.assetReading[data-observation='+key+']')
      const headline=await reading.innerText()
      for (const text of ['缓存历史变化',move,'2026-12-14 → 2026-12-15','采集标记','2026-12-16 10:56:02']) {
        assert(headline.includes(text),key+' '+headline+' missing '+text)
      }
      await fit(key)
      await click(/与 BTC 比较/)
      await compare.locator('.trustNote').filter({hasText:stocks[key]+' · 缓存历史'}).waitFor()
      await page.locator('.correlation .trustNote').filter({hasText:'缓存历史'}).waitFor()
      await press(compare.locator('.quoteAudit summary'))
      const provenance=compare.locator('[data-observation='+key+']')
      assert.match(await provenance.innerText(),/缓存[\s\S]*采集标记[\s\S]*行情批次/)
      await fit('compare')
      if (key==='mu') {
        await click('放大图表',compare)
        await page.locator('.chartDialog .trustNote').filter({hasText:'缓存历史'}).waitFor()
        await click('关闭大图')
        await page.locator('.chartDialog').waitFor({state:'hidden'})
      }
      await page.goBack()
      await reading.waitFor()
      await page.goBack()
      await tile.waitFor()
    }

    await click(/美股行业对照/,compare)
    await sector.locator('.sectorNote').filter({hasText:'行情快照'}).waitFor()
    assert.equal(await sector.getByRole('button',{name:'快照区间'}).getAttribute('aria-pressed'),'true')
    await click('2026-11-10 CPI',sector)
    await sector.locator('.sectorNote').filter({hasText:'固定历史档案'}).waitFor()
    await click('快照区间',sector)
    for (const group of [/存储芯片/,/科技与算力/,/加密相关/]) {
      await click(group,sector)
      await sector.locator('.trustNote').filter({hasText:'缓存历史 · 截止 2026-12-15'}).waitFor()
      await sector.locator('.sectorPeriod').filter({hasText:'2026-12-08 → 2026-12-15'}).waitFor()
      await press(sector.locator('.sectorSources summary'))
      assert.match(await sector.locator('.sectorSources').innerText(),/缓存[\s\S]*采集标记/)
      await fit('industry')
      await press(sector.locator('.sectorSources summary'))
    }
    await click(/存储芯片/,sector)
    market=sample(false)
    delete market.series.sndk
    await sync()
    await sector.getByRole('status').filter({hasText:'SNDK · 快照未收录'}).waitFor()
    assert.equal(await sector.locator('.sectorRows').count(),0)
    market=sample(false)
    fixture.set('market',market)
    await click('重新同步行情',sector)
    await sector.locator('.sectorRows').waitFor()
    assert.equal(await sector.locator('.trustNote').count(),0)
    await page.goBack()
    await quote('mu').locator('.num').waitFor()
    assert.doesNotMatch(await quote('mu').innerText(),/缓存/)

    // A +2s quote vs capture inconsistency matters only when that endpoint
    // participates. Hiding Nasdaq alone must not resurrect an invalid point.
    market.series.btc.asOf='2026-12-16T02:41:06Z'
    await sync()
    await compare.locator('.trustNote').filter({hasText:'时点待核实'}).waitFor()
    await press(compare.locator('.legend button').filter({hasText:'纳斯达克'}))
    assert.match(await compare.locator('.chartBasis').innerText(),/2026-12-08 至 2026-12-15/)
    market=sample(false)
    await sync()
    await compare.locator('.chartBasis').filter({hasText:'2026-12-09 至 2026-12-16'}).waitFor()
    assert.match(await compare.locator('.trustNote').innerText(),/盘中参考/)
    await page.clock.setFixedTime(new Date(clock+3*86400000))
    await sync()
    await compare.locator('.trustNote').filter({hasText:'过期快照，截止 2026-12-16'}).waitFor()
    assert.match(await quote('mu').innerText(),/采集已过期/)
    await fit('stale')
    assert.deepEqual(errors,[])
    console.log(width+'px: 8/8 dashboard → detail → paired chart, cache / cutoff / zoom, 3 industries, missing → restored, +2s rejection → recovery, expiry')
    await page.close()
  }
} finally { await browser.close() }

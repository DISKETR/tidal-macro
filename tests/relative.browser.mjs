import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {analogs} from '../ui/analogs.js'
import {readMarketSeries} from '../ui/market.js'
import {storeFixture} from './storeFixture.mjs'

export async function checkRelative(browser,base,publication) {
  // Use the committed daily snapshot even when the suite runs with a
  // rolling feed (which may legitimately have missing ETH / VIX / SPX).
  const data=JSON.parse(readFileSync('public/store/market.json'))
  const date='2026-10-30',clock=Date.parse(data.asOf)+1000
  const result=analogs(readMarketSeries(data),clock,{relative:true,matchDate:date})
  const {original,shared}=result.comparison
  const page=await browser.newPage({viewport:{width:390,height:840},isMobile:true,hasTouch:true,
    timezoneId:browser.browserType().name()==='webkit'?'Asia/Shanghai':'America/New_York'})
  const errors=[]
  const query=page.locator('.matchQuery')
  const mode=name=>query.getByRole('button',{name,exact:true})
  const records=page.locator('.matchRow')
  const listed=()=>records.evaluateAll(all=>all.map(el=>el.dataset.date))
  const details=query.locator('.matchSensitivity')
  const parameters='days=365&assets=btc%2Cnasdaq&date='+date
  page.on('pageerror',e=>errors.push(e.message))
  try {
    await page.clock.setFixedTime(new Date(clock))
    await page.route('https://**/*',route=>route.abort())
    const fixture=storeFixture(publication)
    fixture.set('market',data)
    await fixture.install(page,base)
    const loaded=page.waitForResponse('**/store/market.json*')
    await page.goto(base+'#replay/similar?'+parameters)
    await (await loaded).finished()
    await query.locator('.matchAnchor').filter({hasText:date}).waitFor()
    await mode('相对强弱').tap()
    await details.waitFor()
    assert.equal(page.url(),base+'#replay/similar?'+parameters+'&mode=relative')
    assert.equal(await mode('相对强弱').getAttribute('aria-pressed'),'true')
    assert.equal(await query.locator('.matchFacts b').count(),7)
    assert.deepEqual(await listed(),result.rows.map(row=>row.date))
    const summary=details.locator('summary')
    await summary.focus()
    await page.keyboard.press('Enter')
    assert((await details.innerText()).includes('重合 '+shared.length+' 例'))
    for(const d of original.dates) assert((await details.innerText()).includes(d))
    await query.locator('.matchMethod:not(.matchSensitivity) summary').tap()
    assert.equal(await query.locator('.matchSources a').count(),5)
    assert.match(await query.innerText(),/不是交易所 ETH\/BTC 报价/)
    const first=records.first()
    await first.locator('summary').tap()
    assert.equal(await first.locator('.gapList li').count(),7)
    assert.match(await first.innerText(),/ETH\/BTC 7 日.*纳指超额.*个百分点/s)
    for(const width of [1440,768,390,320]) {
      await page.setViewportSize({width,height:width===320?340:900})
      await page.evaluate(()=>document.fonts.ready)
      const overflow=await page.evaluate(()=>[document.documentElement,
        ...document.querySelectorAll('.matches .panel,.matchFilters,.matchFilters .seg,.matchFacts>div,.matchSensitivity,.gapList li')]
        .filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+2).map(el=>el.tagName+'.'+el.className))
      assert.deepEqual(overflow,[],width+'px: '+overflow.join(', '))
    }
    await first.getByRole('button',{name:/截至当日/}).tap()
    await page.locator('.cutoff').filter({hasText:result.rows[0].date}).waitFor()
    assert(page.url().includes('assets=btc%2Cnasdaq%2Cvix%2Ceth%2Cspx'))
    assert(!page.url().includes('mode='))
    await page.goBack()
    await details.waitFor()
    await page.reload()
    await details.waitFor()
    assert.deepEqual(await listed(),result.rows.map(row=>row.date))
    await summary.tap()
    await details.getByRole('button',{name:/查看原 5 项/}).tap()
    assert.equal(page.url(),base+'#replay/similar?'+parameters)
    assert.deepEqual(await listed(),original.dates)
    await mode('仅 BTC').tap()
    assert.equal(await query.locator('.matchFacts b').count(),3)
    await mode('相对强弱').tap()
    fixture.set('market',{...data,errors:{spx:'test only'}})
    await page.reload()
    await query.locator('[role=status]').filter({hasText:'^GSPC · 快照沿用缓存'}).waitFor()
    assert.equal(await records.count(),0)
    assert.equal(await details.count(),0)
    await mode('BTC 与美股').tap()
    await query.locator('.matchAnchor').waitFor()
    assert.deepEqual(await listed(),original.dates)
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320–1440px OK · relative mode, same-date controls, sources, cutoff, Back, reload and stale SPX')
  } finally {await page.close()}
}

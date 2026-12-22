// node --experimental-strip-types tests/homeReading.browser.mjs
// Entirely offline. All synthetic quotes and withdrawals live in this tab.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {storeFixture} from './storeFixture.mjs'
import saved from '../public/store/market.json' with {type:'json'}
import {bj} from '../lib/events.ts'
import {bjTime} from '../ui/freshness.js'
import {change,fmt,last} from '../lib/research.ts'

const base='https://example.test/tidal-macro/'
const html=readFileSync('public/index.html')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
const market=structuredClone(saved)
const batch=market.asOf='2026-12-22T05:42:44Z'
const now=Date.parse(batch)+60000
const {series}=market
market.errors={}
function extend(key,asOf,from,before,value){
  const s=series[key]
  Object.assign(s,{asOf,retrievedAt:batch,cached:false,
    points:[...s.points.filter(([d])=>d<from),[from,before],[asOf.slice(0,10),value]]})
}
extend('us2y','2026-12-21','2026-12-18',4.8,4.85)
extend('real','2026-12-21','2026-12-18',2.8,2.77)
extend('vix','2026-12-21T21:15:01Z','2026-12-18',21,19)
extend('nasdaq','2026-12-21T21:11:11Z','2026-12-18',24000,24300)
extend('spx','2026-12-21T21:05:00Z','2026-12-18',7200,7250)
extend('usd','2026-12-22T05:17:59Z','2026-12-21',100,101)
extend('gold','2026-12-22T05:15:00Z','2026-12-21',3500,3480)
extend('oil','2026-12-22T05:11:11Z','2026-12-21',78,79)
extend('etf','2026-12-11','2026-12-10',4,-20)

const primary=['us2y','real','usd','vix','nasdaq','spx']
const all=[...primary,'etf','gold','oil']
const selection='?days=30&assets=btc%2Cnasdaq%2Cgold&hidden=gold'
try {
  for (const [width,height] of [[320,640],[390,844],[768,1024],[1363,936],[1440,900]]) {
    const touch=width<800
    const page=await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(7000)
    const fixture=storeFixture()
    fixture.set('market',market)
    fixture.setBuilt(batch)
    await page.clock.setFixedTime(new Date(now))
    await page.route('**/*',route=>{
      const url=route.request().url()
      if (url===base) return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      const name=url.startsWith(base) && /store\/(market|news|calendar|version|report)\.json/.exec(url)?.[1]
      if (name) return fixture.fulfill(route,name)
      if (url.startsWith('https://www.okx.com/')) {
        const instId=new URL(url).searchParams.get('instId')
        return route.fulfill({json:{code:'0',data:[{instId,instType:'SPOT',ts:now-5000,last:'12345.67'}]}})
      }
      return route.abort()
    })
    const press=el=>touch?el.tap():el.press('Enter')
    const card=id=>page.locator('.brief .observation[data-series='+id+']')
    const fit=async()=>assert.deepEqual(await page.evaluate(()=>{
      const nodes=document.querySelectorAll('html,.marketStrip,.facts,.observation,.spotButton,.nextEvent,.compare,.evidence')
      return [...nodes].filter(n=>n.clientWidth<n.scrollWidth-2).map(n=>n.className || n.tagName)
    }),[])
    await page.goto(base+'#home')
    await page.locator('#brief-us2y').waitFor()
    await page.locator('.spotButton time').first().waitFor()
    await page.evaluate(()=>document.fonts.ready)
    await fit()
    const readings=await page.locator('.coreFacts .observation').evaluateAll(nodes=>nodes.map(n=>n.dataset.series))
    assert.deepEqual(readings,primary)
    for (const key of all) {
      const node=card(key),s=series[key]
      const box=await node.boundingBox()
      assert(box.width>=44 && box.height>=44)
      const text=await node.innerText()
      assert(text.includes(s.points.at(-1)[0]))
      if(key!=='etf') {
        assert(text.includes(fmt(last(s))+(s.unit==='%'?'%':'')),key)
        assert(text.includes(change(s)),key)
        assert.equal(await node.locator('time').last().getAttribute('datetime'),s.points.at(-2)[0])
      }
      if (['usd','gold','oil'].includes(key)) {
        assert.match(text,/快照参考/)
        assert.doesNotMatch(text,/收盘/)
      }
    }
    assert.match(await card('us2y').innerText(),/4\.85%[\s\S]*\+5\.00 bp/)
    assert.match(await card('real').innerText(),/2\.77%[\s\S]*-3\.00 bp/)
    assert.match(await page.locator('.flowFact').innerText(),/日终净额[\s\S]*-20\.0\s*百万美元[\s\S]*交易日 2026-12-11[\s\S]*披露滞后/)
    assert((await page.locator('.spotGroup').innerText()).includes(bj(now-5000,true)))
    assert.match(await page.locator('.assessment').innerText(),/股指走高，波动率回落/)
    const event=await page.locator('.nextEvent .head').boundingBox()
    assert(event.y+event.height<=height,width+'px lead event')
    if (width>=1363) {
      const plot=await page.locator('.deskLead .compare [role=img]').boundingBox()
      assert(plot.y+plot.height<=height,'primary plot')
    }
    if (width===390 || width===1440) {
      await page.goto(base+'#home'+selection)
      const detail=page.locator('.evidence')
      for (const id of ['us2y','usd','spx','gold','oil','etf']) {
        const s=series[id]
        await press(card(id))
        await detail.locator('dl').waitFor()
        assert.equal(await detail.locator('a[target=_blank]').getAttribute('href'),s.url)
        const text=await detail.innerText()
        assert(text.includes(s.source))
        assert(text.includes(bjTime(batch)))
        if (id!=='etf') assert(text.includes(s.points.at(-2)[0]) && text.includes(change(s)))
        if (id==='usd') assert(text.includes(bjTime(s.asOf)) && text.includes('未确认收盘'))
        if (id==='us2y') assert(text.includes('基点'))
        await fit()
        if (id==='gold') await page.goBack()
        else await press(detail.locator('a[href^="#home"]'))
        await page.waitForFunction(id=>document.activeElement?.id==='brief-'+id,id)
        assert.equal(page.url(),base+'#home'+selection)
      }
      const cross=page.locator('.commodityFacts button')
      await press(cross)
      await page.waitForURL(/#cross\/gold\?days=30&assets=usd%2Cgold%2Coil/)
      await page.locator('.compare .legend').waitFor()
      await page.goBack()
      await page.waitForFunction(()=>document.activeElement?.dataset.return==='home:commodities')
      const bad=structuredClone(market)
      bad.series.us2y.name=series.us10y.name
      bad.series.vix.asOf='2026-12-21T21:14:59Z'
      bad.series.spx.cached=true
      bad.errors.nasdaq='failed'
      bad.series.usd.asOf='2026-12-21T05:17:00Z'
      bad.series.etf.retrievedAt='2026-12-11T21:59:59Z'
      delete bad.series.oil
      fixture.set('market',bad)
      await page.reload()
      await page.locator('#unavailable-brief-us2y').waitFor()
      for(const id of ['us2y','usd','vix','oil','etf']) {
        assert.equal(await card(id).getAttribute('href'),null)
        assert.equal(await card(id).getAttribute('tabindex'),'-1')
        assert.equal(await card(id).locator('strong').innerText(),'—')
      }
      assert.match(await card('etf').innerText(),/披露时间待核实/)
      assert.match(await card('vix').innerText(),/盘中读数/)
      assert.match(await card('vix').getAttribute('aria-label'),/盘中读数/)
      assert.match(await card('nasdaq').innerText(),/缓存/)
      assert.doesNotMatch(await card('nasdaq').innerText(),/%/)
      assert.match(await card('oil').innerText(),/缺测/)
      assert.match(await card('spx').innerText(),/缓存/)
      assert.doesNotMatch(await card('spx').innerText(),/%/)
      assert.match(await page.locator('.assessment').innerText(),/风险偏好待确认/)
      assert(await cross.isDisabled())
      await fit()
    }
    assert.deepEqual(errors,[])
    console.log('Home',width,height,'OK · synthetic daily, spot, lagged ETF, event and chart',
      width===390 || width===1440?'· evidence, return focus, commodities and withdrawal':'')
    await page.close()
  }
} finally {await browser.close()}

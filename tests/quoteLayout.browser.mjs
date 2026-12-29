// Exercise the embedded fallback, with independently clocked spot prices.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const site='https://quotes.test/tidal-macro/'
const file=pathToFileURL(process.env.INDEX_HTML || 'public/index.html')
const html=readFileSync(file)
const now=Date.parse('2026-12-29T13:14:51Z')
const page=await browser.newPage({viewport:{width:1440,height:720},deviceScaleFactor:2,
  locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
const errors=[]
page.setDefaultTimeout(15000)
page.on('pageerror',e=>errors.push(e.message))
try {
  await page.clock.setFixedTime(new Date(now))
  await page.routeWebSocket('**/*',w=>w.close())
  await page.route('**/*',r=>{
    const url=new URL(r.request().url())
    if (url.href===file.href) return r.continue()
    if (url.href===site) return r.fulfill({body:html,contentType:'text/html;charset=utf-8'})
    if (url.origin!=='https://www.okx.com') return r.abort()
    const instId=url.searchParams.get('instId'), btc=instId==='BTC-USDT'
    return r.fulfill({json:{code:'0',data:[{instId,instType:'SPOT',
      ts:now-(btc ? 2000 : 95000),last:btc?'48308.50':'1548.88'}]}})
  })
  await page.goto(site+'#home')
  // The Mac adapter also requires opt-in when hosted on localhost.
  const local=page.locator('.localQuote button')
  await page.locator('.commodityFacts .observation').first().waitFor({state:'attached'})
  if (await local.count()) await local.click()
  const spot=page.locator('.spotButton')
  await spot.last().locator('time').waitFor()
  assert.equal(await spot.count(),2)
  assert.match(await spot.first().innerText(),/48,308\.50[\s\S]*2026-12-29 21:14:49/)
  assert.match(await spot.last().innerText(),/1,548\.88[\s\S]*2026-12-29 21:13:16/)
  assert(await spot.last().locator('.warn').isVisible())
  assert.match(await page.locator('.liveSpotLabel').innerText(),/OKX[\s\S]*15 秒[\s\S]*北京时间/)
  assert.match(await page.locator('.flowFact').innerText(),/ETF/)
  await page.evaluate(()=>document.fonts.ready)
  for (const width of [1440,1381,1366,1280,1920,1131,961,960,768,671,670,390,320]) {
    await page.setViewportSize({width,height:width>960?720:844})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const layout=await page.evaluate(()=>{
      const box=selector=>{
        const e=document.querySelector(selector)
        const {x,y,width,height,bottom}=e.getBoundingClientRect()
        return {x,y,width,height,bottom,overflow:e.scrollWidth-e.clientWidth}
      }
      return {btc:box('.spotButton'),eth:box('.spotButton+.spotButton'),label:box('.liveSpotLabel'),
        gold:box('.commodityFacts .observation'),oil:box('.commodityFacts .observation+.observation'),
        etf:box('.flowFact'),link:box('.commodityLinks'),action:box('.commodityLinks button'),body:box('html')}
    })
    const {btc,eth,label,gold,oil,etf,link}=layout
    for (const [key,b] of Object.entries(layout)) assert(b.overflow<=1,width+' overflow '+key)
    for (const b of [btc,eth,gold,oil,etf,link,layout.action]) assert(b.height>=44,width+' target height')
    assert(Math.abs(eth.x-oil.x)<1,width+' quote divider')
    assert(Math.abs(label.width-btc.width-eth.width)<1,width+' source spans both quotes')
    if (width>670) {
      assert(Math.abs(etf.x-link.x)<1,width+' daily flow column')
      assert(Math.abs(etf.width-link.width)<1,width+' right edge')
    }
    if (width>960) assert(label.bottom<=btc.y+1,width+' source above both quotes')
    const links=await page.locator('.commodityLinks .globalGroups a').evaluateAll(items=>items.map(e=>{
      const {x,y,width,height}=e.getBoundingClientRect()
      return {x,y,width,height}
    }))
    assert.equal(links.length,4)
    for (const a of links) {
      assert(a.height>=44 && a.width>=44,width+' shortcut target')
      assert(Math.abs(a.y-links[0].y)<1 && a.y>=layout.action.bottom,width+' single shortcut row')
    }
    console.log(width,'aligned',Math.round(eth.x),Math.round(etf.x))
  }
  await spot.first().press('Enter')
  await page.getByRole('dialog',{name:'BTC/USDT 现货'}).waitFor()
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>document.activeElement===document.querySelector('.spotButton'))
  // File launches expose an explicit opt-in and a stop button in the source row.
  await page.goto(file.href+'#home')
  const start=page.getByRole('button',{name:'开启联网报价'})
  const stop=page.getByRole('button',{name:'停止联网报价'})
  for (const width of [1440,961,768,390,320]) {
    await page.setViewportSize({width,height:844})
    await start.click()
    await spot.last().locator('time').waitFor()
    const target=await stop.boundingBox()
    assert(target.width>=44 && target.height>=44,width+' local stop target')
    assert(await page.locator('.liveSpotLabel').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    await stop.click()
    await start.waitFor()
    console.log(width,'local stop',target.width,target.height)
  }
  assert.deepEqual(errors,[])
} finally { await browser.close() }

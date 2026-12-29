// Offline: node --experimental-strip-types tests/historyDesk.browser.mjs [--webkit]
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium,webkit} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const engine=process.argv.includes('--webkit')?webkit:chromium
const publication=publicationAt(process.env.STORE_DIR || 'public/store')
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const site='https://example.test/tidal-macro/'
const browser=await engine.launch({executablePath:engine===webkit?process.env.WEBKIT_PATH:process.env.CHROMIUM_PATH})
try {
  for (const width of [1440,390,320]) {
    const mobile=width<500
    const page=await browser.newPage({viewport:{width,height:mobile?844:900},hasTouch:mobile,isMobile:mobile,
      locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
    const press=locator=>mobile?locator.tap():locator.click()
    const fixture=storeFixture(publication)
    page.on('pageerror',error=>{throw error})
    page.setDefaultTimeout(10000)
    await page.clock.setFixedTime(new Date(publication.meta.built))
    await page.context().route('**/*',route=>{
      const url=route.request().url()
      if (url===site) return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      const key=url.startsWith(site) && /^store\/(market|news|calendar|report|version)\.json(?:\?|$)/.exec(url.slice(site.length))?.[1]
      if (key) return fixture.fulfill(route,key)
      return route.abort()
    })
    await page.goto(site+'#home')
    await page.locator('.top .status[data-state=synced]').waitFor()
    for (const id of ['us2y','usd','nasdaq']) {
      const home=page.locator('#brief-'+id)
      await press(home)
      const chart=page.locator('.snapshotHistory[data-series="'+id+'"]')
      await chart.waitFor()
      const link=chart.locator('.snapshotDesk a')
      if (id==='nasdaq') assert.equal(await link.count(),0)
      else {
        const hash=new URL(page.url()).hash
        const slider=chart.getByRole('slider')
        const usd=id==='usd'
        if (usd) {
          await press(chart.getByText('1年',{exact:true}))
          if (await chart.getByText('折线',{exact:true}).count()) await press(chart.getByText('折线',{exact:true}))
        }
        await slider.press('ArrowLeft')
        const date=await chart.locator('time').innerText()
        if (!mobile) await slider.hover()
        assert.equal(await chart.locator('time').innerText(),date)
        const target=await link.getAttribute('href')
        assert(target.startsWith('#asset/desk-'+id+'?days='+(usd?365:90)+'&on='+date))
        assert(!target.includes('snapshot='))
        assert(await link.evaluate(a=>a.getBoundingClientRect().right<=innerWidth))
        await press(link)
        const desk=page.locator('.globalTrend [role="slider"]')
        await desk.waitFor()
        assert.equal(new URL(page.url()).hash,target)
        assert((await desk.getAttribute('aria-valuetext')).startsWith(date+' · '))
        if (usd) await page.goBack()
        else await press(page.locator('.contextReturn'))
        await link.and(page.locator(':focus')).waitFor()
        assert.equal(new URL(page.url()).hash,hash)
        assert.equal(await chart.locator('time').innerText(),date)
        assert.equal(await chart.getAttribute('data-kind'),'line')
        assert.equal(await chart.locator('.snapshotTools:first-child [aria-pressed=true]').innerText(),usd?'1年':'3个月')
      }
      await press(page.locator('.evidence a[href^="#home"]'))
      await home.and(page.locator(':focus')).waitFor()
      console.log(engine.name(),width,id,'passed')
    }
    await page.close()
  }
} finally {
  await browser.close()
}

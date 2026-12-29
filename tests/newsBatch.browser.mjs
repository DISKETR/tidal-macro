// No network dependencies. Serve an exact local publication with a controlled
// story order so an article can cross a batch boundary after the visit.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'
import {openNewsRow} from './newsBatch.mjs'

const base='http://127.0.0.1/tidal-macro/'
const html=readFileSync('public/index.html')
const pub=publicationAt(process.env.TIDAL_NAV_STORE||'public/store')
const now=Date.parse(pub.meta.built)+1000
const original='Japan’s biggest power company sold its bitcoin miner business. An onsen may give it a second life.'
const feed=JSON.parse(pub.raw.news)
const make=n=>({
  source:'CoinDesk',score:3,topic:'btc',url:'https://example.org/news/'+n,
  raw:n===31?original:'Bitcoin futures did not move · sample '+n,
  title:'旧标题',iso:new Date(now-(n+10)*60000).toISOString()
})
const items=Array.from({length:35},(_,index)=>make(index))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
try {
  for (const width of [390,320,1440]) {
    const phone=width<711
    const page=await browser.newPage({viewport:{width,height:844},isMobile:phone,hasTouch:phone,
      locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
    const errors=[]
    page.setDefaultTimeout(20000)
    page.on('pageerror',error=>errors.push(error.message))
    const fixture=storeFixture(pub)
    fixture.set('news',{...feed,items})
    await page.clock.setFixedTime(new Date(now))
    await page.route('**/*',route=>{
      const url=route.request().url().split(/[?#]/)[0]
      if (url===base) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const name=url.startsWith(base) && /^store\/(market|news|calendar|report|version)\.json$/.exec(url.slice(base.length))?.[1]
      return name?fixture.fulfill(route,name):route.abort()
    })
    const fire=el=>phone?el.tap():el.click()
    const rows=page.locator('.feed .newsline'),more=page.locator('.feed [data-more-news]')
    const target=page.locator('.newsline[data-return="'+items[31].url+'"]')
    const active=locator=>locator.evaluate(el=>document.activeElement===el)
    const focus=async locator=>{
      await locator.waitFor()
      await page.waitForFunction(url=>document.activeElement?.dataset.return===url,items[31].url)
      assert(await active(locator))
    }
    const fits=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    const source=page.getByLabel('选择来源'),score=page.getByLabel('筛选等级')
    const query=page.locator('.feed .filters input')
    try {
      await page.goto(base+'#news')
      await page.locator('.status:not([data-state=pending])').first().waitFor()
      await source.selectOption('CoinDesk')
      await score.selectOption('3')
      await fire(page.getByRole('button',{name:'重要',exact:true}))
      await query.fill('bitcoin')
      assert.equal(await rows.count(),phone?16:35)
      assert.match(await rows.first().innerText(),/读题提示.*比特币.*期货/)
      await fits()
      if (phone) {
        await fire(more)
        await rows.nth(16).waitFor()
        assert.equal(await rows.count(),32)
        assert(await active(rows.nth(16)))
        await query.fill('比特币挖矿')
        assert.equal(await rows.count(),1)
        await query.fill(original)
        assert.equal(await rows.count(),1)
        await query.fill('bitcoin')
        assert.equal(await rows.count(),16)
        await more.press('Enter')
        await rows.nth(16).waitFor()
      }
      await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      const before=await target.boundingBox()
      assert.match(await target.innerText(),/日本最大电力公司.*温泉/)
      await fire(target)
      await fire(page.locator('.story summary'))
      assert.equal(await page.locator('.story p[lang=en]').innerText(),original)
      await fits()
      await fire(page.locator('.story').getByRole('button',{name:/返回财经新闻/}))
      await focus(target)
      const after=await target.boundingBox()
      assert(Math.abs(before.y-after.y)<=2,'same URL should return to its previous screen position')
      assert.equal(await rows.count(),phone?32:35)
      assert.equal(await source.inputValue(),'CoinDesk')
      assert.equal(await score.inputValue(),'3')
      assert.equal(await query.inputValue(),'bitcoin')
      if (phone) {
        await fire(target)
        const updated={...feed,items:[make(-1),...items],checked:new Date(now).toISOString()}
        fixture.set('news',updated)
        fixture.setBuilt(updated.checked)
        const refreshed=page.waitForResponse('**/store/news.json')
        await fire(page.getByRole('button',{name:'同步缓存'}))
        await (await refreshed).finished()
        await page.locator('.status:not([data-state=pending])').first().waitFor()
        await page.goBack()
        await focus(target)
        assert.equal(await rows.nth(32).getAttribute('data-return'),items[31].url)
        assert.equal(await rows.count(),36)
        assert.equal(await more.count(),0)
        await fire(page.getByRole('button',{name:/回到筛选/}))
        assert(await active(page.locator('.feed h2')))
      }
      await fire(page.locator('#global-search'))
      const input=page.locator('dialog.searchDialog input')
      for (const chord of ['Control+a','Meta+a']) {
        await input.pressSequentially('SNDK')
        await input.press(chord)
        await input.press('Backspace')
        assert.equal(await input.inputValue(),'')
      }
      await input.fill('历史相似行情')
      assert.equal(await page.locator('dialog.searchDialog .searchResult').first().getAttribute('data-search-target'),'replay/similar')
      await input.dispatchEvent('keydown',{key:'Enter',isComposing:true})
      assert(await active(input))
      await input.press('Enter')
      await page.waitForURL(/#replay\/similar(?:\?|$)/)
      const heading=page.locator('.matchQuery h2')
      await heading.waitFor()
      assert(await active(heading))
      assert.equal(await heading.innerText(),'历史相似行情')
      const relative=page.locator('.matchFilters').getByRole('button',{name:'相对强弱',exact:true})
      assert.equal(await relative.getAttribute('aria-pressed'),'false')
      const previous=page.url()
      await fire(page.locator('#global-search'))
      await input.fill('相对强弱')
      const result=page.locator('dialog.searchDialog .searchResult').first()
      assert.equal(await result.getAttribute('data-search-target'),'replay/similar?mode=relative')
      await fire(result)
      await page.waitForURL(/#replay\/similar\?.*mode=relative/)
      assert.equal(await relative.getAttribute('aria-pressed'),'true')
      assert(await active(heading))
      await page.goBack()
      await page.waitForURL(previous)
      assert.equal(await relative.getAttribute('aria-pressed'),'false')
      await page.waitForFunction(()=>document.activeElement?.id==='global-search')
      await fits()
      assert.deepEqual(errors,[])
      console.log({width,first:phone?16:35,returnY:[before.y,after.y],search:'replay/similar',errors})
    } finally {await page.close()}
  }
} finally {await browser.close()}

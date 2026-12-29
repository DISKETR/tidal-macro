// Run after build-ui. All requests stay in this process.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'

const root='https://example.test/tidal-macro/'
const store=process.env.TIDAL_NAV_STORE || 'public/store'
const market=JSON.parse(readFileSync(join(store,'market.json')))
const html=readFileSync('public/index.html')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
try {
  for(const width of [1440,390]) {
    const touch=width===390
    const page=await browser.newPage({viewport:{width,height:touch?844:900},hasTouch:touch,isMobile:touch,locale:'zh-CN'})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(12000)
    await page.clock.setFixedTime(Date.parse(market.asOf)+1000)
    await page.route('**/*',route=>{
      const url=route.request().url().split(/[?#]/)[0]
      if(url===root) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const file=url.slice((root+'store/').length)
      if(url.startsWith(root+'store/') && /^(version|market|calendar|news|report)\.json$/.test(file))
        return route.fulfill({path:join(store,file),contentType:'application/json'})
      return route.abort()
    })
    await page.goto(root+'#home')
    await page.locator('.status:not([data-state=pending])').first().waitFor()
    const home=page.url()
    const open=page.getByRole('button',{name:'搜索',exact:true})
    const modal=page.getByRole('dialog',{name:'站内搜索'})
    const input=modal.getByRole('textbox')
    const activate=control=>touch?control.tap():control.click()
    for(const [id,terms] of Object.entries({
      us2y:['2 年美债','2年美债','2 年期美债','2Y','两年期美债'],
      us10y:['10 年美债','10年美债','10 年期美债','10Y','十年期美债'],
      curve:['期限利差','10Y−2Y'],real:['10 年实际收益率','10Y TIPS']
    })) {
      await activate(open)
      const first=modal.locator('.searchResult').first()
      for(const term of terms) {
        await input.fill(term)
        assert.equal(await first.getAttribute('data-search-target'),'asset/'+id,term)
      }
      await input.dispatchEvent('keydown',{key:'Enter',isComposing:true})
      assert.equal(page.url(),home)
      assert(await input.isVisible())
      if(touch) await activate(first)
      else await input.press('Enter')
      await page.waitForURL(url=>url.hash.split('?')[0]==='#asset/'+id)
      await modal.waitFor({state:'hidden'})
      const title=page.locator('.viewport [data-page-title]')
      await title.waitFor()
      assert.equal(await title.textContent(),market.series[id].name)
      await page.goBack()
      await page.waitForURL(home)
      await open.waitFor()
      assert(await open.evaluate(el=>el===document.activeElement))
      console.log(width,id,terms.length,'OK')
    }
    assert.deepEqual(errors,[])
    await page.close()
  }
} finally {await browser.close()}

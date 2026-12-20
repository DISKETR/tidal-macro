// Serve the local candidate and a complete archived snapshot without network access.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const site='http://127.0.0.1/tidal-macro/'
const html=readFileSync('public/index.html')
const publication=publicationAt(process.env.TIDAL_NAV_STORE||'public/store')
const fixture=storeFixture(publication)
const evidence=process.env.TIDAL_FE_EVIDENCE
console.log('HTML',createHash('sha256').update(html).digest('hex'),'snapshot',publication.meta.hash)

// isVisible alone can pass for a row below the fold or under a fixed navigation bar.
async function onScreen(locator,label) {
  assert(await locator.isVisible(),label)
  const box=await locator.evaluate(element=>{
    const {top,bottom,left,right}=element.getBoundingClientRect()
    const uncovered=[...element.getClientRects()].filter(r=>r.width && r.height).every(r=>
      element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))
    return {top,bottom,left,right,uncovered,inside:top>=0 && left>=0 && bottom<=innerHeight && right<=innerWidth}
  })
  assert(box.inside && box.uncovered,label+' '+JSON.stringify(box))
  return [Math.floor(box.top),Math.ceil(box.bottom)]
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try {
  for (const width of [390,320]) {
    const page=await browser.newPage({viewport:{width,height:844},isMobile:true,hasTouch:true,
      locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    page.setDefaultTimeout(6000)
    await page.clock.setFixedTime(new Date(Date.parse(publication.meta.built)+1000))
    await page.route('**/*',route=>{
      const url=route.request().url().split(/[?#]/)[0]
      if (url===site) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const name=url.startsWith(site) && /^store\/(market|news|calendar|report|version)\.json$/.exec(url.slice(site.length))?.[1]
      if (name) return fixture.fulfill(route,name)
      errors.push(url)
      return route.abort()
    })
    async function capture(key) {
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),width+' '+key+' overflow')
      if (evidence) await page.screenshot({path:join(evidence,width+'-'+key+'.png')})
    }
    try {
      await page.goto(site+'#calendar',{waitUntil:'domcontentloaded'})
      await page.locator('.status:not([data-state=pending])').first().waitFor()
      const details=page.locator('details[data-calendar-practice]')
      const summary=details.locator('summary')
      const practice=details.locator('.surprise')
      const first=page.locator('.agenda article').first()
      await first.waitFor()
      await page.evaluate(()=>document.fonts.ready)
      await capture('closed')
      assert.equal(await details.evaluate(el=>el.open),false)
      assert(await summary.isVisible())
      assert.match(await summary.innerText(),/练习/)
      assert(!await practice.isVisible())
      const date=first.locator('time'),title=first.locator('.wide b'),timer=first.getByRole('timer')
      assert.match(await date.innerText(),/\d{4}-\d\d-\d\d\s*\d\d:\d\d/)
      assert((await title.innerText()).trim())
      assert((await timer.innerText()).trim())
      const positions={date:await onScreen(date,'date and time'),title:await onScreen(title,'title'),
        countdown:await onScreen(timer,'countdown'),
        status:await onScreen(first.locator('small').filter({hasText:/实际\s*未公布/}),'release status')}
      console.log(width,await first.getAttribute('data-event'),positions)
      await summary.tap()
      await practice.waitFor()
      const replay=practice.getByRole('button',{name:/盲测/})
      assert(await replay.isVisible() && await replay.isEnabled())
      await capture('expanded')
      const values=[['前值（可选）','2.1'],['事前共识','2.2'],['实际公布','2.5']]
      for (const [name,value] of values) await practice.getByLabel(name,{exact:true}).fill(value)
      const result=practice.locator('.practiceResult b')
      assert.match(await result.innerText(),/高于预期.*\+0\.30/)
      await summary.tap()
      await practice.waitFor({state:'hidden'})
      assert.equal(await details.evaluate(el=>el.open),false)
      await summary.tap()
      await practice.waitFor()
      for (const [name,value] of values) assert.equal(await practice.getByLabel(name,{exact:true}).inputValue(),value)
      assert.match(await result.innerText(),/高于预期.*\+0\.30/)
      await capture('reopened')
      assert.deepEqual(errors,[])
      console.log(width,'collapsed calendar, practice, replay entry and retained values passed')
    } finally {await page.close()}
  }
} finally {await browser.close()}

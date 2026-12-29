// Offline regression for news, the daily report, the schedule and scenario selection.
// INDEX_HTML and STORE_DIR may select a separately verified public build and snapshot.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const site='https://reading.test/tidal-macro/'
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const publication=publicationAt(process.env.STORE_DIR || 'public/store')
const fixture=storeFixture(publication), output=process.env.SCREENSHOT_DIR
if (output) mkdirSync(output,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
console.log(browser.version(),createHash('sha256').update(html).digest('hex'),publication.meta.hash)
try {
  for (const [width,height] of [[390,844],[1440,900],[320,640],[768,1024]]) {
    const mobile=width<=768
    const page=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,
      locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
    const errors=[]
    page.setDefaultTimeout(5000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.setFixedTime(process.env.SNAPSHOT_CLOCK?new Date(process.env.SNAPSHOT_CLOCK):Date.parse(publication.meta.built)+1000)
    await page.routeWebSocket('**/*',s=>s.close())
    await page.route('**/*',r=>{
      const path=r.request().url().split(/[?#]/)[0]
      if (path===site) return r.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const key=path.startsWith(site) && path.match(/\/store\/(news|report|market|calendar|version)\.json$/)?.[1]
      if (!key) return r.abort()
      if (process.env.SNAPSHOT_CLOCK) return r.fulfill({body:fixture.body(key),contentType:'application/json'})
      return fixture.fulfill(r,key)
    })
    const act=control=>mobile ? control.tap() : control.click()
    const visit=async route=>{
      await page.goto('about:blank')
      await page.goto(site+'#'+route)
      await page.locator('.status:not([data-state=pending])').first().waitFor()
      await page.evaluate(()=>document.fonts.ready)
    }
    const loc=s=>page.locator(s)
    const capture=async key=>{
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),key+' page overflow')
      if (output) await page.screenshot({path:join(output,width+'-'+key+'.png'),animations:'disabled'})
    }
    try {
      await visit('calendar')
      const events=loc('.agenda article')
      await events.first().waitFor()
      const first=await events.first().boundingBox(),second=await events.nth(1).boundingBox()
      console.log(width,'calendar, first top / second bottom',Math.round(first.y),Math.round(second.y+second.height))
      await capture('calendar')
      if (width===390) assert(first.y<=420,'first calendar row is below the compact header')
      const scope=loc('.calendarScope summary')
      assert((await scope.innerText()).includes('排期'))
      await act(scope)
      await loc('[data-calendar-coverage] a').waitFor()
      await capture('scope')
      await act(scope)
      const level=page.getByLabel('重要程度',{exact:true})
      await level.selectOption('5')
      const event=events.first().locator('.wide')
      await act(event)
      await loc('.scheduleDetail').waitFor()
      await page.goBack()
      await loc('.agenda article .wide:focus').waitFor()
      assert.equal(await level.inputValue(),'5')

      await visit('report')
      const theme=loc('.rp-hero h2'), tools=loc('.rp-downloads'), lab=loc('.report-lab')
      await theme.waitFor()
      const lead=await theme.boundingBox()
      if (mobile) {
        assert(lead.y<(await tools.boundingBox()).y)
        assert(lead.y<(await lab.boundingBox()).y)
      } else {
        const date=await loc('.rp-tools label.lab-date').boundingBox()
        const center=box=>box.y+box.height/2
        for (const action of [tools,lab]) {
          const box=await action.boundingBox()
          assert(box.y+box.height<lead.y,'desktop report actions precede the theme')
          assert(Math.abs(center(box)-center(date))<=2,'report actions share the date row')
        }
        const hero=await loc('.rp-hero').boundingBox()
        const first=await loc('#rp-block-0 h3').boundingBox()
        assert(first.y>=hero.y+hero.height && first.y-hero.y-hero.height<60,
          'desktop first section follows the summary without an intervening tool row')
      }
      await capture('report')
      console.log(width,'report lead / first section',Math.round(lead.y),Math.round((await loc('#rp-block-0 h3').boundingBox()).y))
      await act(loc('.rp-edition summary'))
      await loc('#report-link-scope').waitFor()
      await capture('edition')

      await visit('graph')
      const root=loc('.viewport > .graph'), picker=root.locator('.graphPicker')
      const rows=root.locator('.pills button')
      await root.locator('.nodes button').first().waitFor()
      assert.equal(await rows.count(),12)
      assert.equal(await picker.isVisible(),mobile)
      console.log(width,'graph first step',Math.round((await root.locator('.nodes').boundingBox()).y))
      await capture('graph')
      if (mobile) {
        assert(!await rows.first().isVisible())
        await picker.press('Enter')
        await rows.first().press('Escape')
        assert(await picker.evaluate(el=>el===document.activeElement))
        await act(picker)
      }
      await capture('graph-choices')
      for (let i=0;i<12;i++) {
        if (mobile && i>0) await act(picker)
        const row=rows.nth(i), name=await row.innerText()
        await act(row)
        assert.equal(await root.locator('.graphTitle b').innerText(),name)
        assert.equal(await row.getAttribute('aria-pressed'),'true')
        if (mobile) assert(!await row.isVisible())
      }
      await act(root.getByRole('button',{name:'反向情景'}))
      assert.equal(await root.locator('.nodes.rev button').count(),4)

      await visit('news')
      const term=page.getByLabel('搜索新闻',{exact:true})
      await term.fill('比特币')
      const row=loc('.newsline').nth(1)
      await row.waitFor()
      await capture('news')
      await act(row)
      await loc('.viewport h1[data-page-title]').waitFor()
      assert.equal(await loc('h1').count(),1)
      assert.equal(await loc('header.top .storyContext').innerText(),'财经新闻')
      await capture('story')
      await act(page.getByRole('button',{name:/返回财经新闻/}))
      await loc('.newsline:focus').waitFor()
      assert(await row.evaluate(el=>el===document.activeElement))
      assert.equal(await term.inputValue(),'比特币')
      assert.deepEqual(errors,[])
      console.log(width,'passed')
    } finally {await page.close()}
  }
} finally {await browser.close()}

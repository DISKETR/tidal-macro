// Desktop reading flow against a coherent local publication. Override the HTML
// and store together to check a separately prepared Pages or local build.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const site='https://reading.test/tidal-macro/'
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const pub=publicationAt(process.env.STORE_DIR || 'public/store')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const bls='https://www.bls.gov/schedule/'
const fed='https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'
const row=(index,options={})=>({
  id:'reading-'+index,title:'核对排期 '+index,topic:'gdp',score:4,
  iso:'2031-01-0'+(index+2)+'T01:00:00Z',before:'结合上期判断变化。',
  source:'BLS',url:bls,fallback:'reviewed',reviewed:'2030-12-28',...options
})
const items=[row(0),row(1),row(2),row(3),row(4,{title:'长标题 '+ 'Example'.repeat(24)})]
const calendar={...JSON.parse(pub.raw.calendar),items,sources:{BLS:{ok:false},美联储:{ok:false}}}
const frame=p=>p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
const bottom=async target=>target.evaluate(el=>el.getBoundingClientRect().bottom)
const fits=async p=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
const sameTitle=async (p,expected)=>{
  assert.equal(await p.locator('.nextEvent h2').innerText(),expected)
  assert.equal(await p.locator('.homeSectionJump option[value=nextEvent]').textContent(),expected)
}
async function check(width,height) {
  const errors=[],fixture=storeFixture(pub)
  const p=await browser.newPage({viewport:{width,height},timezoneId:'Asia/Shanghai',locale:'zh-CN',serviceWorkers:'block'})
  const loc=s=>p.locator(s)
  p.on('pageerror',err=>errors.push(err.message))
  p.setDefaultTimeout(12000)
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',r=>{
    const path=r.request().url().split(/[?#]/)[0]
    if (path===site) return r.fulfill({body:html,contentType:'text/html; charset=utf-8'})
    const name=path.startsWith(site) && /^store\/(calendar|market|news|report|version)\.json$/.exec(path.slice(site.length))?.[1]
    if (!name) return r.abort()
    // Exercise unpaired report time warnings even when the rest of the batch is healthy.
    return r.fulfill({body:fixture.body(name),contentType:'application/json'})
  })
  const visit=async (hash,ready)=>{
    await p.goto('about:blank')
    await p.goto(site+'#'+hash)
    await loc('.status:not([data-state=pending])').first().waitFor()
    await loc(ready).first().waitFor()
    await p.evaluate(()=>document.fonts.ready)
    await frame(p)
    await fits(p)
  }
  try {
    await p.clock.setFixedTime(new Date(process.env.SNAPSHOT_CLOCK || Date.parse(pub.meta.built)+1000))
    await visit('report','.rp-quotes>*')
    const actions=loc('.rp-downloads button'),lab=loc('.report-lab'),summary=lab.locator(':scope>summary')
    const date=loc('.rp-tools select')
    const dateBox=await date.boundingBox()
    await date.focus()
    assert.equal(await actions.count(),2)
    for (const control of [actions.first(),actions.last(),summary]) {
      await p.keyboard.press('Tab')
      assert(await control.evaluate(el=>document.activeElement===el),'report tab sequence')
      const b=await control.boundingBox()
      assert(b.height>=44 && Math.abs(b.y+b.height/2-dateBox.y-dateBox.height/2)<=2)
    }
    assert(await loc('.rp-notice[data-warning=true]').first().isVisible())
    const quotes=loc('.rp-quotes>*'),fourth=await bottom(quotes.nth(3))
    assert.equal(await bottom(quotes.first()),fourth)
    assert(fourth<=height,'first four quotes should fit: '+fourth)
    await p.keyboard.press('Enter')
    await loc('.report-lab[open]').waitFor()
    assert(Math.abs((await lab.boundingBox()).width-(await loc('.daily-report').boundingBox()).width)<2)
    const input=loc('#lab-json')
    await input.fill('屏幕切换仍保留本期研究草稿')
    await p.setViewportSize({width:920,height})
    await frame(p)
    assert((await lab.boundingBox()).y>(await loc('.rp-hero').boundingBox()).y)
    await p.setViewportSize({width,height})
    await frame(p)
    assert.equal(await input.inputValue(),'屏幕切换仍保留本期研究草稿')
    await summary.click()
    await loc('.rp-layout nav button').nth(1).click()
    await loc('#rp-block-1 h3:focus').waitFor()

    await visit('news','.newsline')
    const item=loc('.newsline').first()
    const star=await item.locator('.stars').boundingBox(),title=await item.locator('b').boundingBox()
    const distance=title.x-star.x-star.width
    assert(distance>=0 && distance<=20 && Math.abs(star.y-title.y)<=5,'news stars next to title')
    assert((await item.locator('div small').last().innerText()).trim())

    if (width<=1366 && process.env.SNAPSHOT_CLOCK) {
      await visit('home','.overviewCheck p')
      assert(await bottom(loc('.overviewCheck p'))<=height,'snapshot cross-check above fold')
    }
    fixture.set('calendar',calendar)
    await p.clock.setFixedTime(new Date('2031-01-01T08:00:00Z'))
    await visit('home','#schedule-reading-0')
    await sameTitle(p,'下一项重要日程')
    assert.equal(await loc('.scheduleStamp').innerText(),'2031-01-02 09:00')
    assert.match(await loc('.nextEvent .eventLink small').innerText(),/北京时间 · 未公布/)
    assert.match(await loc('.scheduleSource').innerText(),/BLS 未更新.*官网摘录.*2030-12-28.*非实时/)
    const anchor=loc('.overviewNav button[value=agenda]')
    assert.equal(await anchor.innerText(),'本页日程 ↓')
    await anchor.press('Enter')
    await loc('.agenda h2:focus').waitFor()
    assert.equal(new URL(p.url()).hash,'#home')

    await visit('calendar','article[data-event=reading-0]')
    const articles=loc('.agenda article')
    assert.equal(await articles.count(),5)
    const fourthEvent=await bottom(articles.nth(3))
    assert(fourthEvent<=height,'four complete events: '+fourthEvent)
    for (const selector of ['.agendaDate','.wide','.agendaEstimate','.agendaResult','.agendaDelta','.num']) {
      const right=await articles.locator(selector).evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect().right))
      assert.equal(right.length,5)
      assert(Math.max(...right)-Math.min(...right)<1,'aligned '+selector)
    }
    assert.match(await articles.first().innerText(),/未收录[\s\S]*未公布[\s\S]*不适用/)
    assert.equal(await articles.last().locator('.wide b').innerText(),items.at(-1).title)
    await articles.first().locator('.wide').press('Enter')
    await loc('.scheduleDetail').waitFor()
    await p.goBack()
    await articles.first().locator('.wide:focus').waitFor()

    const mixed=[row(0),row(1,{iso:items[0].iso,source:'美联储',url:fed}),row(2)]
    fixture.set('calendar',{...calendar,items:mixed})
    await visit('home','#schedule-reading-1')
    await sameTitle(p,'下一时段重要日程')
    for (const [index,url] of [bls,fed].entries()) {
      const parent=loc('.scheduleRow').filter({has:loc('#schedule-reading-'+index)})
      assert.equal(await parent.locator('a').getAttribute('href'),url)
    }
    assert.equal(await loc('.nextEvent .head a').count(),0)
    assert.match(await loc('.nextEvent').innerText(),/美联储 未更新/)
    await p.clock.setFixedTime(new Date('2031-01-02T00:05:00Z'))
    await visit('home','#schedule-reading-0')
    await sameTitle(p,'今日重要日程')
    assert.deepEqual(errors,[])
    console.log(width,height,'quotes / fourth event bottom',fourth,fourthEvent,'reading paths OK')
  } finally {await p.close()}
}
try {
  for (const size of [[1280,720],[1366,768],[1920,1080]]) await check(...size)
} finally {await browser.close()}

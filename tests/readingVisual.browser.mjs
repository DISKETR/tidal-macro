// node --experimental-strip-types tests/readingVisual.browser.mjs
// The stored publication is replayed locally. Exercise a failed source without
// losing its archived events and a report with no paired HTTP time.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {storedPublication,storeFixture} from './storeFixture.mjs'

const pub=storedPublication(),fixture=storeFixture(pub)
const site='https://reading.test/tidal-macro/',html=readFileSync('public/index.html')
for (const key of ['calendar','news']) {
  const data=JSON.parse(pub.raw[key])
  data.sources={...data.sources,BLS:{...data.sources?.BLS,ok:false}}
  fixture.set(key,data)
}
// QA-150-R1. Keep collection fresh but end the ETF series five observations
// earlier, so the UI computes the same disclosure delay on all three pages.
const market=JSON.parse(pub.raw.market),etf=market.series.etf
etf.points=etf.points.slice(0,-5)
etf.asOf=etf.points.at(-1)[0]
fixture.set('market',market)
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
try {
  for (const [width,height] of [[320,640],[390,844],[768,1024],[1280,720],[1366,768],[1440,900],[1920,1080]]) {
    const touch=width<=768,errors=[]
    const p=await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch,
      serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
    p.on('pageerror',error=>errors.push(error.message))
    p.setDefaultTimeout(9000)
    await p.clock.setFixedTime(new Date(Date.parse(pub.meta.built)+1000))
    await p.routeWebSocket('**/*',socket=>socket.close())
    await p.route('**/*',route=>{
      const url=route.request().url().split(/[?#]/)[0]
      if (url===site) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const name=url.startsWith(site)&&/^store\/(market|news|calendar|report|version)\.json$/.exec(url.slice(site.length))?.[1]
      return name ? route.fulfill({body:fixture.body(name),contentType:'application/json'}) : route.abort()
    })
    const visit=async (hash,ready)=>{
      await p.goto(site+'#'+hash)
      await p.locator(ready).first().waitFor()
      await p.evaluate(()=>document.fonts.ready)
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0,hash+' '+width)
    }
    const typography=async (selector,expected)=>{
      const sizes=await p.locator(selector).evaluateAll(nodes=>[...new Set(nodes.map(node=>getComputedStyle(node).fontSize))])
      assert.deepEqual(sizes,[expected+'px'],width+' '+selector)
    }
    const tap=async selector=>{
      const heights=await p.locator(selector).evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height))
      assert(heights.length && heights.every(v=>v>=44),width+' '+selector+' '+heights)
    }
    const warning=async (selector,text)=>{
      const item=p.locator(selector).first()
      await item.waitFor()
      assert.match(await item.innerText(),text)
      const colors=await item.evaluate(node=>{
        const css=getComputedStyle(node)
        const token=role=>css.getPropertyValue('--ui-'+role).trim()
        return {ink:css.color,warning:token('warning'),primary:token('primary')}
      })
      assert.match(colors.warning,/^#[0-9a-f]{6}$/i)
      assert.notEqual(colors.warning,colors.primary)
      const rgb=colors.warning.slice(1).match(/../g).map(v=>parseInt(v,16))
      assert.equal(colors.ink,'rgb('+rgb.join(', ')+')')
    }
    await visit('home','.brief .coreFacts .observation')
    assert.equal(await p.locator('.coreFacts .observation').count(),6)
    await typography('.brief .assessment h3',width<=365?16:width<=1260?20:24)
    await typography('.coreFacts .readout strong',width<=365?16:width<=670?20:24)
    await tap('.brief .assessment summary')
    if (width===1366) {
      const delayed=/披露滞后 · 待核实/
      await warning('.flowFact .observation[data-series=etf] .attention',delayed)
      const group='[data-btc-group=etf]'
      await visit('btc',group)
      await warning(group+' .statGrid [data-return="btc-card:etf:etf"] small.warn',delayed)
      await warning(group+'>p.warn',delayed)
      const editorial=p.locator(group+' p>span.warn')
      assert.match(await editorial.innerText(),/反证/)
      await visit('sources','.srcRow[data-series=etf]')
      await warning('.srcRow[data-series=etf] .sourceDate small.warn',delayed)
      console.log('QA-150-R1 ETF disclosure delay on home, BTC group, BTC reading and sources OK')
    }
    await visit('calendar','.agenda .calendarScope [data-warning=true]')
    await warning('.calendarScope [role=status]',/BLS.*未更新/)
    await typography('.calendarScope summary',12)
    await tap('.agenda .calendarScope summary, .agenda .head button')
    await p.locator('.calendarScope summary').click()
    assert(await p.locator('[data-calendar-coverage] a').isVisible())
    await visit('news','[data-news-coverage]:has-text("未更新")')
    await warning('[data-news-coverage]',/BLS.*未更新/)
    await typography('.feed .newsline b',14)
    await tap('.feed .newsFilters select')
    await visit('report','.daily-report .rp-hero')
    await warning('.rp-notice[data-warning=true]',/佐证|摘要/)
    await typography('.rp-hero h2',width<=920?20:24)
    await typography('.rp-content h3',16)
    await tap('.rp-tools select,.rp-tools button,.report-lab>summary')
    await p.locator('.report-lab>summary').click()
    assert(await p.locator('.report-lab[open]').isVisible())
    assert.deepEqual(errors,[])
    console.log(width+'×'+height+' home, calendar, news and report OK')
    await p.close()
  }
} finally {await browser.close()}

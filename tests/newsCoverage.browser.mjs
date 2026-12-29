// Serve a complete publication, including coherent checksums for independent
// news and calendar changes. No real host or third-party request is allowed.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const pub=publicationAt(process.env.TIDAL_NAV_STORE||'public/store')
const html=readFileSync('public/index.html')
const site='http://127.0.0.1/tidal-macro/'
const at=Date.parse(pub.meta.built)+1000
console.log(createHash('sha256').update(html).digest('hex'))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try {
  for (const width of [320,390,1440]) {
    const page=await browser.newPage({viewport:{width,height:900},hasTouch:width<600,isMobile:width<600,
      serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
    const fixture=storeFixture(pub),errors=[]
    const news=JSON.parse(pub.raw.news),calendar=JSON.parse(pub.raw.calendar)
    // Keep the archived failed BLS feed exactly as published if available.
    if (news.sources.BLS?.ok!==false) {
      news.sources.BLS={ok:false,url:'https://www.bls.gov/feed/bls_latest.rss'}
      fixture.set('news',news)
    }
    let offline=false
    const gate=Promise.withResolvers()
    page.setDefaultTimeout(6000)
    page.on('pageerror',error=>errors.push(error.message))
    await page.clock.setFixedTime(new Date(at))
    await page.route('**/*',async route=>{
      const url=route.request().url().split(/[?#]/)[0]
      if (url===site) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const name=url.startsWith(site)&&/^store\/(market|news|calendar|report|version)\.json$/.exec(url.slice(site.length))?.[1]
      if (!name) {errors.push(url);return route.abort()}
      if (offline) return route.abort('failed')
      if (name==='news') await gate.promise
      return fixture.fulfill(route,name)
    })
    const note=page.locator('[data-news-coverage]'),coverage=page.locator('[data-calendar-coverage]')
    const source=page.getByLabel('选择来源'),rank=page.getByLabel('筛选等级')
    const term=page.locator('.filters input'),rows=page.locator('.newsline')
    const shoot=async key=>{
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),key)
      if (process.env.TIDAL_FE_EVIDENCE)
        await page.screenshot({path:process.env.TIDAL_FE_EVIDENCE+'/'+width+'-'+key+'.png'})
    }
    const visit=async target=>{
      await page.goto('about:blank')
      await page.goto(site+'#'+target,{waitUntil:'domcontentloaded'})
      await page.locator('.status:not([data-state=pending])').first().waitFor()
      if (target==='calendar') {
        const summary=page.locator('.calendarScope summary')
        assert(await summary.isVisible())
        assert(!await coverage.isVisible())
        if (offline) assert.match(await summary.innerText(),/本地快照/)
        await summary.click()
        await coverage.waitFor()
      }
    }
    try {
      await page.goto(site+'#news',{waitUntil:'domcontentloaded'})
      await note.filter({hasText:'正在核对'}).waitFor()
      assert.doesNotMatch(await note.innerText(),/未更新|BLS/)
      gate.resolve()
      await note.filter({hasText:'BLS 本批未更新'}).waitFor()
      await source.selectOption('BEA')
      assert.equal(await note.count(),0)
      await source.selectOption('BLS')
      await rank.selectOption('5')
      await term.fill('CPI')
      assert.match(await note.innerText(),/BLS 本批未更新.*历史收录.*不代表最新/)
      assert.equal(await rows.count(),3)
      await shoot('news-bls')
      await term.fill('无匹配测试词')
      const clear=page.getByRole('button',{name:'清空筛选'})
      await shoot('news-empty')
      if (width<600) await clear.tap()
      else await clear.click()
      assert.equal(await source.inputValue(),'全部来源')
      assert.equal(await term.inputValue(),'')
      assert.equal(await rank.inputValue(),'0')
      assert(await term.evaluate(el=>el===document.activeElement))
      assert(await rows.count()>3)
      // A failed news subscription cannot suppress a real upcoming release.
      // Replace both rows and status. Some archives already contain a
      // reviewed BLS fallback, others have no BLS source at all.
      const sources={...calendar.sources}
      delete sources.BLS
      const items=calendar.items.filter(row=>row.source!=='BLS')
      const event={id:'auto-bls-example',source:'BLS',title:'测试日程',topic:'jobs',score:4,
        iso:new Date(at+86400000).toISOString(),url:'https://www.bls.gov/schedule/'}
      fixture.set('calendar',{...calendar,items:[event,...items],
        sources:{...sources,BLS:{ok:true,count:1,at:calendar.checked,url:event.url}}})
      await visit('calendar')
      assert.match(await coverage.innerText(),/未来排期.*BLS/)
      assert.doesNotMatch(await coverage.innerText(),/未收录 BLS|未更新/)
      assert.equal(await coverage.locator('a').getAttribute('href'),'https://www.bls.gov/schedule/')
      news.sources.BLS={ok:true,count:1,at:news.checked,url:news.sources.BLS.url}
      news.items.unshift({source:'BLS',url:'https://www.bls.gov/news.release/sample.htm',score:4,
        title:'测试订阅恢复',topic:'other',iso:news.checked})
      fixture.set('news',news)
      // Recover the news feed while the calendar still needs a reviewed
      // schedule. Use the archived fallback unchanged when available.
      const archived=calendar.items.find(row=>row.source==='BLS' && row.fallback==='reviewed' && Date.parse(row.iso)>at)
      const reviewed=archived?.reviewed ?? calendar.checked.slice(0,10)
      if (archived) fixture.reset('calendar')
      else {
        const fallback={fallback:'reviewed',reviewed}
        fixture.set('calendar',{...calendar,items:[{...event,...fallback},...items],
          sources:{...sources,BLS:{ok:false,count:1,url:event.url,...fallback}}})
      }
      await visit('news')
      await source.selectOption('BLS')
      assert.equal(await note.count(),0)
      await rows.filter({hasText:'测试订阅恢复'}).waitFor()
      await visit('calendar')
      const fallbackText=await coverage.innerText()
      assert.match(fallbackText,/BLS 在该快照中未更新/)
      assert(fallbackText.includes('BLS 官网摘录 · '+reviewed+' 核对 · 非实时，本批自动排期未更新'))
      assert.doesNotMatch(fallbackText,/自动日历未来排期涵盖 [^。]*BLS|当前未收录 BLS|BLS 未来排期仅收录/)
      await shoot('calendar-reviewed')
      // The retained snapshots straddle the last manually listed BLS
      // release (jobs12). Check both sides independently of the build date.
      fixture.set('calendar',{...calendar,items,sources})
      const lastManual=Date.parse('2026-12-18T15:00Z')
      await page.clock.setFixedTime(new Date(lastManual-1))
      await visit('calendar')
      const manual=await coverage.innerText()
      assert.match(manual,/BLS 未来排期仅收录手工精选事件，可能不完整/)
      assert.doesNotMatch(manual,/当前未收录 BLS 未来排期/)
      assert.equal(await page.locator('.agenda [data-event="jobs12"]').count(),1)
      await page.clock.setFixedTime(new Date(lastManual))
      await visit('calendar')
      const text=await coverage.innerText()
      assert.match(text,/BEA/)
      assert.match(text,/美联储/)
      assert.match(text,/当前未收录 BLS 未来排期/)
      assert.doesNotMatch(text,/BLS 未来排期仅收录手工精选事件/)
      assert.equal(await page.locator('.agenda [data-event="jobs12"]').count(),0)
      assert.equal(await coverage.locator('a').getAttribute('href'),'https://www.bls.gov/schedule/')
      await shoot('calendar')
      await page.clock.setFixedTime(new Date(at))
      offline=true
      await visit('news')
      assert.match(await note.innerText(),/保留.*快照/)
      assert.doesNotMatch(await note.innerText(),/本批未更新/)
      await visit('calendar')
      assert.match(await coverage.innerText(),/本地日历快照/)
      assert.deepEqual(errors,[])
      console.log(width,'loading, source isolation, history, reset, coverage and offline passed')
    } finally {gate.resolve();await page.close()}
  }
} finally {await browser.close()}

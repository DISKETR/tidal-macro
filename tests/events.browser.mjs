// Standalone browser regression: node --experimental-strip-types tests/events.browser.mjs
// Optional TIDAL_SNAPSHOT=<full SHA fetched from mac-snapshots>, --webkit.
// Use only the test copy of public/. The real collector and deployment are not run.
import assert from 'node:assert/strict'
import {openNewsRow} from './newsBatch.mjs'
import http from 'node:http'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright'
import {site} from './site.mjs'
import {storedPublication,storeFixture} from './storeFixture.mjs'
import {events,bj,cpiProfiles} from '../lib/events.ts'
import {historicalReleases} from '../ui/releaseStudy.js'

const {root,read,clock,cleanup}=site(process.env.TIDAL_SNAPSHOT)
const calendar=read('calendar').items
// For the audit fixture use the Dec 16 morning clock. For a newer same-day
// snapshot its acquisition must also be earlier than the viewing clock.
const at=Math.max(Date.parse('2026-12-16T03:00:00Z'),clock+300000)
// Independent oracle: a BEA schedule and its later release are one event.
// Keep the schedule URL before publication. Never merge GDP and PCE merely
// because the agency publishes them at the same minute.
const scheduled=new Map(calendar.map(e=>[e.id,e]))
assert.equal(scheduled.size,calendar.length)
const additions=historicalReleases.filter(release=>{
  const entry=scheduled.get(release.id)
  if (!entry) return true
  assert.equal(entry.source,'BEA')
  for (const key of ['source','topic','iso','title','score']) assert.equal(entry[key],release[key],release.id+' '+key)
  return false
})
const all=[...events,...calendar,...additions]
assert.equal(new Set(all.map(e=>e.id)).size,all.length)
const upcoming=all.filter(e=>Date.parse(e.iso)>at)
const past=all.filter(e=>Date.parse(e.iso)<=at)
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const prefix='/tidal-macro/'
const beaCalendar='https://www.bea.gov/news/schedule'
const nyYear=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric'})
function expectedSchedule(e,clock=at) {
  if (e.source!=='BEA' || e.url!==beaCalendar || Date.parse(e.iso)<=clock) return e.url
  const delta=Number(nyYear.format(new Date(e.iso)))-Number(nyYear.format(clock))
  return delta===1?beaCalendar+'/next-year':beaCalendar
}
const server=http.createServer((req,res)=>{
  const path=req.url.slice(prefix.length) || 'index.html'
  if (!req.url.startsWith(prefix) || !/^(index\.html|store\/(market|news|calendar|version|report)\.json)$/.test(path))
    return res.writeHead(404).end()
  res.setHeader('Content-Type',path==='index.html'?'text/html; charset=utf-8':'application/json')
  res.end(readFileSync(join(root,'public',path)))
})

// On macOS WebKit, Option+Tab inverts the user's keyboard navigation
// preference. Check it once on plain controls, independent of the app.
async function buttonNavigationKey(browser) {
  if (process.platform!=='darwin' || browser.browserType().name()!=='webkit') return 'Tab'
  const probe=await browser.newPage()
  try {
    await probe.setContent('<select autofocus><option>Start</option></select><button>Next</button><input>')
    await probe.locator('select:focus').waitFor()
    await probe.keyboard.press('Tab')
    const focused=await probe.evaluate(()=>document.activeElement.tagName)
    assert(['BUTTON','INPUT'].includes(focused),'Unexpected WebKit focus in keyboard probe: '+focused)
    const key=focused==='BUTTON'?'Tab':'Alt+Tab'
    console.log('macOS WebKit button navigation',key)
    return key
  } finally { await probe.close() }
}

async function run(browser,base,width) {
  const phone=width===390
  const buttonKey=!phone && await buttonNavigationKey(browser)
  const page=await browser.newPage({viewport:{width,height:phone?844:936},isMobile:phone,hasTouch:phone})
  page.setDefaultTimeout(20000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('https://**/*',r=>r.abort())
  await page.clock.setFixedTime(new Date(at))
  const click=control=>phone?control.tap():control.click()
  const button=name=>page.getByRole('button',{name})
  const nav=async name=>{
    if (phone) await click(button('打开菜单'))
    await click(page.locator('nav:visible').getByRole('button',{name}))
  }
  const route=async dest=>{
    await page.waitForURL(base+'#'+dest+query)
    assert.equal(page.url(),base+'#'+dest+query)
  }
  const fits=async()=>{
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page has horizontal overflow')
  }
  const focus=async locator=>{
    const state=await locator.evaluate(el=>{
      const box=el.getBoundingClientRect()
      return {active:el===document.activeElement,visible:box.top>=document.querySelector('header.top').getBoundingClientRect().bottom-1 &&
        box.bottom<=innerHeight+1 && el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2))}
    })
    assert.deepEqual(state,{active:true,visible:true},String(locator))
  }
  const row=id=>page.locator('.agenda [data-event="'+id+'"]')
  const target=async (e,viewingTime=at,sourceHref=expectedSchedule(e,viewingTime))=>{
    await route('calendar/'+e.id)
    const current=row(e.id)
    await current.locator('.scheduleDetail').waitFor()
    assert.equal(await current.getAttribute('aria-current'),'true')
    assert.equal(await current.locator('.scheduleDetail h3').innerText(),e.title)
    assert((await current.locator('.scheduleDetail').innerText()).includes(bj(e.iso)))
    const source=current.locator('a').first()
    assert.equal(await source.getAttribute('href'),sourceHref)
    assert.equal(await source.getAttribute('target'),'_blank')
    if(e.source==='BEA') assert.match(await source.innerText(),new RegExp('BEA '+nyYear.format(new Date(e.iso))+' 年发布日程'))
    await focus(current.locator('.wide'))
    await fits()
  }
  try {
    await page.goto(base+'#home'+query)
    await page.locator('.nextEvent button').first().waitFor()
    await page.evaluate(()=>document.fonts.ready)
    const lead=await page.locator('.nextEvent button').evaluateAll(els=>els.map(el=>el.id))
    assert.equal(lead.length,3)
    const compact=await page.locator('.agenda article button').evaluateAll(els=>els.map(el=>el.id))
    assert.equal(compact.length,6)
    for(const id of [...lead,...compact]) {
      const trigger=page.locator('#'+id)
      const e=all.find(item=>item.id===id.slice(id.indexOf('-')+1))
      assert(e)
      if (id===lead[0] && !phone) await trigger.press('Enter')
      else await click(trigger)
      await target(e)
      await page.goBack()
      await route('home')
      await trigger.waitFor()
      await focus(trigger)
    }
    console.log(width,'E03: 3 home releases and 6 compact calendar triggers, with keyboard/Back')

    await nav('交易学习')
    const fact=page.locator('.lr-copy .lr-block').first()
    assert.match(await fact.innerText(),/2022-09-13.*2022-08.*整体同比.*未季调.*8.3%/)
    assert.equal(await fact.locator('a').first().getAttribute('href'),'https://www.bls.gov/news.release/archives/cpi_09132022.htm')
    assert.equal(await fact.locator('a').last().getAttribute('href'),cpiProfiles.us22.surveyUrl)
    const renderLesson=page.getByRole('button',{name:/回放这次 CPI/})
    const progress=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('macro-study.v1') || '{}').passed || [])
    const priorProgress=await progress()
    for(const screen of phone?[390,320]:[1440]) {
      await page.setViewportSize({width:screen,height:phone?844:936})
      await fits()
      assert(await fact.locator('.cpiLessonSource').last().evaluate(el=>{
        const box=el.getBoundingClientRect()
        return box.left>=0 && box.right<=document.documentElement.clientWidth
      }))
      await renderLesson.scrollIntoViewIfNeeded()
      assert(await renderLesson.evaluate(el=>{
        const box=el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2))
      }))
      await click(renderLesson)
      await route('replay/us22')
      assert.deepEqual(await progress(),priorProgress)
      await page.goBack()
      await route('learn')
      await fact.waitFor()
    }
    await page.setViewportSize({width,height:phone?844:936})
    await click(button('拆解 CPI 传导图'))
    await route('graph/cpi%3Aus22')
    await page.locator('.caseHeader').waitFor()
    assert.equal(await page.getByLabel('核验 CPI 事件').inputValue(),'us22')
    console.log(width,'E01: original release, prior survey, graph')

    const choice=page.getByLabel('核验 CPI 事件')
    const asset=page.getByLabel('相关资产',{exact:true})
    for (const e of events.filter(e=>Object.hasOwn(cpiProfiles,e.id))) {
      await nav('财经新闻')
      await openNewsRow(page,page.locator('.newsline').filter({hasText:e.title}).first(),click)
      const story='story/'+encodeURIComponent(e.url)
      await route(story)
      assert.equal(await choice.inputValue(),e.id)
      assert.equal(await asset.inputValue(),'btc')
      const verify=async (name,graph,id)=>{
        await click(button(name))
        await route(graph?'graph/cpi%3A'+id:'replay/'+id)
        await page.locator('.caseHeader').waitFor()
        assert.equal(await page.getByLabel(graph?'核验 CPI 事件':'选择历史事件').inputValue(),id)
        assert((await page.locator('.prior').innerText()).includes(cpiProfiles[id].measure))
        await page.goBack()
        await route(story)
        await asset.waitFor()
      }
      await verify('事件复盘',false,e.id)
      await verify('在历史 K 线上验证',false,e.id)
      await verify('进入历史传导图',true,e.id)
      if (e.id==='cpi26') {
        const release=page.locator('.storyRelease')
        assert.match(await release.locator('[data-release-value=prior]').innerText(),/上期正式读数.*\+0.6%/s)
        assert.match(await release.locator('[data-release-value=consensus]').innerText(),/公布前一致预期.*\+0.3%/s)
        assert.equal(await release.locator('[data-release-value=consensus] a').getAttribute('href'),e.forecastUrl)
        assert.match(await release.locator('[data-release-value=actual]').innerText(),/正式公布读数.*\+0.4%/s)
        assert.match(await release.locator('[data-release-fact]').innerText(),/^发布事实.*核心 CPI 季调环比上涨 0.3%/s)
        assert.match(await release.locator('[data-release-core]').innerText(),/Bloomberg.*\+0.2%.*\+0.3%.*高出 0.1 个百分点/s)
        const marketAfter=release.locator('[data-market-phase=after]')
        const caption=marketAfter.getByRole('link',{name:/IMF 当日报告第 2 页/})
        assert.match(await caption.getAttribute('href'),/GMM%20November%2010%2C%202026\.pdf#page=2$/)
        assert.match(await marketAfter.innerText(),/^公布后市场变化.*前一交易日（11 月 9 日）为 80%.*公布后升至 98%.*不是公布前的 CPI 共识.*不能证明/s)
        assert.doesNotMatch(await marketAfter.innerText(),/提前定价/)
        assert.match(await page.locator('.storyHypothesis h2').innerText(),/条件推演.*非发布事实/)
        await choice.selectOption('nov26')
        await asset.selectOption('gold')
        const labels=await page.locator('.historical').innerText()
        assert.match(labels,/原报道：2026-11-10.*2026-10.*整体环比/)
        assert.match(labels,/已切换对照案例：2026-12-10.*2026-11.*整体环比/)
        await verify('进入历史传导图',true,'nov26')
        assert.equal(await choice.inputValue(),'nov26')
        assert.equal(await asset.inputValue(),'gold')
        await page.reload()
        assert.equal(await choice.inputValue(),'nov26')
        assert.equal(await asset.inputValue(),'gold')
        await verify('在历史 K 线上验证',false,'nov26')
        // An older or partial snapshot may omit an asset independently
        // of the story. A failed section must not replace the history entry.
        const original=read('market')
        const fixture=storeFixture(storedPublication(root))
        let readCount=0
        const publish=variant=>{
          const next=structuredClone(original)
          next.asOf=new Date(at-(200-readCount++)*1000).toISOString()
          if (variant==='missing') delete next.series.gold
          else if (variant==='unpopulated') delete next.series.gold.points
          else if (variant==='empty') next.series.gold.points=[]
          else if (variant==='sparse') next.series.gold.points=next.series.gold.points
            .filter(([date],index,all)=>date==='2026-11-10' || index===0 || index===all.length-1)
          fixture.set('market',next)
        }
        // Publish before the first version read, not while serving the market file.
        publish('missing')
        const marketRoute=r=>fixture.fulfill(r,'market')
        const versionRoute=r=>fixture.fulfill(r,'version')
        await page.route('**/store/version.json*',versionRoute)
        await page.route('**/store/market.json*',marketRoute)
        const status=page.locator('.storyMarket').getByRole('status')
        const snapshotState=page.locator('.storyMarket').getByText(/当前来源快照状态/)
        const missing=status.filter({hasText:/黄金.*缺少该事件附近可核实的日线/})
        await page.reload()
        await missing.waitFor()
        const checkSelection=async ()=>{
          assert.equal(await choice.inputValue(),'nov26')
          assert.equal(await asset.inputValue(),'gold')
          assert.match(await status.innerText(),/UTC 日期 2026-11-10/)
        }
        await checkSelection()
        assert.match(await snapshotState.innerText(),/快照暂缺/)
        await click(button('进入历史传导图'))
        await page.locator('.caseHeader').waitFor()
        assert.equal(await page.getByLabel('核验 CPI 事件').inputValue(),'nov26')
        await page.goBack()
        await missing.waitFor()
        await checkSelection()
        // A missing points field invalidates the entire publication. An empty
        // array is admissible and must still show the per-asset missing state.
        const rejected=page.locator('.store-notice').filter({hasText:/发布内容未通过一致性核对.*保留上次联网快照/})
        for (const test of ['recover','unpopulated','recover','empty','recover','sparse','recover']) {
          publish(test)
          const response=page.waitForResponse(r=>r.url().includes('/store/market.json'))
          await click(button('同步缓存'))
          await response
          if (test==='recover') {
            await rejected.waitFor({state:'hidden'})
            await page.locator('.storyMarket [data-story-plot]').waitFor()
          } else if (test==='unpopulated') {
            await rejected.waitFor()
            assert.equal(await missing.count(),0)
            assert.equal(await page.locator('.storyMarket [data-story-plot]').isVisible(),true)
          } else if (test==='sparse') {
            await status.filter({hasText:/仅 1 个邻近观测.*2026-11-10.*不连线/}).waitFor()
            assert.equal(await page.locator('.storyMarket [data-story-plot]').count(),0)
          } else {
            await missing.waitFor()
            assert.match(await snapshotState.innerText(),/缺测/)
          }
          await checkSelection()
        }
        await page.unroute('**/store/market.json*',marketRoute)
        await page.unroute('**/store/version.json*',versionRoute)
        await click(button('回到本篇事件'))
        assert.equal(await choice.inputValue(),'cpi26')
        await fits()

        // Two real news visits have the same full URL but separate choices.
        // Skipping the intervening news list produces popstate without hashchange.
        const first={url:e.url,origin:e.id,id:'nov26',asset:'gold'}
        const second={url:e.url,origin:e.id,id:'us22',asset:'eth'}
        const inspect=async saved=>{
          await route(story)
          await page.waitForFunction(({id,asset})=>
            document.querySelector('select[aria-label="核验 CPI 事件"]')?.value===id &&
            document.querySelector('select[aria-label="相关资产"]')?.value===asset,saved,{timeout:5000})
          assert.deepEqual(await page.evaluate(()=>history.state?.storyCase),saved)
          const seen=await page.locator('.historical').innerText()
          assert.match(seen,/原报道：2026-11-10.*2026-10.*整体环比/)
          assert.match(seen,saved.id==='nov26'
            ? /已切换对照案例：2026-12-10.*2026-11.*整体环比/
            : /已切换对照案例：2022-09-13.*2022-08.*整体同比/)
          assert.equal(await page.getByRole('heading',{name:e.title,exact:true}).count(),1)
          assert.equal(await page.locator('.storyMarket [role=status] time').getAttribute('datetime'),'2026-11-10')
          await fits()
        }
        const travel=async(offset,saved)=>{
          const href=page.url()
          const moved=await page.evaluate(delta=>new Promise((resolve,reject)=>{
            const from=window.navigation?.currentEntry?.index
            let hashChanges=0
            const hash=()=>hashChanges++
            const onPop=event=>{
              clearTimeout(timer)
              // A hashchange, when present, follows popstate in the same
              // traversal. Check after the browser has run that task.
              setTimeout(()=>{
                window.removeEventListener('hashchange',hash)
                resolve({state:event.state?.storyCase,href:location.href,hashChanges,
                  from,to:window.navigation?.currentEntry?.index})
              },0)
            }
            const timer=setTimeout(()=>{
              window.removeEventListener('popstate',onPop)
              window.removeEventListener('hashchange',hash)
              reject(new Error('Expected native popstate while traversing '+delta+' entries'))
            },4000)
            window.addEventListener('hashchange',hash)
            window.addEventListener('popstate',onPop,{once:true})
            history.go(delta)
          }),offset)
          assert.equal(moved.href,href)
          assert.equal(moved.hashChanges,0)
          if(Number.isInteger(moved.from) && Number.isInteger(moved.to)) assert.equal(moved.to-moved.from,offset)
          assert.deepEqual(moved.state,saved)
          await inspect(saved)
        }
        await choice.selectOption(first.id)
        await asset.selectOption(first.asset)
        await inspect(first)
        await nav('财经新闻')
        await openNewsRow(page,page.locator('.newsline').filter({hasText:e.title}).first(),click)
        await route(story)
        await choice.waitFor()
        assert.equal(await choice.inputValue(),e.id)
        assert.equal(await asset.inputValue(),'btc')
        await choice.selectOption(second.id)
        await asset.selectOption(second.asset)
        await inspect(second)
        await travel(-2,first)
        // A newly delivered partial snapshot must not reset the restored
        // asset or case, even when its restored asset is now missing.
        publish('missing')
        await page.route('**/store/version.json*',versionRoute)
        await page.route('**/store/market.json*',marketRoute)
        try {
          const response=page.waitForResponse(r=>r.url().includes('/store/market.json'))
          await click(button('同步缓存'))
          await response
          await missing.waitFor()
          await inspect(first)
        } finally {
          await page.unroute('**/store/market.json*',marketRoute)
          await page.unroute('**/store/version.json*',versionRoute)
        }
        await travel(2,second)
        await travel(-2,first)
        await page.reload()
        await inspect(first)
        await travel(2,second)
        await page.reload()
        await inspect(second)
        if(!phone) {
          await choice.focus()
          await page.keyboard.press(buttonKey)
          await focus(button('回到本篇事件'))
        }
        console.log(width,'E02: identical-URL news entries restore both directions without hashchange; reload and keyboard')
      }
    }
    console.log(width,'E02: 3 × 3 CPI entry points, alternate case/asset, reload and Back')

    await nav('经济日历')
    await page.locator('.agenda .seg').waitFor()
    const practice=page.locator('[data-calendar-practice] > summary')
    await click(practice)
    const select=page.getByLabel('练习指标')
    const keys=await select.locator('option').evaluateAll(els=>els.map(e=>e.value))
    assert.equal(keys.length,10)
    for(const key of keys) {
      await select.selectOption(key)
      assert.equal(await page.getByLabel('实际公布').inputValue(),'')
      await page.getByLabel('前值（可选）').fill('3.5')
      await page.getByLabel('事前共识').fill('3.1')
      const results=[]
      for(const [input,direction] of [['3.3','高于预期'],['3.1','符合预期'],['2.9','低于预期']]) {
        await page.getByLabel('实际公布').fill(input)
        const box=page.locator('.practiceResult')
        assert((await box.locator('b').innerText()).includes(direction))
        const note=await box.locator('p').last().innerText()
        assert.equal(note.includes('撤销条件'),input!=='3.1')
        results.push(note)
        if (key==='cpi' && input==='2.9') assert.match(await box.innerText(),/-0\.60 个百分点.*-0\.20 个百分点/)
      }
      assert.equal(new Set(results).size,3)
      await fits()
    }
    await select.selectOption('fed')
    await page.getByLabel('前值（可选）').fill('3.1')
    await page.getByLabel('事前共识').fill('3.1')
    for(const [actual,expected] of [
      ['3.101',/3\.101 %.*较前值 \+0\.001 个百分点.*高于预期.*\+0\.001 个百分点/],
      ['3.099',/3\.099 %.*较前值 -0\.001 个百分点.*低于预期.*-0\.001 个百分点/],
      ['3.1',/3\.10 %.*较前值 0\.00 个百分点.*符合预期/]
    ]) {
      await page.getByLabel('实际公布').fill(actual)
      const displayed=await page.locator('.practiceResult b').innerText()
      assert.match(displayed,expected)
      assert.doesNotMatch(displayed,/[+-]0\.00 个百分点/)
    }
    console.log(width,'E05: 10 × 3 direction-specific results')
    await click(practice)

    const filter=page.getByLabel('重要程度')
    await click(row('xm').locator('.wide'))
    await target(all.find(e=>e.id==='xm'))
    await filter.selectOption('5')
    await click(button('恢复并定位'))
    await focus(row('xm').locator('.wide'))
    await page.reload()
    await target(all.find(e=>e.id==='xm'))
    await click(row('xm').locator('.scheduleDetail button').first())
    await route('graph/ppi')
    await page.goBack()
    await target(all.find(e=>e.id==='xm'))
    await page.goBack()
    await route('calendar')
    assert.equal(await page.locator('.agenda article').count(),upcoming.length)
    for (const selector of ['.wide','.num']) {
      for(const e of upcoming) {
        await click(row(e.id).locator(selector))
        await target(e)
        assert.match(await row(e.id).innerText(),/尚未公布/)
        assert.equal(await row(e.id).locator('[role=timer]').count(),1)
      }
    }
    await click(button('历史回放'))
    assert.equal(await page.locator('.agenda article').count(),past.length)
    for (const id of ['bea-gdp-2026-11-25','bea-pce-2026-11-25']) {
      assert.equal(await row(id).count(),1)
      assert.equal(await row(id).locator('[data-release-replay]').count(),1)
    }
    await click(row('ppi12').locator('.num'))
    await target(all.find(e=>e.id==='ppi12'))
    assert.match(await row('ppi12').locator('.scheduleDetail a').getAttribute('href'),/ppi_12152026.htm$/)
    const lookup=id=>{
      const e=calendar.find(event=>event.id===id)
      assert(e,'audited calendar snapshot must contain '+id)
      return e
    }
    const fed=lookup('auto-fed-2027-01-27')
    const gdp=lookup('auto-gdp-2027-01-28')
    const pce=lookup('auto-pce-2027-01-28')
    const trade=lookup('auto-trade-2027-01-07')
    const thisYear=beaCalendar
    const nextYear=beaCalendar+'/next-year'
    const homeLead=id=>page.locator('.nextEvent .eventLink#schedule-'+id)
    const openHomeAt=async t=>{
      await page.goto('about:blank')
      await page.clock.setFixedTime(t)
      await page.goto(base+'#home'+query)
    }
    const assertLead=async (e,href,label)=>{
      const trigger=homeLead(e.id)
      await trigger.waitFor()
      assert.equal(await trigger.locator('b').innerText(),e.title+' ↗')
      assert.equal(await trigger.locator('time').getAttribute('datetime'),e.iso)
      const source=page.locator('.nextEvent .head a')
      assert.equal(await source.getAttribute('href'),href)
      assert.equal(await source.getAttribute('target'),'_blank')
      assert.match(await source.innerText(),label)
      return trigger
    }
    const roundTrip=async (trigger,e,viewingTime,href)=>{
      await click(trigger)
      await target(e,viewingTime,href)
      await page.goBack()
      await route('home')
      await trigger.waitFor()
      await focus(trigger)
    }

    // Unmodified audit snapshot: January trade is visible in the full
    // calendar, but its three stars do not qualify it for the home lead.
    // The first four-or-five-star release is FOMC, then GDP and PCE at
    // the same instant. Their statistical periods are in 2026, not their
    // 2027 U.S. publication year.
    const dec24=Date.parse('2026-12-24T15:00:00Z')
    await openHomeAt(dec24)
    const fedLead=await assertLead(fed,'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm',/美联储 排期/)
    assert.equal(trade.score,3)
    assert.equal(gdp.iso,pce.iso)
    assert.match(gdp.title,/2026 年/)
    assert.match(pce.title,/2026 年/)
    assert.deepEqual(await page.locator('.nextEvent .following button').evaluateAll(els=>els.map(el=>el.id)),
      ['schedule-'+gdp.id,'schedule-'+pce.id])
    await roundTrip(fedLead,fed,dec24,fed.url)
    for (const e of [gdp,pce]) {
      await roundTrip(page.locator('.nextEvent .following #schedule-'+e.id),e,dec24,nextYear)
    }
    await nav('经济日历')
    await click(row(trade.id).locator('.num'))
    await target(trade,dec24,nextYear)
    await page.reload()
    await target(trade,dec24,nextYear)

    // Only this isolated response omits the FOMC record. It exercises the
    // BEA home-lead branch across midnight in New York with scores, release
    // dates, all BEA events, and the real file unchanged.
    const etNewYear=Date.parse('2027-01-01T05:00:00Z')
    const calendarPattern='**/store/calendar.json*'
    const fixtureOriginal=read('calendar')
    const withoutFomc={...fixtureOriginal,checked:new Date(etNewYear-60000).toISOString(),
      items:fixtureOriginal.items.filter(e=>e.id!==fed.id)}
    assert.equal(withoutFomc.items.length,fixtureOriginal.items.length-1)
    const mock=storeFixture(storedPublication(root))
    mock.set('calendar',withoutFomc)
    const mockCalendar=route=>mock.fulfill(route,'calendar')
    const mockVersion=route=>mock.fulfill(route,'version')
    await page.route('**/store/version.json*',mockVersion)
    await page.route(calendarPattern,mockCalendar)
    try {
      for (const [t,href] of [[etNewYear-1,nextYear],[etNewYear,thisYear]]) {
        await openHomeAt(t)
        const beaLead=await assertLead(gdp,href,/BEA 2027 年发布日程/)
        assert.equal(await homeLead(fed.id).count(),0)
        await roundTrip(beaLead,gdp,t,href)
      }
    } finally {
      await page.unroute(calendarPattern,mockCalendar)
      await page.unroute('**/store/version.json*',mockVersion)
    }

    // Replay the same home lead on the unmodified calendar after the
    // FOMC timestamp has elapsed, now on BEA's current-year listing.
    const afterFomc=Date.parse(fed.iso)+1
    await openHomeAt(afterFomc)
    await roundTrip(await assertLead(gdp,thisYear,/BEA 2027 年发布日程/),gdp,afterFomc,thisYear)
    console.log(width,'E04: FOMC, GDP/PCE and trade destinations, NY year boundary, actual next BEA lead and Back')
    const justBefore=events.find(e=>e.id==='cpi26')
    await page.goto('about:blank')
    await page.clock.setFixedTime(new Date(Date.parse(justBefore.iso)-1))
    await page.goto(base+'#story/'+encodeURIComponent(justBefore.url)+query)
    const reading=page.locator('.storyRelease')
    await reading.locator('[data-release-value=actual]').waitFor()
    assert.match(await reading.locator('[data-release-value=actual]').innerText(),/尚未公布/)
    assert.match(await reading.locator('[data-release-value=consensus]').innerText(),/\+0.3%/)
    assert.equal(await reading.locator('[data-release-fact],[data-market-phase=after]').count(),0)
    assert.equal(await page.locator('.storyHypothesis,.historical').count(),0)
    assert.doesNotMatch(await reading.innerText(),/0\.4%|80%|98%/)
    assert.deepEqual(errors,[])
    console.log(width,'E04:',upcoming.length,'titles + countdowns, filter recovery, analogy, PPI archive')
  } finally {
    await page.close()
  }
}

let browser
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:'+server.address().port+prefix
  browser=process.argv.includes('--webkit')
    ? await webkit.launch({executablePath:process.env.WEBKIT_PATH || undefined})
    : await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
  console.log(browser.browserType().name(),browser.version())
  for (const width of [1440,390]) await run(browser,url,width)
} finally {
  if (browser) await browser.close()
  server.close()
  cleanup()
}

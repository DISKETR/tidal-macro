import assert from 'node:assert/strict'
import {bjTime} from '../ui/freshness.js'
import {change,signed,last} from '../lib/research.ts'

// Measure the native focus destination. Playwright's actionability/scroll
// helpers must not move a hidden target into view before this check.
async function focused(control) {
  const result=await control.evaluate(async el=>{
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    const box=el.getBoundingClientRect()
    const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)
    const top=document.querySelector('header.top').getBoundingClientRect().bottom
    const strip=el.closest('.rp-layout nav')?.getBoundingClientRect()
    const horizontal=box.left>=(strip?.left || 0) && box.right<=(strip?.right || innerWidth)
    return {active:document.activeElement===el,visible:horizontal && box.top>=top && box.bottom<=innerHeight,
      hit:el.contains(hit),top:box.top,bottom:box.bottom,overflow:document.documentElement.scrollWidth-innerWidth}
  })
  assert(result.active && result.visible && result.hit && result.overflow<=0,control+' '+JSON.stringify(result))
}

export async function checkEvidence(browser,base,market,reports,clock) {
  const page=await browser.newPage({viewport:{width:320,height:280},isMobile:true,hasTouch:true,
    timezoneId:browser.browserType().name()==='webkit'?'Asia/Tokyo':'America/New_York'})
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  let editions=reports,current=market
  const seed=reports.at(-1), latest=reports[0]
  const archive=page.getByLabel('历史日报')
  const detail=page.locator('.evidence')
  const heading=detail.locator('h2')
  const params=()=>new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  const gap=async type=>{
    await heading.filter({hasText:type+'不可用'}).waitFor()
    assert.equal(await page.locator('.rp-hero,.rp-quotes,.evidence dl,.dataTable').count(),0)
    await focused(heading)
  }
  try {
    await page.clock.install({time:new Date(clock)})
    await page.route('https://**/*',r=>r.abort())
    await page.route('**/store/report.json',r=>editions?r.fulfill({json:{reports:editions}}):r.abort())
    await page.route('**/store/market.json',r=>r.fulfill({json:current}))
    await page.goto(base+'#report?days=30&assets=btc,gold,vix&hidden=gold')
    await archive.selectOption(seed.day)
    await page.waitForURL('**/#report/'+seed.day+'?*')
    await page.reload()
    await page.getByText(seed.theme,{exact:true}).waitFor()
    const permalink=page.locator('.rp-asof a')
    await permalink.tap()
    await page.waitForURL(/issued=/)
    assert.equal(params().get('issued'),seed.created)
    assert.equal(await archive.inputValue(),seed.day)
    assert.equal(await page.locator('.rp-quotes a').count(),seed.metrics.length)
    assert.equal(await page.locator('#rp-block-5 [data-evidence]').count(),0)
    const ref=page.locator('#rp-block-0 .rp-links [data-evidence]').filter({hasText:'纳斯达克综合'})
    await ref.press('Enter')
    await focused(heading)
    const price=seed.metrics.find(m=>m.key==='nasdaq')
    const saved=page.url()
    assert.equal(params().get('metric'),'nasdaq')
    assert.equal(params().get('observed'),price.date)
    assert.equal(params().get('issued'),seed.created)
    assert.equal(params().get('hidden'),'gold')
    await page.reload()
    const text=await detail.innerText()
    for (const value of [seed.day,price.date,price.source,price.value,price.move,bjTime(price.asOf),bjTime(seed.created)]) {
      assert(text.includes(value),value+' missing from '+text)
    }
    assert.equal(await detail.locator('a[target=_blank]').getAttribute('href'),price.url)
    assert.equal(await page.locator('a[href*="#asset/"]').count(),0)
    await page.goBack()
    await focused(ref)
    await page.goForward()
    await focused(heading)
    await detail.locator('a[href^="#report/"]').press('Enter')
    await focused(page.locator('#quote-2'))
    const cpi=page.locator('.rp-links [href^="#replay/nov26"]')
    await cpi.press('Enter')
    await page.getByRole('button',{name:'揭晓实际结果与行情'}).waitFor()
    assert.equal(await page.locator('.outcome,.candleEvents').count(),0)
    await page.goBack()
    await focused(cpi)
    assert.equal(await archive.inputValue(),seed.day)
    await archive.selectOption(latest.day)
    await page.locator('.rp-hero h2').filter({hasText:latest.theme}).waitFor()
    assert.equal(params().has('issued'),false)
    assert.equal(params().has('metric'),false)
    const toc=page.locator('.rp-layout nav button')
    await toc.first().focus()
    for (const key of ['Tab','Shift+Tab']) {
      for (let i=1;i<=6;i++) {
        await page.keyboard.press(key)
        await focused(toc.nth(key==='Tab'?i:6-i))
      }
    }
    const quotes=page.locator('.rp-quotes a')
    await quotes.first().focus()
    for (const index of [1,2,3,4,5,6,7]) {
      await page.keyboard.press('Tab')
      await focused(quotes.nth(index))
    }
    for (const index of [6,5,4,3,2,1,0]) {
      await page.keyboard.press('Shift+Tab')
      await focused(quotes.nth(index))
    }
    await page.keyboard.press('Enter')
    await focused(heading)
    assert((await detail.innerText()).includes(latest.metrics[0].value))

    // Simulate the producer replacing today's edition on the next poll.
    editions=[{...latest,created:new Date(Date.parse(latest.created)+1000).toISOString()},seed]
    await page.clock.fastForward(301000)
    await gap('日报存档')
    await archive.selectOption(seed.day)
    await page.locator('.rp-quotes').waitFor()
    const partial=structuredClone(seed)
    partial.metrics.find(m=>m.key==='nasdaq').url=''
    editions=[partial]
    await page.reload()
    await page.locator('.rp-quotes').getByText(/缺少可回溯依据/).waitFor()
    assert.equal(await ref.count(),0)
    await page.goto(saved)
    await gap('日报存档')
    editions=[latest]
    await page.reload()
    await gap('日报存档')
    editions=null
    await page.goto(base+'#report/'+latest.day)
    await page.reload()
    await gap('日报存档')
    assert.match(await page.locator('.rp-notice').innerText(),/内嵌存档/)

    await page.goto(base+'#home?days=30&assets=btc,gold,vix&hidden=gold')
    for (const key of ['etf','real','vix','nasdaq']) {
      const item=market.series[key]
      const link=page.locator('#brief-'+key)
      await page.waitForFunction(({key,snapshot})=>{
        const href=document.getElementById('brief-'+key)?.hash
        return href && new URLSearchParams(href.split('?')[1]).get('snapshot')===snapshot
      },{key,snapshot:market.asOf})
      await link.press('Enter')
      await focused(heading)
      assert.equal(params().get('observed'),item.points.at(-1)[0])
      assert.equal(params().get('hidden'),'gold')
      const reading=await detail.innerText()
      for (const value of [item.name,item.source,bjTime(item.retrievedAt),bjTime(market.asOf),
        key==='etf'?signed(last(item),1,' 百万美元'):change(item)]) assert(reading.includes(value),value)
      if (key==='etf') assert.doesNotMatch(reading,/相邻变动/)
      else assert(reading.includes(item.points.at(-2)[0]))
      if (key==='nasdaq') {
        await page.reload()
        await heading.filter({hasText:item.name}).waitFor()
        await focused(heading)
        current={...market,asOf:new Date(clock+30000).toISOString()}
        await page.getByRole('button',{name:'同步缓存'}).click()
        await gap('快照依据')
      }
      if (key==='etf') await detail.locator('a[href^="#home"]').press('Enter')
      else await page.goBack()
      await focused(link)
    }
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320×280 OK · archived issues, source links, snapshot rollover, keyboard Back and unavailable data')
  } finally { await page.close() }
}

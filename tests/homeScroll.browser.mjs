// node tests/homeScroll.browser.mjs. INDEX_HTML and QA_STORE can also
// exercise a published or Mac candidate against the same saved receipts.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'

const {INDEX_HTML,QA_STORE,QA_SHOTS,CHROMIUM_PATH}=process.env
const base='https://home.test/'
const html=readFileSync(INDEX_HTML||'public/index.html')
const browser=await chromium.launch({executablePath:CHROMIUM_PATH||undefined})
const sizes=[[1440,578],[1440,720],[1440,768],[1440,800],[1440,900],[1366,768],[1280,720],[1131,672],[1920,1080],[1130,720],[961,720],[960,720],[390,844],[320,640]]
console.log(browser.version(),createHash('sha256').update(html).digest('hex'))
async function exercise([width,height]) {
  const mobile=width<768, sample=width===1440 && height===578
  const page=await browser.newPage({viewport:{width,height},locale:'zh-CN',timezoneId:'Asia/Shanghai',
    hasTouch:mobile,isMobile:mobile,deviceScaleFactor:mobile||sample?2:1,serviceWorkers:'block'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(10000)
  await page.clock.setFixedTime(new Date('2026-12-29T12:26:53Z'))
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',r=>{
    const url=r.request().url().split(/[?#]/)[0]
    if (url===base) return r.fulfill({body:html,contentType:'text/html;charset=utf-8'})
    const file=url.startsWith(base) && /(?:^|\/)store\/(calendar|market|news|report|version)\.json$/.exec(url.slice(base.length))?.[1]
    if (!file) return r.abort()
    const path=join(QA_STORE||'public/store',file+'.json')
    if (file==='version' && QA_STORE && html.includes('/local-ui/store/')) {
      const {hash,built}=JSON.parse(readFileSync(path))
      return r.fulfill({json:{hash,built}})
    }
    return r.fulfill({path,contentType:'application/json'})
  })
  const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const chart=page.locator('.brief .compare')
  const legend=chart.locator('.legend')
  const plot=chart.locator('.homePlot')
  const tools=chart.locator('.matchLinks button,details summary')
  const shot=name=>QA_SHOTS&&page.screenshot({path:join(QA_SHOTS,name+'-'+width+'-'+height+'.png')})
  const visible=node=>node.evaluate(e=>{
    const r=e.getBoundingClientRect()
    return r.y>=document.querySelector('.top').getBoundingClientRect().bottom && r.bottom<=innerHeight &&
      e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
  })
  const fits=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  try {
    await page.goto(base+'#home')
    await plot.locator('svg').waitFor()
    await page.evaluate(()=>document.fonts.ready)
    await frame()
    await fits()
    const rect=await legend.boundingBox()
    const box=await plot.boundingBox()
    if (sample) await shot('first')
    const row=await tools.evaluateAll(els=>els.map(e=>{
      const {y,height}=e.getBoundingClientRect()
      return [y,height]
    }))
    assert.equal(row.length,5)
    assert(rect.y+rect.height<=box.y+1,'legend precedes plot')
    assert(Math.abs(rect.x+rect.width-box.x-box.width)<2,'right edges align')
    const graph=await plot.locator('clipPath rect').evaluate(e=>({width:+e.getAttribute('width'),x:+e.getAttribute('x')}))
    assert(box.width>=(await chart.boundingBox()).width-48)
    assert(graph.width>box.width-110 && (await plot.locator('.homePlotX text').count())>=2,'axis and series fit')
    assert(row.every(([y,h])=>h>=44 && y>=box.y+box.height-1),'tools follow plot')
    if (width>1130) {
      assert(row.every(([y,h])=>h>=44 && (width<1280 || Math.abs(y-row[0][0])<1)),JSON.stringify(row))
      assert.equal(Math.round(box.height),Math.round(Math.min(312,width*.21)))
      assert.equal(await legend.evaluate(e=>getComputedStyle(e).position),'sticky')
      await page.mouse.move(36+box.x,300)
      await page.mouse.wheel(0,Math.round(rect.y-38))
      await page.waitForFunction(y=>Math.abs(scrollY-y)<2,Math.round(rect.y-38))
      await frame()
      const stuck=await legend.boundingBox()
      assert(stuck.y>=60 && stuck.y<74)
      assert(Math.abs(stuck.x-box.x-graph.x)<1,'legend clears the vertical axis')
      const ticks=await plot.locator('.homePlotY text').evaluateAll(nodes=>nodes.map(e=>{
        const r=e.getBoundingClientRect()
        return {top:r.top,bottom:r.bottom,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
      }))
      assert(ticks.every(t=>t.top<60 || t.bottom>height || t.hit),'visible y ticks remain unobstructed')
      assert(Math.abs((await plot.boundingBox()).y-(box.y-rect.y+38))<2,'no chart jump')
      for (const button of await legend.locator('button').all()) assert(await visible(button))
      await shot('scroll')
      if (sample) {
        const at=await page.evaluate(()=>scrollY)
        const tip=plot.locator('.homePlotTip')
        await page.mouse.move(box.x+105,167)
        await tip.waitFor()
        await page.mouse.wheel(0,130)
        await page.waitForFunction(y=>Math.abs(scrollY-y)<2,at+130)
        await tip.waitFor({state:'hidden'})
        await page.mouse.move(box.x+110,160)
        await tip.waitFor()
        const popup=await tip.boundingBox()
        assert(popup.y>=stuck.y+stuck.height && popup.y+popup.height<=height,'hover readout clears legend')
        await shot('hover')
        await page.mouse.move(8,4)
        await page.evaluate(y=>scrollTo(0,y),at)
        await frame()
        const first=legend.locator('button').first()
        const y=await page.evaluate(()=>window.scrollY)
        await first.focus()
        await page.keyboard.press('Tab')
        await frame()
        assert.equal(await page.evaluate(()=>window.scrollY),y)
        assert(await visible(legend.locator('button:focus')))
        await first.click()
        await page.waitForFunction(()=>document.querySelector('.compare .legend button').getAttribute('aria-pressed')==='false')
        await first.click()
        await frame()
      }
      // A legend belongs to its graph, not the reading table below it.
      await plot.evaluate(e=>scrollBy(0,e.getBoundingClientRect().bottom-50))
      await frame()
      const out=await legend.boundingBox()
      assert(out.y+out.height<=60)
      for (const item of await tools.all()) assert(await visible(item))
      for (const s of ['.dailyReader','.quoteAudit']) {
        const trigger=chart.locator(s+' summary')
        await trigger.click()
        await frame()
        assert(await chart.locator(s+'[open]').count())
        assert((await trigger.boundingBox()).width>=box.width-2)
        await fits()
        await trigger.click()
      }
      if (sample) {
        // Force wrapping without relying on a particular set of labels.
        await legend.evaluate(e=>{e.style.width='260px'})
        await page.waitForFunction(()=>getComputedStyle(document.querySelector('.compare .legend')).position==='static')
        await legend.evaluate(e=>e.style.removeProperty('width'))
        await page.waitForFunction(()=>getComputedStyle(document.querySelector('.compare .legend')).position==='sticky')
        await page.goto(base+'#cross')
        const full=page.locator('.compare[data-full] .legend')
        await full.waitFor()
        assert.equal(await full.evaluate(e=>getComputedStyle(e).position),'static')
      }
    } else {
      assert.equal(await legend.evaluate(e=>getComputedStyle(e).position),'static')
      const reader=chart.locator('.dailyReader summary')
      if (mobile) await reader.tap()
      else await reader.click()
      await chart.locator('.dailyReader input').waitFor()
    }
    await fits()
    assert.deepEqual(errors,[])
    console.log(width,height,rect.height,box.height,row.map(([y])=>Math.round(y)))
  } finally { await page.close() }
}
try {
  for (const size of sizes) await exercise(size)
} finally { await browser.close() }

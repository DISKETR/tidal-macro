// node tests/homeScroll.browser.mjs. INDEX_HTML and QA_STORE can also
// exercise a published or Mac candidate against the same saved receipts.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'

// QA_FALLBACK=1 blocks store requests to exercise the bundled historical batch.
const {INDEX_HTML,QA_STORE,QA_SHOTS,QA_FALLBACK,CHROMIUM_PATH}=process.env
const base='https://home.test/'
const html=readFileSync(INDEX_HTML||'public/index.html')
const browser=await chromium.launch({executablePath:CHROMIUM_PATH||undefined})
const sizes=[[1440,578],[1440,720],[1440,768],[1440,800],[1440,900],[1381,720],[1366,768],[1280,720],[1131,672],[1920,1080],[1130,720],[961,720],[960,720],[390,844],[320,640]]
console.log(browser.version(),createHash('sha256').update(html).digest('hex'))
async function exercise([width,height]) {
  const mobile=width<768, sample=width===1440 && height===720
  const page=await browser.newPage({viewport:{width,height},locale:'zh-CN',timezoneId:'Asia/Shanghai',
    hasTouch:mobile,isMobile:mobile,deviceScaleFactor:mobile||sample?2:1,serviceWorkers:'block'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(10000)
  await page.clock.setFixedTime(new Date('2026-12-29T13:14:51Z'))
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',r=>{
    const url=r.request().url().split(/[?#]/)[0]
    if (url===base) return r.fulfill({body:html,contentType:'text/html;charset=utf-8'})
    const file=url.startsWith(base) && /(?:^|\/)store\/(calendar|market|news|report|version)\.json$/.exec(url.slice(base.length))?.[1]
    if (!file || QA_FALLBACK==='1') return r.abort()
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
      // A tick beside a floating legend may still be visible while the
      // series themselves are covered. Hit-test the visible path samples.
      const header=await page.locator('header.top').evaluate(e=>e.getBoundingClientRect().bottom)
      const positions=sample ? [340,296,264,260,230,200,150] : [260]
      await page.mouse.move(8,4)
      for (const bottom of positions) {
        await plot.evaluate((e,y)=>scrollBy(0,e.getBoundingClientRect().bottom-y),bottom)
        await frame()
        const hit=await plot.evaluate((node,header)=>{
          const plot=node.getBoundingClientRect()
          const legend=node.closest('.compare').querySelector('.legend').getBoundingClientRect()
          const svg=node.querySelector('svg')
          let visible=0,blocked=0
          for (const line of svg.querySelectorAll('path[data-observation-series]')) {
            const transform=line.getScreenCTM(), length=line.getTotalLength()
            for (let t=0;t<length;t+=4) {
              const p=line.getPointAtLength(t).matrixTransform(transform)
              if (p.y<=header+1 || p.y>=innerHeight-1) continue
              visible++
              if (!svg.contains(document.elementFromPoint(p.x,p.y))) blocked++
            }
          }
          const ticks=[...svg.querySelectorAll('.homePlotY text')].every(e=>{
            const r=e.getBoundingClientRect()
            return r.top<header || r.bottom>innerHeight || e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
          })
          return {visible,blocked,ticks,bottom:plot.bottom,overlap:legend.bottom-plot.top}
        },header)
        assert(Math.abs(hit.bottom-bottom)<1 && hit.overlap<=1,'legend and plot scroll together')
        assert(hit.ticks && !hit.blocked,JSON.stringify(hit))
        if (bottom===260 || bottom===264) assert(hit.visible>0,'series actually sampled')
        if (sample) console.log('plot',bottom,hit.visible,hit.blocked)
        if (bottom===260) await shot('scroll')
      }
      if (sample) {
        await plot.evaluate(e=>scrollBy(0,e.getBoundingClientRect().bottom-390))
        await frame()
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
        assert(popup.y>=header && popup.y+popup.height<=height,'hover readout clears actual page header')
        await shot('hover')
        await page.mouse.move(8,4)
        await legend.evaluate(e=>e.scrollIntoView({block:'center'}))
        await frame()
        for (const button of await legend.locator('button').all()) assert(await visible(button))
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
        await frame()
        const wrapped=await legend.boundingBox()
        assert(wrapped.height>rect.height && wrapped.y+wrapped.height<=(await plot.boundingBox()).y+1)
        await legend.evaluate(e=>e.style.removeProperty('width'))
        await frame()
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

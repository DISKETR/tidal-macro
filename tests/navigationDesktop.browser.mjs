// node tests/navigationDesktop.browser.mjs. Optional INDEX_HTML and QA_STORE
// replay a published or local-adapter candidate with all network requests isolated.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'

const {INDEX_HTML,QA_STORE,CHROMIUM_PATH,QA_SHOTS}=process.env
const html=readFileSync(INDEX_HTML||'public/index.html')
const base='https://desk.test/'
const browser=await chromium.launch({executablePath:CHROMIUM_PATH||undefined})
const sizes=[[1366,768],[1152,720],[320,640],[1280,720],[1093,614],[390,844],[1280,800],[1440,900],[1920,1080],[768,1024]]
const failures=[]
console.log(browser.version(),createHash('sha256').update(html).digest('hex'))
async function rows(panel) {
  return panel.evaluate(node=>{
    const grouped={}
    for (const button of node.querySelectorAll('button')) {
      const b=button.getBoundingClientRect()
      const y=Math.round(b.top)
      ;(grouped[y]??=[]).push(b.height)
      if(b.width<44||b.height<44||button.scrollWidth>button.clientWidth+1) throw Error(button.textContent+' does not fit')
    }
    return Object.values(grouped).map(row=>{
      if(Math.max(...row)-Math.min(...row)>1) throw Error('unequal row '+row)
      return row.length
    })
  })
}
async function audit([width,height]) {
  const wide=width>1130, touch=width<=768
  const page=await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch,
    serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
  page.setDefaultTimeout(22000)
  page.on('pageerror',e=>failures.push([width,e.message]))
  await page.clock.setFixedTime(new Date('2026-12-29T08:27:04Z'))
  await page.routeWebSocket('**/*',ws=>ws.close())
  await page.route('**/*',r=>{
    const u=r.request().url().split(/[?#]/)[0]
    if(u===base) return r.fulfill({body:html,contentType:'text/html;charset=utf-8'})
    const file=/(?:^|\/)store\/(calendar|market|news|report|version)\.json$/.exec(u.slice(base.length))?.[1]
    if(!u.startsWith(base)||!file) return r.abort()
    const path=join(QA_STORE||'public/store',file+'.json')
    if (width===1366 && QA_STORE && file==='version' && html.includes('/local-ui/store/')) {
      // Match the Mac receipt: only the batch checksum and build time are available.
      const {hash,built}=JSON.parse(readFileSync(path))
      return r.fulfill({json:{hash,built}})
    }
    return r.fulfill({path,contentType:'application/json'})
  })
  const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const fits=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  const shot=async name=>{if(QA_SHOTS) await page.screenshot({path:join(QA_SHOTS,name+'-'+width+'-'+height+'.png')})}
  const loc=s=>page.locator(s)
  const go=async(name,selector)=>{
    await page.goto(base+'#'+name)
    await loc(selector).first().waitFor()
    await page.evaluate(()=>document.fonts.ready)
    await frame()
    await fits()
  }
  const nav=loc(wide?'.side nav':'.siteQuick')
  const action=name=>nav.getByRole('button',{name,exact:true})
  const tracking=action(wide?'研究跟踪':'跟踪')
  const calendar=action('经济日历')
  try {
    await go('home','.brief .compare')
    if (width===1366) {
      const bounds=await loc('.brief .compare .homePlot').evaluate(node=>({
        height:node.clientHeight,bottom:node.getBoundingClientRect().bottom,
        dateBottom:Math.max(...[...node.querySelectorAll('.homePlotX text')].map(e=>e.getBoundingClientRect().bottom))
      }))
      console.log('1366 home',bounds)
      assert(bounds.dateBottom>0 && bounds.dateBottom<=bounds.bottom)
      if (QA_STORE && !await loc('.trustNote,.store-notice').count()) {
        assert(bounds.height>=280 && bounds.dateBottom<=height,'visible dates with chart height preserved')
      }
    }
    await page.keyboard.press('Tab')
    await loc('.skipContent:focus-visible').waitFor()
    await page.keyboard.press('Enter')
    assert.equal(await loc('.viewport:focus').count(),1)
    await page.keyboard.press('Tab')
    assert.equal(await loc('.viewport :focus').count(),1)
    if (width>=1261 && await loc('.viewport > a.textlink:first-child').count() && !await loc('.store-notice').count()) {
      const link=loc('.viewport > a.textlink:first-child:focus')
      const leading=await link.boundingBox()
      const menu=await loc('.brief .overviewNav').boundingBox()
      assert(leading.height>=44 && leading.x+leading.width<menu.x && Math.abs(leading.y-menu.y)<2)
      assert(await link.evaluate(a=>a.scrollWidth<=a.clientWidth+1))
    }
    if (!wide) {
      const labels=await nav.locator('button').allTextContents()
      const watchlist=await loc('head meta[name=tidal-watchlist-mode][content=private-v1]').count()
      assert.deepEqual(labels,['总览',watchlist?'自选':'股市','经济日历','跟踪'])
      assert.deepEqual(await rows(nav),[4])
      if (width===320) {
        // Stress the grid with both market shortcuts present, then restore
        // the actual four before testing keyboard and history behaviour.
        await nav.evaluate(node=>{
          const extra=node.children[1].cloneNode(true)
          extra.lastChild.textContent=extra.textContent==='股市'?'自选':'股市'
          node.children[1].after(extra)
        })
        assert.deepEqual(await rows(nav),[5])
        await fits()
        await nav.evaluate(node=>node.children[2].remove())
      }
      if (width===1093) assert.equal(await loc('.overviewNav button').filter({hasText:'本页日程'}).count(),1)
    }
    await shot('home')
    if (wide && height<=800) {
      const hint=loc('.side .menuHint')
      const metric=await loc('.side').evaluate(side=>{
        const footer=side.querySelector('.sideFoot'), clock=footer.querySelector('div')
        const btn=footer.querySelector('.menuHint')
        return !!btn && btn.offsetHeight>=44 && clock.getBoundingClientRect().right<=btn.getBoundingClientRect().left &&
          btn.getBoundingClientRect().right<=side.getBoundingClientRect().right && clock.offsetHeight<=46
      })
      assert(metric,'short sidebar clock and scroll action')
      const before=await page.evaluate(()=>[scrollY,location.hash])
      await hint.press('Enter')
      await loc('.side[data-more=above]').waitFor()
      assert.deepEqual(await page.evaluate(()=>[scrollY,location.hash]),before)
      assert(await nav.locator('button').last().evaluate(b=>b.getBoundingClientRect().bottom<=b.closest('nav').getBoundingClientRect().bottom))
      await shot('bottom')
      await hint.click()
      await loc('.side[data-more=below]').waitFor()
      assert.equal(await nav.evaluate(n=>n.scrollTop),0)
    }
    await tracking.press('Enter')
    await loc('.trackingPanel').waitFor()
    await calendar.press('Enter')
    await loc('.agenda').waitFor()
    await page.goBack()
    await loc('.trackingPanel').waitFor()
    await nav.locator('button[aria-current]:focus').waitFor()
    assert(await tracking.evaluate(b=>b===document.activeElement))
    await page.goForward()
    await loc('.agenda').waitFor()
    await nav.locator('button[aria-current]:focus').waitFor()
    assert(await calendar.evaluate(b=>b===document.activeElement))
    if (width===1366) {
      await go('news','.newsline[data-return]')
      const link=loc('.newsline[data-return]').first()
      const key=await link.getAttribute('data-return')
      await link.press('Enter')
      await loc('.viewport h1').waitFor()
      await page.goBack()
      await loc('.newsline:focus').waitFor()
      assert.equal(await loc('.newsline:focus').getAttribute('data-return'),key)

      const resize=async (width,height)=>{
        await page.setViewportSize({width,height})
        await frame()
        await fits()
      }
      await go('home','.brief .compare .homePlot')
      const bottom=async selector=>loc(selector).first().evaluate(node=>node.getBoundingClientRect().bottom)
      const plot='.brief .compare .homePlot'
      // The bundled offline snapshot can lack a usable yield curve. Only that
      // state omits the cross-check panel; the schedule still shows its status.
      const hasCurve=await loc('.brief .assessment[data-curve]').count()
      const reason=QA_STORE || hasCurve ? '.brief .overviewCheck p' : '.brief .nextEvent'
      await resize(1366,800)
      const axis=await bottom(plot), check=await bottom(reason)
      await resize(1366,801)
      assert(Math.abs(await bottom(plot)-axis)<2,'the chart toolbar must not jump as the window gets taller')
      assert(Math.abs(await bottom(reason)-check)<2,'notice and schedule stay readable at 801px')
      await resize(2560,1440)
      const title=await loc('.top h1').boundingBox(),brief=await loc('.brief').boundingBox()
      assert(Math.abs(title.x-brief.x)<1,'ultrawide title aligns with centered content')
      const reader=loc('.compare .dailyReader summary'),source=loc('.compare .quoteAudit summary')
      const frames=await Promise.all([reader.boundingBox(),source.boundingBox()])
      assert(frames.every(rect=>rect.height>=44) && Math.abs(frames[0].y-frames[1].y)<1)
      await reader.press('Enter')
      assert((await reader.boundingBox()).width>(await loc(plot).boundingBox()).width-2)
      await reader.press('Enter')
      await resize(1131,height)
      await calendar.press('Enter')
      await loc('.agenda').waitFor()
      // Wait for the media-query focus transfer and the revealed button's hit
      // area, without moving focus or scrolling it into view from the test.
      const focused=selector=>page.waitForFunction(selector=>{
        const el=document.activeElement
        if (!el?.matches(selector)) return false
        const b=el.getBoundingClientRect()
        return b.height>=44 && el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
      },selector,{timeout:2000})
      // Exercise both possible orders of focusout and the media-query change.
      for (let turn=0;turn<10;turn++) {
        await resize(1130,height)
        await focused('.siteQuick button[aria-current]')
        await resize(1131,height)
        await focused('.side nav button[aria-current]')
      }
      await calendar.evaluate(button=>button.blur())
      await resize(1130,height)
      assert(await page.evaluate(()=>document.activeElement===document.body),'do not restore a deliberately blurred button')
      await resize(1131,height)
      // A section with no shortcut uses the drawer trigger. Content owns its own focus.
      await action('财经新闻').focus()
      await resize(1130,height)
      await focused('.top .mobile')
      await loc('.top .searchBtn').focus()
      await resize(width,height)
      await focused('.top .searchBtn')
    }
    const result=[]
    if (width>960) {
      await go('cross','.compare .chartPresets button')
      const presets=loc('.chartPresets')
      const layout=await rows(presets)
      assert.deepEqual(layout,width===1152?[4,4]:[8])
      result.push(layout)
      await shot('cross')
      const current=await loc('.compare .seg button[aria-pressed=true]').textContent()
      await presets.getByRole('button',{name:'BTC / 黄金',exact:true}).press('Enter')
      await presets.getByRole('button',{name:'BTC / 黄金',pressed:true}).waitFor()
      assert.equal(await loc('.compare .seg button[aria-pressed=true]').textContent(),current)
      assert.match(await loc('.compare .legend').innerText(),/黄金/)
      await go('graph','.graphTopics .pills button')
      const topics=await rows(loc('.graphTopics .pills'))
      assert.deepEqual(topics,[6,6])
      result.push(topics)
      await shot('graph')
    }
    console.log(width,height,'skip, history, controls OK',JSON.stringify(result))
  } finally {await page.close()}
}
try {
  for(let i=0;i<sizes.length;i+=3) {
    const results=await Promise.allSettled(sizes.slice(i,i+3).map(audit))
    results.forEach((r,j)=>{if(r.status==='rejected') failures.push([sizes[i+j],r.reason.stack])})
  }
  if(failures.length) console.error(JSON.stringify(failures,null,2))
  assert.equal(failures.length,0)
} finally {await browser.close()}

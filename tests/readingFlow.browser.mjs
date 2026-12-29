// Reproduce the continuous-reading paths against an offline public build.
// Optional INDEX_HTML, STORE_DIR and SNAPSHOT_CLOCK select another public snapshot.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const site='https://flow.test/tidal-macro/'
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const publication=publicationAt(process.env.STORE_DIR || 'public/store')
const fixture=storeFixture(publication)
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const frame=p=>p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
const fit=async p=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)

async function report(p,width) {
  const toc=p.locator('.rp-layout nav button'),heading=n=>p.locator('#rp-block-'+(n-1)+' h3')
  async function current(n) {
    await p.waitForFunction(index=>document.querySelectorAll('.rp-layout nav button')[index]
      ?.getAttribute('aria-current')==='location',n-1)
    await frame(p)
    assert.equal(await p.locator('.rp-layout nav [aria-current]').count(),1)
    assert.equal(await toc.nth(n-1).getAttribute('aria-current'),'location')
  }
  async function scrollToFourth() {
    const y=(await heading(4).boundingBox()).y
    const delta=Math.round(y-105)
    if (width>768) {
      await p.mouse.move(width*.7,405)
      await p.mouse.wheel(0,delta)
    } else await p.evaluate(y=>scrollBy(0,y),delta)
    await current(4)
    assert(Math.abs((await heading(4).boundingBox()).y-105)<2,'navigation changed reading offset')
  }
  await current(1)
  await scrollToFourth()
  for (const n of [7,6,2]) {
    await toc.nth(n-1).press('Enter')
    await heading(n).and(p.locator(':focus')).waitFor()
    await current(n)
  }
  await p.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight))
  await current(7)
  assert(await heading(2).evaluate(e=>e===document.activeElement),'scroll should not move keyboard focus')
  await scrollToFourth()
  const link=p.locator('.rp-links a[href^="#report/"]').last()
  const section=Number((await link.getAttribute('id')).split('-')[1])+1
  await link.press('Enter')
  await p.locator('.evidence h2').waitFor()
  await p.goBack()
  await link.and(p.locator(':focus')).waitFor()
  await current(section)
}

async function tracking(p,width) {
  const trigger=p.locator('.trackingBar .trackingPrimary')
  await trigger.click()
  const dialog=p.locator('dialog.trackingEditor[open]'),fields=dialog.locator('.trackingFields')
  const controls=fields.locator('input,select,textarea')
  const cancel=dialog.getByRole('button',{name:'取消'}),save=dialog.getByRole('button',{name:'保存判断'})
  const rect=target=>target.evaluate(e=>{const {top,bottom,height}=e.getBoundingClientRect();return {top,bottom,height}})
  async function fixed() {
    const title=await rect(dialog.locator('h2')),body=await rect(fields)
    assert(title.top>=0 && title.bottom<=body.top)
    for (const button of [cancel,save]) {
      const b=await rect(button)
      assert(b.height>=44 && b.top>=body.bottom && b.bottom<=p.viewportSize().height,
        JSON.stringify({width,b,body}))
    }
    await fit(p)
    return rect(save)
  }
  async function visible(control) {
    await frame(p)
    const body=await rect(fields),b=await rect(control)
    assert(b.top>=body.top-1 && b.bottom<=body.bottom+1,JSON.stringify({width,body,b}))
  }
  assert.equal(await controls.count(),8)
  const start=await fixed()
  await controls.first().focus()
  for (const step of [1,-1]) {
    // datetime-local exposes several native subfields; stop at the first one.
    for (let j=1;j<8;j++) {
      await p.keyboard.press(step===1?'Tab':'Shift+Tab')
      const control=controls.nth(step===1?j:7-j)
      assert(await control.evaluate(e=>e===document.activeElement),'form traversal '+step+'/'+j)
      await visible(control)
    }
  }
  assert.deepEqual(await fixed(),start)
  await save.click()
  await controls.first().and(p.locator(':focus')).waitFor()
  await visible(controls.first())
  for (const n of [0,1,2,3,6]) await controls.nth(n).fill('离线布局测试')
  await controls.last().fill('2020-01-01T09:00')
  await save.click()
  const error=dialog.getByRole('alert')
  await error.waitFor()
  assert.match(await error.innerText(),/晚于当前北京时间/)
  if (width===320) await p.setViewportSize({width,height:280})
  await controls.last().focus()
  await visible(controls.last())
  const b=await fixed(),message=await rect(error)
  assert(message.top>=(await rect(fields)).bottom && message.bottom<=b.top)
  await p.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})
  await trigger.and(p.locator(':focus')).waitFor()
}

async function news(p,width) {
  const info=p.locator('.newsFilterInfo'),filter=p.locator('.newsFilters')
  const source=filter.getByLabel('选择来源'),search=filter.getByLabel('搜索新闻')
  const level=filter.getByLabel('筛选等级')
  const row=p.locator('.feed .newsline').first()
  await row.waitFor()
  assert(await row.locator('b').innerText())
  assert(await row.locator('div small').last().innerText())
  for (const control of [search,source,level,filter.getByLabel('研究类型')])
    assert((await control.boundingBox()).height>=44)
  for (const value of ['0','3']) {
    await level.selectOption(value)
    await frame(p)
    const inputBox=await search.boundingBox(),result=await info.boundingBox()
    assert.match(await info.innerText(),/条.*星级/)
    if (width>=1280) assert(Math.abs(inputBox.y-result.y)<1 && result.x>inputBox.x+inputBox.width)
    if (width<=768) assert(result.y>=inputBox.y+inputBox.height)
    await fit(p)
  }
  await info.getByRole('button',{name:'清空筛选'}).click()
  assert(await search.evaluate(e=>e===document.activeElement))
  await row.press('Enter')
  await p.waitForURL('**/#story/**')
  await p.goBack()
  await row.and(p.locator(':focus')).waitFor()
}
try {
  for (const [width,height] of [[1366,768],[320,640],[390,844],[768,1024],[1920,1080]]) {
    const errors=[]
    const p=await browser.newPage({viewport:{width,height},locale:'zh-CN',timezoneId:'Asia/Shanghai',
      serviceWorkers:'block',isMobile:width<=768,hasTouch:width<=768})
    p.setDefaultTimeout(8000)
    p.on('pageerror',error=>errors.push(error.message))
    await p.clock.setFixedTime(new Date(process.env.SNAPSHOT_CLOCK || Date.parse(publication.meta.built)+1000))
    await p.routeWebSocket('**/*',s=>s.close())
    await p.route('**/*',route=>{
      const path=route.request().url().split(/[?#]/)[0]
      if (path===site) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const key=path.startsWith(site) && /^store\/(market|calendar|report|news|version)\.json$/.exec(path.slice(site.length))?.[1]
      return key?fixture.fulfill(route,key):route.abort()
    })
    for (const [hash,test] of [['report',report],['news',news],['asset/tracking',tracking]]) {
      await p.goto('about:blank')
      await p.goto(site+'#'+hash)
      await p.locator('.status:not([data-state=pending])').first().waitFor()
      await p.evaluate(()=>document.fonts.ready)
      await test(p,width)
      assert.deepEqual(errors,[])
      console.log(width,hash,'OK')
    }
    await p.close()
  }
} finally {await browser.close()}

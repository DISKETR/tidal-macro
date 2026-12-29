// node tests/siteNavigation.browser.mjs [--webkit]
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium,webkit} from 'playwright'
import {storedPublication,storeFixture} from './storeFixture.mjs'

const html=readFileSync('public/index.html','utf8')
const privateHTML=html.replace('<head>','<head><meta name="tidal-watchlist-mode" content="private-v1">')
assert.notEqual(privateHTML,html)
const publication=storedPublication(),fixture=storeFixture(publication)
const base='https://navigation.test/tidal-macro/'
const directory='.stock-directory-list-page,.market-board'
const engine=process.argv.includes('--webkit') ? webkit : chromium
const browser=await engine.launch({executablePath:engine===webkit ? process.env.WEBKIT_PATH : process.env.CHROMIUM_PATH})

// macOS WebKit can skip buttons on Tab. Calibrate against plain controls,
// independent of the app. Never advance focus programmatically during a walk.
async function buttonKey() {
  if (engine!==webkit || process.platform!=='darwin') return 'Tab'
  const probe=await browser.newPage()
  try {
    await probe.setContent('<input><button>Next</button><input>')
    await probe.locator('input').first().focus()
    await probe.keyboard.press('Tab')
    return await probe.locator('button:focus').count() ? 'Tab' : 'Alt+Tab'
  } finally {await probe.close()}
}

async function check(width,height,isPrivate,tab) {
  const mobile=width<=1130,errors=[],api=[]
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:mobile,isMobile:mobile,
    serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
  try {
    // No real connections, including when simulating the Mac adapter.
    await ctx.routeWebSocket('**/*',socket=>{errors.push('Unexpected socket');socket.close()})
    await ctx.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url())
      if (req.resourceType()==='document' && url.href.split('#')[0]===base)
        return route.fulfill({contentType:'text/html; charset=utf-8',body:isPrivate?privateHTML:html})
      const name=url.href.startsWith(base) && /^\/tidal-macro\/store\/(market|news|report|calendar|version)\.json$/.exec(url.pathname)?.[1]
      if (name) return fixture.fulfill(route,name)
      if (url.pathname.startsWith('/api/v1/')) {
        api.push(req.method()+' '+url.pathname)
        if (isPrivate && req.method()==='GET' && url.href===new URL('/api/v1/watchlist',base).href)
          return route.fulfill({json:{version:1,symbols:[]}})
      }
      return route.abort()
    })
    const page=await ctx.newPage()
    page.setDefaultTimeout(6500)
    page.on('pageerror',error=>errors.push(error.message))
    await page.clock.setFixedTime(new Date(publication.meta.built))
    const nav=name=>page.getByRole('navigation',{name,exact:true})
    const menu=nav('主要导航'),quick=nav('快捷导航')
    const drawer=page.getByRole('dialog',{name:'站点导航'})
    const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
    const open=button('打开菜单'),close=button('关闭菜单')
    const normal=isPrivate?'自选股':'股市',short=isPrivate?'自选':'股市'
    const current=scope=>scope.locator('[aria-current="page"]').allTextContents()
    const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    const act=control=>mobile?control.tap():control.press('Enter')
    const position=()=>page.evaluate(()=>[location.hash,history.length,scrollY])
    const fits=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow')
    async function visible(control,focused=false) {
      const check=await control.evaluate((el,focused)=>{
        const b=el.getBoundingClientRect()
        return {
          focus:!focused || document.activeElement===el,
          inside:b.top>=-1 && b.left>=-1 && b.bottom<=innerHeight+1 && b.right<=innerWidth+1,
          hit:el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)),
          sized:b.height>=44 && b.width>=44 && el.scrollWidth<=el.clientWidth+1
        }
      },focused)
      assert.deepEqual(check,{focus:true,inside:true,hit:true,sized:true},String(control))
    }
    async function openMenu() {
      if (!mobile) return
      await open.tap()
      await drawer.waitFor()
      await visible(close,true)
      assert.equal(await open.getAttribute('aria-expanded'),'true')
    }
    async function cancel(key) {
      if (key) await page.keyboard.press('Escape')
      else await close.tap()
      await drawer.waitFor({state:'hidden'})
      await settle()
      await visible(open,true)
      assert.equal(await open.getAttribute('aria-expanded'),'false')
    }

    await page.goto(base+'#news')
    const term=page.locator('.filters input')
    await page.locator('.status:not([data-state=pending])').first().waitFor()
    await term.fill('CPI')
    await settle()
    await fits()
    assert.equal(await open.isVisible(),mobile)
    assert.equal(await quick.isVisible(),mobile,'shortcut navigation visibility')
    assert.equal(await menu.isVisible(),!mobile)
    if (mobile) {
      assert.deepEqual(await quick.getByRole('button').allTextContents(),['总览',short,'经济日历','跟踪'])
      for (const control of await quick.getByRole('button').all()) await visible(control)
      assert.deepEqual(await current(quick),[])
    }
    const origin=await position()
    await openMenu()
    assert.deepEqual(await current(menu),['财经新闻'])
    assert.equal(await button(normal,menu).count(),1)
    assert.equal(await button(isPrivate?'股市':'自选股',menu).count(),0)
    assert.equal(await menu.getByRole('group').count(),5)
    const links=await menu.getByRole('button').all()
    assert.equal(links.length,15)
    // Test the actual keyboard path, including buttons below the fold.
    if (!mobile) {
      await links[0].focus()
      for (const [i,link] of links.entries()) {
        if (i) await page.keyboard.press(tab)
        await settle()
        await visible(link,true)
      }
    } else {
      await links.at(-1).focus()
      await settle()
      await visible(links.at(-1),true)
      await visible(close)
      await cancel(true)
      assert.deepEqual(await position(),origin)
      await openMenu()
      await cancel(false)
      assert.deepEqual(await position(),origin)
      await openMenu()
    }
    // Intentionally open the wrong section. Back must recover the filter,
    // even after the drawer was previously opened and dismissed twice.
    await act(button('交易学习',menu))
    await page.locator('.lr-tabs').waitFor()
    assert.equal(page.url(),base+'#learn')
    assert.equal(await drawer.isVisible(),false)
    await page.goBack()
    await term.waitFor()
    assert.equal(page.url(),base+'#news')
    assert.equal(await term.inputValue(),'CPI')
    assert.deepEqual(api,[])

    const routes=[
      ['经济日历','经济日历','#calendar','.agenda'],
      ['跟踪','研究跟踪','#asset/tracking','.trackingPanel'],
      [short,normal,isPrivate?'#watchlist':'#stocks',isPrivate?'.watch-head':directory],
      ['总览','市场总览','#home','.homeTracking']
    ]
    for (const [label,name,hash,selector] of routes) {
      const scope=mobile?quick:menu,caption=mobile?label:name
      const control=button(caption,scope)
      if (mobile) await visible(control)
      await act(control)
      await page.locator(selector).first().waitFor()
      assert.equal(page.url(),base+hash)
      assert.deepEqual(await current(scope),[caption])
      await fits()
      if (hash==='#watchlist') await button('管理自选').waitFor()
      if (hash==='#calendar' && mobile) {
        const historyTab=button('历史回放',page.locator('.agenda'))
        await historyTab.tap()
        const before=await position()
        await control.tap()
        assert.equal(await historyTab.getAttribute('aria-pressed'),'true')
        assert.deepEqual(await position(),before)
      }
    }
    if (!isPrivate) {
      for (const [hash,selector,parent] of [
        ['#market-stock?symbol=MU','.stock-sector-link','股市'],
        ['#replay/release%3Abea-pce-2026-11-25','[data-release-note]','历史复盘']
      ]) {
        await page.goto(base+hash)
        await page.locator(selector).waitFor()
        assert.equal(await quick.isVisible(),false)
        if (!mobile) {
          assert.deepEqual(await current(menu),[parent])
        } else if (parent==='股市') {
          // The compact quote workspace has its own header and Back button.
          assert.equal(await page.locator('header.top').isVisible(),width>800)
          await button('返回股市目录').tap()
          await page.locator(directory).first().waitFor()
          assert.equal(page.url(),base+'#stocks')
          assert.deepEqual(await current(quick),[parent])
        } else {
          await openMenu()
          assert.deepEqual(await current(menu),[parent])
          await cancel(false)
          assert.equal(page.url(),base+hash)
        }
      }
    }
    assert.deepEqual(api,isPrivate?['GET /api/v1/watchlist']:[])
    assert.deepEqual(errors,[])
    console.log(engine.name(),width,height,isPrivate?'private':'public','navigation OK')
  } finally {await ctx.close()}
}

try {
  const tab=await buttonKey()
  for (const [width,height] of [[320,640],[390,844],[844,390],[1280,720],[1440,900]])
    await check(width,height,false,tab)
  for (const [width,height] of [[390,844],[1440,900]]) await check(width,height,true,tab)
} finally {await browser.close()}

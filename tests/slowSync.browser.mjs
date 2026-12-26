// node tests/slowSync.browser.mjs
// A real Pages document and verified repository snapshots. All traffic stays
// inside Playwright. The clock advances timers, never the network responses.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {pagesHTML} from '../scripts/pages-html.mjs'
import {storedPublication,storeFixture} from './storeFixture.mjs'

const origin='https://disketr.github.io/tidal-macro/'
const source=readFileSync('public/index.html','utf8')
const html=source.includes('@font-face{font-family:MacroHan;') ? pagesHTML(source) : source
const publication=storedPublication()
const first=storeFixture(publication),next=storeFixture(publication)
const market=JSON.parse(first.body('market'))
market.asOf=new Date(Date.parse(market.asOf)+60000).toISOString()
next.set('market',market)
const newerTime=new Date(Date.parse(market.asOf)+8*3600000).toISOString().slice(5,16).replace('T',' ')
const start=Date.parse(publication.meta.built)+120000
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
console.log('Pages',createHash('sha256').update(html).digest('hex'),'Chromium',browser.version())

async function check(width,scenario) {
  const mobile=width===390,requests=[],errors=[]
  const ctx=await browser.newContext({viewport:{width,height:mobile?844:900},hasTouch:mobile,
    isMobile:mobile,locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.setDefaultTimeout(4500)
  const state=()=>page.locator('header.top .status').getAttribute('data-state')
  const wait=value=>page.locator('header.top .status[data-state='+value+']').waitFor()
  const count=name=>requests.filter(k=>k===name).length
  const term=page.locator('.filters input')
  const advance=ms=>page.clock.fastForward(ms)
  const manual=async()=>{
    const button=page.getByRole('button',{name:'同步缓存',exact:true})
    if (mobile) await button.tap()
    else await button.press('Enter')
  }
  try {
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.install({time:new Date(start-1000)})
    await page.clock.pauseAt(new Date(start))
    await ctx.routeWebSocket('**/*',ws=>{errors.push('unexpected socket');ws.close()})
    const delayed=['slow','manual','offline'].includes(scenario)
    await ctx.route('**/*',route=>{
      const req=route.request(),url=req.url()
      if (req.method()!=='GET') {errors.push('unexpected write');return route.abort()}
      if (url===origin) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const file=url.startsWith(origin) && /^store\/(market|news|calendar|version)\.json$/.exec(url.slice(origin.length))?.[1]
      if (!file) return route.abort()
      requests.push(file)
      if (file==='market') {
        if (scenario==='limited') return route.fulfill({status:429,headers:{'Retry-After':'180'}})
        if (scenario==='down') return route.fulfill({status:503})
        if (scenario==='mixed') return next.fulfill(route,file)
      }
      return (delayed && count('version')>1 ? next:first).fulfill(route,file)
    })
    if (scenario==='down') {
      await page.addInitScript(()=>{
        const read=window.fetch
        window.failedMarkets=0
        window.fetch=async(...args)=>{
          const response=await read(...args)
          if (response.status===503) failedMarkets++
          return response
        }
      })
    } else if (delayed) {
      // Deliberately model a transport that delivers after cancellation. The
      // app must discard that response even if the browser fails to do so.
      await page.addInitScript(()=>{
        const read=window.fetch
        window.holds=[]
        window.fetch=async(url,init)=>{
          if (!String(url).endsWith('/store/market.json') || holds.length>=2) return read(url,init)
          const {promise,resolve}=Promise.withResolvers()
          const entry={release:resolve,signal:init.signal}
          holds.push(entry)
          const response=await read(url,{...init,signal:undefined})
          entry.ready=true
          await promise
          entry.delivered=true
          return response
        }
      })
    }
    await page.goto(origin+'#news',{waitUntil:'domcontentloaded'})
    await term.fill('PCE')
    if (delayed) {
      const ready=index=>page.waitForFunction(i=>holds[i]?.ready,index)
      await ready(0)
      await advance(7900)
      assert.equal(await state(),'pending')
      await advance(200)
      await wait('local')
      assert.equal(count('market'),1)
      assert(await page.evaluate(()=>holds[0].signal.aborted))
      if (scenario==='offline') {
        await ctx.setOffline(true)
        await page.waitForFunction(()=>!navigator.onLine)
        await advance(12000)
        assert.equal(count('version'),1)
        assert.equal(await state(),'local')
        await ctx.setOffline(false)
        await page.waitForFunction(()=>navigator.onLine)
      }
      if (scenario==='manual') await manual()
      else await advance(1600)
      await ready(1)
      await advance(10500)
      assert.equal(await state(),'local')
      assert.equal(count('market'),2)
      assert(await page.evaluate(()=>!holds[1].signal.aborted))
      await page.evaluate(()=>holds[1].release())
      await wait('synced')
      await page.evaluate(()=>holds[0].release())
      await advance(12000)
      assert(await page.evaluate(()=>holds.every(h=>h.delivered)))
      assert.equal(await state(),'synced')
      assert((await page.locator('header.top .status').textContent()).includes(newerTime),
        'a cancelled first batch must not replace the newer market timestamp')
      assert.equal(count('market'),2)
      assert.equal(count('version'),3,'one failed head and one complete pair')
    } else if (scenario==='fast') {
      await wait('synced')
      await advance(45000)
      assert.equal(count('market'),1)
      assert.equal(count('version'),2)
    } else if (scenario==='down') {
      // Advance only after the previous response reached the app. The first
      // ordinary minute poll may run once but must not rearm the short retries.
      await wait('local')
      const failed=async n=>{
        await page.waitForFunction(expected=>failedMarkets>=expected,n)
        assert.equal(count('market'),n)
        assert.equal(await state(),'local')
      }
      await failed(1)
      await advance(1600)
      await failed(2)
      await advance(4100)
      await failed(3)
      await advance(53000)
      assert.equal(count('market'),3)
      await advance(2000)
      await failed(4)
      await advance(30000)
      assert.equal(count('version'),4)
      assert.equal(count('market'),4)
    } else {
      await wait('local')
      await page.locator('.store-notice').waitFor()
      for (let i=0;i<8;i++) {
        await advance(5500)
        assert.equal(await state(),'local')
      }
      if (scenario==='limited') await manual()
      assert.equal(count('market'),1)
      assert.equal(count('version'),count('market'))
    }
    assert.equal(await term.inputValue(),'PCE')
    assert.equal(page.url(),origin+'#news')
    assert.deepEqual(errors,[])
    console.log(width,scenario,await state(),count('market'),'market requests, filter retained')
  } catch(error) {
    console.error(width,scenario,requests)
    throw error
  } finally {await ctx.close()}
}

try {
  for (const width of [390,1440]) {
    for (const scenario of ['fast','limited','mixed','manual','slow','offline','down']) await check(width,scenario)
  }
} finally {await browser.close()}

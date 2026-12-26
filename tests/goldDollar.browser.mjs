import {traversalKey} from './linkTraversal.mjs'
import assert from 'node:assert/strict'
import {bj} from '../lib/events.ts'
import {storeFixture} from './storeFixture.mjs'

// Fixture-only updates go through the same market.json and 同步缓存 path as
// Pages. No test prices are written into the distributable or the Mac feed.
export async function checkGoldDollar(browser,base,market,publication) {
  const webkit=browser.browserType().name()==='webkit'
  const options={viewport:{width:320,height:280},isMobile:true,hasTouch:true,
    timezoneId:webkit?'Asia/Shanghai':'America/Los_Angeles'}
  const linkKey=await traversalKey(browser,options,'link')
  const page=await browser.newPage(options)
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  const panel=page.locator('.goldPair')
  const status=panel.getByRole('status')
  const details=panel.locator('summary')
  const links=panel.locator('a')
  const clock=Date.parse('2026-12-15T12:45:10Z')
  const delay=600000
  function packet(minutes,gold,usd,skew=5) {
    const time=clock+minutes*60000
    const asOf=new Date(time+delay).toISOString()
    const series={...market.series}
    for(const [key,value] of Object.entries({gold,usd})) {
      const at=new Date(time+(key==='usd'?skew*1000:0)).toISOString()
      series[key]={...series[key],cached:false,asOf:at,retrievedAt:asOf,
        points:[['2026-12-14',value/2],[at.slice(0,10),value]]}
    }
    return {...market,series,asOf,errors:{}}
  }
  let current=packet(0,2000,100)
  const fixture=storeFixture(publication)
  fixture.set('market',current)
  const sync=async data=>{
    current=data
    fixture.set('market',current)
    await page.clock.setSystemTime(new Date(Date.parse(data.asOf)+1000))
    await page.getByRole('button',{name:'同步缓存'}).tap()
    await page.locator('.toast').filter({hasText:'已读取最新'}).waitFor()
    await page.clock.fastForward(3500)
  }
  const visible=async button=>{
    const ok=await button.evaluate(async el=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
      const b=el.getBoundingClientRect()
      return el===document.activeElement && b.width>=44 && b.height>=44 &&
        b.top>=document.querySelector('header.top').getBoundingClientRect().bottom &&
        b.bottom<=innerHeight && el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))
    })
    assert(ok,'visible keyboard target '+button)
  }
  async function layout() {
    const overflow=await panel.evaluate(el=>[document.documentElement,el,...el.querySelectorAll('*')]
      .filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+1).map(n=>n.tagName+'.'+n.className))
    assert.deepEqual(overflow,[])
  }
  try {
    await page.clock.install({time:new Date(Date.parse(current.asOf)+1000)})
    await page.route('https://**/*',r=>r.abort())
    await page.route('https://www.okx.com/**',r=>r.fulfill({
      status:503,headers:{'Access-Control-Allow-Origin':'*'},body:''
    }))
    await fixture.install(page,base)
    const home=base+'#home?days=30&assets=btc%2Cgold%2Cusd&hidden=btc'
    await page.goto(home)
    await status.filter({hasText:'等待下一组'}).waitFor()
    assert.equal(await panel.locator('.pairMove').count(),0)
    await details.tap()
    assert.match(await panel.innerText(),/黄金期货涨幅 ≥ 0.50%，美元指数涨幅 ≥ 0.20%/)
    await layout()
    // The tab must also accumulate readings while another site view is open.
    await page.getByRole('button',{name:'相关性分析 ↗'}).tap()
    await page.locator('.correlation').waitFor()
    const second=packet(30,2010,100.2)
    await sync(second)
    await page.goBack()
    await status.filter({hasText:'已触发'}).waitFor()
    assert.equal(page.url(),home)
    const daily=await page.locator('.signals .divergence').count()
    assert.equal(await page.locator('.signals>h3').innerText(),'背离观察 · '+(daily+1)+' 项触发')
    assert.deepEqual(await panel.locator('.pairMove span').allTextContents(),['黄金期货 +0.500%','美元指数 +0.200%'])
    assert.equal(await panel.locator('.pairMove i').count(),2)
    await details.tap()
    const text=await panel.innerText()
    for(const at of [clock,clock+5000,clock+1800000,clock+1805000]) assert(text.includes(bj(at,true)))
    for(const [i,key] of ['gold','usd'].entries())
      assert.equal(await links.nth(i).getAttribute('href'),market.series[key].url)
    await layout()
    await details.focus()
    for (const i of [0,1]) {
      await page.keyboard.press(linkKey)
      await visible(links.nth(i))
    }
    await page.keyboard.press('Shift+'+linkKey)
    await visible(links.first())
    await page.keyboard.press('Shift+'+linkKey)
    await visible(details)
    await page.setViewportSize({width:1440,height:900})
    await layout()
    await sync(second)
    assert.match(await panel.innerText(),/本轮 1 个区间，触发 1 次/)
    await page.setViewportSize({width:320,height:280})
    await details.focus()
    await page.keyboard.press(linkKey)
    await visible(links.first())
    await page.clock.fastForward(20*60000)
    await status.filter({hasText:'已过期'}).waitFor()
    assert.equal(await panel.locator('.pairMove,.pairPoint').count(),0)
    await visible(links.first())
    await sync(packet(90,2100,101))
    await sync(packet(110,2150,102,16))
    await status.filter({hasText:'未在同一分钟对齐'}).waitFor()
    assert.equal(await panel.locator('.pairMove').count(),0)
    await sync(packet(140,2200,103))
    await status.filter({hasText:'等待下一组'}).waitFor()
    await sync(packet(160,2220,104))
    await status.filter({hasText:'已触发'}).waitFor()
    await sync({...current,errors:{us:'沿用旧值'}})
    await status.filter({hasText:'缓存'}).waitFor()
    assert.equal(await panel.locator('.pairMove').count(),0)
    await sync(packet(180,2240,105))
    await sync(packet(200,2300,106))
    await status.filter({hasText:'已触发'}).waitFor()
    assert.match(await panel.innerText(),/2026-12-15 23:45 → 2026-12-16 00:05 北京时间/)
    await page.reload()
    await status.filter({hasText:'等待下一组'}).waitFor()
    assert.equal(await panel.locator('.pairMove').count(),0)
    assert.match(await panel.innerText(),/阈值未经历史校准，不是交易信号/)
    const inactive=async reason=>{
      await status.filter({hasText:reason}).waitFor()
      assert.equal(await panel.getAttribute('data-hit'),'false')
      assert.equal(await panel.locator('.pairMove').count(),0)
      const others=await page.locator('.signals .divergence').count()
      assert.equal(await page.locator('.signals>h3').innerText(),'背离观察 · '+others+' 项触发')
    }
    const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    const changeWall=async ms=>{
      await page.clock.setSystemTime(new Date(ms))
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
      await frame()
    }
    const fail=async()=>{
      await page.route('**/store/market.json',route=>route.abort(),{times:1})
      await page.getByRole('button',{name:'同步缓存'}).tap()
      await page.locator('.toast').filter({hasText:'服务暂不可用'}).waitFor()
      assert.match(await page.locator('.top').innerText(),/本地快照/)
      await inactive('同步中断')
      assert.equal(await panel.locator('.pairPoint').count(),0)
      await page.clock.fastForward(3500)
    }

    for (const late of [false,true]) {
      await page.goto('about:blank')
      current=packet(0,2300,106)
      fixture.set('market',current)
      await page.clock.setSystemTime(new Date(clock+delay+1000))
      await page.goto(home)
      await inactive('等待下一组')
      // Normal requests must really be cancelled. In one separate document only,
      // model a transport which delivers exactly one old market response despite
      // cancellation. All other fetches, including the interrupt, remain native.
      const witness=late && await page.evaluateHandle(expected=>{
        const fetch=window.fetch, receipt={}
        window.fetch=function(input,init) {
          const url=new URL(input instanceof Request?input.url:input,location.href)
          if (url.href!==expected) return fetch.call(this,input,init)
          window.fetch=fetch
          const {signal,...rest}=init
          receipt.signal=signal
          return fetch.call(this,input,rest)
        }
        return receipt
      },new URL('store/market.json',base).href)
      let release,started
      const held=new Promise(resolve=>{started=resolve}), ready=new Promise(resolve=>{release=resolve})
      fixture.set('market',packet(15,2350,107))
      const stale=fixture.body('market')
      await page.route('**/store/market.json',async route=>{
        started(route.request())
        await ready
        await route.fulfill({body:stale,contentType:'application/json; charset=utf-8'})
      },{times:1})
      await page.clock.setSystemTime(new Date(clock+26*60000))
      await page.getByRole('button',{name:'同步缓存'}).tap()
      const old=await held
      const outcome=late ? page.waitForResponse(r=>r.request()===old)
        : page.waitForEvent('requestfailed',{predicate:r=>r===old})
      try {
        await fail()
        if (late) {
          assert(await witness.evaluate(r=>r.signal instanceof AbortSignal && r.signal.aborted))
          release()
          const response=await outcome
          assert.equal(response.status(),200)
          assert.equal(await response.finished(),null)
          assert.deepEqual(await response.body(),Buffer.from(stale))
        } else {
          const failed=await outcome
          assert.match(failed.failure().errorText,/abort|cancel/i)
          // Cancellation was observed before permitting the held fixture to reply.
        }
      } finally { release(); if (witness) await witness.dispose() }
      await frame()
      await inactive('同步中断')
      assert.equal(await panel.locator('.pairPoint').count(),0)
      assert.match(await page.locator('.top').innerText(),/本地快照/)
      await sync(packet(30,2410,108))
      await inactive('等待下一组')
    }
    await sync(packet(50,2460,109))
    await status.filter({hasText:'已触发'}).waitFor()
    await fail()
    await sync(current)
    await inactive('等待两项新报价')
    const reused={...current,asOf:new Date(Date.parse(current.asOf)+60000).toISOString()}
    await sync(reused)
    await inactive('等待两项新报价')
    await sync(packet(65,2500,110))
    await inactive('等待下一组')
    await sync(packet(85,2600,111))
    await status.filter({hasText:'已触发'}).waitFor()
    assert.match(await panel.innerText(),/本轮 1 个区间，触发 1 次/)

    // A wall-clock jump on another route must still latch the expiry.
    const limit=clock+115*60000
    await page.getByRole('button',{name:'相关性分析 ↗'}).tap()
    await page.locator('.correlation').waitFor()
    await changeWall(limit)
    await changeWall(limit-60000)
    await page.goBack()
    await inactive('已过期')
    await sync(current)
    await inactive('已过期')
    await sync(packet(100,2660,112))
    await status.filter({hasText:'已触发'}).waitFor()
    await page.evaluate(()=>window.dispatchEvent(new Event('offline')))
    await inactive('同步中断')
    await page.evaluate(()=>window.dispatchEvent(new Event('online')))
    await sync(current)
    await inactive('等待两项新报价')
    await sync(packet(115,2700,113))
    await inactive('等待下一组')
    await sync(packet(135,2750,114))
    await status.filter({hasText:'已触发'}).waitFor()
    await changeWall(clock+165*60000)
    await inactive('已过期')
    await changeWall(clock+164*60000)
    await inactive('已过期')
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320×280 and 1440px OK · intraday alignment, touch, focus, Back, reload, sync failure, stale responses and clock rollback')
  } finally { await page.close() }
}

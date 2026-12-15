import assert from 'node:assert/strict'
import {bj} from '../lib/events.ts'

// Fixture-only updates go through the same market.json and 同步缓存 path as
// Pages. No test prices are written into the distributable or the Mac feed.
export async function checkGoldDollar(browser,base,market) {
  const webkit=browser.browserType().name()==='webkit'
  const page=await browser.newPage({viewport:{width:320,height:280},isMobile:true,hasTouch:true,
    timezoneId:webkit?'Asia/Shanghai':'America/Los_Angeles'})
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
  const sync=async data=>{
    current=data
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
    await page.route('**/store/market.json',r=>r.fulfill({json:current}))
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
      await page.keyboard.press('Tab')
      await visible(links.nth(i))
    }
    await page.keyboard.press('Shift+Tab')
    await visible(links.first())
    await page.keyboard.press('Shift+Tab')
    await visible(details)
    await page.setViewportSize({width:1440,height:900})
    await layout()
    await sync(second)
    assert.match(await panel.innerText(),/本轮 1 个区间，触发 1 次/)
    await page.setViewportSize({width:320,height:280})
    await details.focus()
    await page.keyboard.press('Tab')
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
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320×280 and 1440px OK · intraday alignment, cutoffs, touch, focus, refresh, Back and reload')
  } finally { await page.close() }
}

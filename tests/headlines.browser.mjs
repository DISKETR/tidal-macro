import {traversalKey} from './linkTraversal.mjs'
import assert from 'node:assert/strict'
import {bj} from '../lib/events.ts'
import {storeFixture} from './storeFixture.mjs'

async function focusVisible(locator) {
  assert(await locator.evaluate(async el=>{
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    const b=el.getBoundingClientRect()
    return el===document.activeElement && b.height>=44 &&
      el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))
  }),String(locator))
}

export async function checkHeadlines(browser,base,news,clock,publication) {
  const options={viewport:{width:320,height:280},hasTouch:true,isMobile:true,
    timezoneId:browser.browserType().name()==='webkit'?'Asia/Tokyo':'America/New_York'}
  const linkKey=await traversalKey(browser,options,'link')
  const page=await browser.newPage(options)
  page.setDefaultTimeout(7500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const raw='DeFi protocol collected $2.68 million in fees as a hack wiped out $9.9 million in its deposits'
  const item=news.items.find(s=>s.raw===raw) || {
    ...news.items[0],source:'CoinDesk',raw,title:'旧标题',url:'https://example.org/story?lang=en#source'
  }
  const revised='Correction: DeFi protocol did not collect the reported fees'
  const query=page.getByPlaceholder('搜索中文主题、标题、英文原文')
  const row=page.locator('.newsline').filter({hasText:'990 万美元'})
  const story=page.locator('.story')
  const summary=story.locator('summary')
  const source=story.locator('a')
  const fits=async()=>assert(await page.evaluate(()=>
    document.documentElement.scrollWidth<=innerWidth &&
    [...document.querySelectorAll('.newsline,.story,.story h1,.story p')].every(e=>e.scrollWidth<=e.clientWidth+1)))
  try {
    await page.clock.setFixedTime(new Date(clock))
    await page.route('https://**/*',r=>r.abort())
    // Install the fixture before first navigation. Reloading during the
    // initial version fetch can cancel that request in WebKit.
    const fixture=storeFixture(publication)
    if (!news.items.some(s=>s.raw===raw)) fixture.set('news',{...news,items:[item]})
    await fixture.install(page,base)
    const loaded=page.waitForResponse('**/store/news.json')
    await page.goto(base+'#news')
    await (await loaded).finished()
    for (const term of ['去中心化金融','in fees as a hack','收取 268 万美元']) {
      await query.fill(term)
      await row.waitFor()
      assert.match(await row.innerText(),/CoinDesk.*标题译文.*全文待核验/s)
    }
    await fits()
    await row.tap()
    await summary.waitFor()
    assert.equal(await source.getAttribute('href'),item.url)
    assert((await story.innerText()).includes(bj(item.iso)+' 北京时间'))
    assert.match(await story.locator('.headlineTerms').innerText(),/缩写常见释义.*DeFi 去中心化金融/)
    await story.getByRole('button',{name:/返回财经新闻/}).focus()
    await page.keyboard.press('Tab')
    await focusVisible(summary)
    await page.keyboard.press('Enter')
    assert.equal(await story.locator('p[lang=en]').innerText(),raw)
    await page.keyboard.press(linkKey)
    await focusVisible(source)
    await page.keyboard.press('Shift+'+linkKey)
    await focusVisible(summary)
    await fits()
    const detailUrl=page.url()
    // Deliberately enter the shortcut between the return click and the
    // browser's queued hashchange. That event belongs to the previous route.
    await story.getByRole('button',{name:/返回财经新闻/}).evaluate(async back=>{
      const changed=new Promise(resolve=>window.addEventListener('hashchange',()=>resolve(),{once:true}))
      back.click()
      await Promise.resolve()
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true}))
      await changed
    })
    const dialog=page.getByRole('dialog',{name:'站内搜索'})
    for (const term of ['去中心化金融','in fees as a hack']) {
      await dialog.getByRole('textbox').fill(term)
      await dialog.getByRole('button').filter({hasText:'990 万美元'}).waitFor()
    }
    await page.keyboard.press('Enter')
    await page.waitForURL(detailUrl)
    await summary.waitFor()
    // Keep the same dateline, URL and stale cached translation, replace raw only.
    const enforcement={...item,source:'SEC',topic:'sec',score:1,
      url:'https://example.org/sec/charges',raw:"SEC Charges Co-Founders, Former CFO, and Tennessee-Based Whiskey Company Uncle Nearest for Fraudulently Inflating Millions of Dollars of Revenue to Attract Private Investors"}
    fixture.set('news',{...news,items:[{...item,raw:revised},enforcement]})
    await page.reload()
    await story.getByText(revised,{exact:true}).waitFor()
    assert.equal(await source.getAttribute('href'),item.url)
    assert.equal(await summary.count(),0)
    assert.doesNotMatch(await story.innerText(),/标题译文|990 万美元|旧标题/)
    await story.getByRole('button',{name:/返回财经新闻/}).tap()
    await query.fill('did not collect')
    await page.locator('.newsline').filter({hasText:revised}).waitFor()
    assert.equal(await row.count(),0)
    await fits()
    for (const term of ['虚增数百万美元','Former CFO','首席财务官']) {
      await query.fill(term)
      await page.locator('.newsline').filter({hasText:'Uncle Nearest'}).waitFor()
    }
    await page.locator('.newsline').filter({hasText:'Uncle Nearest'}).tap()
    await summary.waitFor()
    assert.match(await story.locator('h1').innerText(),/美国证监会指控.*前首席财务官.*虚增数百万美元/)
    assert.match(await story.innerText(),/全文待核验/)
    assert.equal(await source.getAttribute('href'),enforcement.url)
    await summary.tap()
    assert.equal(await story.locator('p[lang=en]').innerText(),enforcement.raw)
    await fits()
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320×280 OK · title, original, terms, keyboard, source, dateline and same-URL correction')
  } finally { await page.close() }
}

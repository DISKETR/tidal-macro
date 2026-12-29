import {traversalKey} from './linkTraversal.mjs'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {bj} from '../lib/events.ts'
import {pairs,spotUrl,tickerUrl} from '../ui/spot.js'

export async function checkSpot(browser,base,clock,root) {
  const selection='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
  const entry='#home'+selection
  const fed='#fed'+selection
  const dailyUrl=id=>base+'#asset/'+id.slice(0,3).toLowerCase()+selection
  for(const width of [1440,390]) {
    const touch=width<500
    const options={viewport:{width,height:844},hasTouch:touch,isMobile:touch}
    const buttonKey=await traversalKey(browser,options,'button')
    const linkKey=await traversalKey(browser,options,'link')
    const page=await browser.newPage(options)
    const issues=[]
    page.on('pageerror',e=>issues.push(e.message))
    page.setDefaultTimeout(8000)
    page.setDefaultNavigationTimeout(30000)
    try {
      await page.clock.setFixedTime(new Date(clock))
      let refresh=false, release
      const delayed=new Promise(resolve=>{release=resolve})
      await page.route('https://www.okx.com/**',async route=>{
        const instId=new URL(route.request().url()).searchParams.get('instId')
        const pending=refresh && instId===pairs[0]
        if (pending) await delayed
        const ts=pending?clock+16000:clock-(instId===pairs[0]?5000:95000)
        const last=pending?'23456.78':'12345.67'
        return route.fulfill({json:{code:'0',data:[{instType:'SPOT',instId,ts,last}]}})
      })
      const click=el=>touch?el.tap():el.click()
      const launcher=id=>page.getByRole('button',{name:new RegExp('^'+id.replace('-','/'))})
      const dialogFor=id=>page.getByRole('dialog',{name:id.replace('-','/')+' 现货'})
      const quoteBack=page.getByRole('button',{name:'← 返回市场总览',exact:true})
      async function choosePage(name) {
        const menu=page.getByRole('button',{name:'打开菜单'})
        if(touch && await menu.isVisible()) await click(menu)
        await click(page.getByRole('navigation',{name:'主要导航'}).getByRole('button',{name,exact:true}))
      }
      async function restore(id) {
        await page.waitForURL(base+entry)
        await page.waitForFunction(key=>document.activeElement?.dataset.return===key,'spot:'+id)
        assert.equal(await dialogFor(id).count(),0)
        assert.deepEqual(await page.evaluate(()=>({
          key:history.state?.tidalSpot?.key,evidence:history.state?.evidenceLink
        })),{key:'spot:'+id,evidence:null})
        assert(await launcher(id).evaluate(async el=>{
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
          const b=el.getBoundingClientRect()
          return el===document.activeElement &&
            el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))
        }),id+' visible and focused')
      }
      async function drill(id) {
        await click(dialogFor(id).getByRole('button',{name:'查看 USD 日线'}))
        await page.waitForURL(dailyUrl(id))
        await page.getByRole('button',{name:'导出历史 CSV'}).waitFor()
        assert.equal(await page.locator('dialog[open]').count(),0)
        assert.equal(await page.evaluate(()=>history.state?.tidalFrom?.page),'home')
        assert(!page.url().includes('spot:'))
      }
      // Start at the seven-day/four-asset entry, then enter the overview
      // again from an intervening non-home visit.
      await page.goto(base+entry)
      for (const id of pairs) await launcher(id).getByText('12,345.67',{exact:true}).waitFor()
      await choosePage('美联储政策')
      await page.waitForURL(base+fed)
      assert.equal(await page.locator('.spotButton').count(),0)
      await choosePage('市场总览')
      await page.waitForURL(base+entry)
      for (const [i,id] of pairs.entries()) {
        const pair=id.replace('-','/')
        const trigger=launcher(id)
        await trigger.getByText('12,345.67',{exact:true}).waitFor()
        await trigger.focus()
        if (touch) await trigger.tap()
        else await page.keyboard.press('Enter')
        const dialog=dialogFor(id)
        await dialog.waitFor()
        const text=await dialog.innerText()
        for (const item of [pair,'12,345.67 USDT','OKX','USD 日线','Yahoo Finance',bj(clock-(i?95000:5000),true)])
          assert(text.includes(item),item)
        assert.equal((await dialog.getByRole('status').innerText()).includes('已过期'),i===1)
        assert.equal(await dialog.getByText(/查 OKX 行情/).getAttribute('href'),spotUrl(id))
        assert.equal(await dialog.getByText(/原始 JSON/).getAttribute('href'),tickerUrl(id))
        assert.equal(await dialog.locator('a[target="_blank"][rel="noreferrer"]').count(),2)
        assert.equal(page.context().pages().length,1)
        assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true)
        const box=await dialog.boundingBox()
        assert(Math.abs(box.x+box.width/2-width/2)<=1 && box.y>0,'center the quote sheet')
        assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true)
        const closeQuote=dialog.getByRole('button',{name:'关闭',exact:true})
        const live=dialog.getByRole('link',{name:/查 OKX 行情/})
        const raw=dialog.getByRole('link',{name:/原始 JSON/})
        const daily=dialog.getByRole('button',{name:'查看 USD 日线',exact:true})
        const focused=el=>el.evaluate(node=>node===document.activeElement && document.hasFocus())
        const search=page.getByRole('dialog',{name:'站内搜索',exact:true})
        const blockedAt=async target=>{
          for (const shortcut of ['Control+k','Meta+k']) {
            await page.keyboard.press(shortcut)
            assert.equal(await search.count(),0)
            assert.equal(await page.locator('dialog[open]').count(),1)
            assert(await focused(target),shortcut+' leaves the existing quote and focus alone')
          }
        }
        assert(await focused(closeQuote),'the native quote starts on Close')
        await page.keyboard.press(linkKey)
        assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true)
        assert(await focused(live))
        for (const target of [raw,daily,closeQuote]) {
          // wrapQuoteTab handles unmodified Tab at the dialog edges.
          await page.keyboard.press(target===closeQuote?'Tab':target===daily?buttonKey:linkKey)
          assert(await focused(target),'Tab stays inside and wraps back from USD daily to Close')
          if (target===daily) await blockedAt(daily)
        }
        for (const target of [daily,raw,live,closeQuote]) {
          const key=target===daily?'Tab':target===closeQuote?buttonKey:linkKey
          await page.keyboard.press('Shift+'+key)
          assert(await focused(target),'Shift+Tab stays inside and wraps from Close to USD daily')
        }
        await blockedAt(closeQuote)
        await page.keyboard.press('Escape')
        await dialog.waitFor({state:'detached'})
        assert(await trigger.evaluate(el=>el===document.activeElement))
        for (const shortcut of i===0 ? ['Meta+k','Control+k'] : ['Control+k','Meta+k']) {
          await page.keyboard.press(shortcut)
          await search.waitFor()
          assert.equal(await page.locator('dialog[open]').count(),1)
          await page.keyboard.press('Escape')
          await search.waitFor({state:'detached'})
          // The native dialog can disappear from the accessibility tree
          // before its close event unmounts the React search instance.
          await page.locator('dialog.searchDialog').waitFor({state:'detached'})
        }
        await click(trigger)
        await click(dialog.getByRole('button',{name:'关闭',exact:true}))
        await dialog.waitFor({state:'detached'})
        assert(await trigger.evaluate(el=>el===document.activeElement))
        assert.equal(page.url(),base+entry)

        // An earlier evidence return must not compete with this spot visit.
        await page.evaluate(()=>history.replaceState({...history.state,evidenceLink:'brief-nasdaq',evidenceTop:300},''))
        await click(trigger)
        await drill(id)
        await page.goBack()
        await restore(id)
        await page.goForward()
        await page.waitForURL(dailyUrl(id))
        if (i===1) await page.reload()
        await click(quoteBack)
        await restore(id)
      }

      // A late ticker redraw must not undo focus the reader moved after Back.
      const [btc,eth]=pairs
      await click(launcher(btc))
      await drill(btc)
      await page.goBack()
      await restore(btc)
      refresh=true
      const request=page.waitForRequest(req=>req.url()===tickerUrl(btc))
      await page.clock.setFixedTime(new Date(clock+16000))
      // Fixed wall time alone does not advance the running elapsed clock.
      await page.clock.fastForward(16000)
      try {
        await request
        await page.keyboard.press(buttonKey)
        assert(await launcher(eth).evaluate(el=>el===document.activeElement))
      } finally { release() }
      await launcher(btc).getByText('23,456.78',{exact:true}).waitFor()
      assert(await launcher(eth).evaluate(el=>el===document.activeElement))
      await page.goBack()
      await page.waitForURL(base+fed)
      assert.equal(await page.locator('.spotButton').count(),0)
      // Opening a plain daily URL does not synthesize the quote's origin.
      await page.goto(dailyUrl(pairs[0]))
      await page.getByRole('button',{name:'导出历史 CSV'}).waitFor()
      assert.equal(await quoteBack.count(),0)
      assert.equal(await page.locator('.spotButton').count(),0)
      assert.deepEqual(issues,[])
    } finally { await page.close() }
  }
  for (const width of [1440,390]) {
    for (const id of pairs) await checkOpenSpot(browser,base,clock,width,id)
    await checkInterruptedSpot(browser,base,clock,width)
  }
  await checkLocalSpot(browser,root,clock)
}

// Keep the real Playwright fetch blocked until the route has changed. Advance
// the app clock across the existing 15 s window, not across a looser waitFor.
async function checkInterruptedSpot(browser,base,clock,width) {
  const touch=width<500, [btc,eth]=pairs
  const page=await browser.newPage({viewport:{width,height:844},hasTouch:touch,isMobile:touch})
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(30000)
  const issues=[]
  page.on('pageerror',e=>issues.push(e.message))
  let release, ready
  const initial=new Promise(resolve=>{ready=resolve})
  const late=new Promise(resolve=>{release=resolve})
  const count={[btc]:0,[eth]:0}
  const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
  const launch=id=>page.locator('[data-return="spot:'+id+'"]')
  const click=el=>touch?el.tap():el.click()
  const reading=(id,ts,last)=>({code:'0',data:[{instType:'SPOT',instId:id,ts,last}]})
  try {
    await page.clock.install({time:new Date(clock-60000)})
    await page.clock.pauseAt(new Date(clock))
    await page.route('https://www.okx.com/**',async route=>{
      const id=new URL(route.request().url()).searchParams.get('instId')
      const n=++count[id]
      if (id===btc && n===1) {
        ready()
        await late
        // The route had abandoned this response before it could arrive.
        await route.fulfill({json:reading(id,clock,'99999.00')}).catch(()=>{})
      } else {
        const last=id===btc?'55000.02':n===1?'2200.55':'2205.55'
        await route.fulfill({json:reading(id,clock+(n>1?15000:0),last)})
      }
    })
    await page.goto(base+'#home'+query)
    await launch(btc).waitFor()
    await page.clock.fastForward(10)
    await initial
    await launch(eth).getByText('2,200.55',{exact:true}).waitFor()
    await launch(btc).getByText('连接中',{exact:true}).waitFor()
    assert.deepEqual(count,{[btc]:1,[eth]:1})
    const cancelled=page.waitForEvent('requestfailed',req=>req.url()===tickerUrl(btc))
    if (touch) await click(page.getByRole('button',{name:'打开菜单'}))
    await click(page.getByRole('navigation',{name:'主要导航'}).getByRole('button',{name:'美联储政策',exact:true}))
    await page.waitForURL(base+'#fed'+query)
    await cancelled
    await page.goBack()
    await page.waitForURL(base+'#home'+query)
    await page.clock.fastForward(10)
    await launch(btc).getByText('等待重新查询',{exact:true}).waitFor()
    assert.equal(await launch(eth).locator('strong').innerText(),'2,200.55')
    assert.equal(await launch(btc).locator('strong').innerText(),'—')
    await click(launch(btc))
    const detail=page.getByRole('dialog',{name:'BTC/USDT 现货'})
    assert.match(await detail.innerText(),/上次请求因页面切换或隐藏而中止/)
    assert.equal(await detail.locator('dl').count(),0)
    await click(detail.getByRole('button',{name:'关闭',exact:true}))
    await page.clock.fastForward(14800)
    assert.deepEqual(count,{[btc]:1,[eth]:1},'a return cannot restart either leg before its scheduled deadline')
    assert.equal(await launch(btc).locator('strong').innerText(),'—')
    await page.clock.fastForward(1250)
    await launch(btc).getByText('55,000.02',{exact:true}).waitFor()
    await launch(eth).getByText('2,205.55',{exact:true}).waitFor()
    assert.deepEqual(count,{[btc]:2,[eth]:2})
    release()
    await page.clock.fastForward(1000)
    assert.equal(await launch(btc).locator('strong').innerText(),'55,000.02')
    assert.equal(await launch(btc).getByText('等待重新查询',{exact:true}).count(),0)
    assert.deepEqual(issues,[])
  } finally {release();await page.close()}
}

// No external network traffic on file: until explicit opt-in. Keep prior
// values after an error and let the other pair refresh on its own clock.
async function checkLocalSpot(browser,root,clock) {
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  page.setDefaultTimeout(9000)
  page.setDefaultNavigationTimeout(30000)
  try {
    const counts=new Map(pairs.map(id=>[id,0]))
    await page.clock.install({time:new Date(clock-60000)})
    await page.clock.pauseAt(new Date(clock))
    await page.route('https://www.okx.com/**',route=>{
      const instId=new URL(route.request().url()).searchParams.get('instId')
      const count=counts.get(instId)+1
      counts.set(instId,count)
      if (instId===pairs[0] && count===2) return route.fulfill({status:429})
      return route.fulfill({json:{code:'0',data:[{instType:'SPOT',instId,ts:clock,last:String(count*10)}]}})
    })
    await page.goto(pathToFileURL(join(root,'public','index.html')).href+'#home')
    const enable=page.getByRole('button',{name:'开启联网报价'})
    await enable.waitFor()
    await page.clock.fastForward(16000)
    assert.deepEqual([...counts.values()],[0,0])
    await enable.click()
    await page.clock.fastForward(10)
    const trigger=id=>page.locator('.spotButton').nth(id)
    const wait=(id,text)=>trigger(id).getByText(text,{exact:true}).waitFor()
    await wait(0,'10.00')
    await wait(1,'10.00')
    await page.clock.fastForward(15000)
    await wait(0,'更新失败')
    await wait(1,'20.00')
    await trigger(0).click()
    const dialog=page.getByRole('dialog',{name:'BTC/USDT 现货'})
    assert.match(await dialog.innerText(),/10\.00 USDT/)
    assert.match(await dialog.getByRole('status').innerText(),/429/)
    await dialog.getByRole('button',{name:'关闭'}).click()
    await page.clock.fastForward(15000)
    await wait(1,'30.00')
    assert.deepEqual([...counts.values()],[2,3])
    await page.clock.fastForward(15000)
    await wait(0,'30.00')
    await wait(1,'40.00')
    await page.getByRole('button',{name:'停止联网报价'}).click()
    await enable.waitFor()
    await page.clock.fastForward(15000)
    assert.deepEqual([...counts.values()],[3,4])
  } finally { await page.close() }
}

// HOME-143-R01: a quote already on screen must follow its own ticker. The
// generation and read clocks differ, and neither advances on a failed poll.
async function checkOpenSpot(browser,base,start,width,id) {
  // Keep the chart's UTC daily window fixed, including for late-night snapshots.
  const rounded=Math.ceil(start/1000)*1000
  const clock=rounded%86400000>=86400000-120000?rounded+120000:rounded
  const touch=width<500
  const page=await browser.newPage({viewport:{width,height:844},isMobile:touch,hasTouch:touch})
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(30000)
  const card=page.locator('[data-return="spot:'+id+'"]')
  const dialog=page.getByRole('dialog',{name:id.replace('-','/')+' 现货'})
  const trend=dialog.locator('.spotTrend[data-series="'+id.slice(0,3).toLowerCase()+'"]')
  const press=el=>touch?el.tap():el.click()
  const prices=id==='BTC-USDT'?['51,234.56','51,320.89']:['2,034.45','2,072.15']
  const issues=[]
  page.on('pageerror',e=>issues.push(e.message))
  let count=0
  try {
    await page.clock.install({time:new Date(clock-60000)})
    await page.clock.pauseAt(new Date(clock))
    await page.route('https://www.okx.com/**',route=>{
      const instId=new URL(route.request().url()).searchParams.get('instId')
      const n=instId===id?++count:0
      if(n>2) return route.fulfill({status:429})
      const last=n?prices[n-1].replace(',',''):'99.00'
      const ts=String(clock+(n===2?13000:-4000))
      return route.fulfill({json:{code:'0',data:[{instType:'SPOT',instId,last,ts}]}})
    })
    await page.goto(base+'#home')
    await card.waitFor()
    await page.clock.fastForward(10)
    await card.getByText(prices[0],{exact:true}).waitFor()
    await press(card)
    await trend.waitFor()
    const daily=await trend.innerHTML()
    assert(daily.includes('Yahoo Finance') && daily.includes('/USD') && !daily.includes('USDT'))
    async function check(n,status='') {
      const ts=clock+(n===1?-4000:13000)
      const received=clock+(n===1?0:15000)
      assert.equal(await card.locator('strong').textContent(),prices[n-1])
      assert.equal(await card.locator('time').getAttribute('datetime'),new Date(ts).toISOString())
      assert.equal(await card.locator('time').textContent(),bj(ts,true))
      assert.equal(await dialog.locator('.spotPrice').innerText(),prices[n-1]+' USDT')
      assert.deepEqual(await dialog.locator('dd').allTextContents(),[bj(ts,true),bj(received,true)])
      assert.equal(await trend.innerHTML(),daily)
      const warning=await dialog.getByRole('status').textContent()
      if(status) {
        assert(warning.includes(status) && warning.includes('仅展示上次读数'))
        assert((await card.textContent()).includes(status))
      } else assert.equal(warning,'')
    }
    await check(1)
    const openDialog=await dialog.elementHandle()
    await page.clock.fastForward(15000)
    await card.getByText(prices[1],{exact:true}).waitFor()
    await check(2)
    assert(await openDialog.evaluate(el=>el.isConnected && el.open),id+' must update in place')
    await press(dialog.getByRole('button',{name:'关闭',exact:true}))
    await dialog.waitFor({state:'detached'})
    await press(card)
    await dialog.waitFor()
    await check(2)
    assert.equal(count,2)
    await page.clock.fastForward(15000)
    await card.getByText('更新失败',{exact:true}).waitFor()
    await check(2,'更新失败')
    assert.match(await dialog.getByRole('status').innerText(),/429/)
    // The last accepted quote is now 92 seconds old.
    await page.clock.fastForward(75000)
    await card.getByText('已过期',{exact:true}).waitFor()
    await check(2,'已过期')
    assert.deepEqual(issues,[])
  } finally {await page.close()}
}

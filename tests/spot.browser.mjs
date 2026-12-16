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
    const page=await browser.newPage({viewport:{width,height:844},hasTouch:touch,isMobile:touch})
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
        await page.keyboard.press('Tab')
        assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true)
        await page.keyboard.press('Escape')
        await dialog.waitFor({state:'detached'})
        assert(await trigger.evaluate(el=>el===document.activeElement))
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
      try {
        await request
        await page.keyboard.press('Tab')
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
  await checkLocalSpot(browser,root,clock)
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

import assert from 'node:assert/strict'
import {boardKey,defaultCards} from '../ui/dashboard.js'
import {storeFixture} from './storeFixture.mjs'

const tileOrder=scope=>scope.locator('[data-asset]').evaluateAll(tiles=>tiles.map(t=>t.dataset.asset))
const storage=page=>page.evaluate(key=>localStorage.getItem(key),boardKey)
const focusAt=async control=>assert(await control.evaluate(el=>el===document.activeElement))

export async function checkDashboard(page,base,width,market,layout) {
  const board=page.getByRole('region',{name:/全球行情.*我的看板/})
  const button=name=>board.getByRole('button',{name,exact:true})
  const control=(id,type)=>board.locator('[data-id="'+id+'"] [data-control="'+type+'"]')
  const add=id=>board.locator('[data-add="'+id+'"]')
  const press=async el=>{
    if (width<768) await el.tap()
    else { await el.focus(); await page.keyboard.press('Enter') }
  }
  const edit=async()=>{
    await press(button('自定义看板'))
    await board.getByRole('heading',{name:'添加指标'}).waitFor()
  }
  const save=async()=>{
    await press(button('保存看板'))
    await button('自定义看板').waitFor()
    await focusAt(button('自定义看板'))
  }
  const hash='#home?days=30&assets=btc%2Cnasdaq%2Cgold&hidden=gold'
  await page.goto(base+hash)
  await board.waitFor()
  assert.deepEqual(await tileOrder(board),defaultCards)
  assert.equal(await storage(page),null)
  await edit()
  await layout('board editor')
  const sizes=await board.locator('button,select').evaluateAll(nodes=>nodes.map(n=>[n.offsetWidth,n.offsetHeight]))
  assert(sizes.every(([w,h])=>w>=44 && h>=44),'board controls have 44px touch targets')
  await press(control('btc','down'))
  await focusAt(control('btc','down'))
  await press(control('vix','pin'))
  await focusAt(control('vix','pin'))
  assert.equal(await control('vix','down').getAttribute('aria-disabled'),'true')
  if (width<768) await press(button('取消'))
  else await page.keyboard.press('Escape')
  await focusAt(button('自定义看板'))
  assert.deepEqual(await tileOrder(board),defaultCards)
  assert.equal(await storage(page),null)

  if (width===390 || width===1440) {
    await edit()
    await press(button('全部隐藏'))
    await focusAt(add('btc'))
    const toggle=await board.locator('.boardToggle').elementHandle()
    const point=await toggle.evaluate(el=>{
      const header=document.querySelector('header.top')
      const bottom=header.getBoundingClientRect().bottom
      // Establish the clipped scroll state independently of the day's headline heights.
      window.scrollBy({top:el.getBoundingClientRect().top-Math.max(0,bottom-38),behavior:'instant'})
      const r=el.getBoundingClientRect()
      const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
      return {behindHeader:header.contains(hit),scrollY:window.scrollY}
    })
    assert(point.behindHeader,'fixture must place the Board toggle behind the actual sticky header')
    if (width===390) {
      const cancel=button('取消')
      const hit=await cancel.evaluate(el=>{
        const r=el.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2
        return {x,y,hitsCancel:el.contains(document.elementFromPoint(x,y))}
      })
      assert(hit.hitsCancel,'touch Cancel must be in the real hit slot before activation')
      // Use the physical hit point; locator auto-scrolling would change the seeded scroll.
      await page.touchscreen.tap(hit.x,hit.y)
    } else {
      await page.keyboard.press('Escape')
    }
    await button('自定义看板').waitFor()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const returned=await toggle.evaluate(el=>{
      const r=el.getBoundingClientRect(), header=document.querySelector('header.top').getBoundingClientRect()
      const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
      return {active:el===document.activeElement, hit:el.contains(hit), top:r.top, header:header.bottom, scrollY:window.scrollY}
    })
    assert(returned.active && returned.hit && returned.top>=returned.header+6,
      'closed Board must return visible focus to the same original button: '+JSON.stringify({before:point,after:returned}))
    assert.deepEqual(await tileOrder(board),defaultCards)
    assert.equal(await storage(page),null,'Cancel or Escape must not commit the discarded editor draft')
    assert.equal(page.url(),base+hash)
  }

  await edit()
  await press(button('全部隐藏'))
  await focusAt(add('btc'))
  for (const id of ['qqq','real','nasdaq','mu','gold']) await press(add(id))
  await press(control('nasdaq','pin'))
  await press(control('qqq','pin'))
  await press(control('qqq','up'))
  await focusAt(control('qqq','up'))
  await press(control('qqq','down'))
  await press(control('gold','up'))
  await focusAt(control('gold','up'))
  await board.getByLabel('快捷联动区间').selectOption('7')
  await layout('touch and keyboard ordering')
  await save()
  const expected=['nasdaq','qqq','real','gold','mu']
  assert.deepEqual(await tileOrder(board),expected)
  const saved=await storage(page)
  assert.deepEqual(JSON.parse(saved),{version:1,cards:expected,pinned:['nasdaq','qqq'],days:7})
  assert.equal(page.url(),base+hash)
  await page.reload()
  await board.waitFor()
  assert.deepEqual(await tileOrder(board),expected)
  if (!market.series.mu) {
    await board.locator('[data-asset=mu]').getByText(/快照暂缺/).waitFor()
    assert.match(await board.innerText(),/快捷联动待补齐 · MU/)
    assert.equal(await board.locator('.boardHint button').count(),0)
  }
  await layout('custom board')
  await press(board.locator('[data-asset=qqq]'))
  await page.waitForURL(/#asset\/qqq/)
  await page.goBack()
  await board.waitFor()
  assert.deepEqual(await tileOrder(board),expected)
  assert.equal(await storage(page),saved)
  await edit()
  await press(control('mu','hide'))
  await focusAt(control('gold','hide'))
  await save()
  const shortcut=board.locator('.boardHint button')
  await press(shortcut)
  await page.waitForURL(/#cross\/qqq\?days=7&assets=nasdaq%2Cqqq%2Creal%2Cgold$/)
  const sharedComparison=page.url()
  await page.locator('.correlation').waitFor()
  await layout('dashboard shortcut')
  await page.goBack()
  await board.waitFor()
  assert.equal(page.url(),base+hash)
  await focusAt(shortcut)
  await page.keyboard.press('Tab')
  await focusAt(board.locator('.tileOpen').first())
  assert.equal(await page.locator('.compare .legend button').filter({hasText:'黄金'}).getAttribute('aria-pressed'),'false')

  // A copied destination has no dashboard trigger or manufactured origin.
  await page.goto('about:blank')
  await page.goto(sharedComparison)
  await page.locator('.correlation').waitFor()
  assert.equal(await page.evaluate(()=>history.state?.tidalFrom ?? null),null)
  await page.goto(base+hash)
  await board.waitFor()
  assert.equal(await shortcut.evaluate(el=>el===document.activeElement),false)

  await edit()
  await press(button('全部隐藏'))
  await save()
  await page.reload()
  await board.locator('.boardEmpty').waitFor()
  await layout('empty board')
  await edit()
  await press(button('恢复默认'))
  await save()
  assert.deepEqual(await tileOrder(board),defaultCards)
  assert.equal(JSON.parse(await storage(page)).days,90)
  await page.goto(base+'#home')
}

// Checking document width alone misses controls covered by sticky bars.
async function checkKeyboardPath(page,board) {
  await board.locator('.boardToggle').focus()
  await page.keyboard.press('Enter')
  await board.locator('.boardEditor').waitFor()
  const count=await board.locator('.boardEditor :is(button,select):enabled').count()
  assert(count>10)
  for (const [key,steps] of [['Tab',count],['Shift+Tab',count-1]]) {
    for (let i=0;i<steps;i++) {
      await page.keyboard.press(key)
      const visible=await page.evaluate(()=>{
        const el=document.activeElement
        const rect=el.getBoundingClientRect()
        const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)
        return !!el.closest('.boardEditor') && el.contains(hit) && el.matches(':focus-visible')
      })
      assert(visible,key+' hidden or lost focus at step '+(i+1))
    }
  }
  await page.keyboard.press('Escape')
  await focusAt(board.locator('.boardToggle'))
}

// Each privacy mode gets a fresh document and browser storage partition.
export async function checkBoardFallbacks(browser,base,market,clock,publication) {
  for (const mode of ['legacy','malformed','blocked','quota']) {
    const page=await browser.newPage({viewport:{width:320,height:640},isMobile:true,hasTouch:true})
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    try {
      page.setDefaultTimeout(7000)
      await page.clock.install({time:new Date(clock)})
      await page.route('https://www.okx.com/**',route=>route.abort())
      await page.addInitScript(({key,mode})=>{
        if (mode==='blocked') {
          Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Blocked','SecurityError')}})
          return
        }
        if (!localStorage.getItem('signals:us22')) {
          localStorage.setItem('signals:us22','unchanged')
          localStorage.setItem(key,mode==='malformed' ? '{' : '["qqq","btc"]')
        }
        if (mode==='quota') {
          const write=Storage.prototype.setItem
          Storage.prototype.setItem=function(id,value) {
            if (id===key) throw new DOMException('Full','QuotaExceededError')
            write.call(this,id,value)
          }
        }
      },{key:boardKey,mode})
      const board=page.locator('.dashboard')
      const qqq=board.locator('[data-asset=qqq]')
      const fixture=storeFixture(publication)
      if (mode==='legacy') {
        const partial=structuredClone(market)
        partial.asOf=new Date(clock-1000).toISOString()
        delete partial.series.qqq
        fixture.set('market',partial)
        await fixture.install(page,base)
      }
      await page.goto(base+'#home')
      await board.waitFor()
      if (mode==='legacy') {
        await qqq.getByText(/快照暂缺/).waitFor()
        assert.deepEqual(await tileOrder(board),['qqq','btc'])
        assert.equal(await storage(page),'["qqq","btc"]')
        fixture.reset('market')
        await page.reload()
        await qqq.getByText(/采集已过期/).waitFor()
        await checkKeyboardPath(page,board)
        assert.equal(await qqq.locator('.num,.spark').count(),0)
        assert.deepEqual(await tileOrder(board),['qqq','btc'])
        assert.equal(await storage(page),'["qqq","btc"]')
      } else {
        if (mode==='malformed') {
          assert.equal(await storage(page),'{')
          assert.match(await board.innerText(),/格式无法读取/)
        }
        await board.locator('.boardToggle').tap()
        await board.getByRole('button',{name:'全部隐藏'}).tap()
        await board.locator('[data-add=real]').tap()
        await board.locator('.boardSave').tap()
        assert.deepEqual(await tileOrder(board),['real'])
        if (mode!=='malformed') assert.match(await board.innerText(),/刷新后可能丢失/)
        await page.goto(base+'#calendar')
        await page.locator('.agenda').waitFor()
        await page.goto(base+'#home')
        await board.waitFor()
        assert.deepEqual(await tileOrder(board),['real'])
        if (mode==='quota') assert.equal(await storage(page),'["qqq","btc"]')
      }
      if (mode!=='blocked') assert.equal(await page.evaluate(()=>localStorage.getItem('signals:us22')),'unchanged')
      assert.deepEqual(errors,[])
    } finally { await page.close() }
  }
  console.log('320px OK · legacy preferences, missing/restored QQQ, stale status, corrupt data, blocked storage, failed writes')
}

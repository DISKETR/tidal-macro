// node --experimental-strip-types tests/tracking.browser.mjs [--webkit]
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium,webkit} from 'playwright'
import {storedPublication,storeFixture} from './storeFixture.mjs'

const base='https://example.test/tidal-macro/'
const html=readFileSync('public/index.html'),publication=storedPublication()
const marker='SYNTHETIC130',target='利差 '+marker
const oldKey='macro-study.v1',oldTopic='2026-03-01',oldText='学习笔记 '+marker
const oldStudy=JSON.stringify({passed:[0],checks:[],course:1,notes:{[oldTopic]:oldText}})
const note='<a href="/'+marker+'">仅作文字</a>'
const first='2026-12-14T00:00',next='2026-12-15T08:30'
const original=['利差扩大 '+marker+'\n等待核实','共同观测日 '+marker,'连续两日 '+marker,'利差缩窄 '+marker]
const reviews=['尚缺次日数据 '+marker,'样本齐全，结案 '+marker]
const engine=process.argv.includes('--webkit') ? webkit : chromium
const browser=await engine.launch({executablePath:engine===chromium ? process.env.CHROMIUM_PATH : process.env.WEBKIT_PATH})

// In the disposable context only, replace a previously good value while a form is open.
function currentRecord(replacement) {
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open('tidal-macro:tracking.v1',1)
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const tx=db.transaction('records',replacement?'readwrite':'readonly')
      const store=tx.objectStore('records')
      const request=replacement ? store.put(replacement,'current') : store.get('current')
      tx.oncomplete=()=>resolve(request.result)
      tx.onabort=()=>reject(tx.error)
      db.close()
    }
  })
}

// P4-130-Q1. A second tab holds the real write lock with queued reads only.
// Resolve once locked and let the caller release it, with a watchdog on failure.
function holdTransaction() {
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open('tidal-macro:tracking.v1',1)
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('records','readwrite')
      const store=tx.objectStore('records'),deadline=performance.now()+15000
      db.close()
      let holding=true
      tx.onabort=()=>reject(tx.error)
      function read() {
        store.get('current').onsuccess=()=>{
          resolve(()=>{holding=false})
          if (holding && performance.now()<deadline) read()
        }
      }
      read()
    }
  })
}

async function check(width,height) {
  const touch=width<768,fixture=storeFixture(publication),errors=[]
  const context=await browser.newContext({viewport:{width,height},isMobile:touch,hasTouch:touch,
    serviceWorkers:'block',locale:'zh-CN',timezoneId:'America/Los_Angeles'})
  const page=await context.newPage()
  page.setDefaultTimeout(7000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('framenavigated',frame=>{if (frame.url().includes(marker)) errors.push('private URL')})
  page.on('console',msg=>{if (msg.text()==='private history or storage') errors.push(msg.text())})
  await page.context().routeWebSocket('**/*',socket=>socket.close())
  await page.context().route('**/*',route=>{
    const req=route.request(),url=req.url()
    if (JSON.stringify([url,req.headers(),req.postData()]).includes(marker)) errors.push('private request')
    if (url===base) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
    const name=url.startsWith(base) && /\/store\/(market|news|calendar|report|version)\.json/.exec(url)?.[1]
    return name ? fixture.fulfill(route,name) : route.abort()
  })
  // Inspect even transient writes that could disappear on the next navigation.
  await page.addInitScript(({marker,oldKey})=>{
    for (const [owner,key] of [[History.prototype,'pushState'],[History.prototype,'replaceState'],
        [Storage.prototype,'setItem'],[Storage.prototype,'removeItem']]) {
      const original=owner[key]
      owner[key]=function(...args) {
        if (args[0]===oldKey || JSON.stringify(args).includes(marker)) console.warn('private history or storage')
        return original.apply(this,args)
      }
    }
  },{marker,oldKey})
  // The date rolls over in Beijing while the browser still reports the previous day.
  await page.clock.install({time:new Date('2026-12-13T23:55:00+08:00')})
  const find=s=>page.locator(s)
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
  const dialog=find('dialog.trackingEditor[open]'),panel=find('.trackingPanel'),rows=find('.trackingRow')
  const detail=find('.trackingDetail'),toggle=rows.locator('button[aria-expanded]')
  // A prefilled textarea also contributes its initial text to the wrapping label.
  const input=name=>name.endsWith('（北京时间）') ? dialog.getByLabel(name,{exact:true})
    : dialog.getByRole('textbox',{name,exact:true})
  const act=async item=>{
    const el=typeof item==='string'?button(item):item
    if (touch) await el.tap()
    else await el.press('Enter')
  }
  async function submit(name) {
    await act(button(name,dialog))
    await dialog.waitFor({state:'hidden'})
    await panel.getByRole('status').filter({hasText:'已保存到当前浏览器'}).waitFor()
  }
  async function fits() {
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(
      'html,.tracking,.trackingPanel,.trackingEditor,.trackingEditor form,.trackingRow,.trackingDetail,.trackingFacts,.tracking button')]
      .filter(el=>el.clientWidth && (el.scrollWidth>el.clientWidth+1 ||
        el.matches('button') && el.getBoundingClientRect().height<44)).map(el=>el.className||el.tagName)),[])
  }
  async function confirmOriginal(status,reviewCount) {
    await rows.locator('[data-status="'+status+'"]').waitFor()
    assert.deepEqual(await detail.locator('dd').allTextContents(),[...original,first.replace('T',' ')])
    assert.deepEqual(await detail.locator('.trackingHistory p').allTextContents(),reviews.slice(0,reviewCount))
    if (reviewCount) assert((await detail.innerText()).includes(next.replace('T',' ')))
    await fits()
  }

  async function pendingSave() {
    const other=await context.newPage(),field=input('观察目标')
    const hit=(x,y)=>touch?page.touchscreen.tap(x,y):page.mouse.click(x,y)
    try {
      await other.route(base+'hold',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
      await other.goto(base+'hold')
      await page.bringToFront()
      await act('添加观察')
      await field.fill(marker+'A')
      const release=await other.evaluateHandle(holdTransaction)
      try {
        await act('保存观察')
        const save=dialog.locator('button[type=submit]:disabled')
        await save.waitFor()
        await page.keyboard.press('Escape')
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
        assert(await dialog.isVisible(),'Q1: Escape dismissed a pending save')
        await hit(2,2)
        assert(await dialog.isVisible(),'Q1: backdrop dismissed a pending save')
        assert.equal(await dialog.locator('form').getAttribute('aria-busy'),'true')
        // Use real coordinates so Playwright does not skip attempts on disabled controls.
        for (const control of [button('取消',dialog),save,field]) {
          assert(await control.isDisabled())
          const box=await control.boundingBox()
          await hit(box.x+box.width/2,box.y+box.height/2)
        }
        await page.keyboard.type('B')
        await page.keyboard.press('Enter')
        assert.equal(await field.inputValue(),marker+'A')
        assert.doesNotMatch(await panel.innerText(),/已保存/)
      } finally {await release.evaluate(stop=>stop())}
      await dialog.waitFor({state:'hidden'})
      await panel.getByRole('status').filter({hasText:'已保存到当前浏览器'}).waitFor()
      assert.deepEqual(await rows.locator('strong').allTextContents(),[marker+'A',target])
      await act('添加观察')
      await field.fill(marker+'B')
      const saved=JSON.parse(await page.evaluate(currentRecord))
      assert.deepEqual(saved.watches.map(row=>row.target),[marker+'A',target])
      assert.equal(await field.inputValue(),marker+'B')
      await act('取消')
      await dialog.waitFor({state:'hidden'})
      console.log(width,'Q1 pending A blocks dismissal, resubmit and edits, then B opens independently')
    } finally {await other.close()}
  }

  await page.goto(base+'#home')
  await find('.homeTracking').waitFor()
  // Seed the original application key only once. A reload must not repair lost notes.
  await page.evaluate(([key,raw])=>{localStorage[key]=raw},[oldKey,oldStudy])
  await act(find('.homeTracking'))
  await panel.waitFor()
  assert.equal(new URL(page.url()).hash.split('?')[0],'#asset/tracking')
  assert.equal(await rows.count(),0)
  await fits()
  await act('观察清单')
  await act('添加观察')
  await input('观察目标').fill(target)
  await submit('保存观察')
  await act('写笔记')
  assert.equal(await input('观察目标').inputValue(),target)
  await input('笔记内容').fill(note)
  await submit('保存笔记')
  assert.equal(await detail.locator('.trackingText').textContent(),note)
  assert.equal(await detail.locator('a').count(),0)
  await act('记判断')
  assert.equal(await input('观察目标').inputValue(),target)
  assert.equal(await input('事前证据').inputValue(),'')
  for (const [i,label] of ['判断','比较基准','事前证据','失效条件'].entries()) await input(label).fill(original[i])
  const time=input('复查时间（北京时间）')
  await time.fill('2026-12-13T23:55')
  await act('保存判断')
  assert.match(await dialog.getByRole('alert').innerText(),/晚于当前北京时间/)
  if (width===320) await page.setViewportSize({width,height:280})
  await fits()
  await time.fill(first)
  await submit('保存判断')
  await confirmOriginal('open',0)
  if (width===320) await page.setViewportSize({width,height})
  await page.reload()
  await panel.waitFor()
  assert.equal(await detail.count(),0)
  assert.equal(await rows.locator('strong').innerText(),target)
  await act('已到期')
  assert.equal(await rows.count(),0)
  await page.clock.fastForward(5*60000)
  await act(toggle)
  await confirmOriginal('due',0)
  for (let i=0;i<2;i++) {
    await act('追加复查')
    await input('复查结论').fill(reviews[i])
    if (i===0) await input('下次复查时间（北京时间）').fill(next)
    else await act('结案')
    await submit('保存复查')
    await confirmOriginal(i===0?'open':'closed',i+1)
  }
  await page.reload()
  await act('已结案')
  await act(toggle)
  await confirmOriginal('closed',2)
  assert.equal(await button('追加复查').count(),0)
  await act('删除')
  await act('取消')
  await dialog.waitFor({state:'hidden'})
  await confirmOriginal('closed',2)
  await act('删除')
  await act('确认删除')
  await panel.getByText('记录已删除。').waitFor()
  await act('全部')
  assert.equal(await rows.count(),0)
  await act('观察清单')
  assert.equal(await rows.locator('strong').innerText(),target)
  await pendingSave()
  await act('研究笔记')
  assert.equal(await rows.count(),2)
  assert(!(await panel.innerText()).includes(oldText))
  await act(toggle.filter({hasText:oldTopic}))
  assert.equal(await detail.locator('.trackingText').innerText(),oldText)
  assert.equal(await button('删除').count(),0)
  await act('记判断')
  assert.equal(await input('观察目标').inputValue(),oldTopic)
  assert.equal(await input('事前证据').inputValue(),'')
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})
  await page.reload()
  await panel.waitFor()
  assert.equal(await rows.count(),0)
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),oldKey),oldStudy)
  console.log(width,'watch → note → original, midnight due, continue, close, cancel/delete, read-only study')

  const stock='market-stock?symbol=MU',desk='asset/desk-us10y?days=7&on=2026-12-10'
  const release=topic=>'bea-'+topic+'-2026-11-25'
  for (const kind of ['stock','market','pce','gdp']) {
    const economic=kind==='pce'||kind==='gdp'
    const hash=economic?'graph/release%3A'+release(kind):kind==='stock'?stock:desk
    const trigger=find('[data-tracking-source="'+(economic?'release':kind)+'"]')
    await page.goto(base+'#'+hash)
    await act(trigger)
    await dialog.waitFor()
    const topic=await input('观察目标').inputValue(),benchmark=await input('比较基准').inputValue()
    const evidence=await input('事前证据').inputValue()
    assert(await dialog.getByRole('checkbox').isChecked())
    if (kind==='stock') {
      assert.deepEqual([topic,benchmark,evidence],['MU · 美光科技','SOXX、QQQ',''])
      await input('观察目标').fill(target)
      assert(!await dialog.getByRole('checkbox').isChecked())
      await act('取消')
      await trigger.and(find(':focus')).waitFor()
      assert.equal(new URL(page.url()).hash,'#'+stock)
      await act(trigger)
      assert.equal(await input('观察目标').inputValue(),topic)
      await input('事前证据').fill(original[2])
    } else if (kind==='market') {
      assert.match(topic,/10年期国债收益率/)
      assert.match(benchmark,/2026-12-04.*5\.01%/)
      assert.match(evidence,/2026-12-10.*4\.93%.*美国财政部/)
    } else {
      assert(topic.startsWith('2026-11-25') && topic.includes(kind.toUpperCase()))
      assert.match(benchmark,kind==='pce'?/核心 PCE 环比预期 0\.3%/:/GDP .*预期 3\.5%/)
      assert.match(evidence,kind==='pce'?/2026-10 · 月度首发/:/2026-Q3 · 第二次估算/)
      assert.doesNotMatch(benchmark+evidence,/3\.3%|4\.3%|预期差|次日/)
    }
    await input('判断').fill(original[0])
    await input('失效条件').fill(original[3])
    await time.fill(next)
    await submit('保存判断')
    await act(detail.locator('.trackingLink'))
    await trigger.waitFor()
    const returned=new URL(page.url()).hash
    if (kind==='stock') assert.equal(returned,'#'+stock)
    if (kind==='market') {
      assert.equal(returned.split('?')[0],'#asset/desk-us10y')
      const params=new URLSearchParams(returned.split('?')[1])
      assert.deepEqual([params.get('days'),params.get('on')],['7','2026-12-10'])
    }
    if (economic) {
      const study=find('[data-release-id="'+release(kind)+'"]')
      await study.and(find('[data-release-phase=published]')).waitFor()
      await act(study.locator('[data-release-replay]'))
      await study.and(find('[data-release-phase=blind]')).waitFor()
      assert.equal(await find('[data-tracking-source]').count(),0)
      assert.equal(await find('[data-release-note]').inputValue(),'')
      assert.doesNotMatch(await study.innerHTML(),/data-release-market|data-release-news|<dt>实际|3\.3%|4\.3%/)
      assert(!(await study.innerHTML()).includes(marker))
      await page.goBack()
      await trigger.waitFor()
    }
    await page.goBack()
    await detail.waitFor()
    assert.equal(await rows.locator('[aria-expanded=true] strong').innerText(),topic)
    assert.equal(await dialog.count(),0)
  }
  assert.equal(await rows.count(),4)
  console.log(width,'MU, pinned US10Y, simultaneous PCE/GDP, blind replay, return to the originating row')
  await page.getByLabel('筛选主题').fill(marker)
  assert.equal(await rows.count(),0)
  await act('清除筛选')
  assert.equal(await rows.count(),4)

  if (width===390) {
    await act('研究笔记')
    await act('新建笔记')
    await input('观察目标').fill(target)
    await input('笔记内容').fill(note)
    async function rejected(message) {
      await act('保存笔记')
      await dialog.getByRole('alert').filter({hasText:message}).waitFor()
      assert.equal(await input('观察目标').inputValue(),target)
      assert.equal(await input('笔记内容').inputValue(),note)
      assert.doesNotMatch(await panel.innerText(),/已保存/)
    }
    await page.evaluate(()=>{
      const open=IDBFactory.prototype.open
      IDBFactory.prototype.open=function() {
        IDBFactory.prototype.open=open
        throw new DOMException('Denied','SecurityError')
      }
    })
    await rejected(/存储权限/)
    await submit('保存笔记')
    assert.equal(await rows.count(),3)
    await act('新建笔记')
    await input('观察目标').fill(target)
    await input('笔记内容').fill(note)
    const damaged='{invalid'
    await page.evaluate(currentRecord,damaged)
    await rejected(/损坏/)
    await page.reload()
    await find('.tracking [role=alert]').filter({hasText:'损坏'}).waitFor()
    assert(await button('记录判断').isDisabled())
    assert.equal(await page.evaluate(currentRecord),damaged)
    console.log(width,'blocked writes keep draft, retry succeeds, corruption survives failed write and reload')
  }
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),oldKey),oldStudy)
  assert.equal(await page.evaluate(([key,marker])=>JSON.stringify([history.state,location.href,sessionStorage,
    Object.entries(localStorage).filter(([k])=>k!==key)]).includes(marker),[oldKey,marker]),false)
  assert.deepEqual(errors,[])
  console.log(width,'no personal markers in URLs, history, web storage outside legacy study or requests')
  await context.close()
}

console.log(engine.name(),createHash('sha256').update(html).digest('hex'),publication.meta.hash)
try {
  for (const size of [[390,844],[1440,900],[320,640]]) await check(...size)
} finally {await browser.close()}

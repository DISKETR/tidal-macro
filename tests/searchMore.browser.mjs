// Exact published-site path with locally intercepted HTML and archived feeds.
// TIDAL_NAV_STORE=... CHROMIUM_PATH=... node tests/searchMore.browser.mjs
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'

const base='https://disketr.github.io/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const home=base+'#home'+query
const html=readFileSync('public/index.html')
const store=process.env.TIDAL_NAV_STORE || 'public/store'
const files=Object.fromEntries(['version','market','news','calendar','report'].map(k=>[k+'.json',readFileSync(join(store,k+'.json'))]))
const market=JSON.parse(files['market.json']), news=JSON.parse(files['news.json'])
assert.equal(Object.keys(market.series).length,68,'use the audited December 16 TIDAL_NAV_STORE')
assert.equal(news.items.filter(item=>item.source==='CoinDesk').length,59,'use the real CoinDesk audit fixture')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})

async function scene(width,gate) {
  const touch=width===390
  const context=await browser.newContext({
    viewport:{width,height:touch?844:1024},hasTouch:touch,isMobile:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai',
  })
  await context.route('**/*',async r=>{
    const url=r.request().url().split(/[?#]/)[0]
    if (url===base) return r.fulfill({body:html,contentType:'text/html; charset=utf-8'})
    if (url.startsWith(base+'store/')) {
      const file=url.slice((base+'store/').length)
      if (Object.hasOwn(files,file)) {
        if (file==='market.json' && gate) await gate
        return r.fulfill({body:files[file],contentType:'application/json'})
      }
    }
    return r.abort()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))
  const launcher=page.getByRole('button',{name:'搜索',exact:true})
  const dialog=page.getByRole('dialog',{name:'站内搜索'})
  const input=dialog.getByRole('textbox',{name:'搜索资产、指标、新闻'})
  const more=dialog.getByRole('button',{name:'显示更多结果',exact:true})
  const rows=dialog.locator('button[data-search-target]')
  const fire=element=>touch?element.tap():element.click()
  const active=async element=>page.waitForFunction(el=>document.activeElement===el,await element.elementHandle())
  const elementIds=()=>rows.evaluateAll(all=>all.map(el=>el.dataset.searchTarget))
  const synced=()=>page.locator('.status[data-state=synced]').waitFor()
  const begin=async term=>{
    await fire(launcher)
    await active(input)
    if (term) await input.fill(term)
  }
  const escape=async()=>{
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    await active(launcher)
  }
  const checkFocus=async (element,index)=>{
    await active(element)
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const geometry=await element.evaluate(el=>{
      const d=el.closest('dialog'), box=d.getBoundingClientRect(), row=el.getBoundingClientRect()
      const toolbar=d.querySelector('.searchBox .row').getBoundingClientRect()
      const x=(row.left+row.right)/2
      const viewport=visualViewport
      const top=Math.max(box.top+d.clientTop,toolbar.bottom,viewport?.offsetTop ?? 0)
      const bottom=Math.min(box.top+d.clientTop+d.clientHeight,
        (viewport?.offsetTop ?? 0)+(viewport?.height ?? innerHeight))
      const hits=[row.top+2,row.bottom-2].every(y=>el.contains(document.elementFromPoint(x,y)))
      return {focus:el===document.activeElement,full:row.top>=top-1&&row.bottom<=bottom+1&&
        row.left>=box.left-1&&row.right<=box.right+1,hits,top,bottom,r:row.toJSON(),scroll:d.scrollTop}
    })
    assert(geometry.focus && geometry.full && geometry.hits,'first new full row '+index+': '+JSON.stringify(geometry))
  }
  const expand=async total=>{
    const before=await elementIds(), scroll=await page.evaluate(()=>scrollY)
    assert.equal(await more.count(),1)
    if (touch) await fire(more)
    else {
      await rows.last().press('Tab') // native Tab from the last result to the real tail control
      await active(more)
      await page.keyboard.press('Enter')
    }
    const size=Math.min(total,before.length+30)
    await page.waitForFunction(size=>document.querySelectorAll('dialog[open] button[data-search-target]').length===size,size)
    assert.deepEqual((await elementIds()).slice(0,before.length),before)
    assert.equal(new Set(await elementIds()).size,size)
    const first=rows.nth(before.length)
    await checkFocus(first,before.length)
    if (!touch) {
      if (before.length===30 && total===342) {
        const client=await context.newCDPSession(page)
        const event={key:'Enter',code:'Enter',windowsVirtualKeyCode:13}
        await client.send('Input.dispatchKeyEvent',{type:'rawKeyDown',...event,autoRepeat:true})
        await client.send('Input.dispatchKeyEvent',{type:'keyUp',...event})
        await client.detach()
        assert.equal(page.url(),home,'holding Enter after More does not choose the new row')
        await active(first)
      }
      await page.keyboard.press('Tab')
      await active(rows.nth(before.length+1))
      await page.keyboard.press('Shift+Tab')
      await active(first)
      await page.keyboard.press('Shift+Tab')
      await active(rows.nth(before.length-1))
    }
    assert.equal(await more.count(),size<total?1:0)
    assert.equal(page.url(),home)
    assert.equal(await page.evaluate(()=>scrollY),scroll,'only the dialog scrolls')
    console.log(width+'px '+before.length+'→'+size,await first.getAttribute('data-search-target'))
    return before.length
  }
  return {context,page,touch,launcher,dialog,input,more,rows,fire,active,synced,begin,escape,expand,errors}
}

async function check(width) {
  const sceneResult=await scene(width)
  const {context,page,touch,launcher,dialog,input,rows,fire,active,synced,begin,escape,expand,errors}=sceneResult
  try {
    await page.goto(home)
    await synced()
    await begin('')
    assert.match(await dialog.getByRole('status').innerText(),/可搜索 342 项/)
    for (let batch=0;batch<11;batch++) await expand(342)
    await escape()
    await begin('CoinDesk')
    assert.match(await dialog.getByRole('status').innerText(),/匹配 59 项/)
    await expand(59)
    await input.fill('BEA')
    await active(input)
    assert.equal(await rows.count(),30)
    await input.fill('CoinDesk')
    await active(input)
    assert.equal(await rows.count(),30,'the reentered query must start fresh, not at 59')
    assert.match(await dialog.getByRole('status').innerText(),/匹配 59 项.*已显示 30 项/)
    const first=await expand(59)
    if (touch) {
      const frame=await dialog.boundingBox(), position=await dialog.evaluate(el=>el.scrollTop)
      const client=await context.newCDPSession(page)
      const at=y=>({x:Math.floor(frame.x+frame.width/2),y})
      const start=Math.floor(frame.y+frame.height-96)
      const end=Math.floor(frame.y+145)
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[at(start)]})
      for(let i=1;i<=8;i++) await client.send('Input.dispatchTouchEvent',{
        type:'touchMove',touchPoints:[at(Math.floor(start+(end-start)*i/8))],
      })
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      await client.detach()
      await page.waitForFunction(old=>document.querySelector('dialog[open]').scrollTop>old+30,position)
      assert.equal(await page.evaluate(()=>scrollY),0)
    }
    const chosen=rows.nth(first+(touch?9:0))
    const ref=(await chosen.getAttribute('data-search-target')).slice('story/'.length)
    const heading=await chosen.locator('span').innerText()
    const cursor=await page.evaluate(()=>navigation.currentEntry.index)
    await fire(chosen)
    await page.waitForURL(base+'#story/'+encodeURIComponent(ref)+query)
    await dialog.waitFor({state:'hidden'})
    assert.equal(await page.evaluate(()=>navigation.currentEntry.index),cursor+1)
    const title=page.locator('.viewport h1')
    assert.equal(await title.innerText(),heading)
    await active(title)
    await page.goBack()
    await page.waitForURL(home)
    await active(launcher)
    await begin('')
    assert.equal(await input.inputValue(),'')
    assert.equal(await rows.count(),30)
    await escape()
    assert.deepEqual(errors,[])
  } finally {await context.close()}
}

async function checkAsync(width) {
  let release
  const gate=new Promise(resolve=>{release=resolve})
  const {context,page,dialog,input,more,rows,fire,active,synced,begin,escape,errors}=await scene(width,gate)
  try {
    const started=page.waitForRequest(r=>r.url().startsWith(base+'store/market.json'))
    await page.goto(home)
    await started
    await begin('')
    const wanted=await rows.count()+30
    await fire(more)
    await active(rows.nth(30))
    await fire(input) // An actual reader has explicitly moved on.
    await active(input)
    release()
    await synced()
    await active(input)
    assert.match(await dialog.getByRole('status').innerText(),/可搜索 342 项/)
    assert.equal(await rows.count(),wanted)
    assert.equal(page.url(),home)
    await escape()
    assert.deepEqual(errors,[])
  } finally {release();await context.close()}
}

try {
  for(const width of [1440,390]){
    await check(width)
    await checkAsync(width)
  }
} finally {await browser.close()}

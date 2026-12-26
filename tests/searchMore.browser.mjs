// Exact published-site path with locally intercepted HTML and archived feeds.
// TIDAL_NAV_STORE=... CHROMIUM_PATH=... node tests/searchMore.browser.mjs
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {publicationAt,storeFixture} from './storeFixture.mjs'
import {chromium} from 'playwright'

const base='https://disketr.github.io/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const home=base+'#home'+query
const html=readFileSync('public/index.html')
const store=process.env.TIDAL_NAV_STORE || 'public/store'
const files=Object.fromEntries(['version','market','news','calendar','report'].map(k=>[k+'.json',readFileSync(join(store,k+'.json'))]))
const market=JSON.parse(files['market.json']), news=JSON.parse(files['news.json'])
const receipt=storeFixture(publicationAt(store))
files['version.json']=receipt.body('version')
const version=JSON.parse(files['version.json'])
assert.equal(Object.keys(market.series).length,68,'use the audited December 16 TIDAL_NAV_STORE')
assert.equal(news.items.filter(item=>item.source==='CoinDesk').length,59,'use the real CoinDesk audit fixture')
// The original 342 destinations plus the stock workspace added after S01.
const legacyNav=['home','news','calendar','btc','fed','cross','graph','atlas','replay','learn','report','sources']
const navigation=[...legacyNav.slice(0,3),'stocks',...legacyNav.slice(3)]
const totalDestinations=navigation.length+68+87+175
assert.equal(totalDestinations,342+1)
const totalStatus=new RegExp('可搜索 '+totalDestinations+' 项')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})

async function scene(width,gate,publication) {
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
        const batch=publication?.()
        if (file==='market.json' && gate) await gate
        if (file==='news.json' && batch?.gate) await batch.gate
        return r.fulfill({body:batch?.files[file] ?? files[file],headers:{Date:receipt.date()},contentType:'application/json'})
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
      if (before.length===30 && total===totalDestinations) {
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
  return {context,page,touch,launcher,dialog,input,more,rows,fire,active,synced,begin,escape,expand,errors,
    checkFocus,elementIds}
}

async function check(width) {
  const sceneResult=await scene(width)
  const {context,page,touch,launcher,dialog,input,rows,fire,active,synced,begin,escape,expand,errors}=sceneResult
  try {
    await page.goto(home)
    await synced()
    await begin('')
    assert.match(await dialog.getByRole('status').innerText(),totalStatus)
    for (let batch=0;batch<11;batch++) await expand(totalDestinations)
    const targets=await sceneResult.elementIds()
    assert.deepEqual(targets.slice(0,navigation.length),navigation)
    assert.deepEqual(targets.slice(navigation.length).map(id=>id.split('/')[0]),[
      ...Array(68).fill('asset'),...Array(87).fill('atlas'),...Array(175).fill('story')
    ])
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
    assert.match(await dialog.getByRole('status').innerText(),totalStatus)
    assert.equal(await rows.count(),wanted)
    assert.equal(page.url(),home)
    await escape()
    assert.deepEqual(errors,[])
  } finally {release();await context.close()}
}

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')

function newsPublication(items,step,gate) {
  const checked=new Date(Date.parse(news.checked)+step*1000).toISOString()
  const newsBody=Buffer.from(JSON.stringify({...news,items,checked}))
  const hash=digest(Buffer.concat([files['market.json'],newsBody,files['calendar.json'],files['report.json']]))
  const manifest={...version,hash,snapshot:hash.slice(0,40),marketAt:market.asOf,newsAt:checked,
    freshAt:Date.parse(market.asOf)<Date.parse(checked)?market.asOf:checked,
    built:new Date((Date.parse(version.built) || Date.parse(market.asOf))+step*1000).toISOString(),
    files:{...version.files,market:digest(files['market.json']),news:digest(newsBody),calendar:digest(files['calendar.json'])},
    reportHash:digest(files['report.json'])}
  return {gate,files:{...files,'news.json':newsBody,'version.json':JSON.stringify(manifest)}}
}

async function lateReferences() {
  const {context,page,dialog,begin,escape,synced,elementIds}=await scene(1440)
  try {
    await page.goto(home)
    await synced()
    const cases=[]
    for (const [query,total] of [['CoinDesk',59],['https',175]]) {
      await begin(query)
      assert.match(await dialog.getByRole('status').innerText(),new RegExp('匹配 '+total+' 项'))
      const removed=(await elementIds())[29].slice('story/'.length)
      assert.equal(news.items.filter(item=>item.url===removed).length,1,'use one actual raw news result, not an injected item')
      cases.push({query,total,removed})
      await escape()
    }
    return cases
  } finally {await context.close()}
}

async function scrollAwayFromSearchLanding({page,context,touch,dialog}) {
  const frame=await dialog.boundingBox()
  const before=await dialog.evaluate(el=>el.scrollTop)
  const x=Math.floor(frame.x+frame.width/2)
  if (!touch) {
    await page.mouse.move(x,Math.floor(frame.y+frame.height-100))
    await page.mouse.wheel(0,-360)
  } else {
    const client=await context.newCDPSession(page)
    const start=Math.floor(frame.y+160), end=Math.floor(frame.y+frame.height-85)
    try {
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:start}]})
      for(let i=1;i<=8;i++) await client.send('Input.dispatchTouchEvent',{
        type:'touchMove',touchPoints:[{x,y:Math.floor(start+(end-start)*i/8)}],
      })
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    } finally {await client.detach()}
  }
  await page.waitForFunction(old=>document.querySelector('dialog[open]').scrollTop<old-100,before)
}

async function checkLate(width,{query,total,removed},intent) {
  const initial=newsPublication(news.items.filter(item=>item.url!==removed),1)
  let published=initial, release
  const gate=new Promise(resolve=>{release=resolve})
  const fresh=newsPublication(news.items,2,gate)
  const state=await scene(width,undefined,()=>published)
  const {context,page,touch,dialog,input,more,rows,fire,active,synced,begin,escape,errors,checkFocus}=state
  try {
    await page.goto(home)
    await synced()
    published=fresh
    const requested=page.waitForRequest(r=>r.url().startsWith(base+'store/news.json'))
    await fire(page.getByRole('button',{name:'同步缓存',exact:true}))
    await requested
    await begin(query)
    assert.match(await dialog.getByRole('status').innerText(),new RegExp('匹配 '+(total-1)+' 项'))
    if (touch) await more.tap()
    else {await rows.last().press('Tab');await active(more);await page.keyboard.press('Enter')}
    const old=rows.nth(30)
    await checkFocus(old,30)
    const focused=await old.elementHandle()
    const id=await old.getAttribute('data-search-target')
    if (intent==='focus') {await fire(input);await active(input)}
    if (intent==='scroll') {
      await scrollAwayFromSearchLanding(state)
      await active(old)
    }
    const windowY=await page.evaluate(()=>scrollY)
    await page.evaluate(()=>{window.searchFocusAfterRelease=0;document.addEventListener('focusin',()=>window.searchFocusAfterRelease++)})
    release()
    await dialog.getByRole('status').filter({hasText:new RegExp('匹配 '+total+' 项')}).waitFor()
    assert.equal(await rows.nth(29).getAttribute('data-search-target'),'story/'+removed,'publication restored the real omitted article')
    const moved=rows.nth(31)
    assert.equal(await moved.getAttribute('data-search-target'),id,'real news inserts before the same older result')
    assert.equal(await moved.evaluate((node,before)=>node===before,focused),true)
    assert.equal(await page.evaluate(()=>window.searchFocusAfterRelease),0,'a live feed must not move DOM focus')
    if (intent==='focus') await active(input)
    else if (intent==='scroll') {
      await active(moved)
      assert(await moved.evaluate(node=>{
        const dialog=node.closest('dialog'), rect=dialog.getBoundingClientRect()
        return node.getBoundingClientRect().top>=Math.min(rect.top+dialog.clientTop+dialog.clientHeight,
          (visualViewport?.offsetTop ?? 0)+(visualViewport?.height ?? innerHeight))
      }),'do not pull an intentionally scrolled reader back to the old focused result')
    }
    else await checkFocus(moved,31)
    assert.equal(await page.evaluate(()=>scrollY),windowY)
    assert.equal(page.url(),home)
    await escape()
    assert.deepEqual(errors,[])
    console.log(width+'px controlled late insert',query,intent)
  } finally {release();await context.close()}
}

try {
  const cases=await lateReferences()
  for(const width of [1440,390]){
    await check(width)
    await checkAsync(width)
    for (const scenario of cases) {
      await checkLate(width,scenario,'untouched')
      await checkLate(width,scenario,scenario.query==='CoinDesk'?'focus':'scroll')
    }
  }
} finally {await browser.close()}

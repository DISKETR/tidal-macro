// node tests/chartAnnotations.browser.mjs
// Local published snapshot only. Optional QA_HTML / QA_STORE point at a replay build and matching store.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {chromium} from 'playwright'

const {CHROMIUM_PATH,QA_HTML,QA_STORE,QA_SHOTS}=process.env
const html=readFileSync(QA_HTML||'public/index.html')
const base='http://127.0.0.1:17682/tidal-macro/'
const errors=[]
const browser=await chromium.launch({executablePath:CHROMIUM_PATH||undefined})
console.log(browser.version(),createHash('sha256').update(html).digest('hex'))

async function open(width,route) {
  const touch=width<=768
  const p=await browser.newPage({viewport:{width,height:width===768?1024:touch?844:900},
    hasTouch:touch,isMobile:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
  p.setDefaultTimeout(15000)
  p.on('pageerror',e=>errors.push(e.message))
  if (QA_STORE) await p.clock.setFixedTime(new Date('2026-12-29T07:43:00Z'))
  await p.routeWebSocket('**/*',socket=>socket.close())
  await p.route('**/*',route=>{
    const url=route.request().url().split(/[?#]/)[0]
    if (url===base) return route.fulfill({body:html,contentType:'text/html;charset=utf-8'})
    const file=/^store\/(version|news|calendar|market|report)\.json$/.exec(url.slice(base.length))?.[1]
    if (!url.startsWith(base)||!file) return route.abort()
    return route.fulfill({path:join(QA_STORE||'public/store',file+'.json'),contentType:'application/json'})
  })
  await p.goto(base+'#'+route)
  await p.locator('.compare .expandChart').waitFor()
  await p.evaluate(()=>document.fonts.ready)
  return p
}
async function shot(p,name) {
  if (QA_SHOTS) await p.screenshot({path:join(QA_SHOTS,name+'.png')})
}
async function annotations(root,touch,expectPair) {
  const labels=root.locator('svg text').filter({hasText:/个事件|\d\d-\d\d (事件|CPI)/})
  await labels.first().waitFor()
  if(expectPair) await labels.filter({hasText:'2 个事件'}).first().waitFor()
  const boxes=await labels.evaluateAll(texts=>texts.map(e=>{
    const {left,right}=e.getBoundingClientRect()
    return {label:e.textContent,left,right}
  }).sort((a,b)=>a.left-b.left))
  assert(boxes.some(x=>/个事件/.test(x.label)),JSON.stringify(boxes))
  for(let i=1;i<boxes.length;i++) assert(boxes[i].left>=boxes[i-1].right,JSON.stringify(boxes))
  const summary=root.locator('.chartEvents summary')
  if (touch) await summary.tap()
  else await summary.press('Enter')
  const items=root.locator('.chartEvents li')
  await items.first().waitFor()
  const rows=await items.allTextContents()
  assert(rows.some(s=>s.includes('2026-12-09') && s.includes('美联储')))
  assert(rows.some(s=>s.includes('2026-12-10') && s.includes('CPI')))
  assert.equal(rows.length,boxes.reduce((n,{label})=>n+(/个事件/.test(label)?parseInt(label):1),0))
  await summary.press('Enter')
  return rows.length
}
async function cross(width) {
  const p=await open(width,'cross')
  try {
    const panel=p.locator('.compare')
    const plot=panel.locator('[role=img]').first()
    await plot.waitFor()
    await p.waitForTimeout(420)
    const y=(await plot.boundingBox()).y
    const min=await panel.locator('.head .seg button').evaluateAll(bs=>Math.min(...bs.flatMap(b=>[b.offsetWidth,b.offsetHeight])))
    const select=panel.getByLabel('更换组合')
    const buttons=panel.locator('.chartPresets button')
    const presets=await buttons.allTextContents()
    console.log('cross',width,{y,min,presets:presets.length})
    await shot(p,'cross-'+width)
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert(presets.length>=2)
    assert.deepEqual(await select.locator('option:not([disabled])').allTextContents(),presets)
    assert.equal(await select.isVisible(),width<=960)
    assert.equal(await buttons.first().isVisible(),width>960)
    if (width<=768) {
      assert(min>=44)
      assert((await select.boundingBox()).height>=44)
    }
    if (width===390 && QA_STORE) assert(y<=500)
    const count=await annotations(panel,width<=768,width>=390)
    const marks=panel.getByRole('checkbox',{name:'事件标记'})
    await marks.uncheck()
    await panel.locator('.chartEvents').waitFor({state:'detached'})
    await plot.locator('svg text').filter({hasText:/个事件|\d\d-\d\d (事件|CPI)/}).first().waitFor({state:'detached'})
    await marks.check()
    await panel.locator('.chartEvents').waitFor()
    await panel.locator('.expandChart').click()
    const dialog=p.locator('.chartSheet')
    await dialog.waitFor()
    assert.equal(await annotations(dialog,width<=768,width>=768),count)
    const period=dialog.locator('.chartPeriod')
    const initial=await period.textContent()
    await dialog.getByRole('button',{name:'放大',exact:true}).click()
    assert.notEqual(await period.textContent(),initial)
    assert(await annotations(dialog,width<=768,true)<=count)
    await p.keyboard.press('Escape')
    await dialog.waitFor({state:'detached'})
    if(width<=960) await select.selectOption({label:'BTC / 黄金'})
    else await buttons.filter({hasText:'BTC / 黄金'}).click()
    await p.waitForFunction(()=>decodeURIComponent(location.hash).includes('btc,gold'))
    await panel.getByRole('button',{name:'3月',exact:true}).click()
    await panel.locator('.head .seg button[aria-pressed="true"]').filter({hasText:'3月'}).waitFor()
  } finally {await p.close()}
}
async function zoom(width,scale) {
  const p=await open(width,'home')
  try {
    const cdp=await p.context().newCDPSession(p)
    await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:scale})
    await p.locator('.homeChartJump').press('Enter')
    await p.waitForTimeout(230)
    const labels=[]
    for(const key of [...Array(6).fill('Tab'),...Array(5).fill('Shift+Tab')]) {
      await p.keyboard.press(key)
      await p.waitForTimeout(labels.length?180:490)
      const r=await p.evaluate(()=>{
        const b=document.activeElement.getBoundingClientRect(),v=visualViewport
        return {label:document.activeElement.innerText,w:b.width,
          visible:Math.min(b.right,v.offsetLeft+v.width)-Math.max(b.left,v.offsetLeft)}
      })
      if (!labels.length) {
        await shot(p,'zoom-'+width+'-'+scale)
        assert.match(r.label,/返回顶部/)
      }
      labels.push(r.label)
      assert(r.w>0 && r.visible>=r.w-1,width+'@'+scale+' '+JSON.stringify(r))
    }
    console.log('zoom',width,scale,labels.join(' / '))
  } finally {await p.close()}
}
async function precision() {
  const p=await open(390,'home?days=365&assets=btc%2Cnasdaq')
  try {
    const small=await p.locator('.compare .legend em').allTextContents()
    await p.locator('.compare .expandChart').click()
    const big=await p.locator('.windowKey b').allTextContents()
    console.log('returns',small,big)
    assert.equal(small[1],big[1])
    assert.equal(small[1],'-0.02%')
  } finally {await p.close()}
}
try {
  const outcomes=await Promise.allSettled([390,1440,320,768].map(cross))
  if (!QA_STORE) outcomes.push(...await Promise.allSettled([
    ...[320,390].flatMap(width=>[1,2,3].map(scale=>zoom(width,scale))),precision()
  ]))
  for(const result of outcomes) if(result.status==='rejected') console.error(result.reason)
  assert.deepEqual(errors,[])
  assert(outcomes.every(result=>result.status==='fulfilled'))
} finally {await browser.close()}

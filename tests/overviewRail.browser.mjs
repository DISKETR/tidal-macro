// Check the schedule's source attribution separately from the production calendar.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'
import {expandFrozenMarket} from '../ui/frozenMarket.js'

const site='https://overview.test/tidal-macro/'
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const pub=publicationAt(process.env.STORE_DIR || 'public/store')
const fixture=storeFixture(pub)
const url='https://www.bls.gov/schedule/2031/home.htm'
const rows=['美国 2030 年 11 月职位空缺与劳动力流动 JOLTS','美国 2030 年 12 月非农就业报告',
  '美国 2030 年 12 月消费者价格指数 CPI'].map((title,i)=>({
  id:'rail-'+i,title,score:4,topic:'gdp',iso:'2031-01-0'+(i+2)+'T13:30:00Z',url,source:'BLS',
  before:'对照职位空缺、招聘和主动离职，注意统计月份。',fallback:'reviewed',reviewed:'2030-12-28'
}))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const p=await browser.newPage({timezoneId:'Asia/Shanghai',locale:'zh-CN',serviceWorkers:'block'})
const loc=s=>p.locator(s),panel=loc('.nextEvent'), buttons=panel.locator('button[id^=schedule-]')
const errors=[]
p.on('pageerror',e=>errors.push(e.message))
p.setDefaultTimeout(12000)
async function visit(items) {
  fixture.set('calendar',{...JSON.parse(pub.raw.calendar),items,sources:{BLS:{ok:false},美联储:{ok:false}}})
  await p.goto('about:blank')
  await p.goto(site+'#home')
  await panel.locator('#schedule-rail-2').waitFor({state:'attached'})
  await p.evaluate(()=>document.fonts.ready)
  assert.match(await panel.innerText(),/BLS 未更新/)
}
async function check(width,height) {
  await p.setViewportSize({width,height})
  const toggle=panel.locator('.scheduleToggle[aria-expanded=false]')
  if(await toggle.isVisible()) await toggle.click()
  await buttons.last().waitFor()
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
  const issues=await panel.evaluate(el=>[el,...el.querySelectorAll('*')].filter(e=>
    e.clientWidth&&(e.scrollWidth>e.clientWidth+1 || (e.matches('a,button')&&e.getBoundingClientRect().height<44))
  ).map(e=>e.className||e.tagName))
  assert.deepEqual(issues,[],width+'px schedule overflow or short target')
  if(width>960) {
    for(const [card,quote] of [['.deskLead .compare','.spotGroup'],['.deskAside','.flowFact']]) {
      const a=await loc(card).boundingBox(),b=await loc(quote).boundingBox()
      assert(Math.abs(a.x-b.x)<1&&Math.abs(a.width-b.width)<1,quote+' aligns with '+card)
      assert(await loc(quote).evaluate(e=>getComputedStyle(e).borderTopRightRadius!=='0px'))
    }
  }
}
async function checkFallback() {
  // Reproduce a failed first publication read, with two live spot quotes on a
  // separate clock. The retained macro readings must never inherit that clock.
  const at=Date.parse('2026-12-29T13:14:51Z')
  await p.goto('about:blank')
  await p.clock.setFixedTime(new Date(at))
  const offline=r=>r.abort()
  await p.route('**/store/**',offline)
  await p.route('https://www.okx.com/**',r=>{
    const instId=new URL(r.request().url()).searchParams.get('instId')
    return r.fulfill({json:{code:'0',data:[{instId,instType:'SPOT',ts:at-2000,last:'12345.67'}]}})
  })
  await p.goto(site+'#home')
  const timing=loc('.overviewTiming')
  await timing.waitFor()
  await loc('.spotButton time').first().waitFor()
  await p.evaluate(()=>document.fonts.ready)
  assert.match(await loc('.status').first().innerText(),/本地快照/)
  assert.match(await loc('.store-notice').innerText(),/2026-12-13 01:32:20/)
  assert.match(await loc('.spotGroup').innerText(),/2026-12-29 21:14:49/)
  assert.deepEqual(await timing.locator('dd').allInnerTexts(),['2026-12-13 01:32:20','2026-12-11'])
  assert.match(await timing.innerText(),/仅供回看[\s\S]*现货独立更新/)
  assert.equal(await loc('.assessment[data-curve],.overviewCheck').count(),0)
  assert.doesNotMatch(await loc('.assessment').innerText(),/今日市场研判/)
  assert.match(await panel.innerText(),/排期待确认[\s\S]*同时公布 2 项/)
  const expiry=loc('#headline-expiry')
  assert.match(await expiry.innerText(),/6 项指标采集已过期/)
  assert.equal(await loc('.coreFacts [aria-describedby=headline-expiry] time').count(),6)
  assert.doesNotMatch(await loc('.coreFacts').innerText(),/采集已过期/)
  assert.equal(await loc('.commodityLinks button[data-return="home:commodities"]').count(),1)
  assert.equal(await loc('.commodityLinks .overviewShortcuts a').count(),4)
  for(const [width,height] of [[1440,720],[1381,720],[1366,768],[1280,720],[1920,1080],[390,844],[320,640]]) {
    await p.setViewportSize({width,height})
    assert(await expiry.isVisible())
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
    if(width<=960) continue
    const a=await loc('.deskLead .compare').boundingBox(),b=await timing.boundingBox()
    assert(a.y+a.height-b.y-b.height<40,width+'px stale snapshot rail should end near chart')
    assert(await timing.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
  }
  // Withdraw one of the six readings. A group warning cannot explain a
  // missing observation or a separate cache issue.
  const embedded=expandFrozenMarket(JSON.parse(await loc('#tidal-market').textContent()))
  delete embedded.series.real
  embedded.series.nasdaq.cached=true
  fixture.set('market',embedded)
  await p.unroute('**/store/**',offline)
  await p.goto('about:blank')
  await p.goto(site+'#home')
  await loc('#unavailable-brief-real').waitFor()
  assert.equal(await expiry.count(),0)
  assert.equal(await loc('.coreFacts [aria-describedby=headline-expiry]').count(),0)
  assert.match(await loc('#unavailable-brief-real').innerText(),/缺测/)
  assert.match(await loc('#brief-nasdaq').innerText(),/缓存/)
  assert.match(await loc('#brief-spx').innerText(),/采集已过期/)
}
try {
  await p.clock.setFixedTime(new Date('2031-01-01T08:00Z'))
  await p.routeWebSocket('**/*',s=>s.close())
  await p.route('**/*',r=>{
    const path=r.request().url().split(/[?#]/)[0]
    if(path===site)return r.fulfill({body:html,contentType:'text/html; charset=utf-8'})
    const name=path.startsWith(site)&&/^store\/(calendar|market|news|report|version)\.json$/.exec(path.slice(site.length))?.[1]
    return name?fixture.fulfill(r,name):r.abort()
  })
  await visit(rows)
  assert.equal(await panel.locator('a').getAttribute('href'),url)
  assert.match(await panel.locator('a').innerText(),/BLS 排期 · 3 项/)
  const id=await panel.locator('a').getAttribute('id')
  assert(id)
  assert.deepEqual(await buttons.evaluateAll(es=>es.map(e=>e.getAttribute('aria-describedby'))),[id,id,id])
  assert.equal(await buttons.first().locator('b').innerText(),rows[0].title+' ↗')
  for(const [w,h] of [[1440,578],[1440,720],[1440,900],[1366,768],[1280,720],[1920,1080],[390,844],[320,640]]) {
    await check(w,h)
    const title=buttons.last().locator('span')
    assert.equal(await title.innerText(),rows[2].title)
    assert(await title.evaluate(e=>e.getBoundingClientRect().height<=parseFloat(getComputedStyle(e).lineHeight)+1),
      w+'px CPI should fit on one line')
  }
  await buttons.last().press('Enter')
  await loc('.agenda [data-event=rail-2]').waitFor()
  await p.goBack()
  await panel.locator('#schedule-rail-2:focus').waitFor()
  await visit([rows[0],rows[1],{...rows[2],url:'https://www.bls.gov/schedule/'}])
  assert.deepEqual(await panel.locator('a').evaluateAll(es=>es.map(e=>e.href)),[url,url,'https://www.bls.gov/schedule/'])
  const fed='https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'
  const long='跨机构日程 '+ 'EconomicRelease'.repeat(12)
  await visit([rows[0],{...rows[1],title:long,source:'美联储',url:fed,iso:rows[0].iso},rows[2]])
  assert.equal(await panel.locator('.head a').count(),0)
  assert.equal(await panel.locator('.scheduleRow').filter({hasText:long}).locator('a').getAttribute('href'),fed)
  assert.equal(await panel.locator('a[href="'+url+'"]').count(),2)
  for(const [w,h] of [[320,640],[390,844],[961,720],[1440,720]])await check(w,h)
  await checkFallback()
  assert.deepEqual(errors,[])
  console.log('Overview schedule, shared and distinct sources, long simultaneous events, return focus and quote columns OK')
} finally {await browser.close()}

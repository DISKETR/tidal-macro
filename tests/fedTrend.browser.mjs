// node tests/fedTrend.browser.mjs
// TIDAL_V03_STORE: optional local public publication. TIDAL_FED_WATCH:
// optional public FedWatch JSON with same-meeting history. No live requests.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {publicationAt,storedPublication,storeFixture} from './storeFixture.mjs'
import {fedMirror,fedOfficial} from '../lib/sourceRecords.js'

const root='https://fed.test/tidal-macro/'
const publication=process.env.TIDAL_V03_STORE?publicationAt(process.env.TIDAL_V03_STORE):storedPublication()
const html=readFileSync('public/index.html'),market=JSON.parse(publication.raw.market)
const source=process.env.TIDAL_FED_WATCH?JSON.parse(readFileSync(process.env.TIDAL_FED_WATCH)):market.fedwatch
const rows=(batch,current)=>(batch.history||[]).filter(day=>day.meetings.some(m=>m.meeting===current.meeting))
const synthetic=source.meetings.some(m=>rows(source,m).length<20) ||
  source.history.every(day=>day.base===source.base)
const watch=structuredClone(source)
// Older installations have no historical observations. Exercise the extension
// with clearly isolated test rows, without changing the signed current prices.
if (synthetic) {
  const cursor=new Date(watch.date)
  watch.history=[]
  while(watch.history.length<30) {
    cursor.setUTCDate(cursor.getUTCDate()-1)
    if ([0,6].includes(cursor.getUTCDay())) continue
    const i=watch.history.length,base=watch.base-(i>=12?25:0)
    const meetings=watch.meetings.map(({meeting},j)=>{
      const cut=i+j,hold=40-i,hike=60-j
      return {meeting,cut,hold,hike,dist:[[base-25,cut],[base,hold],[base+25,hike]]}
    })
    watch.history.unshift({date:cursor.toISOString().slice(0,10),base,meetings})
  }
}
const first=watch.meetings[0],last=watch.meetings.at(-1)
assert.notEqual(first.meeting,last.meeting)
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})

async function run(width) {
  const touch=width<600,errors=[],fixture=storeFixture(publication)
  const ctx=await browser.newContext({viewport:{width,height:touch?844:960},hasTouch:touch,isMobile:touch,
    locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
  try {
    await ctx.routeWebSocket('**/*',ws=>{errors.push('unexpected socket');ws.close()})
    await ctx.route('**/*',route=>{
      const url=route.request().url()
      if(url===root)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      const file=url.startsWith(root) && /\/store\/(version|market|news|calendar|report)\.json(?:\?|$)/.exec(url)?.[1]
      return file?fixture.fulfill(route,file):route.abort()
    })
    const page=await ctx.newPage()
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(15000)
    const trend=page.locator('.fedTrend'),evidence=page.locator('.watchEvidence')
    const meeting=page.getByRole('combobox',{name:'会议日期',exact:true})
    const dateMenu=trend.locator('button[data-choose-date]')
    const quick=n=>trend.locator('button[data-lookback="'+n+'"]')
    const press=async target=>{
      if (touch) return target.tap()
      await target.focus()
      assert(await target.evaluate(el=>document.activeElement===el))
      await page.keyboard.press('Enter')
    }
    const capture=async name=>{
      if (!process.env.FED_TREND_SHOTS) return
      await trend.evaluate(el=>el.scrollIntoView({block:'center'}))
      await page.screenshot({path:process.env.FED_TREND_SHOTS+'/'+width+'-'+name+'.png'})
    }
    const fits=async()=>assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(
      'html,.fedTrend,.fedTrend table,.fedTrend button'
    )].filter(el=>el.clientWidth && (el.scrollWidth>el.clientWidth+1 ||
      el.getBoundingClientRect().left< -1 || el.getBoundingClientRect().right>innerWidth+1))
      .map(el=>el.className||el.tagName)),[])

    let time=Math.max(Date.parse(publication.meta.built),Date.parse(watch.retrievedAt))
    async function publish(batch,initial=false) {
      time+=60000
      const asOf=new Date(time).toISOString()
      fixture.set('market',{...market,asOf,fedwatch:batch})
      fixture.setBuilt(new Date(time+1000).toISOString())
      await page.clock.setFixedTime(new Date(time+2000))
      if (initial) return
      const changed=page.waitForResponse(async r=>r.url().startsWith(root+'store/market.json') &&
        (await r.json()).asOf===asOf)
      await press(page.getByRole('button',{name:'同步缓存',exact:true}))
      await changed
      await page.locator('.top .status[data-state=synced]').waitFor()
    }
    async function check(current,day) {
      const prior=day.meetings.find(m=>m.meeting===current.meeting)
      assert.equal(await meeting.inputValue(),current.meeting)
      await page.locator('.fedTrend[data-current="'+watch.date+'"][data-prior="'+day.date+
        '"][data-meeting="'+current.meeting+'"]').waitFor()
      const marker=trend.locator('svg g[data-selected=true]')
      assert.equal(await marker.getAttribute('data-observation'),day.date)
      const comparable=day.base===watch.base,text=await trend.innerText()
      assert.equal(text.includes('基准不同'),!comparable)
      assert.match(text,/北京时间/)
      assert.match(text,/百分点/)
      for(const base of [watch.base,day.base])assert(text.includes((base/100).toFixed(2)),text)
      for(const [key,name] of [['cut','降息'],['hold','持平'],['hike','加息']]) {
        const row=trend.locator('tr[data-outcome="'+key+'"]')
        assert((await row.locator('th').innerText()).includes(name))
        const delta=Number((current[key]-prior[key]).toFixed(2))
        const diff=comparable?(delta>0?'+':'')+delta.toFixed(2):'—'
        const cells=(await row.locator('td').allInnerTexts()).map(s=>s.trim().replace('−','-'))
        assert.deepEqual(cells,[prior[key].toFixed(2)+'%',current[key].toFixed(2)+'%',diff])
      }
      await fits()
    }
    async function chart(current,batch=watch) {
      const columns=await trend.locator('svg g[data-observation]').evaluateAll(els=>els.map(el=>{
        const bars=[...el.querySelectorAll('rect')].slice(0,3)
        return [el.dataset.observation,Number(bars[0].getAttribute('x')),bars.map(b=>Number(b.getAttribute('height')))]
      }))
      const series=[...batch.history,batch]
      const expected=series.map((day,index)=>{
        const m=day.meetings.find(m=>m.meeting===current.meeting)
        return m && [day.date,index*10+1,[m.cut,m.hold,m.hike]]
      }).filter(Boolean)
      assert.deepEqual(columns,expected)
      assert.equal(await trend.locator('svg :is(line,polyline,path)').count(),0)
      assert.equal(await trend.locator('svg [tabindex]:not([tabindex="-1"])').count(),0)
      const changes=series.filter((day,i)=>i && day.base!==series[i-1].base)
      const labels=await trend.locator('svg > rect title').allTextContents()
      assert.deepEqual(labels.map(label=>label.slice(0,10)),changes.map(day=>day.date))
    }
    async function hitSlot(batch,index) {
      const svg=trend.locator('svg')
      await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      const box=await svg.boundingBox()
      const x=box.x+box.width*(index+.5)/(batch.history.length+1), y=box.y+box.height/2
      assert(await svg.evaluate((el,[x,y])=>el.contains(document.elementFromPoint(x,y)),[x,y]))
      if(touch)await page.touchscreen.tap(x,y)
      else await page.mouse.click(x,y)
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    }
    await publish(watch,true)
    await page.goto(root+'#home')
    await page.locator('.top .status[data-state=synced]').waitFor()
    assert.equal(await trend.count(),0)
    const menu=page.getByRole('button',{name:'打开菜单',exact:true})
    if(await menu.isVisible())await press(menu)
    await press(page.getByRole('button',{name:'美联储政策',exact:true}))
    await meeting.waitFor()
    const prior=rows(watch,first)
    await check(first,prior.at(-1))
    await chart(first)
    assert(await trend.locator('svg').first().isVisible())
    for(const colorScheme of ['dark','light']) {
      await page.emulateMedia({colorScheme})
      assert.equal(await page.evaluate(()=>matchMedia('(prefers-color-scheme:light)').matches),colorScheme==='light')
      for(const n of [5,20,1]){
        assert.equal(await quick(n).isDisabled(),prior.length<n)
        if(prior.length<n)continue
        await press(quick(n))
        await check(first,prior.at(-n))
        if(n!==1)await capture(colorScheme+'-'+n)
      }
    }
    await press(dateMenu)
    assert.equal(await dateMenu.getAttribute('aria-expanded'),'true')
    const dates=await trend.locator('button[data-date]').evaluateAll(els=>els.map(el=>el.dataset.date))
    assert.deepEqual(dates.sort(),prior.map(d=>d.date))
    await fits()
    const pick=prior.at(-3)
    await press(trend.locator('button[data-date="'+pick.date+'"]'))
    assert.equal(await dateMenu.getAttribute('aria-expanded'),'false')
    await check(first,pick)
    if (!touch) {
      await quick(20).focus()
      await page.keyboard.press('Tab')
      assert(await dateMenu.evaluate(el=>el===document.activeElement))
      await page.keyboard.press('Enter')
      await page.keyboard.press('Tab')
      assert.equal(await page.locator(':focus').getAttribute('data-date'),prior.at(-1).date)
      await page.keyboard.press('Enter')
      assert(await dateMenu.evaluate(el=>el===document.activeElement))
      await check(first,prior.at(-1))
    }
    for (const day of [prior[0],prior.at(-2)]) {
      await hitSlot(watch,watch.history.indexOf(day))
      await check(first,day)
    }
    await hitSlot(watch,watch.history.length) // the latest snapshot is not a historical observation
    await check(first,prior.at(-2))

    for (const current of watch.meetings.slice(1)) {
      await meeting.selectOption(current.meeting)
      const history=rows(watch,current)
      await check(current,history.at(-1))
      await chart(current)
      for(const n of [5,20]) {
        assert.equal(await quick(n).isDisabled(),history.length<n)
        if (history.length<n)continue
        await press(quick(n))
        await check(current,history.at(-n))
      }
    }
    const other=rows(watch,last)
    await press(quick(5))
    await check(last,other.at(-5))
    const disclosure=evidence.locator('details[data-panel="fed-watch-evidence"]')
    await press(disclosure.locator('summary'))
    assert.equal(await evidence.getByRole('link',{name:/官方当前窗口/}).getAttribute('href'),fedOfficial)
    assert.equal(await disclosure.getByRole('link',{name:/第三方同步来源/}).getAttribute('href'),fedMirror)
    assert.equal(await disclosure.locator('.watchBands li').count(),last.dist.length)
    const trigger=page.locator('.viewport button[data-return=fed]')
    await press(trigger)
    await page.waitForURL('**/#graph/fed*')
    await page.goBack()
    await meeting.waitFor()
    assert(await disclosure.evaluate(el=>el.open))
    await check(last,other.at(-5))

    // Same observation day, changed batch. Remove the selected meeting only
    // from the latest historical row; offsets must count actual observations.
    const short=structuredClone(watch)
    short.history=short.history.slice(-4)
    const tail=short.history.at(-1)
    tail.meetings=tail.meetings.filter(m=>m.meeting!==last.meeting)
    await publish(short)
    await check(last,rows(short,last).at(-1))
    await chart(last,short)
    await hitSlot(short,short.history.length-1)
    await check(last,rows(short,last).at(-1))
    assert(await quick(5).isDisabled() && await quick(20).isDisabled())
    await press(dateMenu)
    assert.equal(await trend.locator('button[data-date="'+tail.date+'"]').count(),0)
    await press(dateMenu)

    const old={...watch}
    delete old.history
    await publish(old)
    await trend.getByText(/暂无同场会议历史观测/).waitFor()
    assert.equal(await trend.locator('table,svg,button').count(),0)
    assert.equal(await meeting.inputValue(),last.meeting)
    await publish({...old,meetings:old.meetings.slice(0,-1)})
    await page.getByText(/会议未收录于本批快照/).waitFor()
    assert.equal(await trend.count(),0)
    await publish(watch)
    await check(last,other.at(-1))
    // Sparse or legacy publications are checked as supplied as well, without
    // assuming that every meeting has five (or even one) historical rows.
    if (synthetic) {
      await publish(source)
      for (const current of source.meetings) {
        await meeting.selectOption(current.meeting)
        const actual=rows(source,current)
        if (!actual.length) {
          await trend.getByText(/暂无同场会议历史观测/).waitFor()
          assert.equal(await trend.locator('table,svg,button').count(),0)
          continue
        }
        await check(current,actual.at(-1))
        await chart(current,source)
        for(const n of [5,20])assert.equal(await quick(n).isDisabled(),actual.length<n)
      }
    }
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({width,synthetic,history:source.meetings.map(m=>rows(source,m).length),dates:dates.length,restored:true,
      input:touch?'touch':'mouse + Tab + Enter',ignored:['latest','missing'],
      themes:['dark','light'],incomparable:prior.at(-20)?.base!==watch.base}))
  } finally {await ctx.close()}
}
try {
  for(const width of [320,390,1440])await run(width)
} finally {await browser.close()}

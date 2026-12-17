import assert from 'node:assert/strict'
import {common,fmt,pct,signed,names,palette} from '../lib/research.ts'
import {storeFixture} from './storeFixture.mjs'

// Use a real navigation clock. Faking window.performance (including via
// Playwright Clock) removes the distinction between navigate and reload.
export async function checkDesk(browser,base,market,publication) {
  const engine=browser.browserType().name()
  const share='#home?days=365&assets=btc%2Cnasdaq'
  const keys=['btc','nasdaq']
  const {dates,values}=common(keys.map(key=>market.series[key]),365)
  const page=await browser.newPage({viewport:{width:1363,height:936},hasTouch:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(20000)
  const brief=page.locator('.brief')
  const compare=page.locator('.compare')
  const plot=compare.locator('[role=img]')
  const position=async control=>control.evaluate(el=>{
    const {top,bottom}=el.getBoundingClientRect()
    return top>=document.querySelector('.top').getBoundingClientRect().bottom-1 && bottom<=innerHeight+1
  })
  const focused=loc=>loc.evaluate(el=>document.activeElement===el)
  const button=name=>page.getByRole('button',{name,exact:true})
  async function noOverflow() {
    assert.deepEqual(await page.evaluate(()=>{
      const nodes=document.querySelectorAll('html,.marketStrip,.marketCards,.facts,.nextEvent,.compare,.quoteMeta,.windowKey')
      return [...nodes].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className || el.tagName)
    }),[])
  }
  try {
    await page.route('https://**/*',r=>r.abort())
    await page.goto(base+'#home')
    await brief.waitFor()
    await plot.waitFor()
    await page.evaluate(()=>document.fonts.ready)
    assert.equal(await page.locator('.brand').count(),0)
    assert(await position(plot),'the entire primary plot fits within 1363×936')
    assert(await position(page.locator('.nextEvent .head')))
    assert(!(await focused(compare)))
    assert.equal(await page.evaluate(()=>window.scrollY),0)
    const first=page.locator('.marketCards .tile').first()
    const summary=first.locator('.quoteMeta summary')
    await summary.press('Enter')
    assert.match(await first.innerText(),/Yahoo Finance/)
    await summary.press('Space')
    const open=button('打开菜单')
    for (const [width,height] of [[768,1024],[390,844],[320,640]]) {
      await page.setViewportSize({width,height})
      await page.evaluate(()=>window.scrollTo(0,0))
      await noOverflow()
      assert(await position(page.locator('.nextEvent .head')),width+'px lead event')
      if (width<768) assert(await position(page.locator('.deskStamp')),width+'px snapshot time')
      await open.tap()
      const drawer=page.getByRole('dialog',{name:'站点导航'})
      await drawer.waitFor()
      assert.equal(await drawer.locator('.brand').count(),0)
      assert(await focused(button('关闭菜单')))
      assert.match(await drawer.innerText(),/市场总览/)
      await page.keyboard.press('Escape')
      await drawer.waitFor({state:'hidden'})
      assert(await focused(open))
      assert.equal(await page.locator('.side').isVisible(),false)
    }

    // A linked chart is focused just once on a fresh document. Navigate
    // via about:blank to avoid a same-page hash change in this test.
    await page.goto('about:blank')
    await page.goto(base+share)
    await compare.waitFor()
    assert(await focused(compare))
    assert(await position(plot))
    assert.equal(await button('1年').getAttribute('aria-pressed'),'true')
    assert((await compare.innerText()).includes(dates.length+' 个共同观测日'))
    const reader=page.locator('.dailyReader')
    await reader.locator('summary').tap()
    const day=reader.getByRole('slider')
    await day.press('Home')
    assert.equal(await day.getAttribute('aria-valuetext'),dates[0]+' · 第 1 / '+dates.length+' 期')
    await day.press('ArrowRight')
    assert.equal(await day.getAttribute('aria-valuetext'),dates[1]+' · 第 2 / '+dates.length+' 期')
    assert.deepEqual(await reader.locator('b').allTextContents(),values.map(row=>signed(pct(row[0],row[1]),4)))
    await reader.locator('summary').tap()
    await button('放大图表').tap()
    const chart=page.getByRole('dialog',{name:'多资产联动大图'})
    const legend=chart.locator('.windowKey')
    await legend.waitFor()
    const full=async start=>{
      assert.deepEqual(await legend.locator('b').allTextContents(),
        values.map(row=>signed(pct(row[start],row.at(-1)),2)))
      const entries=legend.locator('span').filter({has:page.locator('i')})
      for (const [i,key] of keys.entries()) {
        const entry=entries.nth(i)
        assert((await entry.innerText()).includes(names[key]))
        assert(await entry.locator('i').evaluate((el,color)=>{
          const expected=document.createElement('i')
          expected.style.background=color
          return el.style.background===expected.style.background
        },palette[i]))
      }
      assert.match(await legend.locator('span').first().innerText(),new RegExp(dates[start]+' 至 '+dates.at(-1)))
      assert.equal(await chart.locator('.curveBasis').innerText(),'相对 '+dates[0])
      // The chart and its table keep the original baseline on zoom.
      assert.deepEqual(await chart.locator('td').allTextContents(),
        values.flatMap(row=>[start,row.length-1].map(i=>fmt(pct(row[0],row[i]),4)+'%')))
    }
    await full(0)
    await button('放大').tap()
    await full(dates.length-Math.ceil(dates.length/2))
    await noOverflow()
    await button('关闭大图').tap()
    assert(await focused(button('放大图表')))
    await button('回到研判 ↑').tap()
    assert.equal(await page.evaluate(()=>window.scrollY),0)
    assert(await focused(brief))
    assert.equal(page.url(),base+share)
    await page.reload()
    await compare.waitFor()
    assert(!(await focused(compare)))
    assert.equal(await page.evaluate(()=>window.scrollY),0)
    await button('1月').tap()
    await button('相关性分析 ↗').tap()
    await page.waitForURL(/#cross\/nasdaq\?days=30&assets=btc%2Cnasdaq/)
    await button('7日').tap()
    await page.goBack()
    await compare.waitFor()
    assert.equal(await button('1月').getAttribute('aria-pressed'),'true')
    assert(!(await focused(compare)))

    // If loading is slow, don't interrupt someone who has started reading
    // or using a control before the quote request finishes.
    await page.goto('about:blank')
    const hold=Promise.withResolvers()
    await page.route('**/store/market.json',r=>{hold.resolve(r)},{times:1})
    await page.goto(base+share,{waitUntil:'domcontentloaded'})
    await page.locator('.conditions [role=status]').waitFor()
    await button('搜索').focus()
    await (await hold.promise).continue()
    await compare.waitFor()
    assert(await focused(button('搜索')))
    await page.goto(base+'#home?days=365&assets=btc%2Creal')
    await compare.locator('.chartBasis').filter({hasText:'标准分'}).waitFor()
    await button('放大图表').tap()
    await legend.waitFor()
    assert.match(await legend.innerText(),/终点标准分/)
    assert.doesNotMatch(await legend.innerText(),/%/)
    await noOverflow()
    // Same-day Yahoo metadata alone must not turn an overnight quote
    // into a confirmed level. Keep source details, not a number or link.
    await page.goto('about:blank')
    const overnight=structuredClone(market)
    overnight.asOf='2026-12-15T07:00:00Z'
    overnight.errors={}
    const indices=['nasdaq','vix']
    for (const id of indices) Object.assign(overnight.series[id],{
      asOf:'2026-12-15T06:00:00Z',retrievedAt:overnight.asOf,cached:false,failedYears:[],
      points:[['2026-12-14',105],['2026-12-15',100]]
    })
    await page.clock.setFixedTime(new Date(overnight.asOf))
    const fixture=storeFixture(publication)
    fixture.set('market',overnight)
    await fixture.install(page,base,{bodies:false})
    await page.route('**/store/market.json',r=>fixture.fulfill(r,'market'),{times:1})
    await page.goto(base+'#home')
    await brief.waitFor()
    await page.locator('.provenance summary').tap()
    for (const id of indices) {
      const observation=page.locator('.facts [data-series='+id+']')
      assert.equal(await observation.locator('strong').innerText(),'—')
      assert.equal(await observation.getAttribute('href'),null)
      assert.match(await observation.innerText(),/待核实/)
      assert.match(await page.locator('.sourceLedger [data-series='+id+']').innerText(),/Yahoo Finance[\s\S]*14:00/)
    }
    await noOverflow()
    assert.deepEqual(errors,[])
    console.log(engine+' 320–1363px OK · evidence desk, explicit share, Back/reload, drawer, daily reader, zoom and mixed legends')
  } finally {await page.close()}
}

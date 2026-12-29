// node --experimental-strip-types tests/releaseView.browser.mjs [--webkit]
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium,webkit} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const base='https://example.test/tidal-macro/'
const html=readFileSync('public/index.html')
const pub=publicationAt(process.env.TIDAL_NAV_STORE||'public/store')
const pce='bea-pce-2026-11-25',gdp='bea-gdp-2026-11-25'
const next='auto-pce-2026-12-23',peer='auto-gdp-2026-12-23'
const article='https://www.bea.gov/news/2026/personal-income-and-outlays-october-2026'
const second='https://www.bea.gov/news/2026/gdp-second-estimate-and-corporate-profits-3rd-quarter-2026'
const engine=process.argv.includes('--webkit') ? webkit : chromium
const browser=await engine.launch({executablePath:engine===chromium ? process.env.CHROMIUM_PATH : undefined})
console.log(engine.name(),createHash('sha256').update(html).digest('hex'))
try {
  for (const [width,height] of [[390,844],[1440,900]]) {
    const touch=width===390
    const page=await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch,
      serviceWorkers:'block',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
    const fixture=storeFixture(pub),errors=[]
    page.setDefaultTimeout(7000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.setFixedTime(new Date('2026-12-22T06:50Z'))
    await page.route('**/*',route=>{
      const url=route.request().url()
      if (url===base) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const name=url.startsWith(base) && /store\/(market|news|calendar|report|version)\.json/.exec(url)?.[1]
      return name ? fixture.fulfill(route,name) : route.abort()
    })
    const row=id=>page.locator('[data-event="'+id+'"]')
    const find=selector=>page.locator(selector)
    const open='[data-release-open]',replay='[data-release-replay]'
    const study=find('[data-release-id]'),note=find('[data-release-note]'),reveal=find('[data-release-reveal]')
    const back=find('.viewport>.contextReturn')
    const navigate=async hash=>{
      await page.goto(base+'#'+hash)
      await find('.status:not([data-state=pending])').first().waitFor()
    }
    const fits=async()=>assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(
      'html,.story,.releaseStudy,.releaseStudy .panel,.releaseStudy table,.releaseActions,[data-story-release]')]
      .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className || el.tagName)),[])
    const active=async el=>{
      await el.and(find(':focus')).waitFor()
      assert(await el.evaluate(async node=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
        const r=node.getBoundingClientRect()
        return node===document.activeElement && node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      }),String(el))
    }
    let started,steps
    function start(){started=performance.now();steps=0}
    function arrived(path){
      const ms=Math.round(performance.now()-started)
      assert(steps<=3 && ms<60000,path)
      console.log(width,path,steps,'actions',ms,'ms')
    }
    async function press(el) {
      steps++
      if (touch) await el.tap()
      else await el.press('Enter')
    }
    async function release(id,phase,mode='graph') {
      await find('[data-release-id="'+id+'"][data-release-mode="'+mode+'"][data-release-phase="'+phase+'"]').waitFor()
      assert.equal(decodeURIComponent(new URL(page.url()).hash.split('?')[0]),'#'+mode+'/release:'+id)
      for (const part of ['focus','evidence','counter'])
        assert((await find('[data-study-'+part+'] dd').innerText()).length>10)
      await fits()
    }
    async function blind(id) {
      await release(id,'blind','replay')
      const markup=await study.innerHTML()
      assert.doesNotMatch(markup,/data-release-market|data-release-news|data-release-later|<dt>实际|<dt>预期差|3\.3%|4\.3%|-2\.00 bp|\+1\.06%/)
      assert.equal(await find('[data-release-lead] span').count(),1)
      assert.match(await find('[data-release-lead] span').innerText(),/^预期\s/)
      assert(!markup.includes(article) && !markup.includes(second))
      assert.equal(await reveal.getAttribute('aria-expanded'),'false')
    }

    await navigate('home')
    const home=find('#important-'+next),upcoming=row(next).locator(open)
    await home.waitFor()
    start()
    await press(home)
    await press(upcoming)
    await release(next,'pending')
    assert.match(await study.innerText(),/2026-12-23 21:30 北京时间[\s\S]*2026-11[\s\S]*尚未到计划发布时间/)
    assert.equal(await study.locator('a[href="https://www.bea.gov/news/schedule"]').count(),1)
    assert.equal(await find('[data-release-market],[data-release-reveal],[data-release-story]').count(),0)
    arrived('Home → scheduled PCE')
    await press(find('[data-release-previous="'+pce+'"]'))
    await blind(pce)
    arrived('Home → previous PCE practice')
    await page.goBack()
    await release(next,'pending')
    const other=find('[data-release-peer="'+peer+'"]')
    await press(other)
    await release(peer,'pending')
    assert.match(await study.innerText(),/2026-Q3 · 第三次估算/)
    await page.goBack()
    await active(other)
    const scenario=find('[data-release-scene=corepce]')
    await press(scenario)
    await page.waitForURL(url=>url.hash.split('?')[0]==='#graph/corepce')
    await page.goBack()
    await active(scenario)
    await press(find('[data-release-calendar]'))
    await active(upcoming)
    await page.goBack()
    await active(home)

    await navigate('news')
    const source=page.getByLabel('选择来源')
    const headline=find('.newsline[data-return="'+article+'"]')
    const action=find('[data-story-release="'+pce+'"] '+open)
    const practice=find('[data-story-release="'+pce+'"] '+replay)
    await source.waitFor()
    start()
    await source.selectOption('BEA')
    steps++
    const header=(await find('header.top').boundingBox()).height
    if (touch) {
      // In the Dec 22 snapshot this headline can sit flush with the bottom.
      // The shorter bundled list can only place it against the sticky top.
      const bottom=await headline.evaluate(el=>el.getBoundingClientRect().bottom+scrollY)
      const y=await headline.evaluate((el,header)=>{
        // Align the row itself, without scrollIntoView's CSS scroll margins.
        // Leave at most one physical CSS pixel below the row after rounding.
        const box=el.getBoundingClientRect()
        const top=box.bottom+scrollY<innerHeight-2 ?
          Math.floor(box.top+scrollY-header) : Math.ceil(box.bottom+scrollY-innerHeight)
        window.scrollTo({top,behavior:'instant'})
        return el.getBoundingClientRect().top
      },header)
      if (bottom<height-2) assert(y>=header && y<header+2)
      else assert(Math.abs(y+(await headline.boundingBox()).height-height)<=2)
    } else await headline.focus()
    const original=await headline.boundingBox()
    assert(original.y>=header && original.y+original.height<=height)
    // locator.tap() scrolls even a fully visible row to its CSS scroll margin
    // before pointerdown. Tap the measured screen point without moving it.
    if (touch) {
      steps++
      await page.touchscreen.tap(original.x+original.width/2,original.y+original.height/2)
    } else await press(headline)
    assert.equal(await find('.story a').first().getAttribute('href'),article)
    await fits()
    await press(action)
    await release(pce,'published')
    await find('[data-release-market=btc]').scrollIntoViewIfNeeded()
    arrived('BEA filter → news → October PCE')
    const market=find('.releaseMarket')
    const daily=await market.innerText()
    assert.match(daily,/2026-11-24.*2026-11-25.*2026-11-27/)
    assert.match(await study.innerText(),/同刻发布.*无法拆分/)
    for (const [key,move] of Object.entries({us2y:'-2.00 bp',usd:'-0.13%',gold:'-0.73%',nasdaq:'-0.62%',btc:'+1.06%'}))
      assert.equal(await find('[data-release-market="'+key+'"] td').first().innerText(),move)
    assert.equal(await find('[data-release-measure]').count(),5)
    assert.match(await find('[data-release-lead=coreMom]').innerText(),/实际\s+0\.3%[\s\S]*预期差\s+0\.0 个百分点/)
    assert.match(await find('[data-release-measure=coreYoy]').innerText(),/3\.2%[\s\S]*3\.3%[\s\S]*\+0\.1 个百分点/)
    const survey=domain=>find('.releaseSources a[href*="'+domain+'"]')
    assert.match(await survey('scotiabank.com').innerText(),/核心 PCE 环比.*2026-11-20/)
    assert.match(await survey('economics.td.com').innerText(),/实际消费支出.*2026-11-20/)
    assert.equal(await study.locator('a[href="'+article+'"]').count(),1)
    const twin=find('[data-release-peer="'+gdp+'"]')
    await press(twin)
    await release(gdp,'published')
    assert.match(await study.innerText(),/2026-Q3 · 第二次估算/)
    assert.equal(await market.innerText(),daily)
    assert.equal(await find('[data-release-measure]').count(),1)
    assert.match(await find('[data-release-lead=realGdp]').innerText(),/实际\s+4\.3%/)
    assert.match(await find('[data-release-measure=realGdp]').innerText(),/4\.3%/)
    const story=find('[data-release-story="'+gdp+'"]')
    await press(story)
    assert.equal(await find('.story a').first().getAttribute('href'),second)
    await press(back)
    await active(story)
    await page.goBack()
    await active(twin)
    await press(back)
    await active(action)
    await press(practice)
    await blind(pce)
    await note.fill('复盘草稿')
    await press(twin)
    await blind(gdp)
    assert.equal(await note.inputValue(),'')
    await page.goBack()
    await active(twin)
    assert.equal(await note.inputValue(),'复盘草稿')
    await press(reveal)
    await release(pce,'published','replay')
    assert.equal(await market.innerText(),daily)
    assert.equal(await page.evaluate(()=>JSON.stringify([history.state,location.href,localStorage,sessionStorage])
      .includes('复盘草稿')),false)
    await press(reveal)
    await blind(pce)
    await press(back)
    await active(practice)
    const newsBack=page.getByRole('button',{name:/返回财经新闻/}).and(find('.story button'))
    await press(newsBack)
    await active(headline)
    const restored=await headline.boundingBox()
    console.log(width,'news y',original.y,'→',restored.y)
    assert(Math.abs(original.y-restored.y)<=2,'fully visible news row moved after Back')
    assert.equal(await source.inputValue(),'BEA')
    if (touch) {
      for (const side of ['top','bottom']) {
        const item=side==='top' ? headline : find('.newsline').filter({hasText:'9 月个人收入与支出'})
        await item.evaluate((el,side)=>{
          const box=el.getBoundingClientRect()
          const top=document.querySelector('header.top').getBoundingClientRect().bottom
          window.scrollBy({top:side==='top'?box.top-top+16:box.bottom-innerHeight-16,behavior:'instant'})
        },side)
        const clipped=await item.boundingBox()
        assert(side==='top'?clipped.y<header:clipped.y+clipped.height>height)
        // Tap the visible part without Playwright auto-scrolling the row.
        await page.touchscreen.tap(width/2,clipped.y+clipped.height/2)
        await press(newsBack)
        await active(item)
        const visible=await item.boundingBox()
        assert(visible.y>=header && visible.y+visible.height<=height,side+' still clipped')
      }
    }
    for (const regional of ['各州实际个人消费支出','各县 GDP 和个人收入']) {
      const item=find('.newsline').filter({hasText:regional}).first()
      await press(item)
      await newsBack.waitFor()
      assert.equal(await find('[data-story-release]').count(),0)
      await press(newsBack)
      await active(item)
    }

    await navigate('calendar')
    const historyTab=page.getByRole('button',{name:'历史回放',exact:true})
    await historyTab.waitFor()
    start()
    await press(historyTab)
    const historical=row(pce).locator(replay)
    await press(historical)
    await blind(pce)
    arrived('Calendar → October PCE practice')
    await press(find('[data-release-calendar]'))
    await active(historical)
    assert.equal(await historyTab.getAttribute('aria-pressed'),'true')
    await press(row(pce).locator(open))
    await release(pce,'published')
    await press(find('[data-release-calendar]'))
    await active(row(pce).locator(open))
    await navigate('graph/release:bea-pce-2026-09-30')
    await release('bea-pce-2026-09-30','published')
    assert.match(await find('[data-release-news]').innerText(),/没有与本次发布核对一致的报道/)
    assert.equal(await find('[data-release-story]').count(),0)
    await page.clock.setFixedTime(new Date('2026-12-23T13:30Z'))
    await page.goto('about:blank')
    await navigate('graph/release:'+next)
    await release(next,'published')
    assert.match(await study.innerText(),/BEA 26-57/)
    assert.equal(await find('[data-release-concurrent] a').count(),2)
    await press(find('[data-release-replay]'))
    await release(next,'blind','replay')
    assert.doesNotMatch(await study.innerHTML(),/data-release-(?:context|concurrent|market|news|later)|<dt>实际|<dt>预期差|26-57|november-2026/)
    await press(reveal)
    await release(next,'published','replay')
    assert.match(await study.innerText(),/修订 -0.1 个百分点/)
    await page.clock.setFixedTime(new Date('2027-01-28T13:30Z'))
    await page.goto('about:blank')
    await navigate('graph/release:auto-pce-2027-01-28')
    await release('auto-pce-2027-01-28','missing')
    assert.match(await study.innerText(),/计划时间已过，未收录正式读数/)
    assert.equal(await find('[data-release-story]').count(),0)
    assert.equal(await find('[data-release-market=us2y] td').first().innerText(),'缺测')
    await navigate('replay/release:unknown')
    await find('[data-unavailable-release]').waitFor()
    assert.equal(await find('.casePage').count(),0)
    await navigate('replay/cpi26')
    for (const path of ['#replay/cpi26','#graph/cpi:cpi26']) {
      await page.waitForURL(url=>decodeURIComponent(url.hash.split('?')[0])===path)
      assert.equal(await find('.caseHeader .tag').innerText(),'当时已知')
      assert.equal(await find('.conditional .seg [aria-pressed=true]').count(),0)
      if (path.startsWith('#replay')) await press(find('[data-return="case-next:cpi26"]'))
    }
    assert.deepEqual(errors,[])
    await page.close()
  }
} finally {await browser.close()}

// Offline. TIDAL_NAV_STORE can point to a complete public snapshot.
// NEWS_EVIDENCE_SHOTS enables screenshots of the unmodified publication.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const base='https://news.test/tidal-macro/'
const html=readFileSync('public/index.html')
const publication=publicationAt(process.env.TIDAL_NAV_STORE||'public/store')
const market=JSON.parse(publication.raw.market),feed=JSON.parse(publication.raw.news)
const now=Date.parse(publication.meta.built)+1000
const types={event:'内置事件',release:'发布研究',analysis:'条件推演',headline:'仅标题'}
const number=value=>value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
console.log(createHash('sha256').update(html).digest('hex'),publication.meta.hash)

async function run(width) {
  const touch=width<600,errors=[],fixture=storeFixture(publication)
  const page=await browser.newPage({viewport:{width,height:touch?844:960},isMobile:touch,hasTouch:touch,
    locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
  try {
    page.setDefaultTimeout(8000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.setFixedTime(now)
    await page.route('**/*',route=>{
      const url=route.request().url().split(/[?#]/)[0]
      if(url===base)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      const key=url.startsWith(base) && /^store\/(version|market|calendar|news|report)\.json$/.exec(url.slice(base.length))?.[1]
      return key?fixture.fulfill(route,key):route.abort()
    })
    const press=async locator=>{
      if (touch) return locator.tap()
      await locator.focus()
      assert(await locator.evaluate(el=>el===document.activeElement))
      await page.keyboard.press('Enter')
    }
    const synced=page.locator('.top .status[data-state=synced]')
    const btn=name=>page.getByRole('button',{name,exact:true})
    const rows=page.locator('.feed .newsline'),depth=page.getByLabel('研究类型',{exact:true})
    const query=page.getByPlaceholder('搜索中文主题、标题、英文原文')
    const source=page.getByLabel('选择来源'),score=page.getByLabel('筛选等级')
    const focus=async url=>page.waitForFunction(key=>document.activeElement?.dataset.return===key,url)
    const fits=async()=>assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(
      'html,.newsFilters,.newsFilterInfo,.newsline,.newsWindow,.newsEndpoints,.storyMarket'
    )].filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className||el.tagName)),[])
    const shot=async name=>{
      await fits()
      if(process.env.NEWS_EVIDENCE_SHOTS)
        await page.screenshot({path:process.env.NEWS_EVIDENCE_SHOTS+'/'+width+'-'+name+'.png'})
    }
    const clear=async()=>{
      await press(btn('清空筛选'))
      assert(await query.evaluate(el=>el===document.activeElement))
      assert.deepEqual(await Promise.all([query,source,score,depth].map(el=>el.inputValue())),['','全部来源','0',''])
      assert.equal(await btn('最新').getAttribute('aria-pressed'),'true')
    }
    await page.goto(base+'#home')
    await synced.waitFor()
    await rows.first().waitFor()
    assert.equal(await depth.count(),0)
    assert.equal(await rows.locator('[data-news-depth]').count(),0)
    const menu=btn('打开菜单')
    if(await menu.isVisible())await press(menu)
    await press(page.locator('.side').getByRole('button',{name:'财经新闻',exact:true}))
    await depth.waitFor()
    assert.deepEqual(await depth.locator('option').evaluateAll(els=>els.slice(1).map(o=>[o.value,o.label])),Object.entries(types))
    assert.equal(await rows.count(),await rows.locator('[data-news-depth]').count())
    await shot('list')
    await score.selectOption('5')
    const kinds=await rows.locator('[data-news-depth]').evaluateAll(els=>[...new Set(els.map(el=>el.dataset.newsDepth))])
    assert(kinds.includes('event') && kinds.length>=2,'five stars must not imply one type of evidence')
    await shot('five')
    await score.selectOption('0')
    const counts={}
    for(const [id,label] of Object.entries(types)){
      await depth.selectOption(id)
      const labels=await rows.locator('[data-news-depth]').allTextContents()
      assert(labels.every(value=>value===label))
      counts[id]=labels.length
      assert.equal(labels.length,await rows.count())
      await fits()
    }
    const asset=page.getByLabel('相关资产',{exact:true})
    const compare=page.locator('[data-news-window]')
    const covered=[]
    let verified=0
    async function checkStory(kind,name,term='',assets=['btc','eth']) {
      await depth.selectOption(kind)
      await query.fill(term)
      const target=rows.first(),url=await target.getAttribute('data-return')
      const day=new Date(await target.locator('time').getAttribute('datetime')).toISOString().slice(0,10)
      if(name==='pce')await shot('filter')
      await press(target)
      await asset.waitFor()
      assert.equal(await asset.inputValue(),'btc')
      if(kind!=='event') {
        assert.equal(await page.locator('.story + .storyMarket').count(),1)
        assert.match(await page.locator('.story').innerText(),/仅收录标题，全文待核验/)
      }
      for (const id of assets) {
        await asset.selectOption(id)
        await page.locator('[data-news-window="'+id+'"]').waitFor()
        assert((await compare.innerText()).includes(day+' UTC'))
        assert.match(await compare.innerText(),/不代表因果/)
        // A PCE report can share the chart window with unrelated CPI and
        // policy events. Check the actual plotted line, not an empty panel.
        const plot=page.locator('[data-story-plot] svg')
        if ((name==='pce' && id==='btc') || await page.locator('[data-story-plot]').count()) {
          await plot.waitFor()
          assert(await plot.locator('path[stroke]').evaluateAll(paths=>paths.some(path=>
            Number(path.getAttribute('stroke-width'))>1 && path.getBBox().width>0 && path.getTotalLength()>0
          )),name+' '+id+' daily series')
          assert.doesNotMatch((await plot.locator('text').allTextContents()).join(' '),/\d{2}-\d{2}\s+(?:事件|CPI)/)
        }
        const prices=new Map(market.series[id]?.points||[])
        for(const kind of ['before','across']){
          const interval=compare.locator('[data-interval="'+kind+'"]')
          const dates=await interval.locator('time').evaluateAll(els=>els.map(el=>el.dateTime))
          if(!dates.length){
            assert.match(await interval.innerText(),/暂缺/)
            assert.equal(await interval.locator('strong').count(),0)
            continue
          }
          const [from,to]=dates
          assert(from<to && from<day && (kind==='before'?to<day:to>day))
          const a=prices.get(from),b=prices.get(to)
          const change=Number((id==='us2y'?(b-a)*100:(b-a)/a*100).toFixed(2))
          const values=await interval.innerText()
          assert(values.includes(number(a)) && values.includes(number(b)))
          assert.equal(await interval.locator('strong').innerText(),(change>0?'+':'')+number(change||0)+(id==='us2y'?' bp':'%'))
          verified++
        }
        if(id==='btc' || (kind==='event' && id==='us2y')){
          await page.locator('.storyMarket').evaluate(el=>scrollBy(0,el.getBoundingClientRect().top-72))
          await shot(name+'-'+id)
        }
      }
      if(name==='pce') {
        await page.reload()
        await synced.waitFor()
        await page.locator('[data-news-window="eth"]').waitFor()
        assert.equal(await asset.inputValue(),'eth')
      }
      await page.goBack()
      await focus(url)
      assert.equal(await depth.inputValue(),kind)
      assert.equal(await query.inputValue(),term)
      await clear()
      covered.push(name)
    }
    await checkStory('event','event','',['btc','eth','us2y','gold'])
    assert(verified>0)
    await checkStory('release','pce','PCE')
    await checkStory('release','gdp','GDP, (')
    await checkStory('analysis','analysis')
    await checkStory('headline','headline')
    if(feed.items.some(item=>/Armstrong/i.test(item.raw))) {
      await query.fill('MSTR')
      assert.equal(await rows.filter({hasText:/Armstrong/i}).count(),0)
      await checkStory('headline','armstrong','Armstrong')
    }

    // Use a controlled second publication to move the selected URL over a
    // 16-row boundary without relying on a particular publisher's daily feed.
    const make=(i,raw='Bitcoin bulletin alpha '+i)=>({source:'CoinDesk',score:3,topic:'btc',
      title:raw,raw,url:'https://example.org/story/'+i,iso:new Date(now-(i+10)*60000).toISOString()})
    const items=[...Array.from({length:35},(_,i)=>make(i)),make(35,'Armstrong'),make(36,'MSTR'),
      make(37,'DeFi'),make(38,'deficit'),{...make(39,'Bulletin alpha'),score:2},{...make(40),source:'BEA'}]
    async function refresh(list,seconds) {
      const checked=new Date(now+seconds*1000).toISOString()
      fixture.set('news',{...feed,items:list,checked})
      fixture.setBuilt(checked)
      await page.clock.setFixedTime(Date.parse(checked)+1000)
      const changed=page.waitForResponse(async r=>r.url().startsWith(base+'store/news.json') && (await r.json()).checked===checked)
      await press(btn('同步缓存'))
      await changed
      await synced.waitFor()
    }
    await refresh(items,60)
    for(const [term,index] of [['MSTR',36],[' Armstrong ',35],['DeFi',37]]) {
      await query.fill(term)
      assert.deepEqual(await rows.evaluateAll(els=>els.map(el=>el.dataset.return)),[items[index].url])
    }
    await depth.selectOption('headline')
    await source.selectOption('CoinDesk')
    await score.selectOption('3')
    await press(btn('重要'))
    await query.fill('alpha')
    assert.equal(await rows.count(),touch?16:35)
    if(touch) {
      await press(page.locator('[data-more-news]'))
      await focus(items[16].url)
      assert.equal(await rows.count(),32)
    }
    const key=items[31].url,target=page.locator('.feed .newsline[data-return="'+key+'"]')
    await target.evaluate(el=>el.scrollIntoView({block:'center'}))
    const pos=await target.boundingBox()
    await press(target)
    await press(page.locator('.story').getByRole('button',{name:/返回财经新闻/}))
    await focus(key)
    assert(Math.abs((await target.boundingBox()).y-pos.y)<=2)
    await press(target)
    await page.locator('.story h1').waitFor()
    await refresh([make(-1),...items],120)
    await page.goBack()
    await focus(key)
    assert.equal(await rows.nth(32).getAttribute('data-return'),key)
    assert.equal(await rows.count(),36)
    assert.deepEqual(await Promise.all([depth,source,query,score].map(el=>el.inputValue())),['headline','CoinDesk','alpha','3'])
    assert.equal(await btn('重要').getAttribute('aria-pressed'),'true')
    await depth.selectOption('release')
    await page.locator('[data-news-empty]').waitFor()
    assert.equal(await rows.count(),0)
    await clear()
    if(touch) assert.equal(await rows.count(),16)
    else assert(await rows.count()>items.length)
    // The same published URL can be corrected while it is open. Do not
    // leave the old market comparison on a future or invalid dateline.
    await query.fill('Armstrong')
    await press(rows.first())
    await compare.waitFor()
    for(const [index,iso] of [new Date(now+86400000).toISOString(),'invalid'].entries()) {
      const corrected=make(35,'Armstrong update '+index)
      await refresh([{...corrected,iso}],180+index*60)
      await page.locator('.story h1').filter({hasText:corrected.raw}).waitFor()
      assert.equal(await page.locator('.storyMarket').count(),0)
    }
    assert.deepEqual(errors,[])
    console.log({width,kinds,counts,covered,verified,returned:true,touch})
  } finally {await page.close()}
}
try {
  for(const width of [320,390,1440])await run(width)
} finally {await browser.close()}

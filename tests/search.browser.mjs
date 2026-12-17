// Requires the audited public 68-series snapshot. Keep browser HTTP local to
// the test process; supplying the archived feed does not reread live sources.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {frozenMarketPayload,readFrozenMarket,rewriteFrozenMarketPayload} from './frozenMarketFixture.mjs'

const base='http://127.0.0.1/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const home=base+'#home'+query
const store=process.env.TIDAL_NAV_STORE || 'public/store'
const market=JSON.parse(readFileSync(join(store,'market.json')))
const html=readFileSync('public/index.html','utf8')
const embedded=readFrozenMarket(html)
const omitted=['mu','sndk','soxx']
const isOriginalCold=omitted.every(id=>!Object.hasOwn(embedded.series,id))
// Keep these regression cases meaningful even after a later embedded refresh.
const coldHTML=isOriginalCold ? html : (() => {
  const [kind,format,dates,keys,packed]=JSON.parse(frozenMarketPayload(html))
  const keptKeys=keys.filter(id=>!omitted.includes(id))
  const expected=structuredClone(embedded)
  for (const id of omitted) {
    delete packed.series[id]
    delete expected.series[id]
  }
  // Retain dates and existing run indices; only remove the three members.
  const cold=[kind,format,dates,keptKeys,packed]
  const output=rewriteFrozenMarketPayload(html,cold)
  const payload=frozenMarketPayload(output)
  assert.doesNotMatch(payload,/[<\u2028\u2029]/u)
  const roundTrip=JSON.parse(payload)
  assert.deepEqual(roundTrip,cold)
  assert.deepEqual(Object.keys(roundTrip[4].series),Object.keys(expected.series))
  assert.deepEqual(readFrozenMarket(output),expected)
  return output
})()

assert(market.series.sndk,'set TIDAL_NAV_STORE to the archived public snapshot with SNDK')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})

async function fixture(page,{mode,gate}={}) {
  await page.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))
  await page.route('**/*',async route=>{
    const url=route.request().url().split(/[?#]/)[0]
    if (url===base) return route.fulfill({body:mode ? coldHTML : html,contentType:'text/html; charset=utf-8'})
    if (url===base+'store/market.json' && mode) {
      if (mode==='unavailable') return route.fulfill({status:503})
      await gate
    }
    const file=url.slice(base.length+'store/'.length)
    if (url.startsWith(base+'store/') && /^(version|market|calendar|news|report)\.json$/.test(file))
      return route.fulfill({path:join(store,file),contentType:'application/json'})
    return route.abort()
  })
}

async function check(width) {
  const touch=width===390
  const profile={viewport:{width,height:touch?844:936},hasTouch:touch,isMobile:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai'}
  const page=await browser.newPage(profile)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.setDefaultTimeout(10000)
  await fixture(page)
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
  const fire=locator=>touch ? locator.tap() : locator.click()
  const active=async locator=>{
    await locator.waitFor()
    assert.equal(await locator.evaluate(el=>document.activeElement===el),true,String(locator))
  }
  const ready=()=>page.locator('.status:not([data-state=pending])').first().waitFor()
  const nav=async name=>{
    if(touch) await fire(button('打开菜单'))
    await fire(button(name,page.locator('.side')))
  }
  const launcher=button('搜索')
  const modal=page.getByRole('dialog',{name:'站内搜索'})
  const input=modal.getByRole('textbox',{name:'搜索资产、指标、新闻'})
  const result=path=>modal.locator('[data-search-target="'+path+'"]')
  const title=page.locator('.viewport [data-page-title]')
  const begin=async term=>{
    await fire(launcher)
    await active(input)
    await input.fill(term)
  }
  const primary=async path=>assert.equal(await modal.locator('.searchResult').first().getAttribute('data-search-target'),path)
  const asset=async (path,name)=>{
    await page.waitForURL(base+'#'+path+query)
    await modal.waitFor({state:'hidden'})
    await active(title)
    assert.equal(await title.textContent(),name)
  }
  const back=async()=>{
    assert.equal(await page.goBack(),null,'hash navigation does not replace the page document')
    await page.waitForURL(home)
    await active(launcher)
  }
  try {
    await page.goto(home)
    await ready()
    const reasoning=button(/^查看五维归因与反证 ↗/)
    assert.equal((await reasoning.textContent()).trim(),'查看五维归因与反证 ↗')
    for(const [term,id] of [['纳指','nasdaq'],['SNDK','sndk']]) {
      for(const mode of ['Enter','click']) {
        await begin(term)
        await primary('asset/'+id)
        const previous=await page.evaluate(()=>navigation.currentEntry.index)
        // A composition Enter updates the IME, not the application route.
        await input.dispatchEvent('keydown',{key:'Enter',isComposing:true})
        assert.equal(page.url(),home)
        await input.waitFor()
        if(mode==='Enter') await input.press('Enter')
        else await fire(result('asset/'+id))
        await asset('asset/'+id,market.series[id].name)
        assert.equal(await page.evaluate(()=>navigation.currentEntry.index),previous+1,'each selection pushes exactly one entry')
        await back()
      }
    }
    for (const [term,id] of [['BTC','btc'],['btc','btc'],['ETH','eth'],['IXIC','nasdaq'],['^IXIC','nasdaq'],['黄金','gold']]) {
      await begin(term)
      if (term!=='黄金') await primary('asset/'+id)
      const visible=await result('asset/'+id).evaluate(el=>{
        const b=el.getBoundingClientRect(), d=el.closest('dialog').getBoundingClientRect()
        return b.top>=d.top && b.bottom<=d.bottom && b.left>=d.left && b.right<=d.right
      })
      assert(visible,term+' should not require scrolling')
      if (term.toUpperCase()==='BTC') {
        assert.equal(await result('btc').count(),1)
        assert.equal(await result('asset/etf').count(),1)
      }
      await input.press('Escape')
      await modal.waitFor({state:'hidden'})
      await active(launcher)
    }
    await begin('纳指')
    assert.match(await result('asset/nasdaq').innerText(),/\^IXIC\s*·\s*综合指数/)
    assert.match(await result('asset/qqq').innerText(),/QQQ\s*·\s*ETF/)
    await fire(button('关闭搜索',modal));await modal.waitFor({state:'hidden'});await active(launcher)
    await launcher.press('Control+k')
    await active(input)
    assert.equal(await input.inputValue(),'')
    await input.fill('通胀')
    for (const id of ['cpi','corecpi','pce','corepce']) assert.equal(await result('atlas/'+id).count(),1)
    await input.fill('nothing-matched-887')
    assert.match(await modal.getByRole('status').innerText(),/没有匹配的记录/)
    await input.press('Enter')
    await active(input);assert.equal(page.url(),home)
    await input.fill('')
    await page.keyboard.press('Tab');await active(button('关闭搜索',modal))
    await page.keyboard.press('Tab');await active(result('home'))
    await page.keyboard.press('Enter')
    await modal.waitFor({state:'hidden'});assert.equal(page.url(),home)

    await begin('日本央行 BOJ')
    await fire(result('atlas/boj'))
    await page.waitForURL(base+'#atlas/boj'+query)
    await modal.waitFor({state:'hidden'})
    await active(title)
    assert.equal(await title.textContent(),'日本央行 BOJ')
    const list=page.locator('.ilist')
    assert.equal(await page.getByRole('main').count(),1)
    const selected=list.locator('button[aria-pressed=true]')
    const together=async expected=>{
      assert.equal((await selected.innerText()).split('\n')[0],expected)
      const fit=await selected.evaluate(el=>{
        const list=el.closest('.ilist'), viewport=list.getBoundingClientRect(), r=el.getBoundingClientRect()
        const top=document.querySelector('header.top').getBoundingClientRect().bottom
        const h=document.querySelector('#metric-heading').getBoundingClientRect()
        return r.top>=viewport.top-1 && r.right<=viewport.left+list.clientWidth+1 &&
          r.left>=viewport.left-1 && r.bottom<=viewport.top+list.clientHeight+1 &&
          h.top>=top-1 && h.bottom<=innerHeight && document.documentElement.scrollWidth<=innerWidth+1
      })
      assert(fit,'selected row and detail heading must be visible at '+width)
    }
    await together('日本央行 BOJ')
    assert(await list.evaluate(el=>el.scrollTop>0||el.scrollLeft>0))
    const filter=page.getByRole('textbox',{name:'筛选指标'})
    const count=page.locator('.metricFilterStatus p')
    const total=await list.getByRole('button').count()
    await filter.fill('纳指')
    assert.equal(await count.innerText(),'匹配 1 / 共 '+total+' 项')
    assert.match(await list.innerText(),/纳斯达克综合指数[\s\S]*IXIC/)
    await filter.fill('CPI')
    assert.equal(await count.innerText(),'匹配 2 / 共 '+total+' 项')
    await filter.fill('nothing-matched-887')
    assert.equal(await count.innerText(),'匹配 0 / 共 '+total+' 项')
    await page.getByText('未找到符合当前关键词或类别的指标。').waitFor()
    assert.equal(await title.textContent(),'日本央行 BOJ','filtering does not silently change the active metric')
    await fire(button('清空筛选'))
    await active(filter)
    assert.equal(await list.getByRole('button').count(),total)

    await filter.fill('黄金')
    await fire(list.getByRole('button',{name:'黄金'}))
    const share=base+'#atlas/gold'+query
    await page.waitForURL(share)
    assert.equal(await title.textContent(),'黄金')
    assert.equal(await filter.inputValue(),'黄金')
    await page.reload()
    await ready()
    assert.equal(await title.textContent(),'黄金')
    assert.equal(await filter.inputValue(),'黄金')
    await page.goBack()
    await page.waitForURL(base+'#atlas/boj'+query)
    assert.equal(await title.textContent(),'日本央行 BOJ')
    await fire(button('清空筛选'))
    await together('日本央行 BOJ')
    const another=await browser.newPage(profile)
    try {
      await fixture(another)
      await another.goto(share)
      assert.equal(await another.locator('#metric-heading').innerText(),'黄金')
      assert.equal(await another.getByRole('textbox',{name:'筛选指标'}).inputValue(),'')
      assert.equal(another.url(),share)
    } finally {await another.close()}

    await nav('数据与来源')
    const local=page.getByRole('textbox',{name:'筛选行情与指标'})
    const summary=page.locator('.sourceFilters p')
    const rows=page.locator('.srcRow')
    await local.fill('纳指')
    assert.equal(await summary.innerText(),'匹配 2 / 共 '+Object.keys(market.series).length+' 组')
    assert.match(await rows.locator('[data-return="source:nasdaq"]').innerText(),/纳斯达克综合[\s\S]*\^IXIC[\s\S]*综合指数/)
    assert.match(await rows.locator('[data-return="source:qqq"]').innerText(),/纳指 100 ETF[\s\S]*QQQ/)
    await local.fill('CPI')
    assert.equal(await rows.count(),2)
    await local.fill('nothing-matched-887')
    assert.equal(await rows.count(),0)
    assert.match(await summary.innerText(),/^匹配 0 \/ 共 /)
    await page.getByText('没有匹配的行情或指标。',{exact:false}).waitFor()
    await fire(button('清空筛选'))
    await active(local)
    assert.equal(await rows.count(),Object.keys(market.series).length)
    assert.deepEqual(errors,[])
    console.log(width+'px · S01–S06 focused browser paths passed; no cross-module coverage claimed')
  } finally {await page.close()}
}

async function checkCold(width,mode) {
  const touch=width===390
  const profile={viewport:{width,height:touch?844:936},hasTouch:touch,isMobile:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai'}
  const page=await browser.newPage(profile)
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  let release
  const gate=new Promise(resolve=>{release=resolve})
  await fixture(page,{mode,gate})
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
  const fire=locator=>touch ? locator.tap() : locator.click()
  const launcher=button('搜索')
  const modal=page.getByRole('dialog',{name:'站内搜索'})
  const input=modal.getByRole('textbox',{name:'搜索资产、指标、新闻'})
  const result=id=>modal.locator('[data-search-target="asset/'+id+'"]')
  const details=page.locator('.viewport h2')
  const active=async locator=>page.waitForFunction(el=>el===document.activeElement,await locator.elementHandle())
  const start=async term=>{
    await fire(launcher)
    await active(input)
    await input.fill(term)
  }
  const exact=async (id,missing)=>{
    assert.equal(await result(id).count(),1)
    assert.equal(await result(id).first().evaluate(el=>el.textContent.includes('本批暂无行情')),missing)
  }
  const missingDetail=async (id,code)=>{
    await page.waitForURL(base+'#asset/'+id+query)
    await modal.waitFor({state:'hidden'})
    assert.equal(await details.innerText(),code+' · 快照暂缺')
    await page.getByText('本批未收录此标的，暂无可核对的读数或变化。',{exact:true}).waitFor()
    await active(details)
  }
  const back=async()=>{
    await page.goBack()
    await page.waitForURL(home)
    await active(launcher)
  }
  try {
    const started=mode!=='unavailable' && page.waitForRequest(req=>req.url().split(/[?#]/)[0]===base+'store/market.json')
    await page.goto(home)
    if(mode==='unavailable') {
      await page.locator('.status[data-state="local"]').waitFor()
      await start('SNDK')
      await exact('sndk',true)
      assert.equal(await modal.locator('.searchResult').first().getAttribute('data-search-target'),'asset/sndk')
      await page.keyboard.press('Tab')
      await active(button('关闭搜索',modal))
      await page.keyboard.press('Tab')
      await active(result('sndk'))
      await page.keyboard.press('Enter')
      await missingDetail('sndk','SNDK')
      await back()
      for(const [id,code,alias] of [['mu','MU','美光'],['sndk','SNDK','闪迪']]) {
        await start(alias)
        await exact(id,true)
        await fire(result(id))
        await missingDetail(id,code)
        await back()
      }
      await start('ZXUNKNOWN924')
      assert.match(await modal.getByRole('status').innerText(),/没有匹配的记录/)
      await input.press('Enter')
      await active(input)
      assert.equal(page.url(),home)
      await input.press('Escape')
      await modal.waitFor({state:'hidden'})
      await active(launcher)
    } else {
      await started
      await start('SNDK')
      await exact('sndk',true)
      if(mode==='detail-handoff') {
        await input.press('Enter')
        await missingDetail('sndk','SNDK')
      }
      release()
      await page.locator('.status[data-state="synced"]').waitFor()
      if(mode==='result-handoff') {
        await exact('sndk',false)
        await active(input)
        await input.press('Enter')
        await page.waitForURL(base+'#asset/sndk'+query)
        await modal.waitFor({state:'hidden'})
      }
      const title=page.locator('.viewport [data-page-title]')
      assert.equal(await title.innerText(),market.series.sndk.name)
      await active(title)
      await back()
    }
    assert.deepEqual(errors,[])
    console.log(width+'px · S02–S03 '+mode+' '+(isOriginalCold?'original embedded':'controlled missing-series')+' snapshot')
  } finally {release();await page.close()}
}

// Real app navigation; selectively cancel only the exact same-document
// search push to model an interrupted visit, not ordinary history or writes.
async function checkSearchArrival(width,mode) {
  const touch=width===390
  const profile={viewport:{width,height:touch?844:936},hasTouch:touch,isMobile:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai'}
  const page=await browser.newPage(profile)
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await fixture(page)
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
  const click=locator=>touch ? locator.tap() : locator.click()
  const nav=async name=>{
    if(touch) await click(button('打开菜单'))
    await click(button(name,page.locator('.side')))
  }
  const news='#news'+query
  try {
    await page.goto(home)
    await page.waitForLoadState('load')
    await page.locator('.status:not([data-state=pending])').first().waitFor()
    await nav('财经新闻')
    await page.waitForURL(base+news)
    const original=page.locator('.feed .newsline').nth(14)
    await original.waitFor()
    const key=await original.getAttribute('data-return')
    assert.equal(typeof key,'string')
    assert(key.startsWith('http'))
    await click(original)
    await page.waitForURL(base+'#story/'+encodeURIComponent(key)+query)
    const article=page.url()
    await nav('市场总览')
    await page.waitForURL(home)
    await page.evaluate(({news,cancel})=>{
      assertSupported()
      function assertSupported(){
        if(document.readyState!=='complete'||typeof navigation.addEventListener!=='function')
          throw Error('Expected a fully loaded native Navigation API document')
      }
      const evidence={phase:'search',target:[],focus:[]}
      window.searchArrivalEvidence=evidence
      navigation.addEventListener('navigate',event=>{
        const same=new URL(event.destination.url).hash===news
        if(evidence.phase!=='search'||!same||event.navigationType!=='push'||!event.hashChange)return
        const can=event.destination.sameDocument&&event.cancelable
        if(cancel&&can)event.preventDefault()
        evidence.target.push({can,canceled:event.defaultPrevented,isTrusted:event.isTrusted})
      })
      document.addEventListener('focusin',event=>{
        const el=event.target
        evidence.focus.push({phase:evidence.phase,heading:el.matches('header.top h1'),
          key:el.dataset?.return||null,trusted:event.isTrusted})
      },true)
    },{news,cancel:mode==='canceled'})
    if(mode!=='ordinary'){
      await click(button('搜索'))
      const dialog=page.getByRole('dialog',{name:'站内搜索'})
      await dialog.getByRole('textbox',{name:'搜索资产、指标、新闻'}).fill('财经新闻')
      await click(dialog.locator('[data-search-target="news"]'))
      await dialog.waitFor({state:'hidden'})
      const expected=mode==='canceled'
      assert.deepEqual(await page.evaluate(()=>window.searchArrivalEvidence.target),
        [{can:true,canceled:expected,isTrusted:true}])
      if(!expected){
        await page.waitForURL(base+news)
        const heading=page.locator('header.top h1')
        assert.equal(await heading.innerText(),'财经新闻')
        assert.equal(await heading.evaluate(el=>el===document.activeElement),true)
        assert.deepEqual(errors,[])
        console.log(width+'px · S6 accepted native search focuses News once')
        return
      }
      assert.equal(page.url(),home)
    }
    await page.evaluate(()=>{window.searchArrivalEvidence.phase='ordinary-story-back'})
    await page.goBack()
    await page.waitForURL(article)
    await page.evaluate(()=>{window.searchArrivalEvidence.phase='ordinary-news-back'})
    await page.goBack()
    await page.waitForURL(base+news)
    await original.waitFor()
    // Sample the same painted turn as the ordinary return; the old takeover
    // happened immediately after the app briefly restored the correct card.
    const focus=await original.evaluate(async el=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      const b=el.getBoundingClientRect(),h=document.querySelector('header.top').getBoundingClientRect().bottom
      const hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)
      return {active:el===document.activeElement,visible:b.top>=h-1&&b.bottom<=innerHeight+1&&el.contains(hit),
        spot:history.state?.tidalSpot?.key}
    })
    assert.deepEqual(focus,{active:true,visible:true,spot:key})
    const trace=await page.evaluate(()=>window.searchArrivalEvidence.focus.filter(e=>e.phase==='ordinary-news-back'))
    assert(trace.some(e=>e.key===key&&e.trusted),'ordinary Back restored the actual card')
    assert(!trace.some(e=>e.heading),'ordinary Back never claimed search-only heading focus')
    assert.deepEqual(errors,[])
    console.log(width+'px · S6 '+mode+' native Back retains actual News card and reading position')
  } finally {await page.close()}
}

async function checkShortcutOwner(width,same) {
  const touch=width===390
  const profile={viewport:{width,height:touch?844:936},hasTouch:touch,isMobile:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai'}
  const page=await browser.newPage(profile)
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await fixture(page)
  const share=base+'#asset/mu'+query
  try {
    await page.goto(same?share:home)
    await page.locator('.status:not([data-state=pending])').first().waitFor()
    const opener=page.getByRole('button',{name:same?'90 期':'同步缓存',exact:true})
    const modal=page.getByRole('dialog',{name:'站内搜索'})
    const input=modal.getByRole('textbox',{name:'搜索资产、指标、新闻'})
    const title=page.locator('.viewport [data-page-title]')
    const original=page.url()
    const index=await page.evaluate(()=>navigation.currentEntry.index)
    const key=same?'Meta+k':'Control+k'
    await opener.press(key)
    await input.waitFor()
    assert.equal(await input.evaluate(el=>el===document.activeElement),true)
    await input.press('Escape')
    await modal.waitFor({state:'hidden'})
    assert.equal(await opener.evaluate(el=>el===document.activeElement),true,'Escape restores the actual shortcut opener')
    assert.equal(page.url(),original)
    assert.equal(await page.evaluate(()=>navigation.currentEntry.index),index)

    await opener.press(key)
    await input.waitFor()
    await input.fill('MU')
    const result=modal.locator('[data-search-target="asset/mu"]')
    await result.waitFor()
    if(touch)await result.tap()
    else await input.press('Enter')
    await page.waitForURL(share)
    await modal.waitFor({state:'hidden'})
    await title.waitFor()
    assert.equal(await title.innerText(),market.series.mu.name)
    assert.equal(await title.evaluate(el=>el===document.activeElement),true,'accepted search must focus the actual asset heading')
    assert.equal(await page.evaluate(()=>navigation.currentEntry.index),index+(same?0:1))
    assert.deepEqual(errors,[])
    console.log(width+'px · S7 '+key+' from real '+(same?'period':'sync')+' control; Escape restores it, selection focuses '+market.series.mu.name)
  } finally {await page.close()}
}

// Physical keyboard on both emulated viewports: compare the browser's
// committed old text against a result reached after the text already blurred.
async function checkCommittedSearchText(width) {
  const touch=width===390
  const profile={viewport:{width,height:touch?844:936},hasTouch:touch,isMobile:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai'}
  const page=await browser.newPage(profile)
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await fixture(page)
  const launcher=page.getByRole('button',{name:'搜索',exact:true})
  const dialog=page.getByRole('dialog',{name:'站内搜索'})
  const input=dialog.getByRole('textbox',{name:'搜索资产、指标、新闻'})
  const result=path=>dialog.locator('[data-search-target="'+path+'"]')
  try {
    for(const mode of ['direct','tab','erased']){
      await page.goto('about:blank')
      await page.goto(home)
      await page.locator('.status:not([data-state=pending])').first().waitFor()
      const original=await page.evaluate(()=>navigation.currentEntry.index)
      if(touch)await launcher.tap()
      else await launcher.click()
      await input.waitFor()
      await input.evaluate(el=>{
        const trace={phase:'editing',events:[]}
        window.searchCommitTrace=trace
        for(const type of ['input','change','blur'])
          document.addEventListener(type,e=>{
            if(e.target===el)trace.events.push({phase:trace.phase,type,value:el.value,isTrusted:e.isTrusted})
          },true)
      })
      await input.pressSequentially('SNDK')
      assert.equal(await input.inputValue(),'SNDK')
      if(mode==='erased'){
        await input.press('Control+a')
        await input.press('Backspace')
        assert.equal(await input.inputValue(),'')
        assert.equal(await dialog.locator('.searchResult').first().getAttribute('data-search-target'),'home')
      } else assert.equal(await dialog.locator('.searchResult').first().getAttribute('data-search-target'),'asset/sndk')
      if(mode==='tab'){
        await input.press('Tab')
        await page.keyboard.press('Tab')
        assert.equal(await result('asset/sndk').evaluate(el=>el===document.activeElement),true)
      }
      await page.evaluate(()=>{window.searchCommitTrace.phase='selection'})
      await page.keyboard.press('Enter')
      await dialog.waitFor({state:'hidden'})
      await page.waitForURL(mode==='erased'?home:base+'#asset/sndk'+query)
      const title=page.locator(mode==='erased'?'header.top h1':'.viewport [data-page-title]')
      await title.waitFor()
      assert.equal(await title.innerText(),mode==='erased'?'全球市场总览':market.series.sndk.name)
      assert.equal(await title.evaluate(el=>el===document.activeElement),true,'focus reaches the selected true heading')
      assert.equal(await page.evaluate(()=>navigation.currentEntry.index),original+(mode==='erased'?0:1))
      const events=await page.evaluate(()=>window.searchCommitTrace.events)
      const changes=events.filter(e=>e.type==='change')
      assert(events.some(e=>e.type==='input'&&e.isTrusted&&e.value==='SNDK'))
      if(mode!=='erased'){
        assert.deepEqual(changes,[{phase:mode==='tab'?'editing':'selection',type:'change',value:'SNDK',isTrusted:true}])
        assert(events.indexOf(changes[0])<events.findIndex(e=>e.type==='blur'),'observed text commit precedes its native blur')
      }
      console.log(width+'px · S8 '+mode+' observed native commits '+JSON.stringify(changes))
    }
    assert.deepEqual(errors,[])
  } finally {await page.close()}
}

// Start on the real audit address and traverse physical input from the
// actual deep Home control, not from .focus() or a manually seeded history.
async function checkReasoningReturn(width) {
  const touch=width===390
  const profile={viewport:{width,height:touch?844:1024},hasTouch:touch,isMobile:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai'}
  const page=await browser.newPage(profile)
  page.setDefaultTimeout(10000)
  await fixture(page)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const click=loc=>touch?loc.tap():loc.click()
  const cta=page.getByRole('button',{name:'查看五维归因与反证 ↗ · 比特币详细分析',exact:true})
  const next=page.locator('.viewport .graph').getByRole('button',{name:'展开推演 ↗',exact:true})
  const siteBack=page.getByRole('button',{name:'← 返回市场总览',exact:true})
  const modal=page.getByRole('dialog',{name:'站内搜索'})
  const editor=modal.getByRole('textbox',{name:'搜索资产、指标、新闻'})
  const key='home:factor-analysis', destination=base+'#btc'+query
  const afterPaint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const here=()=>page.evaluate(()=>({
    // A replaceState used to store the CTA changes entry.id, not the slot key.
    slot:navigation.currentEntry.key,index:navigation.currentEntry.index,entry:history.state?.tidalEntry,
    source:history.state?.tidalFrom?.entry,spot:history.state?.tidalSpot?.key,
  }))
  const sample=loc=>loc.evaluate(el=>{
    const b=el.getBoundingClientRect(), h=document.querySelector('header.top').getBoundingClientRect().bottom
    return {active:document.activeElement===el,y:scrollY,top:b.top,bottom:b.bottom,
      visible:b.top>=h-1 && b.bottom<=innerHeight+1 && el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))}
  })
  try {
    const results=[]
    for(const activation of ['pointer','keyboard'])for(const back of ['native','in-page']){
      await page.goto('about:blank')
      await page.goto(home)
      await page.locator('.status:not([data-state=pending])').first().waitFor()
      await cta.waitFor()
      assert.equal(await cta.count(),1)
      const original=await here()
      const beforeWriteId=await page.evaluate(()=>navigation.currentEntry.id)
      if(activation==='keyboard'){
        for(let n=0;n<170 && !await cta.evaluate(el=>el===document.activeElement);n++)await page.keyboard.press('Tab')
        assert((await sample(cta)).active,'real Tab reaches the named CTA')
      }else await cta.scrollIntoViewIfNeeded()
      await afterPaint()
      const before=await sample(cta)
      assert(before.visible&&before.y>200,'source is a readable deep Home control')
      if(activation==='keyboard')await page.keyboard.press('Enter')
      else await click(cta)
      await page.waitForURL(destination)
      assert.match(await page.locator('header.top h1').innerText(),/比特币/)
      const arrived=await here()
      assert.equal(arrived.index,original.index+1,'one actual history entry')
      assert.notEqual(arrived.slot,original.slot)
      assert.equal(arrived.source,original.entry)
      const sourceAfterWrite=await page.evaluate(slot=>{
        const source=navigation.entries().find(row=>row.key===slot)
        return source && {id:source.id,index:source.index,url:source.url}
      },original.slot)
      assert(sourceAfterWrite?.id,'the original source slot remains in browser history')
      assert.equal(sourceAfterWrite.index,original.index)
      assert.equal(sourceAfterWrite.url,home)
      await siteBack.waitFor()
      if(back==='native')assert.equal(await page.goBack(),null)
      else await click(siteBack)
      await page.waitForURL(home)
      await page.waitForFunction(anchor=>document.activeElement?.dataset.return===anchor,key)
      await afterPaint()
      const landed=await sample(cta)
      const visit=await here()
      const returnedId=await page.evaluate(()=>navigation.currentEntry.id)
      assert.deepEqual(visit,{...original,spot:key},'return to the original Home entry, not a duplicate')
      assert(landed.active&&landed.visible&&landed.y>200,'restore the exact visible source CTA')
      assert(Math.abs(landed.top-before.top)<=2 && Math.abs(landed.bottom-before.bottom)<=2,
        'preserve the CTA screen position '+JSON.stringify({before,landed}))

      // The real CTA is now the keyboard shortcut's opener, not BODY.
      const returned=await cta.elementHandle()
      await page.keyboard.press(back==='native'?'Control+k':'Meta+k')
      await editor.waitFor()
      assert(await editor.evaluate(el=>document.activeElement===el))
      await page.keyboard.type('zzzz-not-a-real-series-123')
      assert.match(await modal.getByRole('status').innerText(),/没有匹配/)
      await page.keyboard.press('Enter')
      assert.equal(page.url(),home)
      assert(await modal.isVisible(),'Enter without a result leaves search open')
      await page.keyboard.press('Escape')
      await modal.waitFor({state:'hidden'})
      await afterPaint()
      assert(await returned.evaluate(el=>el.isConnected&&document.activeElement===el),'Esc restores the same live opener')
      const afterEscape=await sample(cta)
      assert(afterEscape.visible&&Math.abs(afterEscape.y-landed.y)<=1,'Esc does not disturb the reader scroll')
      assert.deepEqual(await here(),visit)

      await page.keyboard.press('Tab')
      await afterPaint()
      const adjacent=await sample(next)
      assert(adjacent.active&&adjacent.visible&&adjacent.y>200,'next Tab stays in reading flow at the adjacent graph')
      await page.keyboard.press('Shift+Tab')
      await afterPaint()
      const previous=await sample(cta)
      assert(previous.active&&previous.visible&&previous.y>200,'reverse Tab restores the adjacent analysis control')
      assert.deepEqual(await here(),visit)
      await returned.dispose()
      const measured={activation,back,homeIndex:visit.index,scroll:[before.y,landed.y,afterEscape.y,adjacent.y,previous.y],
        targetTop:[before.top,landed.top,afterEscape.top],returnedKey:visit.spot,slot:visit.slot,
        objectIds:{beforeWrite:beforeWriteId,afterWrite:sourceAfterWrite.id,afterReturn:returnedId}}
      results.push(measured)
      console.log(width+'px · S9 true flow '+JSON.stringify(measured))
    }
    await page.goto('about:blank')
    await page.goto(destination)
    await page.locator('.status:not([data-state=pending])').first().waitFor()
    assert.equal(await siteBack.count(),0,'direct BTC shares must not invent a Home origin')
    assert.deepEqual(errors,[])
    assert.equal(results.length,4)
    console.log(width+'px · S9 four CTA routes and direct BTC control passed')
  } finally {await page.close()}
}

try {
  for(const width of [1440,390]) {
    if(process.argv.includes('--reasoning-only')){await checkReasoningReturn(width);continue}
    if(!process.argv.includes('--cold-only')) await check(width)
    for(const mode of ['unavailable','result-handoff','detail-handoff']) await checkCold(width,mode)
    if(!process.argv.includes('--cold-only'))
      for(const mode of ['ordinary','canceled','accepted']) await checkSearchArrival(width,mode)
    if(!process.argv.includes('--cold-only'))
      for(const same of [false,true]) await checkShortcutOwner(width,same)
    if(!process.argv.includes('--cold-only')) await checkCommittedSearchText(width)
    if(!process.argv.includes('--cold-only')) await checkReasoningReturn(width)
  }
}
finally {await browser.close()}

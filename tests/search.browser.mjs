// Requires the audited public 68-series snapshot. Keep browser HTTP local to
// the test process; supplying the archived feed does not reread live sources.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'

const base='http://127.0.0.1/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const home=base+'#home'+query
const store=process.env.TIDAL_NAV_STORE || 'public/store'
const market=JSON.parse(readFileSync(join(store,'market.json')))
const html=readFileSync('public/index.html','utf8')
const marketTag=/<script id="tidal-market" type="application\/json">([\s\S]*?)<\/script>/
const embedded=JSON.parse(html.match(marketTag)[1])
const omitted=['mu','sndk','soxx']
const isOriginalCold=omitted.every(id=>!Object.hasOwn(embedded.series,id))
// Keep these regression cases meaningful even after a later embedded refresh.
const coldHTML=isOriginalCold ? html : html.replace(marketTag,(tag,json)=>{
  const copy=JSON.parse(json)
  for (const id of omitted) delete copy.series[id]
  return tag.replace(json,JSON.stringify(copy))
})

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

try {
  for(const width of [1440,390]) {
    if(!process.argv.includes('--cold-only')) await check(width)
    for(const mode of ['unavailable','result-handoff','detail-handoff']) await checkCold(width,mode)
  }
}
finally {await browser.close()}

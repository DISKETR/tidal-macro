// Isolated browser acceptance for the exact native history entry and row.
// Uses only this revision's public files, aborts all other requests.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'

const base='https://atlas-return.invalid/tidal-macro/', q='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const names=['index.html','store/version.json','store/market.json','store/news.json','store/calendar.json','store/report.json']
const bytes=new Map(await Promise.all(names.map(async name=>[name,await readFile('public/'+name)])))
const v=JSON.parse(bytes.get('store/version.json'))
const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--disable-background-networking','--disable-dev-shm-usage']})
const path=url=>new URL(url).hash.split('?')[0]
const navigation=page=>page.evaluate(()=>({key:globalThis.navigation?.currentEntry?.key,appKey:history.state?.tidalEntry,
  hash:location.hash,active:document.activeElement?.dataset.return??null,
  scrollTop:document.querySelector('.ilist')?.scrollTop,scrollLeft:document.querySelector('.ilist')?.scrollLeft,
  view:history.state?.tidalView??null}))
const waitPath=(page,want)=>page.waitForURL(u=>path(u)===want)
const settled=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
try{
  for(const width of [1440,390]){
    const ctx=await b.newContext({viewport:{width,height:width===390?844:960},hasTouch:width===390,isMobile:width===390,serviceWorkers:'block',locale:'zh-CN'})
    await ctx.route('**/*',r=>{
      const url=r.request().url(),name=new URL(url).pathname.slice('/tidal-macro/'.length)||'index.html'
      return url.startsWith(base)&&bytes.has(name)
        ? r.fulfill({body:bytes.get(name),contentType:name.endsWith('.html')?'text/html; charset=utf-8':'application/json'})
        : r.abort()
    })
    try{
      const p=await ctx.newPage()
      await p.clock.setFixedTime(new Date(Date.parse(v.built)+1000))
      const atlas=p.getByRole('complementary',{name:'指标库'}),filter=atlas.getByRole('textbox',{name:'筛选指标'})
      const group=atlas.getByRole('combobox',{name:'指标类别'})
      const list=atlas.locator('.ilist')
      const pick=id=>list.locator('[data-return="atlas-row:'+id+'"]')
      const open=async id=>{
        const row=pick(id);await row.waitFor();await row.focus()
        assert(await row.evaluate(e=>document.activeElement===e))
        const before=await navigation(p)
        await row.press('Enter');await waitPath(p,'#atlas/'+id)
        assert.equal(await row.getAttribute('aria-pressed'),'true')
        return before
      }
      const returnTo=async (before,id)=>{
        await p.goBack({waitUntil:'commit'});await p.waitForURL(u=>u.hash===before.hash)
        const row=pick(id);await row.waitFor()
        await p.waitForFunction(e=>document.activeElement===e,await row.elementHandle())
        await settled(p)
        const after=await navigation(p)
        assert.equal(after.key,before.key);assert.equal(after.appKey,before.appKey)
        assert.equal(after.active,'atlas-row:'+id)
        assert.deepEqual(after.view,before.view)
        assert(Math.abs(after.scrollTop-before.scrollTop)<=1,'vertical list scroll changed')
        assert(Math.abs(after.scrollLeft-before.scrollLeft)<=1,'horizontal list scroll changed')
        await p.keyboard.press('Tab')
        assert(!await filter.evaluate(e=>document.activeElement===e),'Tab restarted at the filter')
      }

      await p.goto(base+'#atlas'+q,{waitUntil:'domcontentloaded'})
      await group.selectOption('通货膨胀');await filter.fill('CPI')
      const filtered=await open('corecpi')
      await returnTo(filtered,'corecpi')
      assert.equal(await group.inputValue(),'通货膨胀');assert.equal(await filter.inputValue(),'CPI')
      assert.equal(await pick('cpi').getAttribute('aria-pressed'),'true','Back changed the selected detail')

      await p.goto(base+'#atlas/cpi'+q,{waitUntil:'domcontentloaded'})
      await group.selectOption('通货膨胀')
      await filter.fill('')
      const one=await open('ppi'), two=await open('corecpi')
      await returnTo(two,'corecpi')
      assert.equal(await pick('ppi').getAttribute('aria-pressed'),'true')
      await returnTo(one,'ppi')
      assert.equal(await pick('cpi').getAttribute('aria-pressed'),'true')
      await p.goForward({waitUntil:'commit'});await waitPath(p,'#atlas/ppi')
      await settled(p)
      assert.notEqual((await navigation(p)).active,'atlas-row:corecpi','Forward acted like an Atlas Back')

      await p.goto(base+'#atlas/cpi'+q,{waitUntil:'domcontentloaded'})
      const long=await open('trends')
      await returnTo(long,'trends')

      await p.goto(base+'#atlas/cpi'+q,{waitUntil:'domcontentloaded'})
      const first=await open('ppi')
      await open('corecpi')
      await p.evaluate(()=>history.go(-2))
      await p.waitForURL(u=>u.hash===first.hash);await settled(p)
      const skipped=await navigation(p);assert.equal(skipped.appKey,first.appKey)
      assert.notEqual(skipped.active,'atlas-row:ppi','a multi-entry jump invented the skipped source')

      await p.goto(base+'#atlas/gold'+q,{waitUntil:'domcontentloaded'})
      await p.locator('.atlasDetail [data-page-title]').filter({hasText:'黄金'}).waitFor()
      await settled(p)
      assert.equal((await navigation(p)).active,null,'direct share invented a list origin')
      console.log(width+'px · exact Atlas row on Back; group/search/selection/scroll retained; skipped/Forward/direct did not invent a return')
    }finally{await ctx.close()}
  }
}finally{await b.close()}

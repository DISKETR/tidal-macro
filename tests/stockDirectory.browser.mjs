import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {chromium} from 'playwright'
import {STOCK_CODES,STOCK_DIRECTORY} from '../ui/stockDirectory.js'

const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
const folder='/tidal-macro/', markers=['market','news','calendar','report','version']
const firstParty=new Set([folder,...markers.map(k=>folder+'store/'+k+'.json')])
const store=Object.fromEntries(markers.map(k=>[k,execFileSync('git',['show','HEAD:public/store/'+k+'.json'],{maxBuffer:5_000_000})]))
const privateHtml=html.replace('<head>','<head><meta name="tidal-watchlist-mode" content="private-v1">')
assert.notEqual(privateHtml,html)
const privatePath='/private-test/'
const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1')
  if(u.pathname===folder||u.pathname===privatePath){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
    return res.end(u.pathname===folder?html:privateHtml)
  }
  const m=/^\/(?:tidal-macro|private-test)\/store\/(market|news|calendar|report|version)\.json$/.exec(u.pathname)
  if(m){res.writeHead(200,{'Content-Type':'application/json'});return res.end(store[m[1]])}
  if(u.pathname==='/api/v1/watchlist'){res.writeHead(200,{'Content-Type':'application/json'});return res.end('{"version":1,"symbols":[]}')}
  res.writeHead(404);res.end()
})
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
const origin='http://127.0.0.1:'+server.address().port
const home='#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
async function checkNavigation(nav,stockTitle) {
  const groups=await nav.evaluate(n=>[...n.children].map(el=>[
    el.querySelector('small')?.textContent,...[...el.querySelectorAll('button')].map(b=>b.textContent)
  ]))
  assert.deepEqual(groups,[
    ['交易工作台','市场总览','研究跟踪','每日研报','财经新闻','经济日历'],
    ['市场行情',stockTitle,'全球市场','比特币分析'],
    ['宏观分析','美联储政策','跨市场联动','事件传导图'],
    ['研究与复盘','历史复盘','交易学习','宏观指标库'],
    ['系统','数据与来源']
  ])
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE||process.env.CHROMIUM_PATH||undefined,headless:true,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
const widths=process.argv.length>2?process.argv.slice(2).map(Number):[320,390,1440]
const records=[]
try{
  for(const width of widths){
    const touch=width<600,ctx=await browser.newContext({viewport:{width,height:844},hasTouch:touch,isMobile:touch,serviceWorkers:'block'})
    const log=[],errors=[],official=STOCK_DIRECTORY.find(x=>x.symbol==='000660.KS').url
    let permittedIntent=false
    await ctx.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url())
      log.push({path:u.pathname,url:req.url(),external:u.origin!==origin,method:req.method(),type:req.resourceType()})
      if(u.origin===origin&&(firstParty.has(u.pathname)||u.pathname===privatePath||
         u.pathname.startsWith(privatePath+'store/')||u.pathname==='/api/v1/watchlist'))return route.continue()
      if(permittedIntent&&req.url()===official&&req.isNavigationRequest()){
        assert.equal(req.headers().referer,undefined)
        return route.fulfill({status:200,contentType:'text/html',body:'<title>Intercepted official link</title><p id="stock-link-fixture">Local gate; no external transfer</p>'})
      }
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',socket=>{log.push({socket:socket.url()});socket.close()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(6500)
    p.on('pageerror',e=>errors.push(e.message))
    const summary=async hash=>{
      // A same-document hash change intentionally keeps the existing
      // snapshot refresh alive. Compare two independently loaded documents.
      await p.goto('about:blank')
      log.length=0
      const version=p.waitForResponse(q=>q.url().includes('/store/version.json'),{timeout:2200})
      await p.goto(origin+folder+hash)
      if(hash==='#stocks')await p.locator('[data-stock-code]').first().waitFor()
      else await p.getByRole('heading',{name:'外部查证入口'}).waitFor()
      await version
      await p.waitForTimeout(700)
      const requests=log.slice()
      assert.ok(requests.every(x=>!x.socket&&!x.external&&firstParty.has(x.path)&&x.method==='GET'), JSON.stringify(requests))
      return new Set(requests.filter(x=>x.path.includes('/store/')).map(x=>x.path))
    }
    const oldNetwork=await summary('#sources'),newNetwork=await summary('#stocks')
    assert.deepEqual([...newNetwork].sort(),[...oldNetwork].sort())
    const section=p.locator('.stock-directory-list-page')
    const caption=section.locator('.sip-caption')
    await caption.waitFor()
    assert.match(await caption.innerText(),/(历史|延迟)快照[\s\S]*Alpaca[\s\S]*非实时/)
    assert.equal(await section.locator('img.sip-quote').count(),Number((await caption.innerText()).match(/(\d+) 个标的有价格/)[1]))
    const rows=await section.locator('[data-stock-code]').evaluateAll(els=>els.map(el=>el.dataset.stockCode))
    assert.deepEqual(rows,STOCK_CODES)
    assert.equal(await section.locator('.stock-dir-open').count(),STOCK_DIRECTORY.length)
    assert.equal(await section.locator('a').count(),0) // official links live on the issuer tab
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    const launcher=p.locator('#global-search')
    const modal=p.getByRole('dialog',{name:'站内搜索'})
    assert.equal(await section.locator('input[type="search"]').count(),0)
    assert.ok((await launcher.boundingBox()).height>=44)
    async function filterBy(term){
      await launcher.click()
      await modal.getByRole('textbox').fill(term)
      await modal.getByRole('button',{name:'筛选股市列表'}).click()
      await modal.waitFor({state:'hidden'})
    }
    if(process.env.STOCKS_PROOF_DIR&&[390,1440].includes(width)){
      const q=await section.boundingBox()
      const x=Math.max(0,Math.floor(q.x)),y=Math.max(0,Math.floor(q.y))
      await p.screenshot({path:process.env.STOCKS_PROOF_DIR+'/directory-'+width+'.png',animations:'disabled',
        clip:{x,y,width:Math.min(Math.floor(q.width),width-x),height:Math.min(Math.floor(q.height),844-y)}})
    }
    await filterBy('ｎｖｄａ')
    assert.equal(await section.locator('[data-stock-code]').count(),1)
    const clear=section.getByRole('button',{name:'清除筛选 ｎｖｄａ'})
    await clear.press('Enter')
    await p.waitForFunction(()=>document.activeElement.id==='global-search')
    assert.equal(await section.locator('[data-stock-code]').count(),STOCK_DIRECTORY.length)
    await launcher.click()
    await modal.getByRole('textbox',{name:'搜索股票或站内内容'}).fill('不存在的股票')
    assert.match(await modal.getByRole('status').textContent(),/没有匹配/)
    assert.equal(await modal.locator('.stock-apply-filter').count(),0)
    await modal.getByRole('button',{name:'关闭搜索'}).click()
    await modal.waitFor({state:'hidden'})
    assert.equal(await section.locator('[data-stock-code]').count(),STOCK_DIRECTORY.length)
    await filterBy('海力士')
    assert.deepEqual(await section.locator('[data-stock-code]').evaluateAll(els=>els.map(e=>e.dataset.stockCode)),['000660.KS','SKHY'])
    assert.equal(new URL(p.url()).hash,'#stocks')
    await p.reload({waitUntil:'domcontentloaded'})
    // A full reload clears ephemeral search; in-page back/forward restores it.
    assert.equal(await section.locator('.stock-query').count(),0)
    assert.equal(await section.locator('[data-stock-code]').count(),STOCK_DIRECTORY.length)
    await filterBy('海力士')
    const stock=section.getByRole('button',{name:'查看 000660.KS 站内资料',exact:true})
    const detail=p.locator('.stock-dir-detail')
    const back=p.getByRole('button',{name:/^(← )?返回股市目录$/})
    async function assertDetails(){
      await detail.waitFor()
      assert.equal(new URL(p.url()).hash,'#market-stock?symbol=000660.KS')
      await detail.getByRole('heading',{level:1,name:/000660\.KS.*海力士/}).waitFor()
      await detail.getByRole('tab',{name:'价格',exact:true}).click()
      assert.match(await detail.innerText(),/不支持韩国 000660 普通股/)
      assert.equal(await detail.locator('iframe,canvas').count(),0)
      await detail.getByRole('tab',{name:'信息',exact:true}).click()
      assert.match(await detail.locator('.stock-dir-detail-facts').innerText(),/KRX.*KOSPI/s)
      await detail.getByRole('tab',{name:'公司',exact:true}).click()
      assert.equal(await detail.getByRole('link',{name:'查看 000660.KS 官方资料（新标签页）',exact:true}).getAttribute('href'),official)
      assert.equal(await detail.getByRole('link',{name:/发行人收盘资料/}).getAttribute('href'),'https://www.skhynix.com/ir/UI-FR-IR01/')
      assert.equal(await detail.getByRole('link',{name:/发行人股价走势/}).getAttribute('href'),'https://www.skhynix.com/ir/UI-FR-IR02/')
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    }
    async function assertReturned(){
      await section.waitFor()
      assert.equal(new URL(p.url()).hash,'#stocks')
      assert.equal(await section.locator('.stock-query span').first().textContent(),'海力士')
      assert.deepEqual(await section.locator('[data-stock-code]').evaluateAll(xs=>xs.map(x=>x.dataset.stockCode)),['000660.KS','SKHY'])
      await p.waitForFunction(()=>document.activeElement?.dataset.return==='public-stock-directory:000660.KS')
      assert.ok(await stock.evaluate(e=>{
        const r=e.getBoundingClientRect(), bar=document.querySelector('header.top').getBoundingClientRect()
        return r.top>=bar.bottom&&r.bottom<=innerHeight
      }))
    }
    const pathLog=log.length
    if(touch)await stock.tap();else{await stock.focus();await p.keyboard.press('Enter')}
    await assertDetails()
    if(process.env.STOCKS_PROOF_DIR&&[390,1440].includes(width))
      await detail.screenshot({path:process.env.STOCKS_PROOF_DIR+'/static-stock-detail-'+width+'.png',animations:'disabled'})
    await p.goBack()
    await assertReturned()
    await p.goForward()
    await assertDetails()
    if(touch)await back.tap();else await back.click()
    await assertReturned()
    assert.ok(log.slice(pathLog).every(x=>!x.external&&!x.socket&&firstParty.has(x.path)))
    await p.goto(origin+folder+'#market-stock?symbol=000660.KS')
    await assertDetails()
    // Fulfil only the Korean issuer link clicked by the browser, entirely in memory.
    const link=detail.getByRole('link',{name:'查看 000660.KS 官方资料（新标签页）',exact:true})
    assert.deepEqual(await link.evaluate(el=>[el.target,el.rel,el.referrerPolicy]),['_blank','noopener noreferrer','no-referrer'])
    assert.equal(await link.getAttribute('aria-label'),'查看 000660.KS 官方资料（新标签页）')
    assert.ok((await link.boundingBox()).height>=44)
    await link.evaluate(a=>{
      a.addEventListener('click',e=>{window.__stockTestClick={trusted:e.isTrusted,href:a.href}}, {once:true})
    })
    permittedIntent=true
    const opening=p.waitForEvent('popup',{timeout:6500}).catch(()=>null)
    if(touch)await link.tap();else await link.click()
    const popup=await opening
    assert.deepEqual(await p.evaluate(()=>window.__stockTestClick),{trusted:true,href:official})
    if(!popup)console.error(JSON.stringify({errors,log}))
    assert.ok(popup,'native official-link popup was not created')
    await popup.locator('#stock-link-fixture').waitFor({timeout:6500})
    assert.equal(popup.url(),official)
    assert.equal(log.filter(x=>x.external).at(-1).url,official)
    assert.equal(log.filter(x=>x.external).length,1)
    await popup.close()
    permittedIntent=false
    await p.goto(origin+folder+'#market-stock?symbol=NVDA')
    await detail.getByRole('heading',{name:/NVDA/}).waitFor()
    await detail.locator('img.sip-chart').waitFor()
    assert.match(await detail.locator('.sip-date').innerText(),/非实时/)
    for(const label of ['1 分','15 分','1 小时','4 小时']){
      const period=detail.getByRole('button',{name:label,exact:true})
      await period.click()
      assert.equal(await period.getAttribute('aria-pressed'),'true')
      assert.match(await detail.locator('img.sip-chart').getAttribute('src'),/^data:image\/webp;base64,/)
    }
    assert.equal(await detail.locator('iframe,canvas').count(),0)
    await p.goto(origin+folder+'#market-stock?symbol=SKHY')
    await detail.getByRole('heading',{name:/SKHY/}).waitFor()
    assert.equal(await detail.getByRole('link',{name:/发行人收盘资料|发行人股价走势/}).count(),0)
    await detail.getByRole('tab',{name:'信息',exact:true}).click()
    assert.match(await detail.locator('.stock-dir-detail-facts').innerText(),/Nasdaq.*ADS/s)
    await p.goto(origin+folder+'#market-stock?symbol=__proto__')
    await detail.getByRole('heading',{name:'目录未收录该代码'}).waitFor()
    assert.equal(await detail.getByRole('link').count(),0)
    if(touch)await back.tap();else await back.click()
    await section.waitFor()
    assert.equal(new URL(p.url()).hash,'#stocks')

    await p.goto(origin+folder+home)
    assert.equal(new URL(p.url()).hash,home)
    const menu=p.getByRole('button',{name:'打开菜单',exact:true})
    if(touch)await menu.tap()
    const nav=p.getByRole('navigation',{name:'主要导航'})
    await checkNavigation(nav,'股市')
    const navStocks=nav.getByRole('button',{name:'股市',exact:true})
    if(touch)await navStocks.tap();else await navStocks.click()
    await section.waitFor()
    assert.equal(new URL(p.url()).hash,'#stocks')
    await p.goBack()
    assert.equal(new URL(p.url()).hash,home)
    assert.notEqual(await p.evaluate(()=>document.activeElement?.tagName),'INPUT')
    await p.goForward()
    assert.equal(new URL(p.url()).hash,'#stocks')
    assert.equal(await section.locator('[data-stock-code]').count(),30)
    assert.deepEqual(errors,[])
    assert.equal(log.filter(x=>x.socket||x.path?.startsWith('/api/v1/')).length,0)
    records.push({width,rows:30,sameOriginShell:[...newNetwork],thirdPartyOnDirect:0,apiOnDirect:0,nativeBack:home,
      nativeForward:'#stocks',details:'000660.KS, native Back/Forward, explicit return and result focus',officialIntent:'000660.KS fulfilled inside the test; no referrer or outbound network'})
    await ctx.close()
  }
  const checked=await browser.newContext({viewport:{width:1440,height:844},serviceWorkers:'block'})
  const paths=[]
  await checked.route('**/*',route=>{
    const u=new URL(route.request().url());paths.push(u.pathname)
    return u.origin===origin?route.continue():route.abort('blockedbyclient')
  })
  await checked.routeWebSocket('**/*',socket=>socket.close())
  const p=await checked.newPage()
  await p.goto(origin+privatePath+'#watchlist')
  await p.getByRole('heading',{name:'我的自选',exact:true}).waitFor()
  await checkNavigation(p.getByRole('navigation',{name:'主要导航'}),'自选股')
  assert.equal(await p.getByRole('navigation',{name:'主要导航'}).getByRole('button',{name:'股市',exact:true}).count(),0)
  assert.ok(paths.includes('/api/v1/watchlist'))
  records.push({privateExistingRoute:'#watchlist',privateListStubRead:true,newNavCount:0})
  await checked.close()
  console.log(JSON.stringify(records,null,2))
}finally{
  await browser.close()
  await new Promise(ok=>server.close(ok))
}

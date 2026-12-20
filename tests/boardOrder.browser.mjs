import {dailyRequest} from './dailyRequest.mjs'
// Exercise the public route shell offline, including keyboard search, touch,
// same-visit in-place symbol changes and native Back.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {directorySeed} from '../ui/stockResearch/directoryFeed.js'

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const html=process.env.TIDAL_BOARD_HTML?readFileSync(process.env.TIDAL_BOARD_HTML,'utf8'):read('public/index.html')
const seed=JSON.parse(read('content/stock-iex-start.json'))
// Keep the legacy payload restricted to the three v1 fields.
const directory={version:1,rows:Object.fromEntries(Object.entries(directorySeed(seed))
  .map(([code,{generatedAt,quote,history}])=>[code,{generatedAt,quote,history}]))}
const site='https://disketr.github.io/tidal-macro/',page=site+'#stocks'
const root='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const time=Date.parse('2026-12-19T15:00:00Z')
const feed=root+'public-iex-v1/',version='?v='+Math.floor(time/60000)
const v2=feed+'directory-v2.json'+version,v1=feed+'directory.json'+version
const sessionVersion='?v='+Math.floor(time/300000)
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'390,1440').split(',').map(Number)){
    const mobile=width<650,blocked=[],errors=[],requests=[]
    const directoryRequests=[]
    let v2Status=404
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      reducedMotion:'reduce',locale:'zh-CN',serviceWorkers:'block'})
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    await ctx.route('**/*',async route=>{
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),url=req.url()
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html;charset=utf-8',body:html})
        if(url.startsWith(site)&&/^store\/(calendar|market|news|report|version)\.json$/.test(url.slice(site.length)))
          return route.fulfill({contentType:'application/json',body:read('public/'+url.slice(site.length))})
        const key=new URL(url).pathname.split('/').at(-1).replace(/\.json$/,'')
        const current=new URL(req.frame().url()).hash
        const list=(url===v2||url===v1)&&current==='#stocks'
        const selected=Object.hasOwn(seed,key)&&current==='#market-stock?symbol='+key
        if(list||selected){
          const headers=await req.allHeaders()
          if(headers.authorization||headers.referer||headers.cookie)blocked.push('unexpected metadata')
          // SIP directory requests are unexpected on both the 404 and 503 paths.
          // Only individual detail pages may request their own session file.
          if(list){
            directoryRequests.push(url)
            if(url===v2)return route.fulfill({status:v2Status,headers:{'access-control-allow-origin':'*'},body:''})
          }
          if(url===feed+key+'.json'+version){
            requests.push(key)
            return route.fulfill({contentType:'text/plain',headers:{'access-control-allow-origin':'*'},
              body:JSON.stringify(list?directory:seed[key])})
          }
          if(selected&&['pre','regular'].includes(seed[key].quote?.session)&&
            url===root+'public-sessions-v1/'+key+'.json'+sessionVersion)return route.abort('failed')
        }
      }
      blocked.push(url)
      return route.abort('blockedbyclient')
    })
    const p=await ctx.newPage()
    p.setDefaultTimeout(6500)
    p.on('pageerror',e=>errors.push(e.message))
    await p.clock.setFixedTime(new Date(time))
    const board=p.locator('.market-board'),detail=p.locator('.stock-dir-detail')
    const search=p.getByRole('dialog',{name:'站内搜索'}),launcher=p.locator('#global-search')
    const step=name=>detail.getByRole('button',{name,exact:true})
    const row=id=>board.locator('[data-stock-code="'+id+'"] .stock-dir-open')
    const star=(area,id)=>area.locator('[data-favorite="'+id+'"]')
    const filter=id=>board.locator('[data-market-filter="'+id+'"]')
    const codes=()=>board.locator('#fixed-stock-directory [data-stock-code]').evaluateAll(nodes=>nodes.map(n=>n.dataset.stockCode))
    async function press(el){
      await el.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
      if(mobile)await el.tap()
      else await el.click()
    }
    async function visible(symbol){
      await detail.locator('[data-iex-symbol="'+symbol+'"][data-iex-state="synced"]').waitFor()
      assert.equal(new URL(p.url()).hash,'#market-stock?symbol='+symbol)
      assert.equal(requests.at(-1),symbol)
    }
    async function find(symbol,action='enter'){
      await press(launcher)
      const box=search.getByRole('textbox')
      await box.fill(symbol)
      if(action==='filter')await press(search.locator('.stock-apply-filter'))
      else if(action==='enter')await box.press('Enter')
      else await press(search.locator('[data-search-target="market-stock/'+symbol+'"]'))
      await search.waitFor({state:'hidden'})
    }
    async function back(focus,native=false){
      const before=directoryRequests.length
      const response=p.waitForResponse(r=>r.url()===v1)
      if(native)await p.goBack()
      else await press(step('返回股市目录'))
      await board.waitFor()
      await (await response).finished()
      assert.deepEqual(directoryRequests.slice(before),[v2,v1],'Return must retry v2 before same-minute fallback')
      assert.equal(p.url(),page)
      if(focus)await p.waitForFunction(id=>id==='global-search'?document.activeElement?.id===id:
        document.activeElement?.dataset.return==='public-stock-directory:'+id,focus)
    }
    const title=()=>step('下一只').getAttribute('title')
    async function checkRowReturn(gap){
      const measure=()=>row('TSM').evaluate(el=>{
        const b=el.closest('[data-stock-code]').getBoundingClientRect()
        const head=el.closest('.market-board').querySelector('.mb-head').getBoundingClientRect()
        return {gap:b.top-head.bottom,top:b.top,scroll:scrollY}
      })
      await row('TSM').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      const sticky=await measure()
      await p.evaluate(top=>scrollBy({top,behavior:'instant'}),sticky.gap-gap)
      const before=await measure()
      assert(Math.abs(before.gap-gap)<1,JSON.stringify(before))
      // Tap the visible center directly. Locator.click() would first scroll
      // this partly occluded row into view and conceal the regression.
      const b=await row('TSM').boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2
      if(mobile)await p.touchscreen.tap(x,y)
      else await p.mouse.click(x,y)
      await visible('TSM')
      await back('TSM',true)
      await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
      const after=await measure()
      if(gap<0)assert(after.gap>=5&&after.gap<=7,JSON.stringify({before,after}))
      else assert(Math.abs(before.scroll-after.scroll)<1,JSON.stringify({before,after}))
    }
    try{
      await p.goto(page)
      await board.waitFor()
      await board.locator('[data-stock-code="TSM"]').waitFor()
      await p.locator('.market-board[data-feed-state="synced"]').waitFor()
      assert.deepEqual(directoryRequests,[v2,v1])
      assert.deepEqual(requests,['directory'])
      await checkRowReturn(-17)
      await checkRowReturn(80)
      await press(board.locator('[data-sort="code"]'))
      await find('TSLA')
      await visible('TSLA')
      assert.equal(await title(),'TSM','direct search must use the painted code order')
      await press(step('下一只'))
      await visible('TSM')
      await back('global-search',true)
      assert.deepEqual(await codes(),Object.keys(seed).sort())
      if(mobile)await press(board.locator('[data-board-column="trend"]'))
      await press(row('TSLA'))
      await visible('TSLA')
      assert.equal(await title(),'TSM')
      await press(step('下一只'))
      await visible('TSM')
      await back('TSM')
      if(mobile)assert.equal(await board.getAttribute('data-column'),'trend')
      for(const code of ['AAPL','NVDA','TSLA'])await press(star(board,code))
      await press(filter('favorites'))
      await press(row('NVDA'))
      await visible('NVDA')
      await back('NVDA')
      await press(star(board,'NVDA'))
      assert.deepEqual(await codes(),['AAPL','TSLA'])
      await find('AAPL','click')
      await visible('AAPL')
      assert.equal(await title(),'TSLA','the previous visit must not resurrect removed NVDA')
      await press(step('下一只'))
      await visible('TSLA')
      await back('global-search')
      assert.equal(await filter('favorites').getAttribute('aria-pressed'),'true')
      // Removing the current star leaves the chart in place. Both directions
      // skip removed members, and Back restores a surviving focus anchor.
      await press(filter('all'))
      await press(star(board,'NVDA'))
      await press(filter('favorites'))
      await press(row('NVDA'))
      await visible('NVDA')
      await press(star(detail,'NVDA'))
      await visible('NVDA')
      assert.equal(await step('上一只').getAttribute('title'),'AAPL')
      assert.equal(await title(),'TSLA')
      await back('TSLA')
      assert.deepEqual(await codes(),['AAPL','TSLA'])
      await press(row('AAPL'))
      await visible('AAPL')
      await press(step('选择股票'))
      const chooser=detail.getByRole('searchbox',{name:'搜索股票'})
      await chooser.fill('NVDA')
      await chooser.press('Enter')
      await visible('NVDA')
      assert.equal(await title(),'ORCL')
      await back('NVDA')
      assert.equal(await filter('all').getAttribute('aria-pressed'),'true')
      await press(filter('etf'))
      await find('TSLA','filter')
      assert.deepEqual(await codes(),[])
      assert.equal(await filter('etf').getAttribute('aria-pressed'),'true')
      await find('TSLA','click')
      await visible('TSLA')
      assert.equal(await title(),'TSM')
      await back('global-search')
      assert.equal(await filter('all').getAttribute('aria-pressed'),'true')
      assert.deepEqual(await codes(),Object.keys(seed).sort())
      await find('海力士','filter')
      assert.deepEqual(await codes(),['SKHY'])
      await press(row('000660.KS'))
      await detail.waitFor()
      assert.equal(await detail.locator('.desk-step').count(),0)
      assert.equal(await detail.locator('[data-iex-symbol]').count(),0)
      await back('000660.KS')
      assert.deepEqual(await codes(),['SKHY'])
      assert.equal(await board.locator('.stock-query span').first().innerText(),'海力士')
      // A service outage must not silently switch to the legacy directory.
      const before=directoryRequests.length
      v2Status=503
      await p.reload()
      await p.locator('.market-board[data-feed-state="offline"]').waitFor()
      assert.deepEqual(directoryRequests.slice(before),[v2])
      assert.deepEqual(blocked,[])
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,fallback404:true,noFallback503:true,codeOrder:true,favorites:true,outside:true,info:true,requests:requests.length}))
    }catch(error){
      console.error({width,blocked,errors,requests,directoryRequests,url:p.url(),focus:await p.evaluate(()=>document.activeElement?.dataset.return)})
      throw error
    }finally{await ctx.close()}
  }
}finally{await browser.close()}

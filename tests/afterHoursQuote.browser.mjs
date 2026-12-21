import {chooseRegular} from './sessionRequest.mjs'
import {dailyRequest} from './dailyRequest.mjs'
// Hold the delayed file until the IEX chart has a user-selected candle.
// Releasing, withdrawing or failing the quote must never move that chart.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const html=read('public/index.html'),iex=JSON.parse(read('content/stock-iex-start.json')).SPCX
const site='https://disketr.github.io/tidal-macro/',base='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const urls=[base+'public-iex-v1/SPCX.json',base+'public-sessions-v1/SPCX.json']
function snapshot(index){
  const at=m=>new Date(Date.parse('2026-12-18T01:00Z')+m*60000).toISOString()
  const price=(m,close)=>({time:at(m),open:close,high:close,low:close,close,volume:53})
  return {version:1,symbol:'SPCX',tradeDate:'2026-12-18',previousDate:'2026-12-17',
    previousClose:152.41,reference:null,nightStart:at(0),preStart:at(480),open:at(810),
    close:at(1200),end:at(1440),through:at(1440),generatedAt:at(2000+index),
    sessions:{overnight:[],pre:[price(809,151.43)],regular:[price(1199,153.98)],post:[
      {time:at(1200),open:153.98,high:154.79,low:152.522,close:154.57,volume:12000},
      {time:at(1439),open:154.57,high:154.60,low:154.5502,close:154.5934,volume:7497}
    ]}}
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,counts=[0,0],blocked=[],errors=[],hold=Promise.withResolvers()
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},hasTouch:mobile,isMobile:mobile,
      serviceWorkers:'block',locale:'zh-CN',reducedMotion:'reduce'})
    let failed=-1,day=snapshot(0)
    await ctx.route('**/*',async route=>{
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),url=new URL(req.url()),path=url.origin+url.pathname,file=url.pathname.split('/').at(-1)
      if(req.method()==='GET'&&!req.postData()){
        if(path===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(path===site+'store/'+file&&/^(market|news|report|calendar|version)\.json$/.test(file))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+file)})
        const id=urls.indexOf(path)
        if(id>=0&&req.frame().url()===site+'#market-stock?symbol=SPCX'&&/^\?v=\d+$/.test(url.search)){
          const h=await req.allHeaders()
          if(h.cookie||h.authorization||h.referer)blocked.push('Unexpected feed metadata')
          counts[id]++
          if(id===1)await hold.promise
          return route.fulfill({status:id===failed?503:200,contentType:'text/plain',
            headers:{'access-control-allow-origin':'*'},body:id===failed?'':JSON.stringify(id?day:iex)})
        }
      }
      blocked.push(req.url())
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(6000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.clock.setFixedTime(new Date('2026-12-19T12:00:00Z'))
    const root=p.locator('.iex-public-detail'),quote=root.locator('.stock-quote')
    const stamp=root.locator('.stock-stamp'),graph=root.locator('.watch-market-chart')
    const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    const press=async el=>{if(mobile)await el.tap();else await el.click();await settle()}
    async function source(name,phase,price){
      await root.locator('[data-quote-source="'+name+'"][data-quote-session="'+phase+'"]').waitFor()
      assert.equal(await quote.locator('.quote-last').innerText(),price)
      assert.equal(await root.getAttribute('data-active-session'),'regular')
      assert.equal(await root.getAttribute('data-iex-bars'),'390')
    }
    const position=()=>graph.evaluate(el=>{
      const {watchFirst:first,watchLast:last,watchCapacity:capacity}=el.dataset
      const top=el.querySelector('.watch-market-plot').getBoundingClientRect().top+window.scrollY
      return {first,last,capacity,top,selected:el.querySelector('[data-candle-info]')?.dataset.bucketTime}
    })
    async function refresh(next,fail=-1){
      day=next
      failed=fail
      const responses=urls.map(url=>p.waitForResponse(r=>r.url().startsWith(url+'?')))
      await p.evaluate(()=>window.dispatchEvent(new Event('online')))
      await Promise.all(responses)
      await settle()
    }
    try{
      await p.goto(site+'#market-stock?symbol=SPCX')
      await p.locator('[data-iex-state="synced"]').waitFor()
      await chooseRegular(p,mobile)
      await source('IEX','regular','153.97')
      assert.match(await stamp.innerText(),/盘中.*15:59:59 美东\s+IEX/)
      await press(graph.getByRole('button',{name:'放大图表',exact:true}))
      // Pick a distinct price. A cursor near the new marker deliberately
      // suppresses its label, particularly in the wider desktop window.
      await graph.locator('.watch-market-plot>svg').press('Home')
      await graph.locator('[data-candle-info]').waitFor()
      const initial=await position()
      assert(initial.selected&&Number(initial.capacity)<390)
      hold.resolve()
      await source('SIP','post','154.5934')
      assert.deepEqual(counts,[1,1])
      assert.deepEqual(await position(),initial)
      assert.match(await stamp.innerText(),/盘后(?:分钟价)? 2026\/12\/18 19:59 美东\s+SIP 延迟至少 15 分钟 · 图表 IEX/)
      assert.equal((await quote.locator('.watch-change').innerText()).replace(/\s/g,''),'+2.18+1.43%')
      assert.deepEqual(await quote.locator('dt').allInnerTexts(),['盘后最高','盘后最低','盘后开盘','盘后量(股)'])
      assert.deepEqual(await quote.locator('dd').allInnerTexts(),['154.79','152.522','153.98','19,497'])
      assert.equal(await quote.locator('[data-reference-label]').innerText(),'收盘')
      assert.equal(await quote.locator('[data-reference-price]').innerText(),'153.98')
      assert.match(await quote.locator('.quote-close').getAttribute('title'),/SIP 盘后分钟价.*SIP.*15:59/)
      assert(await quote.evaluate(el=>[el,...el.querySelectorAll('dl>div,dt,dd')].every(e=>e.scrollWidth<=e.clientWidth+1)))
      assert(await stamp.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.children[0].offsetTop===el.children[1].offsetTop))
      const marker=graph.locator('[data-latest-price]'),guide=graph.locator('[data-latest-guide]')
      assert.equal(await marker.innerText(),'154.5934')
      assert.equal(await guide.getAttribute('data-latest-guide'),'154.5934')
      const chip=await marker.boundingBox(),rule=await guide.boundingBox()
      assert(chip.x>=rule.x+rule.width-1&&chip.x+chip.width<=width)
      assert(Math.abs(chip.y+chip.height/2-rule.y)<1)
      assert.equal(await marker.evaluate(e=>e.style.getPropertyValue('--last-color')),'var(--watch-up)')
      assert.equal(await graph.locator('[data-market-candle]').count(),Number(initial.capacity))
      await refresh({...snapshot(1),previousClose:null})
      await source('SIP','post','154.5934')
      assert.equal(await quote.locator('.watch-change').count(),0)
      const empty=snapshot(2)
      empty.sessions.post=[]
      await refresh(empty)
      await source('IEX','regular','153.97')
      assert.equal(await quote.locator('[data-reference-label]').innerText(),'盘前')
      assert.equal(await quote.locator('[data-reference-price]').innerText(),'151.43')
      await refresh(snapshot(3))
      await source('SIP','post','154.5934')
      await refresh(snapshot(4),1)
      await source('IEX','regular','153.97')
      await refresh(snapshot(5))
      await source('SIP','post','154.5934')
      await refresh(snapshot(6),0)
      await p.locator('[data-iex-state="offline"]').waitFor()
      await source('IEX','regular','153.97')
      await refresh(snapshot(7))
      await source('SIP','post','154.5934')
      assert.deepEqual(await position(),initial)
      const plot=graph.locator('.watch-market-plot>svg')
      await plot.press('Escape')
      await plot.press('Shift+ArrowLeft')
      await root.locator('[data-watch-window="history"]').waitFor()
      assert.equal(await marker.count(),0)
      assert.equal(await guide.count(),0)
      await press(graph.getByRole('button',{name:'回到最新'}))
      assert.equal(await marker.innerText(),'154.5934')
      assert.deepEqual(await graph.locator('.watch-market-readout dd').allInnerTexts(),
        ['153.985','154.045','153.84','153.97','211,024'])
      const negative={...snapshot(8),previousClose:153.98}
      Object.assign(negative.sessions.post.at(-1),{close:153.435,low:153.43})
      await refresh(negative)
      await quote.locator('.quote-last.down').waitFor()
      await source('SIP','post','153.435')
      assert.equal((await quote.locator('.watch-change').innerText()).replace(/\s/g,''),'-0.55-0.35%')
      assert.equal(await marker.innerText(),'153.435')
      assert.equal(await marker.evaluate(e=>e.style.getPropertyValue('--last-color')),'var(--watch-down)')
      const far=snapshot(9)
      Object.assign(far.sessions.post.at(-1),{close:171.1234,high:171.1234})
      await refresh(far)
      await graph.locator('[data-latest-edge="above"]').waitFor()
      assert.equal(await marker.innerText(),'171.1234')
      assert.equal(await guide.count(),0)
      assert.equal(await graph.locator('.watch-market-readout dd').nth(3).innerText(),'153.97')
      const unverified=snapshot(10)
      unverified.sessions.regular=[]
      await refresh(unverified)
      await source('IEX','regular','153.97')
      await press(root.locator('[data-chart-menu]'))
      await press(root.locator('[data-session="post"]'))
      await p.locator('[data-active-session="post"][data-session-state="ready"]').waitFor()
      assert.equal(await quote.locator('.quote-last').innerText(),'154.5934')
      assert.equal(await quote.locator('[data-reference-price]').innerText(),'—')
      assert.equal((await quote.locator('.watch-change').innerText()).replace(/\s/g,''),'+2.18+1.43%')
      assert.equal(await marker.innerText(),'154.5934')
      assert.equal(await marker.evaluate(e=>e.style.getPropertyValue('--last-color')),'var(--watch-up)')
      await press(root.locator('[data-chart-menu]'))
      await press(root.locator('[data-session="pre"]'))
      await p.locator('[data-active-session="pre"][data-session-state="ready"]').waitFor()
      assert.equal(await quote.locator('.quote-last').innerText(),'151.43')
      assert.equal(await stamp.count(),0)
      assert.deepEqual(counts,[11,11])
      assert.deepEqual(blocked,[])
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,initial,counts,missingBaseline:true,emptyPost:true,failedFeeds:true,explicitPre:true}))
    }finally{hold.resolve();await ctx.close()}
  }
}finally{await browser.close()}

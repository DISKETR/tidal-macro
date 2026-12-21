// Simulate the release host and clock in Chromium. All data is local.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {dailyRequest} from './dailyRequest.mjs'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json')).AAPL
const site='https://disketr.github.io/tidal-macro/'
const entry=code=>site+'#market-stock?symbol='+code
const repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const quotes=repo+'public-iex-v1/AAPL.json',sessions=repo+'public-sessions-v1/AAPL.json'
const previous=repo+'public-sessions-v1/AAPL.previous.json'
const labels={closed:'非交易时段',overnight:'夜盘',pre:'盘前',regular:'盘中',post:'盘后'}
const nightStart='2026-12-18T01:00:00.000Z'
const history={version:1,symbol:'AAPL',tradeDate:'2026-12-18',previousDate:'2026-12-17',previousClose:99,
  generatedAt:'2026-12-18T14:50:00.000Z',through:'2026-12-18T14:34:00.000Z',nightStart,
  preStart:'2026-12-18T09:00:00.000Z',open:'2026-12-18T14:30:00.000Z',close:'2026-12-18T21:00:00.000Z',
  end:'2026-12-19T01:00:00.000Z',reference:null,sessions:{
    overnight:[{time:nightStart,open:100,high:102,low:99,close:101,volume:500}],pre:[],regular:[],post:[]
  }}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,errors=[],blocked=[],requests=[]
    let expectedPrior=null
    // Neither the user's timezone nor the time of the last quote is the exchange clock.
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN',timezoneId:mobile?'Asia/Shanghai':'UTC'})
    await ctx.route('**/*',async route=>{
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),u=new URL(req.url()),url=u.origin+u.pathname,name=u.pathname.split('/').at(-1)
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        if(req.frame().url()===entry('AAPL')&&url===previous&&req.url()===expectedPrior&&requests.at(-1)===sessions){
          expectedPrior=null
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected prior-day metadata')
          requests.push(url)
          return route.fulfill({status:404,headers:{'access-control-allow-origin':'*'},body:''})
        }
        if(req.frame().url()===entry('AAPL')&&[quotes,sessions].includes(url)&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected feed metadata')
          requests.push(url)
          return route.fulfill({contentType:'text/plain; charset=utf-8',headers:{'access-control-allow-origin':'*'},
            body:JSON.stringify(url===quotes?seed:history)})
        }
      }
      blocked.push(req.method()+' '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(5000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.clock.install({time:new Date('2026-03-08T06:58:00Z')})
    await p.clock.pauseAt(new Date('2026-03-08T06:59:00Z'))
    const phase=p.locator('[data-market-phase]'),menu=p.locator('button[data-chart-menu]')
    const quote=p.locator('button[data-quote-menu]'),sheet=p.locator('dialog[data-price-sheet]')
    const choices=p.locator('[data-session]:visible'),chart=p.locator('.iex-public-detail')
    const visibleSessions=()=>choices.evaluateAll(els=>els.map(el=>el.dataset.session).sort())
    let ticks=0
    async function check(expected){
      await p.locator('.desk-id [data-market-phase="'+expected+'"]').waitFor()
      assert.equal(await phase.count(),1)
      assert.equal((await phase.innerText()).trim(),labels[expected])
      assert.deepEqual(await visibleSessions(),[])
      const layout=await phase.evaluate(el=>{
        const id=el.closest('.desk-id'),heading=id.querySelector('h1').getBoundingClientRect()
        const range=document.createRange()
        range.selectNodeContents(el)
        const box=range.getBoundingClientRect()
        return {below:box.top>heading.top+heading.height/2&&box.left<heading.right&&box.right>heading.left,
          clipped:box.width<=0||box.height<=0||box.left<0||box.right>innerWidth||el.scrollWidth>el.clientWidth+1,
          overflow:document.documentElement.scrollWidth-innerWidth}
      })
      assert(layout.below&&!layout.clipped&&layout.overflow<=1,JSON.stringify({width,expected,layout}))
      ticks++
    }
    async function at(iso,expected){
      await p.clock.setSystemTime(new Date(Date.parse(iso)-1000))
      await p.clock.runFor(1000)
      await check(expected)
    }
    async function boundary(iso,before,after){
      // The timer need not be aligned with a wall-clock second. Start at
      // the last millisecond before the boundary and allow exactly one tick.
      await at(new Date(Date.parse(iso)-1).toISOString(),before)
      await p.clock.runFor(1000)
      await check(after)
    }
    async function press(control){
      await control.evaluate(el=>el.scrollIntoView({block:'center',inline:'center',behavior:'instant'}))
      if(mobile)await control.tap()
      else await control.click()
    }
    async function priceSheet(close){
      const requestCount=requests.length,session=await chart.getAttribute('data-active-session')
      await press(quote)
      await sheet.waitFor()
      assert.equal(await quote.getAttribute('aria-expanded'),'true')
      assert.equal(await sheet.locator('[data-session]').count(),0)
      assert.deepEqual(await visibleSessions(),[])
      const rows=sheet.locator('button[data-price-kind]')
      assert.deepEqual((await rows.allInnerTexts()).map(s=>s.replace(/\s+/g,'')),
        ['最新价格','标记价格仅限合约','指数价格仅限合约'])
      assert.deepEqual(await rows.evaluateAll(els=>els.map(el=>el.getAttribute('aria-pressed'))),['true','false','false'])
      assert.deepEqual(await rows.evaluateAll(els=>els.map(el=>el.disabled)),[false,true,true])
      const notices=await rows.locator('small:visible').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().x))
      const mark=rows.first().locator('svg:visible')
      await mark.waitFor()
      const icon=await mark.boundingBox(),first=await rows.first().boundingBox()
      assert(notices.length===2&&notices.every(x=>x>first.x+first.width/2))
      assert(icon.width>0&&icon.height>0&&icon.x>first.x+first.width/2&&icon.x+icon.width<=first.x+first.width)
      const box=await sheet.boundingBox(),viewport=p.viewportSize()
      assert(box.y>0&&Math.abs(box.y+box.height-viewport.height)<=2,JSON.stringify({width,box}))
      assert.equal(await sheet.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)')
      const x=box.x+box.width/2
      if(close==='escape')await p.keyboard.press('Escape')
      else if(close==='latest')await press(rows.first())
      else if(close==='backdrop'){
        if(mobile)await p.touchscreen.tap(x,box.y/2)
        else await p.mouse.click(x,box.y/2)
      }else if(mobile){
        const cdp=await ctx.newCDPSession(p)
        for(let i=0;i<=8;i++)await cdp.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',
          touchPoints:[{id:1,x,y:box.y+14+i*14}]})
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
        await cdp.detach()
      }else{
        await p.mouse.move(x,box.y+14)
        await p.mouse.down()
        await p.mouse.move(x,box.y+126,{steps:8})
        await p.mouse.up()
      }
      await p.clock.runFor(350)
      await sheet.waitFor({state:'hidden'})
      await p.locator('button[data-quote-menu][aria-expanded="false"]').waitFor()
      assert(await quote.evaluate(el=>document.activeElement===el),close+' should return focus to the price control')
      assert.equal(await chart.getAttribute('data-active-session'),session)
      assert.equal(requests.length,requestCount)
      await check('regular')
    }
    async function visibility(hidden){
      await p.evaluate(hidden=>{
        if(hidden)Object.defineProperties(document,{hidden:{configurable:true,value:true},
          visibilityState:{configurable:true,value:'hidden'}})
        else{delete document.hidden;delete document.visibilityState}
        document.dispatchEvent(new Event('visibilitychange'))
      },hidden)
    }
    try{
      await p.goto(entry('AAPL'))
      await p.locator('[data-iex-symbol="AAPL"][data-iex-state="synced"]').waitFor()
      assert.equal(await p.locator('.desk-id h1 button').innerText(),'AAPL')
      // Both daylight saving changes fall during the weekend. Check the
      // Sunday opening in UTC after each change and a whole EDT trading day.
      await boundary('2026-03-08T07:00:00Z','closed','closed')
      await boundary('2026-03-09T00:00:00Z','closed','overnight')
      await boundary('2026-06-15T00:00:00Z','closed','overnight')
      await boundary('2026-06-15T08:00:00Z','overnight','pre')
      await boundary('2026-06-15T13:30:00Z','pre','regular')
      await boundary('2026-06-15T20:00:00Z','regular','post')
      await boundary('2026-06-16T00:00:00Z','post','overnight')
      await boundary('2026-11-01T06:00:00Z','closed','closed')
      await boundary('2026-11-02T01:00:00Z','closed','overnight')
      // Thanksgiving and the following half day in EST.
      await at('2026-11-26T16:00:00Z','closed')
      await boundary('2026-11-27T18:00:00Z','regular','post')
      await boundary('2026-11-27T22:00:00Z','post','closed')
      await boundary('2026-12-18T09:00:00Z','overnight','pre')
      await boundary('2026-12-18T14:30:00Z','pre','regular')
      assert.deepEqual(requests,[sessions,quotes])
      // Wake the hidden page after the close without advancing its timers.
      await visibility(true)
      await p.clock.setSystemTime(new Date('2026-12-18T21:15:00Z'))
      // A post-market wake checks for a more recent SIP minute once.
      const postVersion=Math.floor(Date.parse('2026-12-18T21:15:00Z')/300000)
      const postRequest=p.waitForRequest(req=>req.url()===sessions+'?v='+postVersion)
      await visibility(false)
      await check('post')
      await postRequest
      await boundary('2026-12-19T01:00:00Z','post','closed')
      await at('2026-12-19T16:00:00Z','closed')
      await boundary('2026-12-21T01:00:00Z','closed','overnight')
      await at('2026-12-21T15:00:00Z','regular')
      const dismissals=['escape','backdrop','latest',mobile?'swipe':'drag']
      for(const method of dismissals)await priceSheet(method)
      await press(menu)
      assert(!(await sheet.isVisible()))
      assert.equal(await menu.getAttribute('aria-expanded'),'true')
      assert.deepEqual(await visibleSessions(),['all','overnight','post','pre','regular'])
      await p.keyboard.press('Escape')
      assert.equal(await menu.getAttribute('aria-expanded'),'false')
      assert(await menu.evaluate(el=>document.activeElement===el))
      await check('regular')
      await press(menu)
      assert.deepEqual(requests,[sessions,quotes,sessions,quotes])
      // An actual overnight trade can request one previous post-market
      // reference after today's session file has been accepted.
      const referenceURL=previous+'?v='+await p.evaluate(()=>Math.floor(Date.now()/300000))
      expectedPrior=referenceURL
      const priorResponse=p.waitForResponse(r=>r.url()===referenceURL)
      await press(p.locator('[data-session="overnight"]:visible'))
      assert.equal((await priorResponse).status(),404)
      await p.locator('[data-active-session="overnight"][data-iex-bars="1"]').waitFor()
      assert.deepEqual(requests.slice(-2),[sessions,previous])
      assert.equal(await chart.locator('[data-reference-label]').innerText(),'盘后')
      assert.equal(await chart.locator('[data-reference-price]').innerText(),'—')
      assert.equal(await chart.locator('[data-session-price]').innerText(),'101.00')
      assert.equal(Date.parse(await chart.locator('.watch-market-chart').getAttribute('data-watch-first')),Date.parse(nightStart))
      await check('regular')
      await boundary('2026-12-21T21:00:00Z','regular','post')
      assert.equal(await chart.getAttribute('data-active-session'),'overnight')
      assert.equal(requests.filter(url=>url===sessions).length,3)
      assert.equal(requests.filter(url=>url===previous).length,1)
      const beforeKorea=requests.length
      await p.goto(entry('000660.KS'))
      await p.getByText(/不支持韩国 000660 普通股/).first().waitFor()
      await p.clock.runFor(2000)
      assert.equal(await phase.count(),0)
      assert.doesNotMatch(await p.locator('.desk-id').innerText(),/美股|非交易时段|夜盘|盘前|盘中|盘后/)
      assert.deepEqual(await visibleSessions(),[])
      assert.equal(requests.length,beforeKorea)
      assert.deepEqual(blocked,[])
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,ticks,summer:true,earlyClose:true,weekend:true,foreground:true,
        chartIndependent:true,koreaExcluded:true,priceSheet:dismissals}))
    }catch(error){
      console.error({width,errors,blocked,requests,ticks,time:await p.evaluate(()=>new Date().toISOString()),
        status:await phase.allInnerTexts(),visibleSessions:await visibleSessions()})
      throw error
    }finally{await ctx.close()}
  }
}finally{await browser.close()}

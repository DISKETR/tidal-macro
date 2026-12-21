import {sessionRequest} from './sessionRequest.mjs'
import {dailyRequest} from './dailyRequest.mjs'
// A reference is a completed minute in another session, never the price
// used as the baseline for the primary daily change.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json'))
const site='https://disketr.github.io/tidal-macro/',repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const sessionURL=repo+'public-sessions-v1/TSLA'
function fixture(date){
  const tradeDate='2026-12-'+date,previousDate='2026-12-'+(date===14?11:date-1)
  const at=m=>new Date(Date.parse(tradeDate+'T01:00Z')+m*60000).toISOString()
  const bar=(m,close)=>[{time:at(m),open:close,high:close,low:close,close,volume:9}]
  return {version:1,symbol:'TSLA',tradeDate,previousDate,previousClose:89.12,reference:null,
    nightStart:at(0),preStart:at(480),open:at(810),close:at(1200),end:at(1440),
    through:at(1440),generatedAt:at(1456),
    sessions:{overnight:bar(479,100.125),pre:bar(808,101.25),regular:bar(1199,102.75),post:bar(1430,103+date/100)}}
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,requests=[],blocked=[],errors=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},hasTouch:mobile,isMobile:mobile,
      serviceWorkers:'block',locale:'zh-CN',reducedMotion:'reduce'})
    const pending=Promise.withResolvers(),release=Promise.withResolvers()
    await ctx.route('**/*',async route=>{
      if(await sessionRequest(route,['AAPL'],[]))return route.abort('failed')
      if(dailyRequest(route))return route.fulfill({status:404})
      const r=route.request(),url=new URL(r.url()),path=url.origin+url.pathname,file=url.pathname.split('/').at(-1)
      if(r.method()==='GET'&&!r.postData()){
        if(path===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(path===site+'store/'+file&&/^(market|calendar|news|report|version)\.json$/.test(file))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+file)})
        const iex=path===repo+'public-iex-v1/'+file&&['AAPL.json','TSLA.json'].includes(file)
        if((iex||path===sessionURL+'.json'||path===sessionURL+'.previous.json')&&/^\?v=\d+$/.test(url.search)){
          const h=await r.allHeaders()
          if(h.cookie||h.authorization||h.referer||new URL(r.frame().url()).hash!=='#market-stock?symbol='+file.split('.')[0])
            blocked.push(r.url())
          const send=body=>route.fulfill({contentType:'text/plain',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)})
          if(iex)return send(seed[file.split('.')[0]])
          requests.push(file)
          if(file==='TSLA.json'){
            // No after-hours prints on the first load. A later refresh adds
            // them while the user is explicitly viewing premarket trades.
            const day=fixture(18)
            if(requests.length===1)day.sessions.post=[]
            else day.generatedAt='2026-12-19T01:16:01.000Z'
            return send(day)
          }
          if(requests.filter(f=>f===file).length===1){
            pending.resolve()
            await release.promise
            return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'},body:''})
          }
          return send([14,15,16,17].map(fixture))
        }
      }
      blocked.push(r.url())
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(7000)
    await p.clock.setFixedTime(new Date('2026-12-19T12:00:00Z'))
    p.on('pageerror',e=>errors.push(e.message))
    const root=p.locator('.iex-public-detail'),quote=root.locator('.stock-quote')
    const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    async function press(el){
      await el.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
      if(mobile)await el.tap()
      else await el.click()
      await settle()
    }
    async function session(id){
      await press(root.locator('[data-chart-menu]'))
      await press(root.locator('[data-session="'+id+'"]'))
      await p.locator('[data-active-session="'+id+'"][data-session-state="ready"]').waitFor()
    }
    const detail=quote.locator('[data-reference-info]'),trigger=quote.locator('button.quote-close')
    async function explain(){
      const count=requests.length
      await press(trigger)
      await detail.waitFor()
      assert.equal(await trigger.getAttribute('aria-expanded'),'true')
      assert.equal(await trigger.getAttribute('aria-describedby'),await detail.getAttribute('id'))
      assert.equal(await detail.innerText(),await trigger.getAttribute('title'))
      assert.match(await detail.innerText(),/日涨跌按上一交易日常规收盘价计算/)
      const box=await detail.boundingBox(),target=await trigger.boundingBox()
      assert(box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y+box.height<=target.y+1,
        JSON.stringify({width,box,target}))
      assert.equal(requests.length,count)
    }
    async function nearTop(expanded=false){
      const y=mobile||expanded?30:87
      await trigger.evaluate((e,y)=>{
        const container=e.closest('.desk-wide')||window
        container.scrollBy({top:e.getBoundingClientRect().top-y,behavior:'instant'})
      },y)
      await settle()
      const rect=await trigger.boundingBox()
      assert(Math.abs(rect.y-y)<2,JSON.stringify({width,expanded,y,rect}))
      // Bypass automatic centering so the original clipped placement is exercised.
      if(mobile)await p.touchscreen.tap(rect.x+rect.width/2,rect.y+rect.height/2)
      else await p.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2)
      await detail.waitFor()
      const note=await detail.boundingBox()
      assert(note.y>=rect.y+rect.height&&note.y+note.height<=p.viewportSize().height,
        JSON.stringify({width,expanded,rect,note}))
      assert.match(await detail.innerText(),/IEX.*美东.*15:59/)
      await trigger.evaluate(e=>(e.closest('.desk-wide')||window).scrollBy({top:-15,behavior:'instant'}))
      await settle()
      if(await detail.isVisible()){
        assert((await detail.boundingBox()).y>=0)
        await p.keyboard.press('Escape')
      }
      await detail.waitFor({state:'hidden'})
    }
    async function check(label,price,source,time){
      const row=quote.locator('.quote-close')
      await row.locator('[data-reference-price]').filter({hasText:price}).waitFor()
      assert.equal(await row.locator('[data-reference-label]').innerText(),label)
      assert.equal(await row.locator('[data-reference-price]').innerText(),price)
      assert.doesNotMatch(await quote.innerText(),/前收/)
      assert.match(await quote.innerText(),/USD/)
      if(source){
        const title=await row.getAttribute('title')
        assert(title.includes(source)&&title.includes(time)&&title.includes('延迟'),title)
      }
      assert(await quote.evaluate(el=>{
        const left=el.querySelector('.iex-price').getBoundingClientRect(),right=el.querySelector('dl').getBoundingClientRect()
        return left.right<=right.left+1&&el.scrollWidth<=el.clientWidth+1
      }))
    }
    try{
      await p.goto(site+'#market-stock?symbol=AAPL')
      await p.locator('[data-iex-symbol="AAPL"][data-iex-state="synced"]').waitFor()
      await check('收盘','337.98','IEX','15:59')
      assert.equal(await quote.locator('.quote-last').innerText(),'337.56')
      assert.equal((await quote.locator('.watch-change').innerText()).replace(/\s/g,''),'+8.88+2.70%')
      assert(await quote.locator('.quote-last.up').isVisible())
      const marker=root.locator('[data-latest-price]')
      assert.equal(await marker.innerText(),'337.56')
      assert.equal(await marker.evaluate(e=>e.style.getPropertyValue('--last-color')),'var(--watch-up)')
      await explain()
      await p.keyboard.press('Escape')
      await detail.waitFor({state:'hidden'})
      assert.equal(await trigger.getAttribute('aria-expanded'),'false')
      await explain()
      await press(root.locator('.stock-stamp'))
      await detail.waitFor({state:'hidden'})
      await nearTop()
      // A short viewport makes the independent expanded pane scrollable.
      const viewport=p.viewportSize()
      await p.setViewportSize({width,height:500})
      await press(root.getByRole('button',{name:'展开图表',exact:true}))
      await nearTop(true)
      await press(root.getByRole('button',{name:'退出展开',exact:true}))
      await p.setViewportSize(viewport)
      assert.deepEqual(requests,[])
      await p.goto(site+'#market-stock?symbol=TSLA')
      await check('盘前','101.25','SIP','09:28')
      await explain()
      await session('pre')
      await detail.waitFor({state:'hidden'})
      await check('夜盘','100.125','BOATS','03:59')
      assert.deepEqual(requests,['TSLA.json'])
      await p.evaluate(()=>window.dispatchEvent(new Event('online')))
      await p.locator('[data-active-session="pre"][data-iex-generated="2026-12-19T01:16:01.000Z"]').waitFor()
      await check('夜盘','100.125','BOATS','03:59')
      await session('post')
      await check('收盘','102.75','SIP','15:59')
      assert.equal((await quote.locator('.watch-change').innerText()).replace(/\s/g,''),'+14.06+15.78%')
      assert.equal(await marker.innerText(),'103.18')
      await session('all')
      await check('收盘','102.75','SIP','15:59')
      assert.equal((await quote.locator('.watch-change').innerText()).replace(/\s/g,''),'+14.06+15.78%')
      assert.equal(await marker.innerText(),'103.18')
      assert.deepEqual(requests,['TSLA.json','TSLA.json'])
      const response=p.waitForResponse(r=>r.url().startsWith(sessionURL+'.previous.json?'))
      await session('overnight')
      await Promise.race([pending.promise,response])
      await check('盘后','—')
      assert.equal(await quote.locator('.quote-last').innerText(),'100.125')
      const frame=await root.getAttribute('data-iex-bars')
      assert.equal(frame,'1')
      release.resolve()
      assert.equal((await response).status(),503)
      await settle()
      assert.equal(await root.getAttribute('data-session-state'),'ready')
      assert.equal(await root.getAttribute('data-iex-bars'),frame)
      await check('盘后','—')
      await explain()
      assert.match(await detail.innerText(),/暂无可核实/)
      await session('pre')
      await session('overnight')
      await check('盘后','103.17','SIP','19:50')
      await session('post')
      await session('overnight')
      await check('盘后','103.17','SIP','19:50')
      assert.deepEqual(requests,['TSLA.json','TSLA.json','TSLA.previous.json','TSLA.previous.json'])
      assert.deepEqual(blocked,[])
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,requests,postClose:true,independentDay:true,retry:true,tapDetails:true}))
    }finally{release.resolve();await ctx.close()}
  }
}finally{await browser.close()}

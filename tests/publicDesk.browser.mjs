import {sessionRequest,chooseRegular} from './sessionRequest.mjs'
// Production routing, isolated local content and deterministic per-symbol feeds.
// This test does not open a real connection to GitHub or a market data service.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {STOCK_CODES} from '../ui/stockDirectory.js'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json'))
const site='https://disketr.github.io/tidal-macro/'
const feed='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-iex-v1/'
const now=Date.parse('2026-12-19T14:00:00Z')
const closeUrl='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-sessions-v1/daily.json?v='+Math.floor(now/300000)
const appleHistory='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-history-v1/AAPL.json'
const previous=STOCK_CODES[STOCK_CODES.indexOf('NVDA')-1]
const prices={NVDA:190.25,[previous]:210.75,AAPL:332.25,MU:801.25,SKHY:101.25}
function sample(code){
  const row=structuredClone(seed[code]),q=row.quote
  q.price=prices[code]
  q.change=q.price-q.previousClose
  q.changePercent=q.change/q.previousClose*100
  if(code==='MU'){
    // A sparse but fully checked day exactly at the five-point zoom floor.
    const h=row.history
    h.bars=h.bars.slice(0,5)
    h.sparse=true
    h.regularBarEvidence.verifiedTimes=h.bars.map(b=>b.time)
    h.regularBarEvidence.conflictingTimes=[]
  }
  return JSON.stringify(row)
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,size=mobile?64:120,requests=[],blocked=[],errors=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,
      hasTouch:mobile,reducedMotion:'reduce',serviceWorkers:'block',locale:'zh-CN'})
    const dayChosen=Promise.withResolvers()
    let weekRequests=0
    const dailyRequests=[]
    await ctx.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),url=u.origin+u.pathname
      if(req.method()==='GET'){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        const name=u.pathname.split('/').at(-1)
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        const code=name.replace(/\.json$/,'')
        if(req.url()===closeUrl&&req.postData()===null){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected daily headers')
          dailyRequests.push(req.frame().url())
          return route.fulfill({status:404,headers:{'access-control-allow-origin':'*'}})
        }
        if(await sessionRequest(route,Object.keys(prices),['AAPL']))return route.abort('failed')
        if(url===appleHistory&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected history headers')
          weekRequests++
          // Keep the initial week pending while the reader switches to a day.
          await dayChosen.promise
          return route.abort('failed')
        }
        if(Object.hasOwn(prices,code)&&url===feed+code+'.json'&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected feed headers')
          requests.push(code)
          return route.fulfill({contentType:'text/plain; charset=utf-8',
            headers:{'access-control-allow-origin':'*'},body:sample(code)})
        }
      }
      blocked.push(req.method()+' '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage()
    await p.clock.setFixedTime(new Date(now))
    p.setDefaultTimeout(5000)
    p.on('pageerror',e=>errors.push(e.message))
    const panel=p.locator('.iex-public-detail'),chart=panel.locator('.watch-market-chart')
    const svg=chart.getByRole('img'),info=chart.locator('[data-candle-info]')
    const action=name=>panel.getByRole('button',{name,exact:true})
    const navigation=name=>p.locator('.desk-step').getByRole('button',{name,exact:true})
    const center=loc=>loc.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    const settle=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    async function press(loc){
      await center(loc)
      if(mobile)await loc.tap()
      else {await loc.click();await p.mouse.move(0,0)}
      await settle()
    }
    async function fiveMinutes(){
      if(mobile)await press(panel.locator('[data-more-periods]'))
      await press(panel.locator('[data-grain="5Min"]'))
    }
    const windowState=()=>chart.evaluate(el=>({
      mode:el.dataset.watchWindow,interval:el.dataset.watchInterval,first:el.dataset.watchFirst,
      last:el.dataset.watchLast,bars:el.querySelectorAll('[data-market-volume]').length
    }))
    async function fits(){
      const dimensions=await panel.evaluate(el=>[document.documentElement.scrollWidth-innerWidth,el.scrollWidth-el.clientWidth])
      assert(dimensions.every(px=>px<=1),JSON.stringify({width,dimensions}))
    }
    async function ready(symbol){
      await p.locator('[data-iex-symbol="'+symbol+'"][data-iex-state="synced"]').waitFor()
      assert.equal(await panel.locator('.iex-price strong').innerText(),String(prices[symbol]))
      assert.equal(new URLSearchParams(new URL(p.url()).hash.split('?')[1]).get('symbol'),symbol)
      assert.equal(await p.locator('.desk-id h1 button').innerText(),symbol)
      await fits()
    }
    async function pick(){
      await center(svg)
      // The middle of a two-candle chart is between the two buckets.
      // Tap a rendered body, not a fraction of elapsed wall-clock time.
      const mark=await svg.evaluate(el=>{
        const candles=el.querySelectorAll('[data-market-candle]')
        const candle=candles[Math.floor(candles.length/2)]
        const box=(candle?.querySelector('rect')??el).getBoundingClientRect()
        return {time:candle?.dataset.bucketTime,x:box.x+box.width/2,y:box.y+box.height/2}
      })
      if(mobile)await p.touchscreen.tap(mark.x,mark.y)
      else{await p.mouse.click(mark.x,mark.y);await p.mouse.move(0,0)}
      await chart.locator('[data-crosshair]').waitFor()
      const picked=chart.locator('[data-picked="true"]')
      await picked.waitFor()
      await info.waitFor()
      const time=await picked.getAttribute('data-point-time')
      if(mark.time)assert.equal(time,mark.time)
      assert.equal(await info.getAttribute('data-bucket-time'),time)
      await action('清除选点').waitFor()
    }
    async function cleared(){
      await chart.locator('[data-picked="false"]').waitFor()
      assert.equal(await chart.locator('[data-crosshair]').count(),0)
      assert.equal(await info.count(),0)
      assert.equal(await action('清除选点').count(),0)
    }
    async function checkSmallChart(count){
      const shown=await windowState()
      assert.equal(shown.mode,'all')
      assert.equal(shown.bars,count)
      assert.equal(await action('局部').isDisabled(),count!==2)
      assert.equal(await chart.locator('.watch-market-zoom').count(),0)
      assert.match(await chart.locator('.watch-market-chart-foot').innerText(),count===2?/横拖/:/已显示全部，可点选看明细/)
      await svg.press('=')
      assert.deepEqual(await windowState(),shown)
      await pick()
      await action('展开图表').evaluate(el=>window.scrollTo({top:el.getBoundingClientRect().top+window.scrollY-136,behavior:'instant'}))
      await settle()
      const scroll=await p.evaluate(()=>scrollY)
      await action('展开图表').click()
      await action('退出展开').waitFor()
      await p.keyboard.press('Escape')
      await cleared()
      assert.equal(await panel.getAttribute('aria-modal'),'true')
      await p.keyboard.press('Escape')
      await action('展开图表').waitFor()
      await settle()
      const afterScroll=await p.evaluate(()=>scrollY)
      assert(Math.abs(afterScroll-scroll)<=1,JSON.stringify({scroll,afterScroll}))
    }
    try{
      await p.goto(site+'#market-stock?symbol=NVDA')
      await ready('NVDA')
      await chooseRegular(p,mobile)
      assert.equal((await windowState()).bars,size)
      await fiveMinutes()
      assert.equal(await panel.getAttribute('data-iex-bars'),'78')
      assert.equal((await windowState()).interval,'5Min')
      assert.equal((await windowState()).bars,Math.min(size,78))
      await press(action('全图'))
      const all=await windowState()
      assert.equal(all.mode,'all')
      assert.equal(all.bars,78)
      assert.equal(await chart.locator('[data-market-candle]').count(),78)
      assert.equal(Date.parse(all.first),Date.parse(seed.NVDA.history.requestedStart))
      assert.equal(Date.parse(all.last)+300000,Date.parse(seed.NVDA.history.requestedEnd))
      assert.equal(await action('MA').getAttribute('aria-pressed'),'true')
      await press(action('SMA'))
      for(const n of [5,10,20]){
        const ma=action('SMA '+n),line=chart.locator('[data-market-sma="'+n+'"]')
        assert.equal(await ma.getAttribute('aria-pressed'),'true')
        assert.equal(await line.count(),1)
        await press(ma)
        assert.equal(await ma.getAttribute('aria-pressed'),'false')
        assert.equal(await line.count(),0)
        await press(ma)
        assert.equal(await ma.getAttribute('aria-pressed'),'true')
        assert.equal(await line.count(),1)
      }
      for(const n of [5,10])assert.equal(await chart.locator('[data-watch-volume-mean="'+n+'"]').count(),1)
      await press(action('局部'))
      const local=await windowState()
      assert.equal(local.mode,'latest')
      assert.equal(local.last,all.last)
      assert.equal(local.bars,mobile?64:62)
      assert.match(await chart.locator('.watch-market-pan-tools').innerText(),/可横拖/)
      await press(action('放大图表'))
      await svg.press('Shift+ArrowLeft')
      const held=await windowState()
      assert.equal(held.mode,'history')
      assert(held.bars<local.bars&&held.last<local.last)
      const overflow=await p.evaluate(()=>document.body.style.overflow)
      await press(action('展开图表'))
      await p.locator('.iex-public-detail[role="dialog"][aria-modal="true"]').waitFor()
      assert.equal(await p.evaluate(()=>document.body.style.overflow),'hidden')
      await fits()
      assert.deepEqual(await windowState(),held)
      await p.keyboard.press('Escape')
      await action('展开图表').waitFor()
      await settle()
      assert.equal(await panel.getAttribute('aria-modal'),null)
      assert.equal(await p.evaluate(()=>document.body.style.overflow),overflow)
      assert(await action('展开图表').evaluate(el=>document.activeElement===el))
      assert.deepEqual(await windowState(),held)
      await press(action('切换为折线'))
      assert.equal(await chart.locator('[data-watch-price-line]').count(),1)
      assert.equal(await chart.locator('[data-market-candle]').count(),0)
      assert.deepEqual(await windowState(),held)
      await press(action('切换为K线'))
      assert.equal(await chart.locator('[data-market-candle]').count(),held.bars)
      assert.deepEqual(await windowState(),held)
      await pick()
      await press(action('清除选点'))
      await cleared()
      await pick()
      await press(action('1分'))
      await cleared()
      await press(action('全图'))
      assert.equal((await windowState()).bars,390)
      await press(action('局部'))
      assert.equal((await windowState()).bars,size)
      await fiveMinutes()
      await press(action('SMA 10'))
      await press(action('切换为折线'))
      await pick()
      for(const [name,symbol] of [['上一只',previous],['下一只','NVDA']]){
        await press(navigation(name))
        await ready(symbol)
        await cleared()
        assert.equal(await panel.locator('[data-grain="5Min"]').getAttribute('aria-pressed'),'true')
        assert.equal(await action('SMA 10').getAttribute('aria-pressed'),'false')
        assert.equal(await chart.getAttribute('data-watch-renderer'),'line')
        assert.notEqual((await windowState()).mode,'history')
        if(symbol===previous)await pick()
      }
      await press(navigation('下一只'))
      await ready('SKHY')
      // QA-026. Window changes must not discard the original pinned column
      // or substitute the last candle's price and moving average.
      await p.goto(site+'#market-stock?symbol=AAPL')
      await ready('AAPL')
      await press(action('SMA'))
      await fiveMinutes()
      await press(action('全图'))
      await svg.press('Home')
      for(let i=0;i<4;i++)await svg.press('ArrowRight')
      const picked=chart.locator('[data-picked="true"]')
      const fifth=await picked.getAttribute('data-point-time')
      assert.equal(Date.parse(fifth),Date.parse(seed.AAPL.history.requestedStart)+20*60000)
      const ma5=chart.locator('[data-average="5"]')
      const mean=await ma5.innerText()
      const expected=seed.AAPL.history.bars.slice(0,25).filter((_,i)=>i%5===4)
        .reduce((sum,row)=>sum+row.close,0)/5
      assert(mean.includes(expected.toLocaleString('en-US',{maximumSignificantDigits:6})),mean)
      for(const label of ['放大图表','局部']){
        await press(action(label))
        await chart.locator('[data-picked="outside"]').waitFor()
        assert.equal(await chart.locator('[data-crosshair]').count(),0)
        assert.equal(await info.count(),0)
        await press(action('全图'))
        assert.equal(await picked.getAttribute('data-point-time'),fifth)
        assert.equal(await info.getAttribute('data-bucket-time'),fifth)
        assert.equal(await ma5.innerText(),mean)
        assert.equal(await chart.locator('[data-crosshair]').count(),1)
      }
      await press(action('15分'))
      await p.locator('[data-iex-mode="15Min"][data-iex-range="1W"][data-history-state="loading"]').waitFor()
      await press(action('单日'))
      await cleared()
      await press(action('全图'))
      assert.equal((await windowState()).bars,26)
      await press(action('局部'))
      assert.equal((await windowState()).bars,21)
      assert.equal(weekRequests,1)
      await press(action('4小时'))
      await p.locator('[data-iex-mode="4Hour"][data-iex-range="1W"][data-history-state="loading"]').waitFor()
      assert.equal(await action('近7天').getAttribute('aria-pressed'),'true')
      await press(action('单日'))
      dayChosen.resolve()
      await p.locator('[data-iex-mode="4Hour"][data-iex-range="1D"][data-iex-bars="2"]').waitFor()
      await checkSmallChart(2)
      assert.equal(weekRequests,2)
      await p.goto(site+'#market-stock?symbol=MU')
      await ready('MU')
      await press(action('1分'))
      await checkSmallChart(5)
      assert.deepEqual(requests,['NVDA',previous,'NVDA','SKHY','AAPL','MU'])
      assert.deepEqual(dailyRequests,requests.map(symbol=>site+'#market-stock?symbol='+symbol))
      assert.deepEqual(blocked,[])
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,five:all.bars,local:local.bars,held:held.bars,
        restoredAfterEscape:true,cleared:true,fifth,mean,local15:21,noZoom:[2,5],requests,blocked:blocked.length}))
    }catch(error){
      console.error({width,requests,blocked,errors,window:await windowState().catch(()=>null)})
      throw error
    }finally{dayChosen.resolve();await ctx.close()}
  }
}finally{await browser.close()}

import {dailyRequest} from './dailyRequest.mjs'
// Use the production host routing with local files. No outgoing requests, WS or saved feed fixtures.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {STOCK_CODES} from '../ui/stockDirectory.js'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json'))
const stocks=STOCK_CODES.filter(code=>code!=='000660.KS')
assert.deepEqual(Object.keys(seed).sort(),[...stocks].sort())
const origin='https://disketr.github.io',folder='/tidal-macro/'
const feed='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-iex-v1/'
const historyURL='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-history-v1/NVDA.json'
const entry=symbol=>origin+folder+'#market-stock?symbol='+symbol
const stamp=t=>new Date(t).toISOString().replace('.000Z','.000000Z')
const minute=60000
// An in-memory trading day later than the embedded close. Each poll appends one
// verified minute. Neither the built HTML nor the release seed is modified.
const day=new Date(Date.parse(seed.NVDA.generatedAt)+86400000)
while([0,6].includes(day.getUTCDay()))day.setUTCDate(day.getUTCDate()+1)
const tradingDate=day.toISOString().slice(0,10)
const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'})
const start=Date.parse(tradingDate+'T14:30Z')
const open=start+(9-Number(hour.format(start)))*3600000
function sample(n){
  const item=structuredClone(seed.NVDA),h=item.history,q=item.quote
  const end=open+n*minute,seen=stamp(end+2000)
  const bars=Array.from({length:n},(_,i)=>({time:stamp(open+i*minute),open:200,high:205,low:198,close:200+i/100,volume:1000+i}))
  const price=bars.at(-1).close
  item.generatedAt=stamp(end+3000)
  Object.assign(q,{tradingDate,session:'regular',eventTime:stamp(end-1000),receivedAt:seen,price,
    previousClose:200,baselineDate:seed.NVDA.history.tradingDate,change:price-200,changePercent:(price-200)/2,
    open:200,high:205,low:198,volume:bars.reduce((s,b)=>s+b.volume,0),isStale:false,isCached:false})
  Object.assign(h,{tradingDate,bars,requestedStart:stamp(open),requestedEnd:stamp(end),fetchedThrough:stamp(end),
    postCloseReconciled:false,asOf:seen,isCached:false,coverageStatus:'provider',sparse:false,
    regularBarEvidence:{asOf:seen,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]},
    regularCalendar:{timeZone:'America/New_York',sessions:[{tradingDate,opensAt:stamp(open),closesAt:stamp(open+390*minute)}]}})
  return item
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'1440,390,320').split(',').map(Number)){
    const mobile=width<650,blocked=[],errors=[],requests=[],historyRequests=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},hasTouch:mobile,isMobile:mobile,
      reducedMotion:'reduce',serviceWorkers:'block',locale:'zh-CN'})
    let reply=null
    await ctx.route('**/*',async route=>{
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),u=new URL(req.url())
      if(req.method()==='GET'){
        if(u.origin===origin&&u.pathname===folder)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(u.origin===origin&&/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(u.pathname))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+u.pathname.split('/').at(-1))})
        const code=u.pathname.split('/').at(-1).replace(/\.json$/,'')
        // The current IEX quote may need today's earlier session. An
        // unavailable reference must not disrupt the main quote or chart.
        if(!req.postData()&&stocks.includes(code)&&(code==='NVDA'||['regular','pre'].includes(seed[code].quote?.session))&&
          u.origin+u.pathname==='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-sessions-v1/'+code+'.json'&&
          /^\?v=\d+$/.test(u.search)&&new URL(req.frame().url()).hash==='#market-stock?symbol='+code){
          const h=await req.allHeaders()
          if(h.cookie||h.authorization||h.referer)blocked.push('Unexpected reference headers')
          return route.abort('failed')
        }
        if(u.origin+u.pathname===historyURL&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.referer||headers.cookie||headers.authorization)blocked.push('Unexpected metadata on history request')
          historyRequests.push(code)
          return route.abort('failed')
        }
        if(stocks.includes(code)&&u.origin+u.pathname===feed+code+'.json'&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.referer||headers.cookie||headers.authorization)blocked.push('Unexpected metadata on feed request')
          requests.push({code,v:u.search})
          if(!reply)return route.abort('failed')
          return route.fulfill({contentType:'text/plain; charset=utf-8',headers:{'access-control-allow-origin':'*'},
            body:JSON.stringify(reply==='seed'?seed[code]:reply)})
        }
      }
      blocked.push(req.method()+' '+u.origin+u.pathname)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage(),cdp=mobile?await ctx.newCDPSession(p):null
    p.setDefaultTimeout(5000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.clock.install({time:new Date(open+250*minute)})
    const panel=p.locator('.iex-public-detail[data-iex-symbol="NVDA"]')
    const chart=panel.locator('.watch-market-chart'),svg=chart.getByRole('img')
    const action=name=>p.locator('#work-panel-price').getByRole('button',{name,exact:true})
    const center=el=>el.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
    async function press(el){
      await center(el)
      if(mobile)await el.tap()
      else await el.click()
    }
    const state=s=>p.locator('[data-iex-state="'+s+'"][data-iex-symbol="NVDA"]').waitFor()
    const count=()=>chart.locator('[data-market-candle]').count()
    const last=async()=>Date.parse(await chart.getAttribute('data-watch-last'))
    const overflow=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page overflow '+width)
    async function poll(value,status,expected=value?.quote){
      const before=requests.length
      reply=value
      await p.clock.fastForward(61000)
      await state(status)
      if(status==='synced'){
        await p.locator('[data-iex-generated="'+value.generatedAt+'"]').waitFor()
        assert.equal(await panel.locator('.iex-price strong').innerText(),expected?expected.price.toFixed(2):'—')
      }
      assert.equal(requests.length,before+1)
      assert.notEqual(requests.at(-2).v,requests.at(-1).v)
    }
    async function noPoll(){
      const before=requests.length
      await p.clock.fastForward(130000)
      await p.waitForTimeout(100)
      assert.equal(requests.length,before)
    }
    try{
      await p.goto(entry('NVDA'))
      await state('offline')
      await svg.waitFor()
      assert.deepEqual(requests.map(r=>r.code),['NVDA'])
      assert.equal(await panel.getAttribute('data-iex-bars'),'390')
      assert.equal(await chart.getAttribute('data-watch-renderer'),'candles')
      assert.equal(await last(),Date.parse(seed.NVDA.history.bars.at(-1).time))
      assert.equal(await chart.locator('[data-market-volume]').count(),await count())
      assert.match(await panel.innerText(),/IEX/)
      await overflow()
      await press(action('分时'))
      await chart.locator('[data-watch-price-line]').waitFor()
      assert.equal(await count(),0)
      for(const [label,size,weekly] of [['5分',78],['15分',26,'15Min'],['1小时',7,'1Hour'],['4小时',2,'4Hour']]){
        if(label==='5分'&&mobile)await press(panel.locator('[data-more-periods]'))
        if(weekly){
          // Neither feed is available. Only the verified embedded day can be shown.
          await Promise.all([
            p.waitForRequest(req=>req.url().startsWith(historyURL+'?')),
            press(action(label))
          ])
          await p.locator('[data-iex-mode="'+weekly+'"][data-iex-range="1W"][data-history-state="offline"] .iex-gap').waitFor()
          assert.equal(await action('近7天').getAttribute('aria-pressed'),'true')
          assert.equal(await chart.count(),0,'The embedded day must not be presented as a week')
          await press(action('查看单日'+label))
          assert.equal(await action('单日').getAttribute('aria-pressed'),'true')
          assert.equal(await action('近7天').getAttribute('aria-pressed'),'false')
        }else{
          await press(action(label))
          assert.equal(historyRequests.length,0)
        }
        assert.equal(await panel.getAttribute('data-iex-bars'),String(size))
        if(mobile&&size>64){
          assert.equal(await count(),64)
          await press(action('全图'))
        }
        assert.equal(await count(),size,label)
        assert.equal(await chart.locator('[data-market-volume]').count(),size)
      }
      await press(action('1分'))
      assert.equal(await action('MA').getAttribute('aria-pressed'),'true')
      await press(action('SMA'))
      for(const n of [5,10,20]){
        const b=action('SMA '+n),line=chart.locator('[data-market-sma="'+n+'"]')
        if(await b.getAttribute('aria-pressed')==='true')await press(b)
        assert.equal(await line.count(),0)
        await press(b)
        assert(await line.count()>0)
      }
      await center(svg)
      if(mobile)await svg.tap()
      else await svg.click()
      await chart.locator('[data-crosshair]').waitFor()
      await chart.locator('[data-picked="true"]').waitFor()
      await svg.press('Escape')
      await p.mouse.move(0,0)
      await chart.locator('[data-crosshair]').waitFor({state:'detached'})
      const full=await count()
      await press(action('放大图表'))
      const zoomed=await count()
      assert(zoomed<full)
      await center(svg)
      const rect=await svg.boundingBox(),mid=rect.x+rect.width/2,top=rect.y+rect.height*.38
      if(mobile){
        for(let i=0;i<=6;i++)await cdp.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',
          touchPoints:[-1,1].map((sign,j)=>({id:j+1,x:mid+sign*rect.width*(.15+.02*i),y:top}))})
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }else{
        await p.mouse.move(mid,top)
        await p.mouse.wheel(0,-160)
        await p.mouse.move(0,0)
      }
      await p.waitForFunction(n=>document.querySelectorAll('[data-market-candle]').length<n,zoomed)
      assert.equal(await p.evaluate(()=>visualViewport.scale),1)
      await poll(sample(246),'synced')
      assert.equal(await last(),open+245*minute)
      await poll(sample(247),'synced')
      assert.equal(await last(),open+246*minute)
      // A real drag to the right should keep a fixed historical window while new bars arrive.
      await center(svg)
      const b=await svg.boundingBox(),x=b.x+b.width*.27,y=b.y+b.height*.38,dx=b.width*.37
      if(mobile){
        for(let i=0;i<=8;i++)await cdp.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{id:1,x:x+dx*i/8,y}]})
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
        await p.waitForTimeout(400)
      }else{
        await p.mouse.move(x,y);await p.mouse.down()
        await p.mouse.move(x+dx,y,{steps:8});await p.mouse.up()
      }
      await panel.locator('[data-watch-window="history"]').waitFor()
      const seen=await last()
      assert(seen<open+246*minute)
      await poll(sample(248),'synced')
      assert.equal(await panel.getAttribute('data-iex-bars'),'248')
      assert.equal(await last(),seen)
      await press(action('回到最新'))
      assert.equal(await last(),open+247*minute)
      await poll(sample(246),'older')
      assert.equal(await last(),open+247*minute)
      await poll({...sample(249),history:sample(246).history},'older')
      assert.equal(await last(),open+247*minute)
      await poll(null,'offline')
      assert.equal(await last(),open+247*minute)
      await poll(sample(249),'synced')
      assert.equal(await last(),open+248*minute)
      await poll({...sample(250),symbol:'MU'},'offline')
      assert.equal(await last(),open+248*minute)
      await poll({...sample(250),history:null,quote:sample(246).quote},'synced',sample(249).quote)
      assert.equal(await chart.count(),0,'A withdrawn history must not survive as a current chart')
      await poll(sample(251),'synced')
      assert.equal(await last(),open+250*minute)
      await overflow()
      await press(panel.locator('[data-chart-menu]'))
      await press(action('SIP 快照'))
      await p.locator('img.sip-chart').waitFor()
      await noPoll()
      await press(action('IEX 互动'))
      await state('synced')
      await press(p.getByRole('tab',{name:'数据',exact:true}))
      await noPoll()
      assert(requests.every(x=>x.code==='NVDA'))
      const beforeKorea=requests.length
      await p.goto(entry('000660.KS'))
      await p.getByText(/不支持韩国 000660 普通股/).first().waitFor()
      await noPoll()
      assert.equal(requests.length,beforeKorea)
      assert.equal(await p.locator('.iex-public-detail').count(),0)
      if(width===1440){
        reply='seed'
        for(const symbol of stocks){
          const n=requests.length
          await p.goto(entry(symbol))
          const stock=p.locator('[data-iex-symbol="'+symbol+'"][data-iex-state="'+(symbol==='NVDA'?'older':'synced')+'"]')
          await stock.waitFor()
          assert.equal(await stock.getAttribute('data-iex-bars'),symbol==='NVDA'?'251':String(seed[symbol].history.bars.length))
          assert.deepEqual(requests.slice(n).map(x=>x.code),[symbol])
        }
      }
      reply={...sample(252),quote:null,history:null}
      await p.goto(entry('NVDA'))
      await state('synced')
      reply=null
      await p.goto(entry('AAPL'))
      await p.locator('[data-iex-symbol="AAPL"][data-iex-state="offline"]').waitFor()
      await p.goto(entry('NVDA'))
      for(const reload of [false,true]){
        if(reload)await p.reload()
        await state('offline')
        assert.equal(await panel.locator('.iex-price strong').innerText(),'—')
        assert.equal(await chart.count(),0)
      }
      await poll({...sample(250),quote:null,history:null},'older')
      await poll(sample(251),'older')
      assert.equal(await chart.count(),0)
      await poll(sample(253),'synced')
      assert.equal(await last(),open+252*minute)
      await poll({...sample(254),quote:null,history:sample(251).history},'synced')
      assert.equal(await last(),open+252*minute)
      assert.deepEqual(historyRequests,['NVDA','NVDA','NVDA'])
      assert.deepEqual(errors,[])
      assert.deepEqual(blocked,[])
      console.log(JSON.stringify({width,seed:390,periods:[78,26,7,2],zoom:mobile?'pinch':'wheel',poll:[246,247,248,249,null,251],historyStable:true,
        stoppedWhenHidden:true,symbols:new Set(requests.map(r=>r.code)).size,blocked:blocked.length}))
    }catch(error){
      console.error({width,requests:requests.slice(-4),blocked,errors,visible:(await p.locator('#work-panel-price').innerText({timeout:800}).catch(()=>'' )).slice(0,650)})
      throw error
    }finally{await ctx.close()}
  }
}finally{await browser.close()}

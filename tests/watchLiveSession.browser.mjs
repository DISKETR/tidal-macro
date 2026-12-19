// QA-002, QA-007, QA-009, QA-010, QA-013, QA-014. No service, provider or key is used.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const html=readFileSync('public/index.html','utf8').replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>')
const origin='http://127.0.0.1:41991'
const prior='2025-11-25',next='2025-11-26'
const at=(date,n)=>new Date(Date.parse(date+'T14:30Z')+60000*n).toISOString().replace('.000Z','.000000Z')
const source={symbol:'NVDA',source:'alpaca',feed:'iex'}
const quote=(tradingDate,n,price)=>({...source,tradingDate,price,currency:'USD',venueCode:'V',session:'regular',
  marketNow:'regular',eventTime:at(tradingDate,n),receivedAt:at(tradingDate,n)})
function history(tradingDate,length){
  const end=at(tradingDate,length)
  const bars=Array.from({length},(_,n)=>({time:at(tradingDate,n),open:100,high:102,low:99,close:101,volume:100+n}))
  return {...source,tradingDate,range:'1D',timeframe:'1Min',adjustment:'raw',sessionFilter:'regular',
    requestedStart:at(tradingDate,0),requestedEnd:end,fetchedThrough:end,asOf:end,bars,
    regularCalendar:{timeZone:'America/New_York',sessions:[{tradingDate,opensAt:at(tradingDate,0),closesAt:at(tradingDate,390)}]},
    regularBarEvidence:{asOf:end,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]},
    coverageStatus:'provider',isPartial:false,historyIntegrityPending:false,historyAffectedTradingDates:[],historyPendingTradingDates:[]}
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
try{
 for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'1440,390,320').split(',').map(Number)){
  const mobile=width<650
  const p=await browser.newPage({viewport:{width,height:mobile?844:960},hasTouch:mobile,isMobile:mobile,serviceWorkers:'block'})
  p.setDefaultTimeout(12000)
  let day=prior,count=185,denied='',delay=null,socket=null,seq=0,connections=0,reads=0,failure='',price=125.23
  let cached={...quote(day,count-1,price),isCached:true,isStale:false}
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',async route=>{
    const u=new URL(route.request().url()),path=u.pathname
    if(u.origin!==origin)return route.abort()
    if(path==='/tidal-macro/')return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
    if(/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(path))
      return route.fulfill({contentType:'application/json',path:'public/store/'+path.split('/').at(-1)})
    if(!path.startsWith('/api/v1/'))return route.abort()
    const endpoint=path.split('/').at(-1)
    reads++
    if(endpoint===denied)return route.fulfill({status:403,json:{error:'forbidden'}})
    if(endpoint==='quotes'&&failure)return route.fulfill(failure==='empty'?{json:{items:[]}}:{status:503,json:{error:'unavailable'}})
    const json=endpoint==='watchlist'?{version:1,symbols:['NVDA']}:endpoint==='bars'?history(day,count):
      endpoint==='quotes'?{items:[cached??quote(day,count-1,delay?141.39:price)]}:{}
    if(endpoint==='quotes'&&delay){delay.requested();await delay.held}
    await route.fulfill({json})
  })
  const send=(message,step=1)=>socket.send(JSON.stringify({epoch:1,seq:seq+=step,...message}))
  await p.routeWebSocket('**/ws/v1/quotes',ws=>{
    socket=ws;connections++;seq=0
    ws.onMessage(raw=>{
      const req=JSON.parse(raw)
      if(req.type==='subscribe')send({type:'ack',requestId:req.requestId,active:req.symbols})
    })
  })
  await p.goto(origin+'/tidal-macro/#stock?symbol=NVDA')
  const chart=p.locator('[data-watch-window]'),svg=chart.locator('svg[role=img]'),hero=p.locator('.watch-hero-price')
  const windowState=()=>chart.evaluate(el=>[el.dataset.watchWindow,el.dataset.watchFirst,el.dataset.watchLast,el.querySelectorAll('[data-market-volume]').length])
  const waitLast=t=>p.waitForFunction(t=>document.querySelector('[data-watch-last]')?.dataset.watchLast===t,t)
  await waitLast(at(prior,count-1))
  await hero.filter({hasText:'125.23'}).waitFor()
  const cacheBadge=p.locator('.watch-market-observation').filter({hasText:'缓存成交'})
  const warning=p.locator('.watch-quote-warning')
  await cacheBadge.waitFor()
  assert.equal(await warning.count(),0)
  assert.equal(await p.locator('.watch-market-forming').count(),0)
  cached=null
  await svg.focus();await p.keyboard.press('=')
  const zoomed=await windowState()
  assert.equal(zoomed[3],Math.round((mobile?64:120)/1.25))
  await p.keyboard.press('Shift+ArrowLeft')
  const held=await windowState()
  assert.equal(held[0],'history')
  send({type:'trade',...quote(day,count,188.53)})
  await hero.filter({hasText:'188.53'}).waitFor()
  assert.deepEqual(await windowState(),held)
  day=next;count=4
  send({type:'trade',...quote(day,count,190.53)})
  await waitLast(at(next,4))
  assert.equal((await windowState())[0],'all')
  count=150
  send({type:'trade',...quote(day,count,191.53)},2)
  await waitLast(at(next,150))
  await p.waitForFunction(()=>document.querySelectorAll("[data-market-volume]").length>10)
  const renewed=await windowState()
  assert.equal(renewed[0],'latest')
  assert.equal(renewed[1],at(next,count+1-zoomed[3]))
  assert.equal(renewed[3],zoomed[3]-1) // A tentative trade has no volume.
  console.log(JSON.stringify({width,zoom:zoomed[3],sameDayHeld:true,renewed}))
  if(width===320){
    await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    const b=await svg.boundingBox(),cd=await p.context().newCDPSession(p)
    const y=b.y+b.height*.52
    const pair=r=>[1,-1].map((side,i)=>({x:b.x+b.width/2+side*r,y,id:i+1}))
    await cd.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:pair(29)})
    for(const r of [34,40,47,51])await cd.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:pair(r)})
    await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await p.waitForFunction(()=>document.querySelectorAll('[data-market-volume]').length===28)
    for(const x of [.22,.5,.78]){
      await p.touchscreen.tap(b.x+b.width*x,y)
      const clearance=await chart.locator('.watch-market-picked-time').evaluate(el=>{
        const selected=el.getBoundingClientRect()
        return [...el.parentElement.querySelectorAll('.watch-market-axis-date')].map(t=>t.getBoundingClientRect())
          .filter(t=>t.width).map(t=>Math.max(selected.left-t.right,t.left-selected.right))
      })
      assert(clearance.length>0&&clearance.every(value=>value>=4),JSON.stringify({x,clearance}))
      console.log(JSON.stringify({width,x,clearance}))
    }
    await svg.focus();await p.keyboard.press('Escape')
    assert.equal(await chart.locator('.watch-market-axis-date:visible').count(),3)
  }
  if(!mobile){
    const retry=p.getByRole('button',{name:'重新同步',exact:true})
    async function blocked(){
      await p.getByRole('alert').filter({hasText:'无访问权限'}).waitFor()
      assert.equal(await p.locator('.watch-market-detail,.watch-hero-price,[data-market-volume],[data-watch-window],.watch-rows').count(),0)
      assert.doesNotMatch(await p.locator('body').innerText(),/141\.39 USD|678\.91 USD/)
    }
    async function resume(){
      denied='';const old=connections
      await retry.click();await hero.filter({hasText:'125.23'}).waitFor();await chart.waitFor()
      assert.equal(connections,old+1)
    }
    const requested=Promise.withResolvers(),hold=Promise.withResolvers()
    delay={requested:requested.resolve,held:hold.promise}
    send({type:'status',stream:'live'},2)
    await Promise.race([requested.promise,new Promise((_,reject)=>{setTimeout(()=>reject(Error('missing quote repair')),12000).unref()})])
    await socket.close({code:1008})
    await blocked()
    delay=null;hold.resolve()
    const before=[reads,connections]
    await p.evaluate(()=>{window.dispatchEvent(new Event('online'));document.dispatchEvent(new Event('visibilitychange'))})
    await p.waitForTimeout(300)
    await blocked();assert.deepEqual([reads,connections],before)
    denied='watchlist'
    await retry.click();await p.getByRole('button',{name:'重新同步',exact:true}).waitFor()
    await blocked();assert.equal(connections,before[1])
    await resume()
    for(const endpoint of ['bars','quotes']){
      denied=endpoint
      send({type:'status',stream:'live'},2)
      await blocked()
      send({type:'trade',...quote(day,count+1,678.91)})
      await p.waitForTimeout(250);await blocked()
      await resume()
    }
    for(const mode of ['503','empty']){
      failure=mode;count++
      send({type:'status',stream:'live'},2)
      await warning.filter({hasText:'报价刷新失败，显示上次有效成交'}).waitFor()
      await hero.filter({hasText:String(price)}).waitFor()
      await waitLast(at(day,count-1))
      await p.getByText('行情源已连接',{exact:true}).waitFor()
      failure='';count++;price++
      send({type:'status',stream:'live'},2)
      await hero.filter({hasText:String(price)}).waitFor()
      await warning.waitFor({state:'detached'})
      await waitLast(at(day,count-1))
      console.log(JSON.stringify({mode,recovered:price}))
    }
    // Reconnect while the five-second cache still contains exactly the
    // trade we just received. Do not send a later trade to hide a rollback.
    const live=quote(day,count,176.39)
    send({type:'trade',...live})
    await waitLast(live.eventTime)
    await p.locator('.watch-market-forming').waitFor()
    const beforeReconnect=await windowState()
    cached={...live,isCached:true,isStale:false}
    await p.context().setOffline(true)
    await p.getByText('连接已暂停',{exact:true}).waitFor()
    await p.context().setOffline(false)
    await cacheBadge.waitFor()
    await hero.filter({hasText:'176.39'}).waitFor()
    assert.equal(await warning.count(),0)
    assert.equal(await p.locator('.watch-market-forming').count(),1)
    assert.deepEqual(await windowState(),beforeReconnect)
    console.log(JSON.stringify({width,cacheHit:true,retained:beforeReconnect[2],quoteWarning:false}))
    await socket.close({code:4403})
    await blocked()
    console.log(JSON.stringify({width,late200Ignored:true,oldFeedIgnored:true,retryGate:true,wsCodes:[1008,4403],http403:['bars','quotes','watchlist']}))
  }
  assert.deepEqual(errors,[])
  await p.close()
 }
}finally{await browser.close()}

import {dailyRequest} from './dailyRequest.mjs'
// Exercise the public host in Chromium. Route every request to an in-memory
// response, with a dead proxy, disabled DNS and no network fallback.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {STOCK_CODES,STOCK_DIRECTORY} from '../ui/stockDirectory.js'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json'))
const origin='https://disketr.github.io',folder='/tidal-macro/',entry=origin+folder+'#stocks'
const feed='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-iex-v1/'
const postFeed='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-sessions-v1/'
const historyFeed='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-history-v1/'
const stocks=STOCK_CODES.filter(s=>s!=='000660.KS')
const visibleCodes=[...stocks,'000660.KS'],byCode=[...[...stocks].sort(),'000660.KS']
const etfs=STOCK_DIRECTORY.filter(r=>r.type.startsWith('ETF')).map(r=>r.symbol)
const epoch=Math.max(...stocks.map(s=>Date.parse(seed[s].generatedAt)))
const at=minutes=>new Date(epoch+minutes*60000).toISOString()
const start=Math.ceil((epoch+30*60000)/300000)*300000
function snapshot(n){
  const rows={}
  for(const symbol of stocks){
    const {history:h,quote:base}=seed[symbol],quote={...base,receivedAt:at(n)}
    if(symbol==='NVDA'){
      quote.price=151.25+n
      quote.change=quote.price-quote.previousClose
      quote.changePercent=quote.change/quote.previousClose*100
      quote.high=Math.max(quote.high,quote.price)
    }
    // Missing and zero have different sort semantics. Missing channels are
    // explicit withdrawals, never an excuse to redisplay the bundled seed.
    if(symbol==='NOK')quote.volume=null
    if(symbol==='NOK'&&n===2)quote.isCached=true
    if(symbol==='TSM')quote.volume=0
    if(symbol==='AMD')quote.previousClose=quote.baselineDate=quote.change=quote.changePercent=null
    const points=Array.from({length:40},(_,i)=>{
      const b=h.bars[Math.floor(i*(h.bars.length-1)/39)]
      return [b.time,b.close]
    })
    const last=h.bars.at(-1)
    const missing=symbol==='RAM'||symbol==='AMD'||(symbol==='INTC'&&n===2)
    rows[symbol]={generatedAt:at(n),quote:symbol==='MU'?null:quote,
      history:symbol==='RAM'?null:{tradingDate:h.tradingDate,asOf:h.asOf,points},
      regularClose:missing?null:{time:last.time,price:last.close,volume:last.volume}}
  }
  return {version:2,rows}
}

// Only SPCX may switch. AAPL already traded after hours on IEX and GOOG
// lacks a verified SIP close. The other symbols have no SIP post trade.
function postSnapshot(){
  const rows={}
  for(const symbol of stocks){
    const {quote:q,history:h}=seed[symbol],ms=Date.parse(h.requestedEnd)
    const stamp=min=>new Date(ms+min*60000).toISOString()
    const price=symbol==='SPCX'?153.98:q.price
    rows[symbol]={symbol,generatedAt:at(1),tradeDate:q.tradingDate,previousDate:q.baselineDate,previousClose:152.41,
      close:stamp(0),end:stamp(240),through:stamp(240),
      regularClose:symbol==='GOOG'?null:{time:stamp(-1),price,volume:500},
      post:['SPCX','AAPL','GOOG'].includes(symbol)?
        {time:stamp(239),price:symbol==='SPCX'?154.5934:price+1,open:price,low:price,high:price+2,volume:125}:null}
  }
  return {version:2,rows}
}
const posts=postSnapshot()
function expected(row,symbol){
  if(!row?.quote)return {}
  const q=row.quote
  if(symbol==='SPCX')return {price:154.5934,volume:125,changePercent:2.1834/152.41*100}
  return q
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'1440,768,390,320').split(',').map(Number)){
    const mobile=width<650,errors=[],blocked=[],requests=[],historyRequests=[],postRequests=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      reducedMotion:'reduce',serviceWorkers:'block',locale:'zh-CN'})
    let data=snapshot(1),offline=false,postOffline=false
    const pending=Promise.withResolvers()
    await ctx.route('**/*',async route=>{
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),u=new URL(req.url())
      if(req.method()==='GET'&&!req.postData()){
        if(u.origin===origin&&u.pathname===folder&&!u.search)
          return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(u.origin===origin&&/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(u.pathname))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+u.pathname.split('/').at(-1))})
        const key=u.pathname.split('/').at(-1).replace(/\.json$/,'')
        if(u.origin+u.pathname===postFeed+'directory.json'&&new URL(req.frame().url()).hash==='#stocks'){
          const h=await req.allHeaders(),last=requests.at(-1)
          if(h.cookie||h.authorization||h.referer)blocked.push('Private metadata in SIP directory request')
          if(last?.key!=='directory-v2'||u.search!=='?v='+Math.floor(Number(last.v.slice(3))/5))
            blocked.push('Unexpected SIP request order or version '+u.search)
          postRequests.push(u.search)
          if(postRequests.length===1)await pending.promise
          if(postOffline)return route.abort('failed')
          return route.fulfill({contentType:'text/plain',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(posts)})
        }
        // The current IEX quote may need today's earlier session. An
        // unavailable reference must not disrupt the main quote or chart.
        if(!req.postData()&&stocks.includes(key)&&['regular','pre'].includes(data.rows[key]?.quote?.session)&&
          u.origin+u.pathname===postFeed+key+'.json'&&
          /^\?v=\d+$/.test(u.search)&&new URL(req.frame().url()).hash==='#market-stock?symbol='+key){
          const h=await req.allHeaders()
          if(h.cookie||h.authorization||h.referer)blocked.push('Unexpected reference headers')
          return route.abort('failed')
        }
        // 15-minute candles now open a week. Verify the two expected
        // requests and use the existing single-day fallback in this test.
        if(['AAPL','TSLA'].includes(key)&&u.origin+u.pathname===historyFeed+key+'.json'&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.referer||headers.cookie||headers.authorization)blocked.push('Private metadata in history request')
          historyRequests.push(key)
          return route.abort('failed')
        }
        if((key==='directory-v2'||stocks.includes(key))&&u.origin+u.pathname===feed+key+'.json'&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Private metadata in '+key+' request')
          requests.push({key,v:u.search})
          if(offline)return route.abort('failed')
          // The simulated CDN serves stale detail files after two directory withdrawals.
          const body=key==='directory-v2'?data:['MU','RAM'].includes(key)?seed[key]:
            {...seed[key],generatedAt:data.rows[key].generatedAt,quote:data.rows[key].quote}
          return route.fulfill({contentType:'text/plain; charset=utf-8',headers:{'access-control-allow-origin':'*'},
            body:JSON.stringify(body)})
        }
      }
      blocked.push(req.method()+' '+u.origin+u.pathname)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(5000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.clock.install({time:new Date(start)})
    const board=p.locator('.market-board'),detail=p.locator('.stock-dir-detail')
    const launcher=p.locator('#global-search')
    const modal=p.getByRole('dialog',{name:'站内搜索'})
    const input=modal.getByRole('textbox')
    async function searchBoard(value,apply=true){
      await press(launcher)
      await input.fill(value)
      if(apply){
        await press(modal.getByRole('button',{name:'筛选股市列表'}))
        await modal.waitFor({state:'hidden'})
      }
    }
    const codes=()=>board.locator('[data-stock-code]').evaluateAll(els=>els.map(e=>e.dataset.stockCode))
    const row=s=>board.locator('[data-stock-code="'+s+'"]')
    const source=s=>row(s).locator('.mb-last').getAttribute('data-quote-source')
    const postState=state=>p.locator('.market-board[data-post-state="'+state+'"]').waitFor()
    const favorite=(section,s)=>section.locator('button[data-favorite="'+s+'"]')
    const feedSince=index=>requests.slice(index).map(r=>r.key)
    async function press(el){
      await el.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
      if(mobile)await el.tap()
      else await el.click()
    }
    const snap=async name=>{
      if(process.env.TIDAL_BOARD_SHOTS)await p.screenshot({path:process.env.TIDAL_BOARD_SHOTS+'/'+width+'-'+name+'.png'})
    }
    const switchColumn=async key=>{
      const button=board.locator('[data-board-column="'+key+'"]')
      await press(button)
      assert.equal(await button.getAttribute('aria-pressed'),'true')
    }
    async function noTradeTime(list){
      const items=list.locator('[data-stock-code]')
      assert.equal(await items.count(),STOCK_CODES.length)
      const tagged=await items.evaluateAll(els=>els.filter(row=>{
        // Include hover hints, assistive text and invisible content.
        const fields=[...row.querySelectorAll('[title],[aria-label],[alt]')]
        const text=nodes=>[row.textContent,...nodes.flatMap(el=>['title','aria-label','alt'].map(k=>el.getAttribute(k)))].join(' ')
        // The trend's regular-session sampling scope is independent of the price.
        return row.querySelector('time,.sip-when')||/末笔|最后成交|\d{1,2}:\d{2}/.test(text(fields))||
          /盘前|盘后|夜盘|盘中|常规时段/.test(text(fields.filter(el=>!el.closest('.mb-trend'))))
      }).map(el=>el.dataset.stockCode))
      assert.deepEqual(tagged,[],'Per-row trade times or sessions must not be exposed')
    }
    async function checkPrice(){
      await noTradeTime(board)
      assert.doesNotMatch(await board.textContent(),/末笔|最后成交/)
      const issue=await board.locator('.mb-item').evaluateAll(items=>items.filter(item=>{
        const field=item.querySelector('.mb-last'),price=field.querySelector('b')
        const box=item.querySelector('.stock-dir-open').getBoundingClientRect()
        const center=el=>{const r=el.getBoundingClientRect();return r.top+r.height/2}
        return box.height<44||item.querySelector('[data-favorite]').getBoundingClientRect().height<44||
          (!field.querySelector('small')&&Math.abs(center(price)-box.top-box.height/2)>1)
      }).map(el=>el.dataset.stockCode))
      assert.deepEqual(issue,[],'Prices must be centered and actions remain touch-sized')
      assert.equal(await row('AAPL').locator('.mb-last').innerText(),await row('AAPL').locator('.mb-last b').innerText())
      assert.equal(await row('AAPL').locator('.mb-last small').count(),0)
      assert.match(await board.locator('[data-board-info]').innerText(),/美东.*IEX/s)
    }
    async function assertControls(){
      const controls=await p.evaluate(()=>{
        const measure=selector=>{
          const el=document.querySelector(selector),box=el.getBoundingClientRect()
          const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)
          return {selector,hit:el.contains(hit),w:box.width,h:box.height,y:box.y,bottom:box.bottom,x:box.x,right:box.right}
        }
        return ['#global-search','.mb-theme','[data-board-info]','[aria-label="刷新行情"]','[aria-label="SIP 快照"]'].map(measure)
      })
      for(const c of controls)assert(c.hit&&c.w>=44&&c.h>=44&&c.x>=0&&c.right<=width+1,JSON.stringify(c))
      const [search,theme,info,refresh,sip]=controls
      assert(theme.x>=search.right&&theme.bottom<=sip.y&&Math.abs(theme.y-search.y)<=2,JSON.stringify(controls))
      assert(info.right<=refresh.x+1&&refresh.right<=sip.x+1,JSON.stringify(controls))
    }
    const sort=key=>press(board.locator('button[data-sort="'+key+'"]'))
    const filter=key=>press(board.locator('button[data-market-filter="'+key+'"]'))
    const overflow=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Overflow '+width)
    async function waitPrice(){
      await row('NVDA').locator('.mb-last b').filter({hasText:data.rows.NVDA.quote.price.toFixed(2)}).waitFor()
    }
    async function visibility(hidden){
      // A background-tab simulation in headless Chromium, independent of navigation.
      await p.evaluate(hidden=>{
        if(hidden)Object.defineProperties(document,{hidden:{configurable:true,value:true},
          visibilityState:{configurable:true,value:'hidden'}})
        else{
          // Restore Chromium's real pagehide behavior before a subsequent reload.
          delete document.hidden
          delete document.visibilityState
        }
        document.dispatchEvent(new Event('visibilitychange'))
      },hidden)
    }
    async function open(symbol,behavior='click'){
      const before=requests.length
      if(behavior==='enter')await row(symbol).locator('.stock-dir-open').press('Enter')
      else if(behavior==='trend')await press(row(symbol).locator('.mb-spark'))
      else await press(row(symbol).locator('.stock-dir-open'))
      const state=['MU','RAM'].includes(symbol)?'older':'synced'
      await detail.locator('[data-iex-symbol="'+symbol+'"][data-iex-state="'+state+'"]').waitFor()
      assert.equal(new URL(p.url()).hash,'#market-stock?symbol='+symbol)
      assert.deepEqual(feedSince(before),[symbol])
      await overflow()
    }
    async function nextStock(symbol){
      const before=requests.length
      await press(detail.locator('button[aria-label="下一只"]'))
      await detail.locator('[data-iex-symbol="'+symbol+'"][data-iex-state="synced"]').waitFor()
      assert.equal(new URL(p.url()).hash,'#market-stock?symbol='+symbol)
      assert.deepEqual(feedSince(before),[symbol])
      await overflow()
    }
    async function back(){
      // The retained table can paint before its mount-time fetch. Wait for
      // that exact request before attributing any network traffic to reload.
      const before=requests.length
      const refresh=p.waitForResponse(r=>r.url().startsWith(feed+'directory-v2.json?v='))
      await press(detail.getByRole('button',{name:'返回股市目录',exact:true}))
      await board.waitFor()
      await (await refresh).finished()
      assert.deepEqual(feedSince(before),['directory-v2'])
    }
    try{
      await p.goto(entry)
      await board.waitFor()
      await waitPrice()
      await postState('loading')
      assert.match(await board.locator('[data-board-info]').innerText(),/同步中/)
      assert.equal(await source('SPCX'),'IEX')
      const firstTop=async()=>board.locator('.mb-item').first().evaluate(e=>e.getBoundingClientRect().top)
      const beforePost=await firstTop()
      pending.resolve()
      await postState('synced')
      assert.equal(await firstTop(),beforePost,'Completing the SIP directory must not move the list')
      assert.deepEqual(postRequests,['?v='+Math.floor(start/300000)])
      assert.equal(requests[0].v,'?v='+Math.floor(start/60000))
      assert.match(await board.locator('[data-board-info]').innerText(),/IEX.*延迟 SIP/)
      assert.doesNotMatch(await board.locator('[data-board-info]').innerText(),/同步中/)
      await assertControls()
      await snap('volume')
      assert.deepEqual(await codes(),visibleCodes)
      assert.match(await board.innerText(),/IEX/)
      assert.deepEqual(feedSince(0),['directory-v2'])
      assert.equal(await board.locator('.mb-open,.stock-dir-open svg:not(.mb-spark)').count(),0)
      const layout=await board.evaluate(el=>{
        const head=el.querySelector('.mb-head')
        const visible=grid=>[...grid.children].filter(cell=>cell.getClientRects().length)
        const tracks=grid=>getComputedStyle(grid).gridTemplateColumns.split(' ').length
        const cells=visible(head),bounds=cells.map(c=>c.getBoundingClientRect())
        const misaligned=[...el.querySelectorAll('.mb-item')].filter(item=>{
          const row=item.querySelector('button.stock-dir-open'),fields=visible(row)
          if(!item.querySelector(':scope > button[data-favorite]')||row.children.length!==6||
            fields.length!==cells.length||tracks(row)!==fields.length||row.scrollWidth>row.clientWidth+1)return true
          return fields.some((field,i)=>{
            const box=field.getBoundingClientRect()
            return Math.abs(box.left-bounds[i].left)>1||Math.abs(box.right-bounds[i].right)>1
          })
        }).map(item=>item.dataset.stockCode)
        return {width:el.clientWidth,labels:[...head.children].map(c=>c.textContent),
          visible:cells.map(c=>c.textContent),tracks:tracks(head),misaligned}
      })
      const labels=['代码','最新价','涨跌幅','成交量','日内区间','盘中走势']
      const columns=labels.filter(label=>label==='日内区间'?layout.width>920:label!=='盘中走势'||layout.width>760)
      assert.deepEqual(layout.labels,labels)
      assert.deepEqual(layout.visible,columns)
      assert.equal(layout.tracks,columns.length,'No trailing empty grid track')
      assert.deepEqual(layout.misaligned,[],JSON.stringify(layout))
      assert.equal(await board.locator('.mb-spark').count(),28)
      assert.equal(await row('NVDA').locator('.mb-spark path[stroke]').evaluate(el=>el.getAttribute('d').split('L').length),40)
      assert.equal(await row('MU').locator('.mb-last b').textContent(),'—')
      assert.equal(await row('NOK').locator('.mb-vol').textContent(),'—')
      assert.equal(await row('TSM').locator('.mb-vol').textContent(),'0')
      assert.equal(await row('AMD').locator('.mb-move b').textContent(),'—')
      assert.equal(await source('MU'),null)
      assert.equal(await source('SPCX'),'SIP')
      assert.equal(await row('SPCX').locator('.mb-last').innerText(),'154.5934')
      assert.equal(await row('SPCX').locator('.mb-move b').innerText(),'+1.43%')
      assert.equal(await row('SPCX').locator('.mb-move small').innerText(),'+2.18')
      assert.equal(await row('SPCX').locator('.mb-vol').innerText(),'125')
      assert.equal(await row('SPCX').locator('.mb-track i').count(),0)
      assert.match(await row('SPCX').locator('.mb-last').getAttribute('title'),/延迟 SIP/)
      assert.match(await row('SPCX').locator('.stock-dir-open').getAttribute('aria-label'),/延迟 SIP/)
      assert.equal(await source('AAPL'),'IEX')
      assert.equal(await row('AAPL').locator('.mb-last b').innerText(),'337.56')
      assert.equal(await row('AAPL').locator('.mb-move b').innerText(),'+2.70%')
      assert.equal(await row('AAPL').locator('.mb-move small').innerText(),'+8.88')
      assert.equal(await source('GOOG'),'IEX')
      assert.equal(await row('GOOG').locator('.mb-move b').innerText(),'+1.25%')
      assert.equal(await favorite(board,'AAPL').getAttribute('aria-pressed'),'false')
      const clipped=await board.locator('.mb-last b,.mb-move b,.mb-vol,button[data-sort],button[data-favorite],[data-board-info]').evaluateAll(
        els=>els.filter(el=>{
          const box=el.getBoundingClientRect()
          return !box.width||box.left< -1||box.right>innerWidth+1||el.scrollWidth>el.clientWidth+1
        }).map(el=>[el.closest('[data-stock-code]')?.dataset.stockCode,el.className,el.textContent]))
      assert.deepEqual(clipped,[],'Critical numbers and controls must fit each row')
      await overflow()

      assert.equal(await board.locator('.mb-item').count(),stocks.length)
      assert.equal(await board.locator('.mb-info-item').count(),1)
      assert.match(await row('000660.KS').innerText(),/仅资料/)
      assert.match(await row('SPCX').innerText(),/SpaceX/)
      assert.equal(await row('GOOG').locator('.mb-last b').innerText(),String(data.rows.GOOG.quote.price))
      await checkPrice()
      assert.equal(await board.locator('[data-market-phase]').count(),1)
      assert.equal(await board.locator('.mb-overview strong').innerText(),'29')
      const changes=stocks.map(s=>expected(data.rows[s],s).changePercent).filter(Number.isFinite)
      const breadth=await board.locator('.mb-overview').innerText()
      assert(breadth.includes('涨 '+changes.filter(n=>n>0).length)&&breadth.includes('跌 '+changes.filter(n=>n<0).length),breadth)
      assert.match(await board.locator('.mb-stale').innerText(),/缺值 2/)
      assert.equal(await board.locator('.mb-item').filter({hasText:/盘后|盘前|盘中/}).count(),0)
      await press(board.locator('[data-board-info]'))
      const about=p.getByRole('dialog',{name:'行情说明'})
      assert.match(await about.innerText(),/IEX.*分钟/)
      assert.match(await about.innerText(),/可能延迟/)
      assert.match(await about.innerText(),/SIP.*延迟至少 15 分钟/)
      assert.match(await about.innerText(),/日涨跌按同源上一交易日常规收盘价计算/)
      assert.match(await about.locator('.mb-sip-symbols').innerText(),/SPCX.*延迟 SIP/)
      assert.doesNotMatch(await about.locator('.mb-sip-symbols').innerText(),/AAPL|GOOG/)
      assert.match(await about.innerText(),/最新价可包含盘前、盘后成交，报价时间见个股详情。/)
      assert.match(await about.innerText(),/盘中走势取自常规时段/)
      assert.match(await row('AAPL').locator('.mb-spark').getAttribute('aria-label'),/盘中走势，首末采样/)
      assert.doesNotMatch(await about.innerText(),/末笔|最后成交/)
      await p.keyboard.press('Escape')
      await about.waitFor({state:'hidden'})
      if(layout.width<=760){
        await switchColumn('trend')
        assert.equal(await row('AAPL').locator('.mb-vol').isVisible(),false)
        assert.equal(await row('AAPL').locator('.mb-spark').isVisible(),true)
        assert.equal(await board.locator('.mb-head .mb-trend').innerText(),'盘中走势')
        await snap('trend')
        await overflow()
        await switchColumn('volume')
      }else assert.equal(await board.locator('.mb-switch').isVisible(),false)
      await press(board.getByRole('button',{name:'切换浅色'}))
      assert.equal(await board.evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)')
      await assertControls()
      await checkPrice()
      await snap('light')
      await press(board.locator('[data-board-info]'))
      const closeAbout=about.getByRole('button',{name:'关闭行情说明'})
      assert.equal(await closeAbout.locator('path').evaluate(el=>getComputedStyle(el).stroke),'rgb(22, 27, 34)')
      await press(closeAbout)
      await about.waitFor({state:'hidden'})
      await press(board.getByRole('button',{name:'切换深色'}))
      assert.deepEqual(feedSince(0),['directory-v2'])
      // One directory file per visible refresh, also when the request fails.
      data=snapshot(2)
      await p.clock.fastForward(61000)
      await waitPrice()
      assert.match(await row('NOK').locator('.mb-last').innerText(),/缓存/)
      assert.equal(await row('INTC').locator('.mb-move b').innerText(),'+0.46%','Missing same-day close has no effect on daily change')
      assert.equal(await source('SPCX'),'SIP')
      assert.equal(postRequests.length,1)
      await noTradeTime(board)
      assert.notEqual(requests[0].v,requests[1].v)
      offline=true
      await p.clock.fastForward(61000)
      await p.locator('.market-board[data-feed-state="offline"]').waitFor()
      assert.deepEqual(feedSince(0),['directory-v2','directory-v2','directory-v2'])
      assert.equal(postRequests.length,1)
      await waitPrice()
      offline=false
      await visibility(true)
      data=snapshot(3)
      await p.clock.fastForward(130000)
      await p.waitForTimeout(100)
      assert.deepEqual(feedSince(3),[])
      await visibility(false)
      await waitPrice()
      assert.deepEqual(feedSince(3),['directory-v2'])
      assert.equal(postRequests.length,1,'Reuse SIP within five minutes, including tab return')
      assert.equal(await source('SPCX'),'SIP')

      for(const [key,field] of [['price','price'],['percent','changePercent'],['volume','volume']]){
        const value=s=>expected(data.rows[s],s)[field]??null
        const available=STOCK_CODES.filter(s=>value(s)!==null)
        for(const sign of [-1,1]){
          await sort(key)
          const shown=await codes()
          assert.deepEqual(shown.slice(0,available.length),[...available].sort((a,b)=>sign*(value(a)-value(b))),key)
          assert.deepEqual(shown.slice(available.length).sort(),STOCK_CODES.filter(s=>value(s)===null).sort())
        }
        await sort(key)
        assert.deepEqual(await codes(),visibleCodes)
      }
      // Expiry, failure and retry within the same five-minute version.
      assert.deepEqual(feedSince(4),[])
      data=snapshot(4)
      postOffline=true
      await p.clock.fastForward(61000)
      await waitPrice()
      await postState('offline')
      assert.equal(await source('SPCX'),'IEX')
      assert.match(await board.locator('.mb-warning').innerText(),/延迟 SIP 同步失败/)
      assert.equal(postRequests.length,2)
      assert.notEqual(postRequests[0],postRequests[1])
      postOffline=false
      data=snapshot(5)
      await p.clock.fastForward(61000)
      await waitPrice()
      await postState('synced')
      assert.equal(await source('SPCX'),'SIP')
      assert.equal(await board.locator('.mb-warning').innerText(),'未标「SIP 收盘」的标的显示最近报价，可能含盘后成交')
      assert.deepEqual(feedSince(4),['directory-v2','directory-v2'])
      assert.equal(postRequests.length,3)
      assert.equal(postRequests[1],postRequests[2])
      await sort('code')
      assert.deepEqual(await codes(),byCode)
      await filter('etf')
      assert.deepEqual(await codes(),[...etfs].sort())
      await filter('us')
      assert.deepEqual(await codes(),stocks.filter(s=>!etfs.includes(s)).sort())
      await filter('all')
      await overflow()
      const marker='搜索内容不应保存'
      assert.equal(await board.locator('input[type="search"]').count(),0)
      assert.match(await launcher.textContent(),/搜索股票/)
      assert.equal(await p.locator('header.top .status:visible,header.top [aria-label="同步缓存"]:visible').count(),0)
      assert.equal(await p.locator('#global-search:visible').count(),1)
      await searchBoard(marker,false)
      assert.match(await modal.getByRole('status').textContent(),/没有匹配/)
      assert.equal(await modal.locator('.stock-apply-filter').count(),0)
      await input.fill('BTC')
      assert.equal(await modal.locator('[data-search-target]').first().getAttribute('data-search-target'),'asset/btc')
      assert.equal(await modal.locator('.stock-apply-filter').count(),0)
      await input.press('Escape')
      await modal.waitFor({state:'hidden'})
      assert.deepEqual(await codes(),byCode)
      assert.equal(await p.evaluate(m=>JSON.stringify([location.href,history.state,localStorage,sessionStorage]).includes(m),marker),false)
      await searchBoard('海力士')
      assert.deepEqual(await codes(),['SKHY','000660.KS'])
      await searchBoard('ｎｖｄａ')
      assert.deepEqual(await codes(),['NVDA'])
      await press(favorite(board,'NVDA'))
      assert.equal(await favorite(board,'NVDA').getAttribute('aria-pressed'),'true')
      assert.equal(p.url(),entry)
      assert.deepEqual(feedSince(6),[])
      await open('NVDA',mobile?'click':'enter')
      assert.equal(await detail.locator('.desk-step').count(),0)
      assert.equal(await favorite(detail,'NVDA').getAttribute('aria-pressed'),'true')
      await press(favorite(detail,'NVDA'))
      assert.equal(await favorite(detail,'NVDA').getAttribute('aria-pressed'),'false')
      const inside=requests.length
      await p.clock.fastForward(61000)
      await p.waitForTimeout(100)
      assert.deepEqual(feedSince(inside),['NVDA'])
      await back()
      await board.waitFor()
      assert.equal(p.url(),entry)
      assert.equal(await board.locator('.stock-query span').first().textContent(),'ｎｖｄａ')
      assert.equal(await favorite(board,'NVDA').getAttribute('aria-pressed'),'false')
      await p.waitForFunction(()=>document.activeElement?.dataset.return==='public-stock-directory:NVDA')
      await press(board.getByRole('button',{name:'清除筛选 ｎｖｄａ'}))
      await searchBoard('特斯拉',false)
      for(const [term,symbol] of [['特斯拉','TSLA'],['苹果','AAPL'],['ｎｖｄａ','NVDA'],['海力士','000660.KS'],['BTC','btc']]){
        await input.fill(term)
        assert.equal(await modal.locator('[data-search-target]').first().getAttribute('data-search-target'),
          (symbol==='btc'?'asset/':'market-stock/')+symbol)
      }
      await input.fill('TSLA')
      await input.press('Enter')
      await detail.locator('[data-iex-symbol="TSLA"]').waitFor()
      await nextStock('TSM')
      await back()
      if(layout.width<=760)await switchColumn('trend')
      await open('TSLA',layout.width<=760?'trend':'click')
      await nextStock('TSM')
      await back()
      if(layout.width<=760){
        assert.equal(await board.locator('[data-board-column="trend"]').getAttribute('aria-pressed'),'true')
        assert.equal(await row('TSM').locator('.mb-spark').isVisible(),true)
        await switchColumn('volume')
      }
      await board.waitFor()
      assert.deepEqual(await codes(),byCode)
      await press(favorite(board,'AAPL'))
      await filter('favorites')
      assert.deepEqual(await codes(),['AAPL'])
      await filter('all')
      await press(favorite(board,'TSLA'))
      await filter('favorites')
      assert.deepEqual(await codes(),['AAPL','TSLA'])
      assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.getItem('tidal.public.favorites.v1'))),['AAPL','TSLA'])
      await open('AAPL',columns.includes('盘中走势')?'trend':'click')
      const fifteen=detail.getByRole('button',{name:'15分',exact:true})
      assert.deepEqual(historyRequests,[])
      await Promise.all([p.waitForRequest(r=>r.url().startsWith(historyFeed+'AAPL.json?')),press(fifteen)])
      assert.equal(await fifteen.getAttribute('aria-pressed'),'true')
      await Promise.all([p.waitForRequest(r=>r.url().startsWith(historyFeed+'TSLA.json?')),nextStock('TSLA')])
      assert.equal(await fifteen.getAttribute('aria-pressed'),'true')
      await back()
      await board.waitFor()
      assert.deepEqual(await codes(),['AAPL','TSLA'])
      await p.waitForFunction(()=>document.activeElement?.dataset.return==='public-stock-directory:TSLA')
      await filter('all')
      await overflow()
      const reload=requests.length
      await p.reload()
      await board.waitFor()
      await waitPrice()
      assert.deepEqual(feedSince(reload),['directory-v2'])
      assert.deepEqual(await codes(),visibleCodes)
      assert.equal(await favorite(board,'AAPL').getAttribute('aria-pressed'),'true')
      await open('AAPL')
      assert.equal(await favorite(detail,'AAPL').getAttribute('aria-pressed'),'true')
      await nextStock('SPCX')
      const selected=requests.length
      await press(detail.getByRole('button',{name:'选择股票',exact:true}))
      const dialog=detail.getByRole('dialog',{name:'选择股票'})
      const chooser=dialog.getByRole('searchbox',{name:'搜索股票'})
      await chooser.fill('英伟达')
      await overflow()
      assert.deepEqual(feedSince(selected),[])
      await chooser.press('Enter')
      await dialog.waitFor({state:'hidden'})
      await detail.locator('[data-iex-symbol="NVDA"][data-iex-state="synced"]').waitFor()
      assert.deepEqual(feedSince(selected),['NVDA'])
      await back()
      await board.waitFor()
      assert.equal(p.url(),entry)
      await open('MU')
      assert.equal(await detail.locator('.iex-price strong').innerText(),'—')
      await back()
      await board.waitFor()
      await open('RAM')
      assert.equal(await detail.locator('.watch-market-chart').count(),0)
      await back()
      await board.waitFor()
      await press(board.getByRole('button',{name:'SIP 快照',exact:true}))
      const archive=p.locator('.sip-list')
      await archive.locator('.sip-caption').waitFor()
      await noTradeTime(archive)
      assert.match(await archive.locator('.sip-caption').innerText(),/美东.*延迟 SIP.*非实时/s)
      assert.doesNotMatch(await archive.locator('.sip-columns').textContent(),/美东时间/)
      assert(await archive.locator('.sip-quote').count()>0)
      await snap('sip')
      assert.equal(await p.locator('.stock-directory-list-page input[type="search"]').count(),0)
      const archived=requests.length,postArchived=postRequests.length
      await p.clock.fastForward(130000)
      await p.waitForTimeout(100)
      assert.deepEqual(feedSince(archived),[])
      assert.equal(postRequests.length,postArchived)
      await overflow()
      await press(p.getByRole('button',{name:'IEX 行情',exact:true}))
      await board.waitFor()
      await waitPrice()
      if(width===1440){
        await p.evaluate(()=>{
          const set=Storage.prototype.setItem
          Storage.prototype.setItem=function(key,value){
            if(this===localStorage)throw new DOMException('Storage blocked','SecurityError')
            return set.call(this,key,value)
          }
        })
        await press(favorite(board,'NVDA'))
        await board.getByText(/浏览器存储不可用/).waitFor()
        assert.equal(await favorite(board,'NVDA').getAttribute('aria-pressed'),'true')
        await p.reload()
        await waitPrice()
        assert.equal(await favorite(board,'NVDA').getAttribute('aria-pressed'),'false')
      }
      // Invalid close evidence must reject the entire batch. A valid v2
      // without regular candidates must also skip the SIP directory.
      const beforeInvalid=requests.length,postBeforeInvalid=postRequests.length
      data=snapshot(6)
      data.rows.AAPL.regularClose.price+=1
      await p.reload()
      await p.locator('.market-board[data-feed-state="offline"]').waitFor()
      data=snapshot(7)
      for(const r of Object.values(data.rows))if(r.quote?.session==='regular')r.quote=null
      await p.reload()
      await p.locator('.market-board[data-feed-state="synced"]').waitFor()
      assert.equal(await source('SPCX'),null)
      assert.deepEqual(feedSince(beforeInvalid),['directory-v2','directory-v2'])
      assert.equal(postRequests.length,postBeforeInvalid)
      assert.deepEqual(errors,[])
      assert.deepEqual(historyRequests,['AAPL','TSLA'])
      assert.deepEqual(blocked,[])
      console.log(JSON.stringify({width,rows:29,information:1,us:stocks.length-etfs.length,etfs:etfs.length,sorts:10,compactPrices:true,hiddenTradeTimes:['IEX','SIP'],poll:true,localFavorites:true,
        restored:true,withdrawals:['MU','RAM'],next:['TSLA','SPCX'],switchTo:'NVDA',requests:feedSince(0),postRequests}))
    }catch(error){
      console.error({width,requests,postRequests,errors,blocked,url:p.url(),visible:(await p.locator('body').innerText()).slice(0,950)})
      throw error
    }finally{pending.resolve();await ctx.close()}
  }
}finally{await browser.close()}

import {historyServer} from './fullHistoryBrowser.mjs'
import {dailyRequest} from './dailyRequest.mjs'
// Exercise the generated public site without connecting to a provider or GitHub.
// Prices, volumes, cancellations and late responses exist only in this process.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json'))
const site='https://disketr.github.io/tidal-macro/'
const repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const iex=repo+'public-iex-v1/',sessionFeed=repo+'public-sessions-v1/'
const minute=60000,stamp=t=>new Date(t).toISOString()
const keys=['overnight','pre','regular','post']

function fixture(symbol,revision=0,date=18){
  // Winter in New York. MU has an early close. AAPL is current through
  // 04:15 ET with only a reference quote during the overnight session.
  const early=symbol==='MU',partial=symbol==='AAPL'
  const tradeDate=early?'2026-11-27':'2026-12-'+date
  const previousDate=early?'2026-11-25':'2026-12-'+(date===14?11:date-1)
  const t=Date.parse(tradeDate+'T01:00Z'),at=n=>stamp(t+n*minute)
  const length=[480,330,early?210:390,240],offset=[0,480,810,early?1020:1200]
  const stop=early?1260:1440,through=partial?495:stop
  const result={version:1,symbol,tradeDate,previousDate,previousClose:98.5,
    nightStart:at(0),preStart:at(480),open:at(810),close:at(offset[3]),end:at(stop),
    generatedAt:at(through+16+revision),through:at(through),
    reference:{time:stamp(t+480*minute-30000),bid:104.75,ask:104.79},sessions:{}}
  for(const [j,key] of keys.entries()){
    const count=partial?(key==='pre'?15:0):length[j]
    result.sessions[key]=Array.from({length:count},(_,i)=>{
      const cents=10000+j*2000+i
      return {time:at(offset[j]+i),open:cents/100,high:(cents+5)/100,low:(cents-5)/100,
        close:(cents+1)/100,volume:(j+1)*10+i}
    })
  }
  return result
}
const initial=fixture('NVDA',2)
const previous=[14,15,16,17].map(date=>({...fixture('NVDA',0,date),reference:null}))
// Each file is valid in isolation, but the Dec 16 document skips Dec 15.
const disconnected=previous.map((day,i)=>i===2?{...day,previousDate:previous[0].tradeDate}:day)
const older=fixture('NVDA',1)
older.sessions.pre=null
const withdrawn=fixture('NVDA',3)
withdrawn.sessions.pre=null
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,blocked=[],errors=[],quotes=[],requests=[],archives=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN'})
    const responses={NVDA:initial,AAPL:initial,MU:null,SKHY:fixture('SKHY')}
    const history=historyServer()
    let archive=disconnected
    let release,finished
    const slow=new Promise(done=>{release=done}),delivered=new Promise(done=>{finished=done})
    await ctx.route('**/*',async route=>{
      if(await history.handle(route))return
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),u=new URL(req.url()),url=u.origin+u.pathname
      const name=u.pathname.split('/').at(-1),code=name.replace(/(?:\.previous)?\.json$/,'')
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        if(Object.hasOwn(responses,code)&&/^\?v=\d+$/.test(u.search)&&
          [iex+code+'.json',sessionFeed+code+'.json',sessionFeed+'NVDA.previous.json',sessionFeed+'RAM.previous.json'].includes(url)){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected request metadata')
          const send=body=>route.fulfill({contentType:'text/plain; charset=utf-8',
            headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)})
          if(url===iex+name){
            quotes.push(code)
            return send(seed[code])
          }
          if(name.endsWith('.previous.json')){
            archives.push(code)
            return send(archive)
          }
          requests.push(code)
          if(code==='SKHY'&&requests.filter(s=>s===code).length===1){
            // The old post view's request is cancelled when moving to IEX.
            // A late packet must not clear the new close or the post quote.
            const obsolete=fixture('SKHY',1)
            obsolete.sessions.pre=null
            obsolete.sessions.regular=null
            obsolete.sessions.post=null
            await slow
            try{await send(obsolete)}finally{finished()}
            return
          }
          return responses[code]?send(responses[code]):route.abort('failed')
        }
      }
      blocked.push(req.method()+' '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage()
    await p.clock.setFixedTime(new Date('2026-12-19T12:00:00Z'))
    p.setDefaultTimeout(6000)
    p.on('pageerror',e=>errors.push(e.message))
    const root=p.locator('.iex-public-detail'),chart=root.locator('.watch-market-chart'),svg=chart.getByRole('img')
    const session=id=>root.locator('button[data-session="'+id+'"]')
    const grain=id=>root.locator('button[data-grain="'+id+'"]')
    const action=name=>root.getByRole('button',{name,exact:true})
    const state=phase=>p.locator('.iex-public-detail[data-session-state="'+phase+'"]').waitFor()
    const paint=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    async function press(el){
      if(!await el.isVisible()&&await el.count()===1){
        const menu=await el.evaluate(b=>b.hasAttribute('data-session')?'[data-chart-menu]':
          b.hasAttribute('data-grain')?'[data-more-periods]':null)
        if(menu)await press(p.locator(menu))
      }
      await el.evaluate(e=>e.scrollIntoView({block:'center',inline:'center',behavior:'instant'}))
      if(mobile)await el.tap()
      else{await el.click();await p.mouse.move(0,0)}
      await paint()
    }
    async function fits(){
      const overflow=await root.evaluate(el=>[document.documentElement.scrollWidth-innerWidth,el.scrollWidth-el.clientWidth])
      assert(overflow.every(px=>px<=1),JSON.stringify({width,overflow}))
    }
    async function shown(id,n){
      await p.locator('.iex-public-detail[data-active-session="'+id+'"][data-iex-bars="'+n+'"]').waitFor()
      assert.equal(await session(id).getAttribute('aria-pressed'),'true')
      if(n)await svg.waitFor()
      else assert.equal(await chart.count(),0)
      await fits()
    }
    async function regular(symbol,post=null){
      await p.locator('[data-iex-symbol="'+symbol+'"][data-iex-state="synced"]').waitFor()
      await shown('regular',seed[symbol].history.bars.length)
      if(post){
        await root.locator('.stock-stamp[data-quote-source="SIP"][data-quote-session="post"]').waitFor()
        assert.equal(await root.locator('[data-reference-label]').innerText(),'收盘')
        assert.equal(await root.locator('[data-reference-price]').innerText(),post.sessions.regular.at(-1).close.toFixed(2))
        const volume=await root.locator('[data-session-volume]').innerText()
        assert.equal(Number(volume.replaceAll(',','')),post.sessions.post.reduce((v,b)=>v+b.volume,0))
      }
      const price=post?post.sessions.post.at(-1).close:seed[symbol].quote.price
      assert.equal(await root.locator('.iex-price strong').innerText(),price.toFixed(2))
      assert.equal(await chart.locator('[data-session-band]').count(),0)
      assert.equal(Date.parse(await chart.getAttribute('data-watch-last')),Date.parse(seed[symbol].history.bars.at(-1).time))
    }
    async function open(symbol,post=null){
      const n=requests.length
      await p.goto('about:blank')
      await p.goto(site+'#market-stock?symbol='+symbol)
      await p.locator('[data-iex-symbol="'+symbol+'"][data-iex-state="synced"]').waitFor()
      await root.locator('xpath=self::*[@data-session-state="ready" or @data-session-state="offline"]').waitFor()
      assert.deepEqual(requests.slice(n),[symbol])
      if(symbol==='NVDA'||post){
        await shown('all',symbol==='NVDA'?1440:1439)
        const price=await root.locator('.iex-price strong').innerText()
        await press(session('regular'))
        await regular(symbol,post)
        assert.equal(await root.locator('.iex-price strong').innerText(),price)
      }
    }
    async function pick(key,expected){
      await svg.press(key)
      const picked=chart.locator('[data-picked="true"]')
      assert.equal(Date.parse(await picked.getAttribute('data-point-time')),Date.parse(expected.time))
      const fields=await picked.locator('dd').allInnerTexts()
      const nums=fields.map(x=>Number(x.replaceAll(',','')))
      assert.deepEqual(nums,[expected.open,expected.high,expected.low,expected.close,expected.volume])
      assert.equal(await chart.locator('[data-crosshair]').count(),1)
    }
    async function refresh(packet,phase){
      const before=requests.length
      responses.NVDA=packet
      await p.evaluate(()=>window.dispatchEvent(new Event('online')))
      await state(phase)
      assert.deepEqual(requests.slice(before),['NVDA'])
    }
    try{
      await open('NVDA')
      await svg.press('End')
      await chart.locator('[data-crosshair]').waitFor()
      await press(session('all'))
      await state('ready')
      await shown('all',1440)
      assert.equal(await chart.locator('[data-crosshair]').count(),0)
      const summary=root.locator('[data-session-summary]')
      assert.match(await root.innerText(),/BOATS/)
      assert.match(await root.innerText(),/SIP/)
      assert.match(await root.innerText(),/延迟/)
      await summary.waitFor()
      assert((await chart.locator('[data-market-candle]').count())<=96)
      assert.match(await summary.innerText(),/图至 .*19:59 美东/)
      await press(action('全图'))
      const bands=await chart.locator('rect[data-session-band]').evaluateAll(els=>els.map(el=>{
        const box=el.getBoundingClientRect()
        return {name:el.dataset.sessionBand,x:box.left,width:box.width,height:box.height}
      }))
      assert.deepEqual(bands.map(b=>b.name),keys)
      assert(bands.every((b,i)=>b.width>0&&b.height>0&&(!i||b.x>=bands[i-1].x+bands[i-1].width-1)))
      await pick('Home',initial.sessions.overnight[0])
      await pick('End',initial.sessions.post.at(-1))
      await press(grain('line'))
      await shown('all',1440)
      const path=await chart.locator('[data-watch-price-line]').getAttribute('d')
      assert(path.split('M').length>=5,'The line must break at session boundaries')
      // All four phases share an origin at 20:00 ET.
      for(const [mode,step] of [['5Min',5],['15Min',15],['1Hour',60],['4Hour',240]]){
        await press(grain(mode))
        if(step>=15&&await root.getAttribute('data-iex-range')==='1W')await press(root.locator('[data-lookback="1D"]'))
        const expected=keys.flatMap(k=>initial.sessions[k]).filter((_,i)=>i%step===0).map(b=>Date.parse(b.time))
        await shown('all',expected.length)
        if(step<=15)assert((await chart.locator('[data-market-candle]').count())<=96)
        await press(action('全图'))
        for(const selector of ['[data-market-candle]','[data-market-volume]']){
          const painted=await chart.locator(selector).evaluateAll(els=>els.map(e=>Date.parse(e.dataset.bucketTime)))
          assert.deepEqual(painted,expected,mode+' '+selector)
        }
      }
      assert.deepEqual(archives,['NVDA','NVDA','NVDA'])
      const week=root.locator('button[data-lookback="1W"]')
      assert.match(await week.innerText(),/近\s*5\s*个交易日/)
      await press(week)
      await state('offline')
      await shown('all',6)
      assert.match(await root.innerText(),/仅显示本交易日/)
      assert.deepEqual(requests,['NVDA'])
      assert.deepEqual(archives,Array(4).fill('NVDA'))
      archive=previous
      await press(action('重试'))
      await state('ready')
      await shown('all',30)
      assert((await chart.locator('[data-market-candle]').count())<30)
      const capacity=Number(await chart.getAttribute('data-watch-capacity'))
      await press(action('放大图表'))
      assert(Number(await chart.getAttribute('data-watch-capacity'))<capacity)
      await press(chart.locator('[data-watch-oldest]'))
      assert.equal(await chart.getAttribute('data-watch-window'),'history')
      await press(action('回到最新'))
      assert.equal(await chart.getAttribute('data-watch-window'),'latest')
      await press(action('全图'))
      assert.equal(await root.getAttribute('data-iex-range'),'1W')
      const days=[...previous,initial]
      assert.deepEqual(await chart.locator('[data-session-band]').evaluateAll(els=>els.map(el=>el.dataset.tradingDate)),
        days.flatMap(d=>['overnight','pre','all','regular','post'].map(()=>d.tradeDate)))
      assert.equal(await chart.locator('[data-session-day]').count(),4)
      assert.equal(Date.parse(await chart.getAttribute('data-watch-first')),Date.parse(previous[0].nightStart))
      await press(grain('1Hour'))
      await shown('all',120)
      assert((await chart.locator('[data-market-candle]').count())<120)
      await press(grain('1Day'))
      await shown('all',5)
      assert.match(await root.innerText(),/全时段日K/)
      const lineCommands=async()=>(await chart.locator('[data-watch-price-line]').getAttribute('d')).match(/[ML]/g).join('')
      await press(action('切换为折线'))
      assert.equal(await lineCommands(),'MLLLL')
      await press(action('切换为K线'))
      const minutes=keys.flatMap(k=>initial.sessions[k])
      await pick('End',{time:initial.nightStart,open:100,high:162.44,low:99.95,close:162.4,volume:minutes.reduce((n,b)=>n+b.volume,0)})
      assert.equal(await chart.locator('[data-metric=time]').innerText(),initial.tradeDate)
      assert.equal(await chart.locator('.watch-market-picked-time').innerText(),initial.tradeDate)
      await press(grain('5Min'))
      await press(week)
      await shown('all',1440)
      assert((await chart.locator('[data-market-candle]').count())<=96)
      await press(action('全图'))
      assert.equal(await chart.locator('[data-market-candle]').count(),1440)
      await press(root.locator('button[data-lookback="1D"]'))
      await shown('all',288)
      assert.deepEqual(archives,Array(5).fill('NVDA'))
      await press(grain('intraday'))
      await history.verify({p,root,chart,svg,press,grain,action,shown,width})
      for(const id of ['overnight','post','pre']){
        await press(session(id))
        const bars=initial.sessions[id]
        await shown(id,bars.length)
        assert.equal(await chart.locator('[data-crosshair]').count(),0)
        await pick('Home',bars[0])
        await pick('End',bars.at(-1))
        assert.equal(Number((await root.locator('[data-session-price]').innerText()).replaceAll(',','')),bars.at(-1).close)
        assert.equal(Number((await root.locator('[data-session-volume]').innerText()).replaceAll(',','')),bars.reduce((s,b)=>s+b.volume,0))
      }
      assert.deepEqual(requests,['NVDA','NVDA'])
      await refresh(older,'older')
      await shown('pre',330)
      await refresh(null,'offline')
      await shown('pre',330)
      responses.NVDA=withdrawn
      await press(action('重试'))
      await state('ready')
      await shown('pre',0)
      await press(session('post'))
      await shown('post',240)
      const started=p.waitForRequest(r=>r.url().startsWith(sessionFeed+'SKHY.json?'))
      await press(p.getByRole('button',{name:'下一只',exact:true}))
      await started
      await state('loading')
      await shown('post',0)
      await press(session('regular'))
      await regular('SKHY',responses.SKHY)
      release()
      await delivered
      await paint()
      await regular('SKHY',responses.SKHY)
      await open('AAPL')
      await press(session('pre'))
      await state('offline')
      await shown('pre',0)
      responses.AAPL=fixture('AAPL')
      await press(action('重试'))
      await state('ready')
      await shown('pre',15)
      await pick('End',responses.AAPL.sessions.pre.at(-1))
      await press(session('overnight'))
      await shown('overnight',0)
      await root.locator('[data-session-reference]').waitFor()
      assert.match(await root.innerText(),/104\.75/)
      assert.match(await root.innerText(),/104\.79/)
      await open('MU')
      await press(session('post'))
      await state('offline')
      await shown('post',0)
      responses.MU=fixture('MU')
      await press(action('重试'))
      await state('ready')
      await shown('post',240)
      await pick('Home',responses.MU.sessions.post[0])
      await press(session('all'))
      await shown('all',0)
      assert.match(await root.innerText(),/交易日不符/)
      await press(session('post'))
      await p.clock.setFixedTime(new Date('2026-11-28T10:00:00Z'))
      await press(session('all'))
      await shown('all',1260)
      await p.clock.setFixedTime(new Date('2026-12-19T12:00:00Z'))
      await press(session('regular'))
      await regular('MU')
      assert.deepEqual(requests,['NVDA','NVDA','NVDA','NVDA','NVDA','SKHY','SKHY','AAPL','AAPL','MU','MU'])
      // QA-055. An inaccessible feed cannot establish that no trades occurred.
      // Check both the summary and the chart's own message on fresh symbols.
      const unavailable=/暂不可用/,noTrades=/暂无.*成交/
      for(const [symbol,denied] of [['TSLA',true],['AMZN',false]]){
        responses[symbol]={...initial,symbol,reference:null,previousClose:null,
          sessions:Object.fromEntries(keys.map(k=>[k,denied?null:[]]))}
        await open(symbol)
        await press(session('all'))
        await state('ready')
        await shown('all',0)
        const gap=root.locator('.iex-gap[role="status"]')
        await gap.waitFor()
        for(const area of [summary,gap]){
          const message=await area.innerText()
          assert.match(message,denied?unavailable:noTrades)
          assert.doesNotMatch(message,denied?noTrades:unavailable)
        }
        assert.equal(await root.locator('.iex-price strong').innerText(),seed[symbol].quote.price.toFixed(2))
      }
      assert.deepEqual(requests.slice(-2),['TSLA','AMZN'])
      assert.deepEqual(archives,Array(5).fill('NVDA'))
      // QA-056. Omit 19:58 ET from the final 5-minute candle, preserving
      // the actual close and a fully observed adjacent candle as a control.
      const sparse=fixture('RAM')
      sparse.sessions.post.splice(-2,1)
      responses.RAM=sparse
      archive=previous.map(day=>({...day,symbol:'RAM'}))
      await open('RAM',sparse)
      await press(session('all'))
      await shown('all',1439)
      await press(grain('5Min'))
      const selected=chart.locator('[data-picked="true"]')
      const change=selected.locator('[aria-label="收盘减前收（USD）"]')
      const percent=selected.locator('[aria-label="相对前收的百分比"]')
      for(const [index,range] of ['1D','1W','1D'].entries()){
        if(index)await press(root.locator('button[data-lookback="'+range+'"]'))
        await shown('all',range==='1W'?1440:288)
        assert.equal(await root.getAttribute('data-iex-range'),range)
        await pick('End',{time:sparse.sessions.post.at(-4).time,open:162.35,high:162.44,low:162.3,close:162.4,volume:1107})
        assert.equal(await selected.getAttribute('data-bucket-state'),'partial')
        assert.match(await selected.innerText(),/部分分钟无记录/)
        assert.equal(await change.innerText(),'—')
        assert.equal(await percent.innerText(),'—')
        await pick('ArrowLeft',{time:sparse.sessions.post.at(-9).time,open:162.3,high:162.39,low:162.25,close:162.35,volume:1360})
        assert.equal(await selected.getAttribute('data-bucket-state'),null)
        assert.equal(await change.innerText(),'+63.85')
        assert.equal(await percent.innerText(),'+64.82%')
      }
      assert.equal(requests.at(-1),'RAM')
      assert.deepEqual(archives,[...Array(5).fill('NVDA'),'RAM'])
      // A missing phase isolates a still-traded day. Sparse minutes on
      // the current day do not sever its verified link to the prior day.
      await press(grain('1Day'))
      await press(action('切换为折线'))
      assert.equal(await lineCommands(),'MLLLL')
      archive[2]={...fixture('RAM',1,16),reference:null}
      archive[2].sessions.pre=null
      await p.evaluate(()=>window.dispatchEvent(new Event('online')))
      await root.getByText(/2026-12-16 盘前数据暂不可用/).waitFor()
      assert.equal(await lineCommands(),'MLMML')
      assert.deepEqual(await chart.locator('[data-session-point]').evaluateAll(nodes=>nodes.map(el=>el.dataset.sessionPoint)),
        [archive[2].nightStart])
      // The third day lacks pre-market trading data. The first bucket
      // containing regular trades is isolated because it straddles the open.
      for(const [mode,normal,broken] of [
        ['1Hour','M'+'L'.repeat(23),'M'+'L'.repeat(7)+'MM'+'L'.repeat(9)],
        ['4Hour','MLLLLL','MLMML']
      ]){
        await press(grain(mode))
        await press(action('全图'))
        await press(action('切换为折线'))
        assert.equal(await lineCommands(),normal.repeat(2)+broken+normal.repeat(2))
        assert.equal(await chart.locator('[data-session-point]').count(),1)
      }
      // A withdrawn venue must not remain visible via a loaded archive.
      responses.NVDA=fixture('NVDA',4)
      archive=previous
      await p.goto('about:blank')
      await p.goto(site+'#market-stock?symbol=NVDA')
      await state('ready')
      await press(grain('1Day'))
      await shown('all',5)
      await press(root.locator('[data-full-history]'))
      await shown('all',18)
      const noNight=fixture('NVDA',5)
      noNight.sessions.overnight=null
      responses.NVDA=noNight
      await p.evaluate(()=>window.dispatchEvent(new Event('online')))
      await p.locator('[data-full-state="withdrawn"]').waitFor()
      assert.equal(await root.locator('[data-full-history]').count(),0)
      assert.equal(await root.locator('[data-full-source]').count(),0)
      await shown('all',5)
      responses.NVDA=fixture('NVDA',6)
      await press(action('重试来源'))
      await root.locator('[data-full-history]').waitFor()
      assert.deepEqual(blocked,[])
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,regular:true,all:1440,earlyClose:1260,partial:15,quotes,requests,
        fullHistory:true,sourceWithdrawal:true,dailyLine:true,isolatedDay:true,periods:[288,96,24,6],fiveDays:[30,120,1440,5],disconnectedRejected:true,lateReplyIgnored:true,
        referenceOnly:true,allUnavailableDistinctFromNoTrades:true,sparseMoveHiddenAcrossRanges:true}))
    }catch(error){
      console.error({width,quotes,requests,blocked,errors,panel:await root.evaluate(el=>({...el.dataset})).catch(()=>null),
        text:(await root.innerText({timeout:500}).catch(()=>'')).slice(0,420)})
      throw error
    }finally{release();await ctx.close()}
  }
}finally{await browser.close()}

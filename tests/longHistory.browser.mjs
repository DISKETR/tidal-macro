import {sessionRequest,chooseRegular} from './sessionRequest.mjs'
// Real chart, synthetic history. The release host and both public data branches
// are intercepted in Chromium. No dependency on a Mac, credentials or a provider.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json'))
const site='https://disketr.github.io/tidal-macro/'
const repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const feed=repo+'public-iex-v1/',historyFeed=repo+'public-history-v1/'
const day=86400000,minute=60000
const stamp=t=>new Date(t).toISOString().replace('.000Z','.000000Z')
const nyHour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hourCycle:'h23',hour:'2-digit'})
function midnight(isoDate){
  const utc=Date.parse(isoDate+'T05:00:00Z')
  return stamp(utc-Number(nyHour.format(utc))*60*minute)
}
const asOf='2026-12-19T10:53:00.000000Z'
const windows={'1Day':'1Y','1Week':'5Y','1Month':'ALL'}
const start={'1Y':'2025-12-18','5Y':'2021-12-18',ALL:'2016-01-01','1W':'2026-12-12'}
const from={'1M':'2026-11-18','3M':'2026-09-17','6M':'2026-06-16',YTD:'2026-01-01','1Y':start['1Y'],
  '3Y':'2023-12-19','5Y':start['5Y'],ALL:start.ALL}
function history(symbol){
  const result={version:1,symbol,generatedAt:'2026-12-19T10:54:00.000000Z',windows:{}}
  for(const [timeframe,range] of Object.entries({...windows,'5Min':'1W'})){
    const week=range==='1W',end=week?'2026-12-18T21:00:00.000000Z':asOf
    const bars=[],sessions=[]
    function add(time){
      // Distinct price bands expose an accidentally retained chart after symbol changes.
      const open=({NVDA:200,SKHY:400,MU:600})[symbol]+bars.length/4
      bars.push({time,open,high:open+2,low:open-1,close:open+1,volume:1000+bars.length})
    }
    for(let t=Date.parse(start[range]);t<Date.parse('2026-12-19');t+=day){
      const iso=stamp(t).slice(0,10),dow=new Date(t).getUTCDay()
      if(week){
        if(dow===0||dow===6)continue
        const open=t+870*minute
        sessions.push({tradingDate:iso,opensAt:stamp(open),closesAt:stamp(open+390*minute)})
        for(let i=0;i<78;i++)add(stamp(open+i*5*minute))
      }else if(timeframe==='1Day'?dow>0&&dow<6:
        timeframe==='1Week'?dow===1&&iso<'2026-12-14':iso.endsWith('-01')&&iso<'2026-12-01')add(midnight(iso))
    }
    const h={symbol,range,source:'alpaca',feed:'iex',adjustment:'raw',timeframe,sessionFilter:week?'regular':'provider_bar',
      requestedStart:midnight(start[range]),requestedEnd:end,fetchedThrough:end,asOf,tradingDate:week?'2026-12-18':null,
      coverageStatus:'provider',refreshError:null,isCached:false,isPartial:false,historyIntegrityPending:false,
      historyIntegrityAt:null,historyAffectedTradingDates:[],historyPendingTradingDates:[],sparse:false,
      postCloseReconciled:false,bars}
    if(week){
      h.regularCalendar={timeZone:'America/New_York',sessions}
      h.regularBarEvidence={asOf,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}
    }
    if(timeframe==='1Day')h.dailyObservedAfterNyDay=Object.fromEntries(bars.map(b=>[b.time,asOf]))
    result.windows[range]=h
  }
  return result
}
const fixtures={NVDA:history('NVDA'),SKHY:history('SKHY'),MU:history('MU')}
const olderDays=tradingCalendar.dates.filter(d=>d>='2021-12-01'&&d<start['1Y'])
const dailyArchive={version:1,symbol:'NVDA',feed:'iex',adjustment:'raw',asOf,
  first:'2021-12-01',last:'2026-12-18',quarters:[],
  daily:[...olderDays,start['1Y']].map((d,i)=>[d,90,92,89,91,500+i])}
// Aggregate the intercepted source independently of the UI. Never join
// adjacent sessions into one candle. The last 30m / 150m are fully observed.
function hourSamples(mode){
  const h=fixtures.NVDA.windows['1W'],stride=mode==='1Hour'?12:48
  return h.regularCalendar.sessions.flatMap(({opensAt,closesAt})=>{
    const source=h.bars.filter(b=>b.time>=opensAt&&b.time<closesAt)
    const rows=[]
    for(let i=0;i<source.length;i+=stride){
      const group=source.slice(i,i+stride)
      const time=Date.parse(group[0].time),end=Date.parse(group.at(-1).time)+5*minute
      assert.equal(end,Math.min(time+stride*5*minute,Date.parse(closesAt)))
      rows.push({time,end,close:group.at(-1).close,high:Math.max(...group.map(b=>b.high)),
        low:Math.min(...group.map(b=>b.low)),volume:group.reduce((sum,b)=>sum+b.volume,0)})
    }
    assert.equal(rows.at(-1).end-rows.at(-1).time,(mode==='1Hour'?30:150)*minute)
    return rows
  })
}
const entry=code=>site+'#market-stock?symbol='+code
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,errors=[],blocked=[],quotes=[],long=[],older=[],archives=[],references=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,
      hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN'})
    let release
    const pending=new Promise(resolve=>{release=resolve})
    await ctx.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),url=u.origin+u.pathname
      const name=u.pathname.split('/').at(-1),code=name.replace(/\.json$/,'')
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        if(await sessionRequest(route,['NVDA','MU','AAPL']))return route.abort('failed')
        // SKHY has a regular-session trade. A missing pre-market reference
        // must not prevent an otherwise independent history request.
        if(url===repo+'public-sessions-v1/SKHY.json'&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected reference headers')
          references.push(code)
          return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'},body:''})
        }
        if(url===repo+'public-chart-archive-v1/NVDA.json'&&!u.search){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected archive headers')
          archives.push(name)
          return route.fulfill({contentType:'text/plain',headers:{'access-control-allow-origin':'*'},
            body:JSON.stringify(dailyArchive)})
        }
        // The first automatic extension fails independently of the main file.
        // The verified 7-day chart and its indicators must remain usable.
        if(url===historyFeed+'NVDA.w1.json'&&/^\?v=\d+$/.test(u.search)){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected extension headers')
          older.push(name)
          return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'},body:''})
        }
        if(Object.hasOwn(seed,code)&&/^\?v=\d+$/.test(u.search)&&[feed,historyFeed].some(base=>url===base+code+'.json')){
          const headers=await req.allHeaders()
          if(headers.cookie||headers.authorization||headers.referer)blocked.push('Unexpected data headers')
          const send=value=>route.fulfill({contentType:'text/plain; charset=utf-8',
            headers:{'access-control-allow-origin':'*'},body:JSON.stringify(value)})
          if(url===feed+name){
            quotes.push(code)
            return send(seed[code])
          }
          long.push(code)
          if(code==='SKHY')await pending
          if(code==='MU'&&long.indexOf('MU')===long.length-1)return route.abort('failed')
          if(code==='AAPL')return send(fixtures.NVDA)
          if(fixtures[code])return send(fixtures[code])
        }
      }
      blocked.push(req.method()+' '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(6000)
    p.setDefaultNavigationTimeout(25000)
    p.on('pageerror',e=>errors.push(e.message))
    const panel=p.locator('.iex-public-detail'),chart=panel.locator('.watch-market-chart')
    const svg=chart.getByRole('img'),action=name=>panel.getByRole('button',{name,exact:true})
    const grain=mode=>panel.locator('button[data-grain="'+mode+'"]')
    const span=range=>panel.locator('button[data-lookback="'+range+'"]')
    const settle=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    async function press(el){
      if(!await el.isVisible()&&await el.count()===1){
        const menu=await el.evaluate(b=>b.hasAttribute('data-session')?'[data-chart-menu]':
          b.hasAttribute('data-grain')?'[data-more-periods]':null)
        if(menu)await press(p.locator(menu))
      }
      await el.evaluate(e=>e.scrollIntoView({block:'center',inline:'center',behavior:'instant'}))
      if(mobile)await el.tap()
      else{await el.click();await p.mouse.move(0,0)}
      await settle()
    }
    async function fits(){
      const dims=await panel.evaluate(el=>[document.documentElement.scrollWidth-innerWidth,el.scrollWidth-el.clientWidth])
      assert(dims.every(n=>n<=1),JSON.stringify({width,dims}))
    }
    async function ready(symbol){
      await p.locator('[data-iex-symbol="'+symbol+'"][data-iex-state="synced"]').waitFor()
      assert.equal(await panel.locator('.iex-price strong').innerText(),seed[symbol].quote.price.toFixed(2))
      await fits()
    }
    const candleCount=()=>chart.locator('[data-market-candle]').count()
    async function shown(mode,range,n){
      await p.locator('[data-iex-mode="'+mode+'"][data-iex-range="'+range+'"][data-iex-bars="'+n+'"]').waitFor()
      await svg.waitFor()
      assert.equal(await chart.getAttribute('data-watch-interval'),mode)
      assert.equal(await grain(mode).getAttribute('aria-pressed'),'true')
      assert.equal(await chart.getAttribute('data-watch-renderer'),'candles')
      await fits()
    }
    const touch=mobile?await ctx.newCDPSession(p):null
    async function drag(direction){
      await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await settle()
      const box=await svg.boundingBox()
      const y=box.y+box.height*.42,x=i=>box.x+box.width*(.5+direction*(i-4)*.03)
      if(touch){
        for(let i=0;i<=8;i++)await touch.send('Input.dispatchTouchEvent',{
          type:i?'touchMove':'touchStart',touchPoints:[{id:1,x:x(i),y}]
        })
        await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }else{
        await p.mouse.move(x(0),y)
        await p.mouse.down()
        await p.mouse.move(x(8),y,{steps:8})
        await p.mouse.up()
        await p.mouse.move(0,0)
      }
      await settle()
    }
    const weeklyMeans={}
    async function checkHourMeans(mode){
      const rows=hourSamples(mode)
      const mean=(key,n,i)=>rows.slice(i-n+1,i+1).reduce((sum,b)=>sum+b[key],0)/n
      assert.equal(await panel.locator('[data-study="MA"]').getAttribute('aria-pressed'),'true')
      const marks=await svg.evaluate(el=>{
        const volumes=[...el.querySelectorAll('[data-market-volume]')]
        return [...el.querySelectorAll('[data-market-candle]')].map((g,i)=>{
          const wick=g.querySelector('line'),v=volumes[i]
          return {time:Date.parse(g.dataset.bucketTime),end:Date.parse(g.dataset.bucketEnd),
            x:+wick.getAttribute('x1'),high:+wick.getAttribute('y1'),low:+wick.getAttribute('y2'),
            volumeTime:Date.parse(v.dataset.bucketTime),y:+v.getAttribute('y'),height:+v.getAttribute('height')}
        })
      })
      assert.deepEqual(marks.map(m=>[m.time,m.end,m.volumeTime]),rows.map(b=>[b.time,b.end,b.time]))
      // Recover price and volume axes from actual wicks and bars, not tick labels.
      const yPrice=value=>marks[0].low+(marks.at(-1).high-marks[0].low)*
        (value-rows[0].low)/(rows.at(-1).high-rows[0].low)
      const yVolume=value=>marks[0].y+marks[0].height*(1-value/rows[0].volume)
      const counts={}
      for(const [key,n] of [['close',7],['close',25],['close',99],['volume',5]]){
        const id=key==='close'?'MA('+n+')':'volume'+n
        const group=svg.locator(key==='close'?'g[data-study-line="'+id+'"]':'g[data-watch-volume-mean="'+n+'"]')
        const count=counts[id]=Math.max(0,rows.length-n+1)
        if(!count){
          assert.equal(await group.count(),0,mode+' must not draw '+id+' without enough candles')
          continue
        }
        assert.equal(await group.count(),1,mode+' '+id+' should continue over confirmed closures')
        const path=group.locator('path')
        assert(await path.isVisible())
        const {d,stroke}=await path.evaluate(el=>({d:el.getAttribute('d'),stroke:getComputedStyle(el).stroke}))
        assert(stroke!=='none'&&d&&!/NaN|Infinity/.test(d))
        assert.equal(d.match(/M/g)?.length,1)
        const points=[...d.matchAll(/[ML](-?[\d.]+)[ ,]+(-?[\d.]+)/g)]
        assert.equal(points.length,count,mode+' '+id+' sample count')
        for(const [j,pair] of points.entries()){
          const i=n-1+j,value=mean(key,n,i),x=marks[i].x,y=key==='close'?yPrice(value):yVolume(value)
          assert(Math.abs(Number(pair[1])-x)<.01&&Math.abs(Number(pair[2])-y)<.01,
            JSON.stringify({width,mode,id,i,value,x,y,actual:pair[0]}))
        }
      }
      // Include the exchange-close stub, then move to the preceding full candle.
      for(const [key,i] of [['End',rows.length-1],['ArrowLeft',rows.length-2]]){
        await svg.press(key)
        await settle()
        const picked=chart.locator('[data-picked="true"]')
        assert.equal(Date.parse(await picked.getAttribute('data-point-time')),rows[i].time)
        assert.equal(await picked.getAttribute('data-bucket-state'),key==='End'?'short-tail':null)
        for(const n of [7,25,99]){
          const label='MA('+n+')'
          const legend=chart.locator('[data-study-readout="'+label+'"]')
          assert(await legend.isVisible(),JSON.stringify({width,mode,key,label}))
          const text=(await legend.innerText()).split(':').at(-1).replaceAll(',','').trim()
          if(i+1<n)assert.equal(text,'—')
          else assert(Math.abs(Number(text)-mean('close',n,i))<.00051,JSON.stringify({width,mode,key,label,text}))
        }
        const volumeKey=chart.locator('[data-volume-average="5"]')
        const vol=volumeKey.locator('.watch-volume-value'),expected=mean('volume',5,i)
        assert(await vol.isVisible())
        // The visible legend abbreviates large counts, its title keeps the share value.
        assert.equal(Number((await volumeKey.getAttribute('title')).replaceAll(',','').split(' ')[0]),expected)
        if(expected<100000)assert.equal(Number((await vol.innerText()).replaceAll(',','')),expected)
        await fits()
      }
      await svg.press('Escape')
      await settle()
      return counts
    }
    async function hourDefault(mode,count){
      const stride=(mode==='1Hour'?60:240)*minute
      const times=fixtures.NVDA.windows['1W'].regularCalendar.sessions.flatMap(day=>
        Array.from({length:count},(_,i)=>Date.parse(day.opensAt)+i*stride))
      const before=older.length
      await press(grain(mode))
      await shown(mode,'1W',times.length)
      await p.locator('[data-iex-mode="'+mode+'"][data-page-state="error"]').waitFor()
      assert.equal(older.length,before+1)
      assert.equal(await candleCount(),times.length)
      assert.equal(await panel.getAttribute('data-history-state'),'ready')
      // Choosing the week explicitly should clear the failed extension and
      // keep exactly this week's verified candles without repeating the fetch.
      await press(span('1W'))
      await p.locator('[data-iex-mode="'+mode+'"][data-page-state="idle"]').waitFor()
      assert.equal(older.length,before+1)
      assert.equal(await span('1W').getAttribute('aria-pressed'),'true')
      assert.equal(await span('1D').getAttribute('aria-pressed'),'false')
      assert.deepEqual((await viewport('all')).times,times)
      // All five sessions in the fixture are complete. The distance from
      // the closing stub to the next open should be one trading column.
      const centers=await chart.locator('[data-market-candle] line').evaluateAll(lines=>
        lines.map(line=>line.getBoundingClientRect().x))
      const pitch=centers[1]-centers[0]
      assert.equal(centers.length,times.length)
      assert(pitch>0&&centers.every((x,i)=>Math.abs(x-centers[0]-i*pitch)<.1),
        JSON.stringify({width,mode,centers}))
      if(!weeklyMeans[mode])weeklyMeans[mode]=await checkHourMeans(mode)
      await press(span('1D'))
      await shown(mode,'1D',count)
      assert.equal(await span('1D').getAttribute('aria-pressed'),'true')
      assert.deepEqual((await viewport('all')).times,times.slice(-count))
      // The 1D study still requires full-length samples only, without any
      // history borrowed from the previously visible 1W chart.
      assert.equal(await svg.locator('g[data-study-line]').count(),0)
      assert.equal(await svg.locator('g[data-watch-volume-mean="5"] path').count(),mode==='1Hour'?1:0)
      return times
    }
    async function hourPan(mode,count,direction){
      // A cold hourly selection loads the week before the user chooses one day.
      const before=long.length
      await p.goto('about:blank')
      await p.goto(entry('NVDA'))
      await ready('NVDA')
      await chooseRegular(p,mobile)
      await shown('intraday','1D',390)
      assert.equal(long.length,before)
      const times=await hourDefault(mode,count)
      assert.equal(await candleCount(),count)
      assert.deepEqual(long.slice(before),['NVDA'])
      const view=async state=>{
        const frame=await viewport(state)
        assert.deepEqual(frame.times,times.filter(t=>t>=frame.first&&t<=frame.last))
        assert.equal(await chart.locator('[data-picked="true"]').count(),0)
        return frame
      }
      if(direction<0){
        const day=await view('all')
        await drag(-1)
        await shown(mode,'1D',count)
        assert.deepEqual(await view('all'),day)
        assert.equal(long.length,before+1,'Dragging left at the latest edge must not fetch more history')
      }
      await drag(1)
      await shown(mode,'1W',times.length)
      assert.equal(await span('1W').getAttribute('aria-pressed'),'true')
      const first=await view('history')
      await drag(1)
      const next=await view('history')
      assert(next.first<first.first&&next.last<first.last,JSON.stringify({width,mode,first,next}))
      await press(action('回到最新'))
      const latest=await view('latest')
      assert.equal(latest.last,times.at(-1))
      assert(first.first<latest.first&&first.last<latest.last,JSON.stringify({width,mode,first,latest}))
      await press(action('全图'))
      const entire=await view('all')
      assert.deepEqual(entire.times,times)
      if(direction<0){
        await drag(-1)
        assert.deepEqual(await view('all'),entire)
        assert.deepEqual(long.slice(before),['NVDA'])
      }
      await drag(1)
      const afterFull=await view('history')
      assert(afterFull.last<latest.last)
      await press(action('回到最新'))
      assert.equal((await view('latest')).last,latest.last)
      assert.deepEqual(long.slice(before),['NVDA'])
      await fits()
      return {mode,day:count,week:times.length,input:touch?'touch':'mouse',first:direction>0?'right':'left-then-right'}
    }
    async function viewport(state){
      await panel.locator('[data-watch-window="'+state+'"]').waitFor()
      const frame=await chart.evaluate(el=>{
        const marks=[...el.querySelectorAll('[data-market-candle]')]
        return {first:Date.parse(el.dataset.watchFirst),last:Date.parse(el.dataset.watchLast),
          times:marks.map(e=>Date.parse(e.dataset.bucketTime)),
          body:marks[0].querySelector('rect').getBoundingClientRect().width}
      })
      assert.equal(frame.first,frame.times[0])
      assert.equal(frame.last,frame.times.at(-1))
      return frame
    }
    async function repeatPeriod(mode,held){
      await press(svg)
      const point=chart.locator('[data-picked="true"]')
      const time=await point.getAttribute('data-point-time')
      assert(held.times.includes(Date.parse(time)))
      await press(grain(mode))
      assert.deepEqual(await viewport('history'),held)
      assert.equal(await point.getAttribute('data-point-time'),time)
      assert.equal(await chart.locator('[data-crosshair]').count(),1)
      await press(action('清除选点'))
      await press(action('回到最新'))
      return viewport('latest')
    }
    async function datePan(mode){
      const range=windows[mode],times=fixtures.NVDA.windows[range].bars.map(b=>Date.parse(b.time))
      await press(grain(mode))
      await shown(mode,range,times.length)
      const initial=await viewport('latest')
      assert(initial.times.length>1&&initial.times.length<=(mobile?42:110))
      assert.deepEqual(initial.times,times.slice(-initial.times.length))
      // Jump to the first loaded candle without altering the zoom, loading a
      // different range, or changing a selected timestamp outside the frame.
      const oldest=chart.locator('[data-watch-oldest]'),visible=chart.locator('[data-watch-visible]')
      const before=long.length,priorArchives=archives.length
      await svg.press('End')
      await settle()
      await press(oldest)
      const start=await viewport('history')
      assert.deepEqual(start.times,times.slice(0,initial.times.length))
      assert.equal(await oldest.getAttribute('aria-disabled'),'true')
      assert.equal(await visible.getAttribute('data-visible-first'),'1')
      assert.equal(Number(await visible.getAttribute('data-visible-last')),start.times.length)
      const description=await visible.innerText()
      assert(description.includes(stamp(start.first).slice(0,10))&&description.includes(stamp(start.last).slice(0,10)))
      assert.match(await chart.locator('[data-watch-hint]').innerText(),mode==='1Day'?/右拖可加载更早/:/所选范围起点/)
      assert.equal(await chart.locator('[data-picked="outside"]').count(),1)
      assert.equal(await chart.locator('[data-candle-info]').count(),0)
      await fits()
      await press(action('回到最新'))
      assert.deepEqual(await viewport('latest'),initial)
      assert.equal(Date.parse(await chart.locator('[data-picked="true"]').getAttribute('data-point-time')),initial.last)
      assert.equal(long.length,before)
      await svg.press('Escape')
      await settle()
      await drag(1)
      const moved=await viewport('history')
      assert(moved.first<initial.first&&moved.last<initial.last)
      assert.deepEqual(moved.times,times.filter(t=>t>=moved.first&&t<=moved.last))
      assert.deepEqual(await repeatPeriod(mode,moved),initial)
      await press(oldest)
      assert.deepEqual(await viewport('history'),start)
      assert.equal(archives.length,priorArchives)
      await drag(1)
      if(mode==='1Day'){
        const all=olderDays.map(d=>Date.parse(midnight(d))).concat(times)
        await shown(mode,range,all.length)
        assert.equal(await panel.getAttribute('data-archive-window'),'daily')
        const joined=await viewport('history')
        assert(joined.first<start.first&&joined.times.includes(start.first))
        assert.deepEqual(joined.times,all.filter(t=>t>=joined.first&&t<=joined.last))
        await press(oldest)
        assert.equal((await viewport('history')).first,all[0])
        assert.match(await chart.locator('[data-watch-hint]').innerText(),/所选范围起点/)
        await press(panel.locator('[data-load-archive]'))
      }else{
        assert.deepEqual(await viewport('history'),start)
        await press(action('回到最新'))
      }
      assert.deepEqual(archives.slice(priorArchives),mode==='1Day'?['NVDA.json']:[])
      assert.deepEqual(await viewport('latest'),initial)
      return initial.times.length
    }
    async function minutePan(mode,minutes){
      const count=390/minutes,before=long.length
      await p.goto('about:blank')
      await p.goto(entry('NVDA'))
      await ready('NVDA')
      await chooseRegular(p,mobile)
      await shown('intraday','1D',390)
      await press(grain(mode))
      if(mode==='15Min'){
        await shown(mode,'1W',130)
        const recent=await viewport('latest')
        assert.equal(recent.times.length,mobile?40:96)
        assert.equal(recent.last,Date.parse('2026-12-18T20:45:00Z'))
        assert.deepEqual(long.slice(before),['NVDA'])
        await press(span('1D'))
      }
      await shown(mode,'1D',count)
      await press(action('全图'))
      const initial=await viewport('all')
      const times=fixtures.NVDA.windows['1W'].regularCalendar.sessions.flatMap(day=>
        Array.from({length:count},(_,i)=>Date.parse(day.opensAt)+i*minutes*minute))
      assert.deepEqual(initial.times,times.slice(-count))
      assert.equal(long.length,before+(mode==='15Min'?1:0))
      await drag(1)
      await shown(mode,'1W',times.length)
      const moved=await viewport('history')
      assert(moved.first<initial.first&&moved.last<initial.last)
      assert.deepEqual(moved.times,times.filter(t=>t>=moved.first&&t<=moved.last))
      assert.equal(moved.times.length,count)
      // A session separator may occupy extra space between two real bars.
      const ratio=moved.body/initial.body
      assert(ratio>.95&&ratio<=1.001,JSON.stringify({width,mode,ratio}))
      const latest=await repeatPeriod(mode,moved)
      assert.deepEqual(latest.times,initial.times)
      assert.deepEqual(long.slice(before),['NVDA'])
      return {mode,count,pixels:[initial.body,moved.body].map(x=>+x.toFixed(3))}
    }
    async function series(symbol,mode,range){
      const cutoff=mode==='1Month'?from[range].slice(0,7):from[range]
      const bars=fixtures[symbol].windows[windows[mode]].bars.filter(b=>b.time.slice(0,10)>=cutoff)
      await shown(mode,range,bars.length)
      assert.equal(await span(range).getAttribute('aria-pressed'),'true')
      await press(action('全图'))
      assert.equal(await chart.getAttribute('data-watch-window'),'all')
      const painted=await chart.evaluate(el=>{
        const marks=selector=>[...el.querySelectorAll(selector)].map(node=>({
          at:Date.parse(node.dataset.bucketTime),box:node.getBoundingClientRect()
        }))
        const candles=marks('[data-market-candle]'),volumes=marks('[data-market-volume]')
        return {times:candles.map(c=>c.at),volumes:volumes.map(c=>c.at),
          finite:[...candles,...volumes].every(c=>c.box.width>0&&c.box.height>0&&Number.isFinite(c.box.x))}
      })
      assert(painted.finite)
      assert.deepEqual(painted.times,bars.map(b=>Date.parse(b.time)))
      assert.deepEqual(painted.volumes,painted.times)
      await svg.press('End')
      const readout=chart.locator('[data-picked="true"]')
      assert.equal(Date.parse(await readout.getAttribute('data-point-time')),painted.times.at(-1))
      assert.equal(await readout.locator('dd').nth(3).innerText(),bars.at(-1).close.toFixed(2))
      assert.equal(await readout.locator('time').getAttribute('datetime'),bars.at(-1).time.slice(0,10))
      const ticks=await chart.locator('.watch-market-time-band').evaluate(el=>
        [...el.querySelectorAll('.watch-market-axis-date,.watch-market-picked-time')].map(node=>node.getBoundingClientRect())
          .filter(b=>b.width).sort((a,b)=>a.left-b.left).map(b=>[b.left,b.right]))
      assert(ticks.length&&ticks.every(([left],i)=>!i||left>=ticks[i-1][1]-1),JSON.stringify({width,mode,range,ticks}))
      await svg.press('Escape')
      await fits()
      return bars.length
    }
    try{
      await p.goto(entry('NVDA'))
      await ready('NVDA')
      await chooseRegular(p,mobile)
      await shown('intraday','1D',390)
      await press(grain('5Min'))
      await shown('5Min','1D',78)
      assert.deepEqual(long,[],'Minute intervals should not need the long-history branch')
      await hourDefault('4Hour',2)
      assert.deepEqual(long,['NVDA'],'Hourly candles should load the week on selection')

      const dateWindows=[await datePan('1Day')]
      const daily=await series('NVDA','1Day','1Y')
      await press(action('放大图表'))
      const zoomed=await candleCount()
      assert(zoomed>5&&zoomed<daily)
      await svg.press('Shift+ArrowLeft')
      assert.equal(await chart.getAttribute('data-watch-window'),'history')
      await press(action('回到最新'))
      assert.equal(await chart.getAttribute('data-watch-window'),'latest')
      assert.equal(await candleCount(),zoomed)
      for(const range of ['1M','3M','6M','YTD','1Y']){
        await press(span(range))
        await series('NVDA','1Day',range)
      }
      dateWindows.push(await datePan('1Week'))
      const weekly=await series('NVDA','1Week','5Y')
      for(const range of ['1Y','3Y']){
        await press(span(range))
        await series('NVDA','1Week',range)
      }
      dateWindows.push(await datePan('1Month'))
      const monthly=await series('NVDA','1Month','ALL')
      for(const range of ['1Y','3Y','5Y','ALL']){
        await press(span(range))
        await series('NVDA','1Month',range)
      }
      for(const [mode,n] of [['5Min',390],['15Min',130],['1Hour',35],['4Hour',10]]){
        await press(grain(mode))
        await press(span('1W'))
        await shown(mode,'1W',n)
        await press(action('全图'))
        assert.equal(await candleCount(),n)
      }
      assert.deepEqual(long,['NVDA'],'One symbol file should serve every available lookback')
      await press(grain('intraday'))
      await shown('intraday','1D',390)
      await press(grain('1Day'))
      await shown('1Day','1Y',daily)
      // Hold the next symbol's response. A stale NVDA chart must not appear under SKHY.
      const requested=p.waitForRequest(req=>req.url().startsWith(historyFeed+'SKHY.json?'))
      await press(p.getByRole('button',{name:'下一只',exact:true}))
      await requested
      await ready('SKHY')
      assert.equal(await panel.getAttribute('data-history-state'),'loading')
      assert.equal(await candleCount(),0)
      release()
      await series('SKHY','1Day','1Y')
      for(const symbol of ['MU','AAPL']){
        await p.goto('about:blank')
        await p.goto(entry(symbol))
        await ready(symbol)
        await chooseRegular(p,mobile)
        await shown('intraday','1D',seed[symbol].history.bars.length)
        const attempted=p.waitForRequest(req=>req.url().startsWith(historyFeed+symbol+'.json?'))
        await press(grain('1Day'))
        await attempted
        await p.locator('[data-history-state="offline"] .iex-gap').waitFor()
        assert.equal(await panel.getAttribute('data-iex-mode'),'1Day')
        assert.equal(await panel.getAttribute('data-iex-bars'),'0')
        assert.equal(await chart.count(),0)
        if(symbol==='MU'){
          await press(action('重试'))
          await series(symbol,'1Day','1Y')
          await press(grain('intraday'))
        }else await press(action('切回 1 分'))
        await shown('intraday','1D',seed[symbol].history.bars.length)
      }
      assert.deepEqual(quotes,['NVDA','SKHY','MU','AAPL'])
      assert.deepEqual(references,['SKHY'])
      assert.deepEqual(long,['NVDA','SKHY','MU','MU','AAPL'])
      const minuteDrags=[await minutePan('5Min',5),await minutePan('15Min',15)]
      const hourDrags=[]
      for(const direction of [1,-1]){
        hourDrags.push(await hourPan('1Hour',7,direction),await hourPan('4Hour',2,direction))
      }
      assert.deepEqual(errors,[])
      assert.deepEqual(blocked,[])
      assert(older.length>0)
      console.log(JSON.stringify({width,daily,weekly,monthly,zoomed,quotes,long,failedExtensions:older.length,dateWindows,minuteDrags,hourDrags,weeklyMeans,
        offline:true,crossSymbolRejected:true}))
    }catch(error){
      console.error({width,quotes,long,blocked,errors,panel:await panel.evaluate(el=>({...el.dataset})).catch(()=>null),
        chart:await chart.evaluate(el=>({...el.dataset}),undefined,{timeout:500}).catch(()=>null),
        text:(await panel.innerText({timeout:500}).catch(()=>'' )).slice(0,370)})
      throw error
    }finally{release();await ctx.close()}
  }
}finally{await browser.close()}

import {sessionRequest,chooseRegular} from './sessionRequest.mjs'
import {dailyRequest} from './dailyRequest.mjs'
// Exercise the public chart with an in-memory archive and a newer rolling
// history. The two sources deliberately disagree on overlapping prices.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
const html=read('public/index.html'),seed=JSON.parse(read('content/stock-iex-start.json'))
const site='https://disketr.github.io/tidal-macro/',repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const start='2021-12-01',end='2026-12-18',early='2021-10',late='2026-10'
const days=tradingCalendar.dates.filter(d=>d>=start&&d<=end)
const excluded=['2021-12-08','2026-10-06']
const issued='2026-12-19T12:30:00.000000Z',seen='2026-12-19T13:30:00.000000Z'
const minute=60000,utc=n=>new Date(n).toISOString()
const hour=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hourCycle:'h23',hour:'2-digit'})
function midnight(d){
  const t=Date.parse(d+'T05:00:00Z')
  return t-Number(hour.format(t))*60*minute
}
const quote=(key,p,i)=>[key,p,p+3,p-1,p+2,100+i]
function session(date,p){
  return [date,Array.from({length:tradingCalendar.short.includes(date)?42:78},
    (_,i)=>quote(i*5,p+i%13,i))]
}
const daily=days.map((d,i)=>quote(d,100+i%41,i))
const quarters={
  [early]:days.filter(d=>d<'2022-01-01').map((d,i)=>session(d,200+i)),
  [late]:days.filter(d=>d>='2026-10-01').map((d,i)=>session(d,400+i))
}
// The ten synthetic windows end on consecutive trading Fridays. This spans
// both the fall DST change and the Thanksgiving holiday/early close.
const fromEnd=n=>utc(Date.parse(end)-n*1440*minute).slice(0,10)
const weekDates=Array.from({length:10},(_,i)=>days.filter(d=>d>=fromEnd(i*7+6)&&d<=fromEnd(i*7)))
const quarter=(symbol,id)=>{
  const common={version:1,symbol,asOf:issued,feed:'iex',adjustment:'raw'}
  return id?{...common,quarter:id,days:quarters[id]}:{...common,first:start,last:end,daily,quarters:[late,early]}
}
const liveWeek=(symbol,page=0)=>weekDates[page].map((d,i)=>session(d,(symbol==='AAPL'?600:800)+i+page*10))
const liveYear=symbol=>days.filter(d=>d>='2025-12-18'&&!excluded.includes(d))
  .map((d,i)=>quote(d,(symbol==='AAPL'?300:900)+i%17,i))
function row([,open,high,low,close,volume],time){
  return {time:utc(time),open,high,low,close,volume}
}
function history(symbol,page=0){
  const shared={symbol,source:'alpaca',feed:'iex',adjustment:'raw',coverageStatus:'provider',refreshError:null,
    isCached:false,isPartial:false,historyIntegrityPending:false,historyIntegrityAt:null,historyPendingTradingDates:[],
    sparse:false,postCloseReconciled:false,asOf:seen}
  const sessions=weekDates[page].map(tradingDate=>({tradingDate,opensAt:utc(midnight(tradingDate)+570*minute),
    closesAt:utc(midnight(tradingDate)+(tradingCalendar.short.includes(tradingDate)?780:960)*minute)}))
  const bars=liveWeek(symbol,page).flatMap(([d,slots])=>slots.map(b=>row(b,midnight(d)+(570+b[0])*minute)))
  const {tradingDate,closesAt:stop}=sessions.at(-1)
  const window={...shared,range:'1W',timeframe:'5Min',sessionFilter:'regular',
    requestedStart:utc(midnight(fromEnd(page*7+6))),requestedEnd:stop,fetchedThrough:stop,
    tradingDate,bars,historyAffectedTradingDates:[],regularCalendar:{timeZone:'America/New_York',sessions},
    regularBarEvidence:{asOf:seen,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}}
  if(page)return {version:1,symbol,generatedAt:seen,baseDate:end,page,window}
  const year=liveYear(symbol).map(b=>row(b,midnight(b[0])))
  return {symbol,version:1,generatedAt:seen,affectedAt:Object.fromEntries(excluded.map(d=>[d,seen])),windows:{
    '1W':window,
    '1Y':{...shared,range:'1Y',timeframe:'1Day',sessionFilter:'provider_bar',requestedStart:'2025-12-18T05:00:00Z',
      requestedEnd:seen,fetchedThrough:seen,tradingDate:null,bars:year,historyAffectedTradingDates:[excluded[1]],
      dailyObservedAfterNyDay:Object.fromEntries(year.map(b=>[b.time,seen]))},'5Y':null,ALL:null}}
}
const current={AAPL:history('AAPL'),SPCX:history('SPCX')}

async function waitForRoute(event){
  let timer
  try{
    const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Timed out waiting for the intercepted archive request')),6500)
    })
    await Promise.race([event.promise,timeout])
  }finally{clearTimeout(timer)}
}

function expected(symbol,mode,id,pages=0){
  if(mode==='1Day'){
    const past=id?daily.filter(([d])=>d<'2025-12-18'&&!excluded.includes(d)):[]
    return past.concat(liveYear(symbol)).map(b=>row(b,midnight(b[0])))
  }
  const old=id?quarters[id].filter(([d])=>d<weekDates[0][0]&&!excluded.includes(d)):[]
  const recent=Array.from({length:pages+1},(_,i)=>liveWeek(symbol,pages-i)).flat()
  const input=id===early?old:old.concat(recent)
  const size={'15Min':3,'1Hour':12,'4Hour':48}[mode],out=[]
  for(const [d,slots] of input){
    for(let i=0;i<slots.length;i+=size){
      const group=slots.slice(i,i+size)
      out.push({time:utc(midnight(d)+(570+i*5)*minute),open:group[0][1],close:group.at(-1)[4],
        high:Math.max(...group.map(b=>b[2])),low:Math.min(...group.map(b=>b[3])),
        volume:group.reduce((n,b)=>n+b[5],0)})
    }
  }
  return out
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,requests=[],pages=[],blocked=[],errors=[],references=[]
    const now=new Date('2026-12-19T14:00:00Z')
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},isMobile:mobile,hasTouch:mobile,
      serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN',timezoneId:mobile?'Asia/Shanghai':'UTC'})
    let fault,gate,scenario
    await ctx.route('**/*',async route=>{
      if(await sessionRequest(route,['AAPL']))return route.abort('failed')
      if(dailyRequest(route))return route.fulfill({status:404})
      const req=route.request(),u=new URL(req.url()),name=u.pathname.split('/').at(-1),url=u.origin+u.pathname
      if(req.method()==='GET'&&!req.postData()){
        if(url===site)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(url===site+'store/'+name&&/^(market|news|calendar|report|version)\.json$/.test(name))
          return route.fulfill({contentType:'application/json',body:read('public/store/'+name)})
        const match=/^(AAPL|SPCX)(?:\.(?:(2021-10|2026-10)|w([1-9]|10)))?\.json$/.exec(name)
        if(match){
          const [,symbol,id,page]=match,headers=await req.allHeaders()
          if(headers.referer||headers.authorization||headers.cookie)blocked.push('unexpected request headers')
          if(req.url()===repo+'public-sessions-v1/SPCX.json?v='+Math.floor(now.getTime()/300000)){
            // Switching into SPCX's regular-session trade asks for the
            // pre-market reference, independent of the quarter request.
            references.push(scenario)
            return route.fulfill({status:404,headers:{'access-control-allow-origin':'*'},body:''})
          }
          const send=value=>route.fulfill({contentType:'text/plain',headers:{'access-control-allow-origin':'*'},
            body:JSON.stringify(value)})
          if(!id&&/^\?v=\d+$/.test(u.search)){
            if(!page&&url===repo+'public-iex-v1/'+name)return send(seed[symbol])
            if(url===repo+'public-history-v1/'+name){
              if(!page)return send(current[symbol])
              pages.push(name)
              // The desktop's speculative tenth page is beyond the fixture.
              if(page==='10')return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'},body:''})
              return send(history(symbol,Number(page)))
            }
          }
          if(!page&&url===repo+'public-chart-archive-v1/'+name&&!u.search){
            requests.push(name)
            if(fault==='offline')return route.abort('failed')
            const payload=quarter(symbol,id)
            if(fault==='symbol')payload.symbol='SPCX'
            if(id&&fault==='revision')payload.asOf=seen
            if(id&&gate){
              const wait=gate
              wait.started.resolve()
              await wait.release.promise
              try{await send(payload)}finally{wait.finished.resolve()}
              return
            }
            return send(payload)
          }
        }
      }
      blocked.push(req.method()+' '+url)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push('WebSocket');ws.close()})
    const p=await ctx.newPage(),touch=mobile?await ctx.newCDPSession(p):null
    p.setDefaultTimeout(6500)
    p.setDefaultNavigationTimeout(25000)
    p.on('pageerror',e=>errors.push(e.message))
    await p.clock.setFixedTime(now)
    const panel=p.locator('.iex-public-detail'),chart=panel.locator('[data-watch-window]')
    const svg=chart.locator('.watch-market-plot > svg[role="img"]')
    const archive=panel.locator('button[data-load-archive]'),picker=panel.getByLabel('跳转季度')
    const grain=mode=>panel.locator('button[data-grain="'+mode+'"]')
    const action=name=>p.getByRole('button',{name,exact:true})
    const paint=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    async function press(control){
      await control.evaluate(el=>el.scrollIntoView({block:'center',inline:'center',behavior:'instant'}))
      if(mobile)await control.tap()
      else{await control.click();await p.mouse.move(0,0)}
      await paint()
    }
    async function dragRight(){
      await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await paint()
      const b=await svg.boundingBox(),y=b.y+b.height*.43,x=i=>b.x+b.width*(.15+i*.085)
      if(touch){
        for(let i=0;i<=8;i++)await touch.send('Input.dispatchTouchEvent',{
          type:i?'touchMove':'touchStart',touchPoints:[{id:1,x:x(i),y}]})
        await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }else{
        await p.mouse.move(x(0),y)
        await p.mouse.down()
        await p.mouse.move(x(8),y,{steps:8})
        await p.mouse.up()
        await p.mouse.move(0,0)
      }
      await paint()
    }
    async function snapshot(withPlot=false){
      return chart.evaluate((el,withPlot)=>({window:el.dataset.watchWindow,
        times:[...el.querySelectorAll('[data-market-candle]')].map(c=>Date.parse(c.dataset.bucketTime)),
        data:withPlot?el.querySelector('svg[role="img"]').innerHTML:null}),withPlot)
    }
    async function unchanged(before){
      const after=await snapshot(true)
      assert.equal(after.window,before.window)
      assert.deepEqual(after.times,before.times)
      assert(after.data===before.data,'Visible prices or overlays changed after a failed or obsolete request')
    }
    async function shown(mode,id='',state='idle',symbol='AAPL',count=0){
      const rows=expected(symbol,mode,id,count)
      const selector=id?'[data-archive-window="'+id+'"]':':not([data-archive-window])'
      await p.locator('[data-iex-symbol="'+symbol+'"][data-iex-mode="'+mode+'"][data-iex-bars="'+rows.length+
        '"][data-archive-state="'+state+'"]'+selector).waitFor()
      await paint()
      const frame=await snapshot()
      const index=rows.findIndex(r=>Date.parse(r.time)===frame.times[0])
      assert(index>=0&&frame.times.length>0)
      assert.deepEqual(frame.times,rows.slice(index,index+frame.times.length).map(r=>Date.parse(r.time)))
      assert.equal(await archive.getAttribute('aria-pressed'),String(!!id))
      assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1))
      return {frame,rows}
    }
    async function pick(key,row){
      await svg.press(key)
      const selected=chart.locator('[data-candle-info]')
      assert.equal(Date.parse(await selected.getAttribute('data-bucket-time')),Date.parse(row.time))
      const values=await selected.locator('[data-metric]').evaluateAll(els=>Object.fromEntries(
        els.map(el=>[el.dataset.metric,Number(el.innerText.replace(/[ ,股]/g,''))])))
      for(const key of ['open','high','low','close','volume'])assert.equal(values[key],row[key],key)
      await svg.press('Escape')
      await paint()
    }
    async function inspect(mode,id,oldest=false){
      const {frame,rows}=await shown(mode,id)
      if(oldest)assert.equal(utc(frame.times[0]),rows[0].time,mode+' must start at its earliest verified candle')
      if(id!=='daily')assert.equal(await picker.inputValue(),id)
      await press(action('全图'))
      const all=await snapshot()
      assert.deepEqual(all.times,rows.map(r=>Date.parse(r.time)))
      await pick('Home',rows[0])
      await pick('End',rows.at(-1))
    }
    async function fresh(){
      await p.goto('about:blank')
      await p.goto(site+'#market-stock?symbol=AAPL')
      await p.locator('[data-iex-symbol="AAPL"][data-iex-state="synced"]').waitFor()
      await chooseRegular(p,mobile)
      await press(grain('15Min'))
      await shown('15Min')
    }
    async function navigation(){
      scenario='manifest failure and retry'
      await fresh()
      const before=await snapshot(true)
      assert.deepEqual(requests,[])
      assert.match(await archive.innerText(),/5年历史/)
      for(fault of ['offline','symbol','revision']){
        await press(archive)
        await shown('15Min','','error')
        await unchanged(before)
      }
      assert.deepEqual(requests,['AAPL.json','AAPL.json','AAPL.json','AAPL.'+early+'.json'])
      fault=null
      scenario='earliest quarter'
      const count=requests.length
      await press(archive)
      await inspect('15Min',early,true)
      assert.deepEqual(requests.slice(count),['AAPL.json','AAPL.'+early+'.json'])
      assert(await action('上一季').isDisabled())
      for(const mode of ['1Hour','4Hour']){
        await press(grain(mode))
        await inspect(mode,early)
      }
      assert.equal(requests.length,count+2)
      scenario='reject invalid next quarter'
      const held=await snapshot(true)
      fault='revision'
      await press(action('下一季'))
      await shown('4Hour',early,'error')
      await unchanged(held)
      fault=null
      scenario='jump and return to recent'
      await picker.selectOption(late)
      await inspect('4Hour',late)
      assert(await action('下一季').isDisabled())
      await press(action('上一季'))
      await shown('4Hour',early)
      await press(action('下一季'))
      await shown('4Hour',late)
      assert.deepEqual(pages,[])
      const nPages=mobile?4:9
      const warm='AAPL.w'+(nPages+1)+'.json'
      const [response]=await Promise.all([
        p.waitForResponse(r=>r.url().startsWith(repo+'public-history-v1/'+warm+'?')),
        press(archive)
      ])
      assert.equal(response.status(),mobile?200:503)
      if(response.ok())await response.finished()
      await paint()
      const {rows,frame}=await shown('4Hour','','idle','AAPL',nPages)
      assert.equal(await panel.getAttribute('data-history-pages'),String(nPages))
      assert.equal(await panel.getAttribute('data-page-state'),'idle')
      assert.equal(await panel.locator('[data-load-older]').innerText(),'加载更早')
      assert.equal(await panel.locator('.desk-retry').count(),0)
      assert.equal(await chart.getAttribute('data-watch-capacity'),mobile?'40':'96')
      assert.equal(frame.window,'latest')
      assert.deepEqual(frame.times,rows.slice(mobile?-40:-96).map(b=>Date.parse(b.time)))
      const displayed=Array.from({length:nPages},(_,i)=>'AAPL.w'+(i+1)+'.json')
      assert.deepEqual(pages,[...displayed,warm])
      await pick('End',rows.at(-1))
      assert.deepEqual(pages,[...displayed,warm])
      assert.deepEqual(await snapshot(),frame)
      assert.equal(await picker.count(),0)
      await press(grain('1Day'))
      const original=await shown('1Day')
      scenario='daily expansion'
      const n=requests.length
      await press(archive)
      await inspect('1Day','daily',true)
      assert.deepEqual(requests.slice(n),['AAPL.json'])
      await press(archive)
      const recent=await shown('1Day')
      assert.deepEqual(recent.frame.times,original.frame.times)
      assert.equal(recent.frame.times.at(-1),Date.parse(recent.rows.at(-1).time))
      scenario='drag past the first daily candle'
      await press(action('全图'))
      const wholeYear=await snapshot(),countBefore=requests.length
      assert.deepEqual(wholeYear.times,recent.rows.map(b=>Date.parse(b.time)))
      await dragRight()
      const extended=await shown('1Day','daily')
      assert.deepEqual(requests.slice(countBefore),['AAPL.json'])
      assert.equal(extended.frame.window,'history')
      // The excluded 2026-10-06 reserves a 2.25-slot gap in the original
      // year. After panning back 3/4 of that span the gap is offscreen.
      // Capacity stays fixed, with one more candle partly visible on the right.
      assert.equal(await chart.getAttribute('data-watch-capacity'),String(wholeYear.times.length))
      const visible=extended.rows.map(b=>Date.parse(b.time))
        .filter(t=>t>=midnight('2025-03-21')&&t<=midnight('2026-03-23'))
      assert.equal(visible.length,wholeYear.times.length+1)
      assert.deepEqual(extended.frame.times,visible)
      assert(await svg.evaluate(el=>{
        const last=el.querySelectorAll('[data-market-candle] rect')
        const bar=last[last.length-1].getBoundingClientRect()
        const edge=el.getBoundingClientRect().right
        return bar.left<edge&&bar.right>edge
      }),'last candle must straddle the chart edge')
      assert(extended.frame.times.includes(wholeYear.times[0]))
      assert(extended.frame.times[0]<wholeYear.times[0])
      assert(extended.frame.times[0]>Date.parse(extended.rows[0].time))
      await press(archive)
      await shown('1Day')
    }
    async function changeSymbol(){
      scenario='change symbol with a quarter already visible'
      await fresh()
      await press(archive)
      await shown('15Min',early)
      const count=requests.length
      await press(action('下一只'))
      await shown('15Min','','idle','SPCX')
      assert.equal(await picker.count(),0)
      assert.equal(requests.length,count)
      await pick('End',expected('SPCX','15Min').at(-1))
    }
    async function delayed(next){
      scenario='late quarter after '+next
      await fresh()
      const recent=panel.locator('button[data-lookback="1W"]')
      // Re-selecting an already active full week is still a cancellation.
      if(next==='week')await press(recent)
      const prior=pages.length
      gate={started:Promise.withResolvers(),release:Promise.withResolvers(),finished:Promise.withResolvers()}
      await press(archive)
      await waitForRoute(gate.started)
      await shown('15Min','','loading')
      if(next==='symbol')await press(action('下一只'))
      else if(next==='week')await press(recent)
      else if(next==='older')await press(panel.locator('button[data-load-older]'))
      else await press(grain('1Day'))
      const mode=next==='interval'?'1Day':'15Min',symbol=next==='symbol'?'SPCX':'AAPL',count=next==='older'?1:0
      await shown(mode,'','idle',symbol,count)
      const before=await snapshot(true)
      gate.release.resolve()
      await waitForRoute(gate.finished)
      gate=null
      await paint()
      const {rows}=await shown(mode,'','idle',symbol,count)
      await unchanged(before)
      assert.deepEqual(pages.slice(prior),count?['AAPL.w1.json']:[])
      if(next==='week')assert.deepEqual(before.times,rows.map(b=>Date.parse(b.time)))
      if(next==='older'){
        assert.equal(before.window,'history')
        assert(before.times[0]<Date.parse(expected(symbol,mode)[0].time))
      }
      await pick('End',rows.find(b=>Date.parse(b.time)===before.times.at(-1)))
    }
    try{
      await navigation()
      await changeSymbol()
      for(const next of ['interval','symbol','week','older'])await delayed(next)
      assert.deepEqual(references,['change symbol with a quarter already visible','late quarter after symbol'])
      assert.deepEqual(blocked,[])
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({width,archiveRequests:requests.length,quarters:2,withdrawals:excluded.length,
        daily:true,dailyEdgePan:true,quarterSwitch:true,lateReplyIgnored:true,errorsPreserveChart:true}))
    }catch(error){
      console.error({width,scenario,blocked,errors,requests,detail:await panel.evaluate(el=>({...el.dataset}),
        undefined,{timeout:500}).catch(()=>null)})
      throw error
    }finally{gate?.release.resolve();await ctx.close()}
  }
}finally{await browser.close()}

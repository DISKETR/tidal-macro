// Synthetic, no actual HTTP or WS. Run from the tested project root.
// node tests/watchMultiSymbol.browser.mjs [evidence-directory] [rounds=12] [width=1440]
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {createHash} from 'node:crypto'
const [, ,dest='.runtime/multi-symbol-'+Date.now(),iterations='12',widthString='1440']=process.argv
const rounds=Number(iterations),width=Number(widthString)
assert(dest&&Number.isInteger(rounds)&&rounds>=1&&rounds<=32&&width>250)
fs.mkdirSync(dest,{recursive:true})
const file=name=>path.join(dest,name)
assert(!fs.existsSync(file('audit.json')),'Choose a new output directory')
const raw=fs.readFileSync('public/index.html','utf8')
const html=raw.replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>')
const origin='http://127.0.0.1:48429',site=origin+'/tidal-macro/'
const ids=['NVDA','AAPL','TSLA'],base={NVDA:100,AAPL:300,TSLA:600}
const tf={1:'intraday',15:'15Min',60:'1Hour',240:'4Hour'}
const label={1:'分时',15:'15分',60:'1小时',240:'4小时'}
const day='2026-12-18',start=Date.parse(day+'T14:30:00Z')
const time=(n,sec=0)=>new Date(start+n*60000+sec*1000).toISOString().replace('.000Z','.000000Z')
const minute=(id,n)=>{
 const p=base[id]+n/8
 return {time:time(n),open:p,high:p+2,low:p-1,close:p+1,volume:(base[id]*10+n)}
}
const scope=symbol=>({symbol,source:'alpaca',feed:'iex',tradingDate:day})
const quote=(id,n,sec=56,price=minute(id,n).close)=>({...scope(id),session:'regular',marketNow:'regular',currency:'USD',venueCode:'V',
   eventTime:time(n,sec),receivedAt:time(n,sec+1),price,previousClose:base[id],baselineDate:'2026-12-17',name:'合成 '+id})
const liveBar=(id,n)=>({...scope(id),session:'regular',type:'bar',bar:minute(id,n)})
const history=(id,n)=>{
 const bars=Array.from({length:n},(_,i)=>minute(id,i)),end=time(n,2)
 return {...scope(id),range:'1D',timeframe:'1Min',adjustment:'raw',sessionFilter:'regular',coverageStatus:'provider',isPartial:false,
   requestedStart:time(0),requestedEnd:end,fetchedThrough:end,asOf:end,bars,historyIntegrityPending:false,
   historyPendingTradingDates:[],historyAffectedTradingDates:[],regularCalendar:{timeZone:'America/New_York',
   sessions:[{tradingDate:day,opensAt:time(0),closesAt:time(390)}]},regularBarEvidence:{asOf:end,verifiedTimes:bars.map(b=>b.time),conflictingTimes:[]}}
}
// Independent bucket totals from the known linear data, with inclusive minute n.
function expected(id,n,g){
 const a=Math.floor(n/g)*g,p=base[id],m=n-a+1
 return {last:time(a),ohlcv:[p+a/8,p+n/8+2,p+a/8-1,p+n/8+1,m*(p*10+(a+n)/2)]}
}
const minutes={NVDA:235,AAPL:231,TSLA:227}
const audit={synthetic:true,htmlSHA256:createHash('sha256').update(raw).digest('hex'),width,rounds,initial:{...minutes},
    sessions:[],races:[],network:[],ws:[],sent:{},checks:[],errors:[],pass:false}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
const ctx=await browser.newContext({viewport:{width,height:940},hasTouch:width<650,isMobile:width<650,locale:'zh-CN',serviceWorkers:'block'})
const page=await ctx.newPage()
// The feed is historical. Keep the simulated browser after the whole session,
// including on machines whose clock predates the fixture. Timers keep running.
await page.clock.setFixedTime(new Date(start+390*60000))
page.setDefaultTimeout(7000)
const delay=ms=>page.waitForTimeout(ms)
const poll=async(fn,reason,limit=5500)=>{const stop=Date.now()+limit;while(!fn()){if(Date.now()>stop)throw Error(reason);await delay(15)}}
page.on('pageerror',e=>audit.errors.push(e.message))
const subscriptions=[],live=()=>subscriptions.filter(s=>!s.info.closed)
const active=()=>live().at(-1)
let hold=null,stage='start',turn=0
const send=(s,body,step=1)=>{
 const packet={...body,epoch:'epoch'+s.info.index,seq:s.seq+=step}
 audit.sent[body.type]=(audit.sent[body.type]||0)+1
 s.ws.send(JSON.stringify(packet))
}
function close(s,why){s.info.closed=why;s.info.closedStage=stage}
await ctx.routeWebSocket('**/*',ws=>{
 const info={index:subscriptions.length,stage,requests:[],closed:false}
 const s={info,ws,seq:0,ids:new Set()}
 subscriptions.push(s);audit.ws.push(info)
 if(ws.url()!==origin.replace('http','ws')+'/ws/v1/quotes')audit.errors.push('unexpected WS')
 ws.onClose(()=>close(s,'client'))
 ws.onMessage(data=>{
  const msg=JSON.parse(data)
  info.requests.push(msg)
  if(msg.type==='subscribe'){
   for(const id of msg.symbols){
    if(s.ids.has(id)&&!msg.requestId.startsWith('recover-'))audit.errors.push('repeat subscription '+info.index+' '+id)
    s.ids.add(id)
   }
   send(s,{type:'status',stream:'live'})
  }else for(const id of msg.symbols)s.ids.delete(id)
  send(s,{type:'ack',requestId:msg.requestId,active:[...s.ids]})
 })
})
await ctx.route('**/*',async route=>{
 const u=new URL(route.request().url()),p=u.pathname
 if(u.origin!==origin)return route.abort()
 if(p==='/tidal-macro/')return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
 if(/^\/tidal-macro\/store\/[a-z]+\.json$/.test(p))return route.fulfill({path:'public/store/'+p.split('/').at(-1)})
 if(!p.startsWith('/api/v1/'))return route.abort()
 const kind=p.split('/').at(-1),symbols=(u.searchParams.get('symbols')||p.split('/').at(-2)).split(',')
 const id=symbols[0],req={stage,kind,symbols}
 audit.network.push(req)
 let json={}
 if(kind==='watchlist')json={version:1,symbols:ids}
 if(kind==='bars'){json=history(id,minutes[id]);req.n=minutes[id]}
 if(kind==='quotes')json={items:symbols.map(k=>quote(k,minutes[k]-1))}
 if(['quotes','bars'].includes(kind)&&hold&&hold.id===id&&symbols.length===1){
  const ticket=hold
  req.held=ticket.name;ticket.kinds.push(kind)
  await ticket.gate
  req.releaseStage=stage
 }
 try{await route.fulfill({json});req.completed=true}catch(e){req.aborted=e.message.slice(0,80);if(!req.held&&!page.isClosed())audit.errors.push(req.aborted)}
})
function barrier(id,name){
 let open
 const ticket={id,name,kinds:[],gate:new Promise(r=>{open=r}),release:()=>{if(hold===ticket)hold=null;open()}}
 hold=ticket;return ticket
}
async function oneSubscription(id){
 await poll(()=>live().length===1&&active().ids.size===1&&active().ids.has(id),'expected single live subscription '+id+' at '+stage)
 return active()
}
const nav=async id=>page.evaluate(id=>location.hash='stock?symbol='+id,id)
const toList=async()=>{
 await page.evaluate(()=>location.hash='watchlist')
 await page.locator('.watch-row').last().waitFor()
 await poll(()=>live().length===1&&active().ids.size===3,'missing list subscription')
}
async function inspect(id,n,g,tag,forming=false){
 const want=expected(id,n,g)
 const target={...want,interval:tf[g],id,forming}
 if(forming)target.ohlcv[4]=null
 const ok=await page.waitForFunction(t=>{
  const v=window.readMarket()
  return v.id===t.id&&v.last===t.last&&v.interval===t.interval&&v.quote===t.ohlcv[3]&&v.ohlcv[3]===t.ohlcv[3]&&
      (t.forming?v.ohlcv[4]===null:v.ohlcv[4]!==null)
 },target,{timeout:3500}).catch(()=>null)
 const state=await page.evaluate(()=>window.readMarket())
 audit.checks.push({stage,id,n,g,tag,expected:target,actual:state})
 assert(ok,'Timeout '+JSON.stringify({stage,id,n,g,tag,target,state}))
 assert.notEqual(state.mode,'history','latest follow lost')
 assert(state.unique,'non-unique minute columns')
 if(!forming)assert.deepEqual(state.ohlcv,want.ohlcv,stage+' '+tag+' incorrect OHLCV')
}
await page.addInitScript(bases=>{
 const num=s=>{const v=parseFloat((s||'').replaceAll(',',''));return Number.isFinite(v)?v:null}
 window.readMarket=()=>{
  const query=s=>document.querySelector(s)
  const d=query('[data-watch-last]')?.dataset
  const times=sel=>[...document.querySelectorAll(sel)].map(x=>Date.parse(x.dataset.bucketTime))
  const ordered=t=>t.every((v,i)=>Number.isFinite(v)&&(!i||t[i-1]<v))
  return {id:query('.watch-market-identity h2')?.textContent?.trim().split(/\s+/)[0],quote:num(query('.watch-hero-price')?.textContent),
    ohlcv:Array.from(document.querySelectorAll('[data-picked] dd'),el=>num(el.textContent)),mode:d?.watchWindow,first:d?.watchFirst,
    last:d?.watchLast,interval:d?.watchInterval,unique:ordered(times('[data-market-candle]'))&&ordered(times('[data-market-volume]'))}
 }
 window.mixed=[];window.samples=0
 new MutationObserver(()=>{
  const node=document.querySelector('.watch-market-identity h2')
  if(!node)return
  const id=node.textContent.trim().match(/^(NVDA|AAPL|TSLA)/)?.[1]
  if(!id)return
  window.samples++
  const prices=[num(document.querySelector('.watch-hero-price')?.textContent),...Array.from(document.querySelectorAll('[data-picked] dd'),el=>num(el.textContent)).slice(0,4)]
  if(prices.some(p=>p!==null&&(p<bases[id]-1||p>bases[id]+55))&&window.mixed.length<10)window.mixed.push({id,prices,hash:location.hash})
 }).observe(document,{subtree:true,childList:true,characterData:true,attributes:true})
},base)
async function restore(mode,id,n,g,s){
 const idx=audit.network.length,count=subscriptions.length
 if(mode==='background'){
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))})
  await poll(()=>!live().length,'WS still open in background')
  await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
 }else if(mode==='disconnect'){
  close(s,'server1011');await s.ws.close({code:1011})
 }else if(mode==='offline'){
  await ctx.setOffline(true);await poll(()=>!live().length,'WS still open offline')
  await ctx.setOffline(false)
 }else if(mode==='gap'){
  send(s,{type:'status',stream:'live'},2)
 }else if(mode==='reset'){
  send(s,{type:'reset'})
 }else{
  await toList()
  await page.locator('[data-return="watch-'+id+'"]').evaluate(el=>el.click())
 }
 if(mode!=='gap')await poll(()=>subscriptions.length>count,'no fresh WS after '+mode)
 const fresh=await oneSubscription(id)
 if(mode!=='gap')assert.notEqual(fresh,s,'old WS still current')
 const has=k=>audit.network.slice(idx).some(r=>r.kind===k&&r.symbols.join()===id&&r.completed)
 await poll(()=>has('quotes')&&has('bars'),'no snapshot or bars after '+mode)
 if(mode==='reenter')await choose(g)
 await inspect(id,n-1,g,'after-'+mode)
 return fresh
}
async function choose(g){
 if(g!==1)await page.getByLabel('美股图表周期').getByRole('button',{name:label[g],exact:true}).evaluate(b=>b.click())
 else if(await page.locator('[data-watch-renderer="line"]').count())await page.getByRole('button',{name:'切换为K线',exact:true}).evaluate(b=>b.click())
 await page.waitForFunction(key=>document.querySelector('[data-watch-last]')?.dataset.watchInterval===key,tf[g])
}
try{
 await page.goto(site+'#watchlist')
 await page.locator('.watch-row').last().waitFor()
 // The visible watchlist rows fetch their own sparklines on intersection.
 // Drain those requests before holding the first pair of detail requests.
 await poll(()=>ids.every(id=>audit.network.some(req=>req.kind==='bars'&&
   req.symbols[0]===id&&req.completed)),'watchlist sparkline load did not complete')
 for(let r=0;r<rounds;r++){
  // Burst through all three while the old view's GETs are withheld.
  const pending=[]
  for(const id of ids){
   stage='burst-'+r+'-'+id
   const t=barrier(id,stage);pending.push(t)
   const t0=Date.now()
   await nav(id)
   const s=await oneSubscription(id)
   await poll(()=>t.kinds.includes('bars')&&t.kinds.includes('quotes'),'missing deferred pair '+id)
   audit.races.push({stage,id,ms:Date.now()-t0,index:s.info.index})
  }
  for(const id of ids){
   stage='cycle-'+r+'-'+id
   const g=[1,15,60,240][turn%4],mode=['disconnect','background','gap','offline','reset','reenter'][(r+2*ids.indexOf(id))%6]
   turn++
   const n=minutes[id],other=ids[(ids.indexOf(id)+1)%3]
   hold=null
   await nav(id)
   let s=await oneSubscription(id)
   await page.waitForFunction(({id,t})=>document.querySelector('.watch-market-identity h2')?.textContent.startsWith(id)&&document.querySelector('[data-watch-last]')?.dataset.watchLast===t,{id,t:time(n-1)})
   await choose(g)
   if(pending.length){
    for(const a of pending.splice(0).reverse())a.release()
   }
   await inspect(id,n-1,g,'initial')
   // The previous subscription's symbol and stale snapshot must be ignored on this transport.
   send(s,{type:'trade',...quote(other,n+5)})
   send(s,liveBar(other,n+5))
   send(s,{type:'snapshot',items:[quote(other,n+5),quote(id,n-2)]})
   send(s,{type:'trade',...quote(id,n,12,minute(id,n).open)})
   send(s,{type:'trade',...quote(id,n,35)})
   await inspect(id,n,g,'two-trades',true)
   for(const i of [n,n+1]){
    if(i>n)send(s,{type:'trade',...quote(id,i,40)})
    const bar=liveBar(id,i)
    send(s,bar);send(s,bar,0);send(s,bar)
    await inspect(id,i,g,'duplicate-bar')
   }
   minutes[id]+=2
   s=await restore(mode,id,n+2,g,s)
   for(const i of [n+2,n+3]){
    send(s,{type:'trade',...quote(id,i,40)})
    send(s,liveBar(id,i));send(s,liveBar(id,i))
    await inspect(id,i,g,'follow-after-'+mode)
   }
   minutes[id]+=2
   assert.equal(live().length,1)
   assert.deepEqual([...active().ids],[id])
   const session={stage,id,mode,n,g,sub:s.info.index,from:time(n-1),to:time(n+3),last:expected(id,n+3,g)}
   audit.sessions.push(session)
   console.log(JSON.stringify(session))
   if(r===0&&id==='TSLA'||r===rounds-1&&id==='TSLA')await page.screenshot({path:file('round-'+(r+1)+'.png')})
  }
 }
 await page.evaluate(()=>location.hash='stocks')
 await poll(()=>!live().length,'private stream did not close on exit')
 const {samples,mixed}=await page.evaluate(()=>({samples:window.samples,mixed:window.mixed}))
 audit.samples=samples;audit.mixed=mixed
 const held=audit.network.filter(r=>r.held)
 assert.equal(held.length,6*rounds,'two withheld replies per burst selection')
 assert(held.every(r=>r.releaseStage&&r.releaseStage!==r.stage),'unreleased delayed reply')
 assert.deepEqual(mixed,[])
 assert.deepEqual(audit.errors,[])
 assert.equal(audit.sessions.length,3*rounds)
 audit.pass=true
}catch(e){
 audit.error=e.stack;console.error(stage,e)
 await page.screenshot({path:file('failure.png')}).catch(()=>{})
 process.exitCode=1
}finally{
 hold?.release()
 audit.activeAtEnd=live().map(x=>x.info.index)
 const stats={pass:audit.pass,sessions:audit.sessions.length,bursts:audit.races.length,ws:subscriptions.length,active:audit.activeAtEnd,
  checks:audit.checks.length,delayed:audit.network.filter(r=>r.held&&r.releaseStage).length,errors:audit.errors,samples:audit.samples,mixed:audit.mixed,frames:audit.sent,
  periods:Object.fromEntries(Object.keys(tf).map(k=>[k,audit.sessions.filter(x=>x.g===+k).length])),
  modes:Object.fromEntries([...new Set(audit.sessions.map(x=>x.mode))].map(k=>[k,audit.sessions.filter(x=>x.mode===k).length]))}
 fs.writeFileSync(file('audit.json'),JSON.stringify(audit,null,2))
 fs.writeFileSync(file('summary.json'),JSON.stringify(stats,null,2))
 console.log(stats)
 await browser.close()
}

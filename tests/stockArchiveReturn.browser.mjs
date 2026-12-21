import {sessionRequest} from './sessionRequest.mjs'
import {dailyRequest} from './dailyRequest.mjs'
// Offline MU regression, September 30 to October 1, 2026. The real public
// rolling/ and export/ snapshots live outside Git. Override TIDAL_DRAG_DATA
// to point to a copy. No live request or generated replacement fixture.
import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

const env=process.env
const dir=env.TIDAL_DRAG_DATA||fileURLToPath(new URL('../.runtime/deep/',import.meta.url))
const skip=!env.TIDAL_DRAG_DATA&&!existsSync(join(dir,'rolling','MU.json'))&&
  'Missing external MU snapshots. Set TIDAL_DRAG_DATA to the December 18 rolling/ and export/ fixture.'
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')
const site='https://disketr.github.io/tidal-macro/',repo='https://raw.githubusercontent.com/DISKETR/tidal-macro/'
const q2='2026-04',q3='2026-07',q4='2026-10'

function fixtures(){
  const files=new Map()
  function load(folder,name){
    const raw=readFileSync(join(dir,folder,name),'utf8')
    files.set(repo+(folder==='rolling'?'public-history-v1/':'public-chart-archive-v1/')+name,raw)
    const data=JSON.parse(raw)
    assert.equal(data.symbol,'MU')
    return data
  }
  const root=load('rolling','MU.json')
  const manifest=load('export','MU.json')
  for(const q of [q2,q3,q4]){
    assert(manifest.quarters.includes(q))
    assert.equal(load('export','MU.'+q+'.json').quarter,q)
  }
  let boundary
  for(let i=1;i<=12;i++){
    const page=load('rolling','MU.w'+i+'.json')
    assert.equal(page.generatedAt,root.generatedAt)
    assert.equal(page.page,i)
    if(i===11)boundary=page.window.bars
  }
  files.set(repo+'public-iex-v1/MU.json',JSON.stringify(JSON.parse(read('content/stock-iex-start.json')).MU))
  return {files,boundary}
}

// Derive expectations from the overlapping rolling page, independent of
// the client's quarter selection and chart aggregation implementation.
function bucket(bars,day,mode,first){
  const slots=bars.filter(b=>b.time.startsWith(day))
  assert.equal(slots.length,78)
  const n=mode==='1Hour'?12:48
  const group=first?slots.slice(0,n):slots.slice(Math.floor(77/n)*n)
  return {time:Date.parse(group[0].time),open:group[0].open,high:Math.max(...group.map(b=>b.high)),
    low:Math.min(...group.map(b=>b.low)),close:group.at(-1).close,volume:group.reduce((v,b)=>v+b.volume,0)}
}

for(const mode of ['1Hour','4Hour'])test('MU touch crosses Q3 and Q4 in both directions at '+mode,{skip},async t=>{
  const {files,boundary}=fixtures()
  const september=bucket(boundary,'2026-09-30',mode,false),october=bucket(boundary,'2026-10-01',mode,true)
  const html=env.TIDAL_ARCHIVE_HTML?readFileSync(env.TIDAL_ARCHIVE_HTML,'utf8'):read('public/index.html')
  const browser=await chromium.launch({executablePath:env.CHROMIUM_PATH||env.CHROMIUM_EXECUTABLE,
    args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
  t.after(()=>browser.close())
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    serviceWorkers:'block',reducedMotion:'reduce',locale:'zh-CN',timezoneId:'Asia/Shanghai'})
  const blocked=[],errors=[]
  await ctx.routeWebSocket('**/*',s=>{blocked.push(s.url());s.close()})
  await ctx.route('**/*',async route=>{
    if(await sessionRequest(route,['MU'],['MU']))return route.abort('failed')
    if(dailyRequest(route))return route.fulfill({status:404})
    const req=route.request(),u=new URL(req.url()),url=u.origin+u.pathname
    if(req.method()==='GET'&&!req.postData()){
      if(url===site)return route.fulfill({body:html,contentType:'text/html;charset=utf-8'})
      if(url.startsWith(site)&&/^store\/(version|calendar|market|news|report)\.json$/.test(url.slice(site.length)))
        return route.fulfill({body:read('public/'+url.slice(site.length)),contentType:'application/json'})
      if(files.has(url)){
        const headers=await req.allHeaders()
        if(headers.referer||headers.cookie||headers.authorization)blocked.push('unexpected request headers')
        return route.fulfill({body:files.get(url),contentType:'text/plain',headers:{'access-control-allow-origin':'*'}})
      }
    }
    blocked.push(url)
    return route.abort()
  })
  const p=await ctx.newPage(),cd=await ctx.newCDPSession(p)
  p.setDefaultTimeout(6500)
  p.on('pageerror',e=>errors.push(e.message))
  await p.clock.setFixedTime(new Date('2026-12-19T15:05:00Z'))
  await p.goto(site+'#market-stock?symbol=MU',{timeout:20000})
  const panel=p.locator('[data-iex-symbol="MU"]'),chart=panel.locator('[data-watch-window]')
  const svg=chart.locator('.watch-market-plot > svg[role="img"]'),picker=panel.getByLabel('跳转季度')
  const settle=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  const center=el=>el.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
  async function press(el){await center(el);await el.tap();await settle()}
  async function swipe(right,fraction=.72){
    await center(svg)
    await settle()
    const b=await svg.boundingBox()
    for(let i=0;i<=8;i++){
      const step=i*fraction/8
      const x=b.x+b.width*(right ? .14+step : .86-step)
      await cd.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x,y:b.y+b.height*.38,id:1}]})
    }
    await cd.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await settle()
    await p.waitForFunction(()=>document.querySelector('[data-archive-state]').dataset.archiveState!=='loading')
    await settle()
  }
  const frame=()=>chart.evaluate(c=>{
    const marks=selector=>[...c.querySelectorAll(selector)].map(e=>Date.parse(e.dataset.bucketTime))
    return {price:marks('[data-market-candle]'),volume:marks('[data-market-volume]'),capacity:+c.dataset.watchCapacity}
  })
  async function checkEdge(q,bar,first){
    assert.equal(await picker.inputValue(),q,mode+' must reach '+q)
    const {price,volume,capacity}=await frame()
    assert.equal(capacity,initial.capacity)
    assert.deepEqual(price,volume)
    assert.equal(price.at(first?0:-1),bar.time,'show the adjoining candle immediately on arrival')
    assert.equal(await chart.locator('[data-candle-info]').count(),0,'swiping must not select a candle')
    await svg.press(first?'Home':'End')
    const selected=chart.locator('[data-candle-info]')
    assert.equal(Date.parse(await selected.getAttribute('data-bucket-time')),bar.time)
    const values=await selected.locator('[data-metric]').evaluateAll(nodes=>Object.fromEntries(
      nodes.map(e=>[e.dataset.metric,Number(e.innerText.replace(/[ ,股]/g,''))])))
    for(const key of ['open','high','low','close','volume'])assert.equal(values[key],bar[key],key)
    await svg.press('Escape')
    await settle()
  }
  await p.locator('[data-iex-state="synced"]').waitFor()
  await press(panel.locator('[data-grain="'+mode+'"]'))
  await p.waitForFunction(()=>+document.querySelector('[data-iex-bars]').dataset.iexBars>=40)
  const initial=await frame()
  for(let n=+await panel.getAttribute('data-history-pages');n<12;n++){
    await press(panel.locator('[data-load-older]'))
    await p.locator('[data-history-pages="'+(n+1)+'"]').waitFor()
  }
  const oldest=chart.locator('[data-watch-oldest]')
  if(await oldest.isEnabled())await press(oldest)
  await swipe(true)
  await picker.waitFor()
  assert.equal(await picker.inputValue(),q3)
  // Stop at the last candle before testing the next distinct gesture.
  // An unrestricted full swipe here can already carry the chart into Q4.
  for(let i=0;i<5&&(await frame()).price.at(-1)!==september.time;i++){
    const last=Number(await chart.locator('[data-watch-visible]').getAttribute('data-visible-last'))
    const remaining=Number(await panel.getAttribute('data-iex-bars'))-last
    const slots=Math.min(remaining,Math.floor(.7*initial.capacity))
    await swipe(false,(slots+(slots===remaining ? .25 : 0))/initial.capacity)
  }
  await checkEdge(q3,september,false)
  await swipe(false)
  await checkEdge(q4,october,true)
  await swipe(true)
  await checkEdge(q3,september,false)
  for(const q of [q2,q4]){
    await picker.selectOption(q)
    await p.locator('[data-archive-window="'+q+'"][data-archive-state="idle"]').waitFor()
    assert.equal(await picker.inputValue(),q)
    assert((await frame()).price.length>0)
  }
  await press(panel.getByRole('button',{name:'返回近期',exact:true}))
  await p.locator('[data-iex-symbol="MU"]:not([data-archive-window])').waitFor()
  await p.waitForFunction(()=>+document.querySelector('[data-iex-bars]').dataset.iexBars>=40)
  assert.equal((await frame()).price.at(-1),initial.price.at(-1))
  assert.deepEqual(blocked,[])
  assert.deepEqual(errors,[])
})

// Exercise the public SIP fallback with the real embedded WebP. Serve only
// local fixtures and never open a data provider, widget, or live connection.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

const html=readFileSync(process.env.TIDAL_ARCHIVE_HTML||new URL('../public/index.html',import.meta.url),'utf8')
const origin='http://127.0.0.1:41992',folder='/tidal-macro/'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||process.env.CHROMIUM_EXECUTABLE,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'1440,390,320').split(',').map(Number)){
    const mobile=width<650,errors=[],blocked=[]
    const ctx=await browser.newContext({viewport:{width,height:mobile?844:960},hasTouch:mobile,isMobile:mobile,
      reducedMotion:'reduce',serviceWorkers:'block'})
    await ctx.route('**/*',route=>{
      const req=route.request(),u=new URL(req.url())
      if(u.origin===origin&&req.method()==='GET'){
        if(u.pathname===folder)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
        if(/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(u.pathname))
          return route.fulfill({contentType:'application/json',path:fileURLToPath(new URL('../public/store/'+u.pathname.split('/').at(-1),import.meta.url))})
      }
      blocked.push(u.origin+u.pathname)
      return route.abort('blockedbyclient')
    })
    await ctx.routeWebSocket('**/*',ws=>{blocked.push(ws.url());ws.close()})
    const p=await ctx.newPage()
    p.setDefaultTimeout(5500)
    p.on('pageerror',e=>errors.push(e.message))
    await p.goto(origin+folder+'#market-stock?symbol=NVDA')
    const panel=p.locator('.sip-detail'),frame=panel.locator('.sip-chart-window'),image=panel.locator('img.sip-chart')
    const btn=name=>panel.getByRole('button',{name,exact:true})
    const center=el=>el.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
    const paint=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    async function press(el){
      await center(el)
      if(mobile)await el.tap()
      else await el.click()
      await paint()
    }
    async function state(){
      await paint()
      return panel.evaluate(root=>{
        const e=root.querySelector('[data-archive-zoom]'),frame=root.querySelector('.sip-chart-window')
        const img=root.querySelector('img.sip-chart').getBoundingClientRect(),box=frame.getBoundingClientRect()
        return {zoom:Number(e.dataset.archiveZoom),offset:Number(e.dataset.archiveOffset),
          width:img.width,right:img.right-box.right,left:img.left-box.left,viewport:box.width,
          y:scrollY,remaining:document.documentElement.scrollHeight-innerHeight-scrollY,
          scale:visualViewport.scale,overflow:document.documentElement.scrollWidth-innerWidth}
      })
    }
    await image.waitFor()
    await panel.locator('[data-archive-zoom]').waitFor()
    await image.evaluate(e=>e.decode())
    assert.match(await panel.locator('.sip-date').innerText(),/非实时/)
    const base=await state()
    assert.equal(base.zoom,1)
    assert(base.width>0)
    await press(btn('放大图表'))
    const plus=await state()
    assert(plus.zoom>base.zoom&&plus.width>base.width,JSON.stringify({base,plus}))
    await press(btn('缩小图表'))
    const minus=await state()
    assert(minus.zoom<plus.zoom&&minus.width<plus.width)
    const wide=panel.locator('.sip-wide')
    await press(wide)
    assert.equal(await wide.getAttribute('aria-pressed'),'true')
    assert((await state()).width>minus.width)
    await press(wide)
    assert.equal(await wide.getAttribute('aria-pressed'),'false')
    for(const label of ['1 小时','4 小时','15 分','1 分']){
      await press(btn(label))
      assert.equal(await btn(label).getAttribute('aria-pressed'),'true')
      await image.evaluate(e=>e.decode())
      assert((await image.getAttribute('alt')).includes('NVDA 常规时段 '+label+' K 线'))
      assert(await image.evaluate(e=>e.src.startsWith('data:image/webp;base64,')&&e.naturalWidth>0))
    }
    await center(frame)
    const minute=await state()
    assert(minute.width>minute.viewport&&Math.abs(minute.right)<3,JSON.stringify(minute))
    const cd=mobile?await ctx.newCDPSession(p):null
    const touch=(type,...touchPoints)=>cd.send('Input.dispatchTouchEvent',{type,touchPoints})
    const pos=async()=>{
      await center(frame);await paint()
      const b=await frame.boundingBox()
      return {x:b.x+b.width/2,y:b.y+b.height/2,r:b.width*.2}
    }
    const {x,y,r}=await pos()
    if(mobile){
      const pair=f=>[-1,1].map((sign,i)=>({x:x+sign*r*f,y,id:i+1}))
      await touch('touchStart',...pair(.65))
      for(const f of [.8,.95,1.15,1.3])await touch('touchMove',...pair(f))
      await touch('touchEnd')
    }else{
      await p.mouse.move(x,y)
      await p.mouse.wheel(0,-180)
    }
    await p.waitForFunction(z=>Number(document.querySelector('[data-archive-zoom]').dataset.archiveZoom)>z,minute.zoom)
    const zoomed=await state()
    assert(zoomed.width>minute.width&&zoomed.scale===minute.scale,JSON.stringify({minute,zoomed}))
    assert(zoomed.overflow<=1)
    // Drag the image towards the right to reveal earlier observations.
    const from=await pos(),before=await state()
    const point=i=>({id:1,x:from.x+from.r*(i/4-1),y:from.y})
    if(mobile){
      await touch('touchStart',point(0))
      for(let i=1;i<=8;i++)await touch('touchMove',point(i))
      await touch('touchEnd')
    }else{
      await p.mouse.move(point(0).x,from.y);await p.mouse.down()
      await p.mouse.move(point(8).x,from.y,{steps:8});await p.mouse.up()
    }
    const dragged=await state()
    assert(dragged.left>before.left+10&&dragged.offset!==before.offset,JSON.stringify({before,dragged}))
    assert(Math.abs(dragged.y-before.y)<4)
    if(mobile)await p.waitForTimeout(400)
    await press(btn('回到最新'))
    const latest=await state()
    assert(Math.abs(latest.right)<3&&latest.overflow<=1&&Math.abs(latest.offset)<2,JSON.stringify(latest))
    let scrolled=0
    if(mobile){
      const b=await pos(),old=await state()
      const direction=old.y>old.remaining?1:-1
      const vertical=i=>({x:b.x,y:b.y+direction*i*14,id:1})
      await touch('touchStart',vertical(0))
      for(let i=1;i<=8;i++)await touch('touchMove',vertical(i))
      await touch('touchEnd')
      await p.waitForFunction(y=>Math.abs(scrollY-y)>20,old.y)
      const after=await state()
      scrolled=Math.round(after.y-old.y)
      assert.equal(after.zoom,old.zoom)
      assert.equal(after.scale,old.scale)
      assert(Math.abs(after.right-old.right)<3)
    }
    assert.deepEqual(errors,[])
    assert.deepEqual(blocked,[])
    console.log(JSON.stringify({width,gesture:mobile?'pinch':'wheel',zoom:zoomed.zoom,
      dragPixels:Math.round(dragged.left-before.left),latestRight:latest.right,pageScroll:scrolled,periods:4}))
    await ctx.close()
  }
}finally{await browser.close()}

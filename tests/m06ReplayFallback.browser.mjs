// Exercise only public snapshots, native browser traversal and the real M06 trigger.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {chromium} from 'playwright'
const [store,markup='public/index.html',dest]=process.argv.slice(2)
const old=process.env.TIDAL_M06_EXPECT_OLD==='1'
const root='https://disketr.github.io/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const key='similar-replay-fallback'
const keys=['market','news','calendar','report','version']
const bytes=Object.fromEntries(keys.map(k=>[k,readFileSync(join(store,k+'.json'))]))
const h=readFileSync(markup),sha=b=>createHash('sha256').update(b).digest('hex')
const marker=JSON.parse(bytes.version)
assert.equal(sha(Buffer.concat(keys.slice(0,-1).map(k=>bytes[k]))),marker.hash)
const trace={mode:'controlled-original-snapshot, native/browser UI, not production',expectedOld:old,snapshot:marker.hash,htmlSHA256:sha(h),views:[]}
const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--disable-background-networking','--disable-dev-shm-usage']})
const paint=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
const spot=l=>l.evaluate(e=>{const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2),a=document.activeElement;
 return {key:e.dataset.return??null,originalScroll:scrollY,position:r.top,hit:!!h&&e.contains(h),focused:e===a,active:[a.tagName,a.textContent?.trim().slice(0,60)],
  visit:history.state?.tidalEntry??null,native:window.navigation?.currentEntry?.key??null,currentKey:history.state?.tidalSpot?.key??null}
})
async function test(width){
 const touch=width===390
 const c=await b.newContext({viewport:{width,height:touch?844:960},isMobile:touch,hasTouch:touch,locale:'zh-CN',serviceWorkers:'block'})
 const report={width,turns:[],pageErrors:[],forbidden:[]};trace.views.push(report)
 await c.route('**/*',r=>{
   const u=new URL(r.request().url()),path=u.origin+u.pathname
   if(path===root)return r.fulfill({body:h,contentType:'text/html; charset=utf-8'})
   const f=keys.find(k=>path===root+'store/'+k+'.json')
   return f?r.fulfill({body:bytes[f],contentType:'application/json'}):r.abort()
 })
 await c.addInitScript(()=>{
   window.crossInput=[]
   for(const kind of ['click','keydown','pointerdown'])addEventListener(kind,e=>{
     crossInput.push([kind,e.isTrusted,e.pointerType,e.key,e.target?.closest('button')?.textContent?.trim().slice(0,100)])
   },true)
 })
 const pg=await c.newPage()
 pg.setDefaultTimeout(6500)
 pg.on('pageerror',e=>report.pageErrors.push(String(e)))
 pg.on('request',r=>{if(/\/api\/v1\/|\/ws\/v1\/|alpaca|finnhub/i.test(r.url()))report.forbidden.push(r.url())})
 pg.on('websocket',r=>{if(/\/ws\/v1\/|alpaca|finnhub/i.test(r.url()))report.forbidden.push(r.url())})
 await pg.clock.setFixedTime(new Date(marker.built))
 const use=async l=>touch?l.tap():l.click()
 const q=pg.locator('.matches .matchQuery')
 const start=pg.getByRole('navigation',{name:'主要导航'}).getByRole('button',{name:'跨市场联动',exact:true})
 const btc=q.getByRole('button',{name:'仅 BTC',exact:true})
 const opener=q.getByRole('button',{name:/返回事件回放/})
 const target=pg.locator('.casePage .caseHeader h2')
 try{
  await pg.goto(root+'#home'+query)
  await pg.locator('.top .status[data-state=synced]').waitFor()
  if(touch)await use(pg.getByRole('button',{name:'打开菜单',exact:true}))
  await use(start)
  const compare=pg.locator('section.compare').first()
  await use(compare.getByRole('button',{name:/历史相似行情/}))
  await q.getByRole('heading',{name:'历史相似行情',exact:true}).waitFor()
  await use(btc)
  const original=pg.url(),rows=await pg.locator('.matchRow').count()
  assert(original.endsWith('&mode=btc')&&rows>=1)
  if (!touch) {
   for(let i=0;i<6 && !await opener.evaluate(e=>e===document.activeElement);i++)await pg.keyboard.press('Shift+Tab')
   assert(await opener.evaluate(e=>e===document.activeElement))
  } else await opener.scrollIntoViewIfNeeded()
  const before=await spot(opener),i=await pg.evaluate(()=>crossInput.length)
  assert(before.hit)
  if(touch)await opener.tap()
  else await pg.keyboard.press('Enter')
  await pg.waitForURL(u=>u.hash.split('?')[0]==='#replay')
  await target.waitFor()
  assert.match(await target.innerText(),/美国 10 月 CPI 月率/)
  const events=await pg.evaluate(n=>crossInput.slice(n),i)
  assert(events.some(e=>e[1]&&e[4]?.startsWith('返回事件回放')&&(touch?e[2]==='touch'&&e[0]==='pointerdown':e[0]==='keydown'&&e[3]==='Enter')))
  const targetUrl=pg.url()
  assert.equal(await pg.evaluate(()=>history.state?.tidalFrom??null),null,'the fallback must not invent an earlier event')
  await pg.goBack({waitUntil:'commit'})
  await pg.waitForURL(original); await paint(pg)
  const after=await spot(opener)
  assert.equal(after.visit,before.visit);assert.equal(after.native,before.native)
  assert.equal(await btc.getAttribute('aria-pressed'),'true');assert.equal(await pg.locator('.matchRow').count(),rows)
  assert(Math.abs(after.position-before.position)<=15&&after.hit)
  if(old)assert(!after.focused && after.active[0]==='BODY' && !after.currentKey)
  else assert(after.focused && after.key===key && after.currentKey===key)
  await pg.keyboard.press('Tab')
  const next=await spot(opener)
  assert(old?next.focused:!next.focused)
  if(!old)assert.match(next.active[1],/BTC 与美股/)
  await pg.goForward({waitUntil:'commit'})
  await pg.waitForURL(targetUrl);await target.waitFor()
  assert.equal(await pg.evaluate(()=>history.state?.tidalFrom??null),null)
  await pg.goBack({waitUntil:'commit'})
  await pg.waitForURL(original);await paint(pg)
  if(!old)assert((await spot(opener)).focused)
  report.turns.push({path:'from actual M06 x-market route',before,after,next,events,defaultActualCase:await pg.url()===original?targetUrl:null})

  const independent=await c.newPage()
  try{
   await independent.clock.setFixedTime(new Date(marker.built))
   await independent.goto(root+'#replay/cut24'+query)
   const edge=independent.getByRole('button',{name:/历史相似行情/})
   await edge.waitFor()
   const source=await spot(edge)
   await use(edge)
   await independent.waitForURL(u=>u.hash.startsWith('#replay/similar'))
   const explicit=independent.locator('.matches').getByRole('button',{name:/返回事件回放.*美联储议息/})
   await explicit.waitFor()
   await use(explicit)
   await independent.waitForURL(root+'#replay/cut24'+query)
   await paint(independent)
   const returned=await spot(edge)
   assert.equal(returned.visit,source.visit)
   assert(returned.focused&&returned.hit)
   const clone=await c.newPage()
   try{
    await clone.clock.setFixedTime(new Date(marker.built))
    await clone.goto(original)
    const direct=clone.locator('.matchQuery').getByRole('button',{name:/返回事件回放/})
    await direct.waitFor()
    assert(!(await spot(direct)).focused && (await spot(direct)).currentKey===null)
   }finally{await clone.close()}
   report.turns.push({path:'existing exact original M09 event return and independent copied M06 link',source,returned})
  }finally{await independent.close()}
  assert.deepEqual(report.forbidden,[]);assert.deepEqual(report.pageErrors,[])
 }finally{await c.close()}
}
try{for(const width of [1440,390])await test(width)}
finally{await b.close();if(dest)writeFileSync(dest,JSON.stringify(trace,null,2)+'\n')}
console.log(JSON.stringify(trace.views.map(view=>[view.width,view.turns.length])))

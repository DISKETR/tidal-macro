// Offline regression against the built Pages entry, not a component rendering.
// Optional: DOT001_SCREENSHOTS=dir. On the untouched baseline pass --baseline.
import assert from 'node:assert/strict'
import {readFileSync, mkdirSync} from 'node:fs'
import {join} from 'node:path'
import http from 'node:http'
import {chromium} from 'playwright'
import {bj} from '../lib/events.ts'
import {storedPublication,storeFixture} from './storeFixture.mjs'

const real=storedPublication(), calendar=JSON.parse(real.raw.calendar)
const initial='2026-12-20T02:00:00Z', boundary=Date.parse('2026-12-23T13:30:00Z')
const ids=['auto-gdp-2026-12-23','auto-pce-2026-12-23'], fed='auto-fed-2027-01-27'
const january=['auto-gdp-2027-01-28','auto-pce-2027-01-28']
const row=id=>calendar.items.find(e=>e.id===id)
const out=process.env.DOT001_SCREENSHOTS
if(out) mkdirSync(out,{recursive:true})
const shot=async (page,name)=>{if(out) await page.screenshot({path:join(out,name+'.png'),animations:'disabled'})}
const server=http.createServer((req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname
  if (path==='/tidal-macro/' || path==='/tidal-macro/index.html') {
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(readFileSync('public/index.html'))
  } else {
    const part=/^\/tidal-macro\/store\/(market|news|calendar|report)\.json$/.exec(path)
    if(part) res.writeHead(200,{'Content-Type':'application/json'}).end(real.raw[part[1]])
    else res.writeHead(404).end()
  }
})
const prefix='schedule-', controls=locator=>locator.locator('button[id^=schedule-]')
const names=locator=>controls(locator).evaluateAll(els=>els.map(e=>e.id.slice('schedule-'.length)))
const panel=page=>page.locator('.nextEvent'), following=page=>panel(page).locator('.following')
const button=(page,id)=>panel(page).locator('button#'+prefix+id)
const nextFrame=page=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))))
const pageErrors=new WeakMap()
async function close(page) {
  const errors=pageErrors.get(page)
  await page.close()
  assert.deepEqual(errors,[],'page emitted an uncaught error')
}
let browser,base,origin
async function open({width=390,height=844,time=initial,scheme='dark',forced=false,items}={}) {
  const touch=width<700
  const page=await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch,
    deviceScaleFactor:1,timezoneId:'Asia/Shanghai',colorScheme:scheme,forcedColors:forced?'active':'none',reducedMotion:'reduce',serviceWorkers:'block'})
  page.setDefaultTimeout(9000)
  const errors=[]
  pageErrors.set(page,errors)
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  // Regenerate only the in-memory test marker for the bundled snapshot bytes.
  const fixture=storeFixture(real)
  if(items) fixture.set('calendar',{...calendar,items})
  await fixture.install(page,base)
  await page.clock.setFixedTime(new Date(time))
  await page.goto(base+'#home')
  await panel(page).getByRole('button').first().waitFor()
  await page.evaluate(()=>document.fonts.ready)
  await nextFrame(page)
  assert.deepEqual(errors,[])
  return page
}
async function baseline() {
  const page=await open()
  try {
    await button(page,ids[0]).waitFor()
    assert.deepEqual(await names(panel(page)),[...ids,fed])
    assert.deepEqual(await names(following(page)),[ids[1],fed])
    assert.equal(row(ids[0]).iso,row(ids[1]).iso)
    await shot(page,'01-before-390x844')
    console.log('Baseline reproduced:',await panel(page).innerText(), 'scrollY',await page.evaluate(()=>scrollY))
  } finally {await close(page)}
}

// Deliberately do not depend on new grouping class names. Assert the visible
// text, reusable legacy hooks, actual input targets, and resulting routes.
async function assertNames(page,lead,later) {
  const all=await names(panel(page))
  const rest=await following(page).count()?await names(following(page)):[]
  assert.deepEqual(all,[...lead,...later],'complete groups in stable order')
  assert.deepEqual(rest,later,'only strictly later times belong to following')
  assert.equal(new Set(all).size,all.length,'no duplicate controls')
  assert.equal(await panel(page).locator('button a, a button').count(),0)
}

// Count actual rendered text, ignoring screen-reader-only / clipped metadata.
const rendered=(area,needle)=>area.evaluate((root,term)=>{
  const leaf=document.createTreeWalker(root,NodeFilter.SHOW_TEXT)
  const rects=[]
  while(leaf.nextNode()){
    const n=leaf.currentNode, str=n.textContent
    if(!str.includes(term)) continue
    let skip=false
    for(let e=n.parentElement;e&&root.contains(e);e=e.parentElement){
      const css=getComputedStyle(e),box=e.getBoundingClientRect()
      if(css.display==='none'||css.visibility==='hidden'||css.opacity==='0'||
        css.clipPath!=='none'||(css.overflow==='hidden'&&box.width<=1&&box.height<=1)) skip=true
    }
    if(skip)continue
    for(let pos=str.indexOf(term);pos>=0;pos=str.indexOf(term,pos+term.length)){
      const r=document.createRange()
      r.setStart(n,pos);r.setEnd(n,pos+term.length)
      const boxes=[...r.getClientRects()].map(b=>({x:b.x,y:b.y,right:b.right,bottom:b.bottom}))
      if(boxes.length)rects.push(boxes)
    }
  }
  return rects
},needle)
async function assertTimeOnce(area,e) {
  const expected=bj(e.iso).slice(11)
  const times=await rendered(area,expected)
  assert.equal(times.length,1,'one visible time for '+e.id+' '+expected)
  return times[0]
}
async function assertTitle(page,event,aboveFold=false){
  const target=button(page,event.id)
  const all=await rendered(target,event.title)
  assert.equal(all.length,1,'render complete title '+event.id)
  const viewport=page.viewportSize()
  for(const box of all[0]){
    assert(box.x>=0 && box.right<=viewport.width+1,'title unexpectedly clips horizontally: '+JSON.stringify(box))
    if(aboveFold) assert(box.y>=0 && box.bottom<=viewport.height,'title not in first viewport: '+JSON.stringify(box))
  }
}
// Time may be part of the accessible name or a description; do not prescribe
// a particular aria-describedby ID, date format separator or visible markup.
async function assertAccessibleTime(page,event) {
  const target=button(page,event.id)
  const snapshot=await target.ariaSnapshot()
  const descriptions=await target.evaluate(el=>
    [el.getAttribute('aria-description')||'',...(el.getAttribute('aria-describedby')||'')
      .split(/\s+/).map(id=>document.getElementById(id)?.textContent||'')].join(' '))
  assert((snapshot+' '+descriptions).includes(bj(event.iso).slice(11)),'missing accessible time on '+event.id)
}
async function assertRoute(page,id,keyboard=false,shots=false){
  const trigger=button(page,id), before=await trigger.boundingBox()
  const start=new URL(page.url()), y=await page.evaluate(()=>scrollY)
  if(keyboard) {await trigger.focus(); await page.keyboard.press('Enter')}
  else if(page.viewportSize().width<700)await trigger.tap()
  else await trigger.click()
  const detail=page.locator('.agenda [data-event="'+id+'"]')
  await detail.locator('.scheduleDetail h3').waitFor()
  assert.equal(new URL(page.url()).hash.split('?')[0],'#calendar/'+id)
  assert.equal(await detail.getAttribute('aria-current'),'true')
  assert.equal(await detail.locator('.scheduleDetail h3').innerText(),row(id).title)
  if(shots) await shot(page,'detail-'+id)
  await page.goBack()
  await page.waitForFunction(targetId=>document.activeElement?.id===targetId,prefix+id)
  await nextFrame(page)
  assert.equal(new URL(page.url()).hash,start.hash,'return to original home entry')
  const top=(await trigger.boundingBox()).y, restored=await page.evaluate(()=>scrollY)
  assert(Math.abs(top-before.y)<=2,'button reading position changed: '+before.y+' → '+top)
  assert(Math.abs(restored-y)<=2,'document scroll changed: '+y+' → '+restored)
  if(shots) await shot(page,'back-'+id)
  console.log(JSON.stringify({case:'detail/back',id,method:keyboard?'keyboard':'tap/click',
    dest:'calendar/'+id,restored:prefix+id,topBefore:before.y,topAfter:top,scrollBefore:y,scrollAfter:restored}))
}
const toggle=page=>panel(page).getByRole('button',{name:/后续日程/})
async function expandLater(page){
  const control=toggle(page), rows=following(page)
  assert(await rows.getAttribute('id'),'later events need a controlled region')
  assert.equal(await control.getAttribute('aria-controls'),await rows.getAttribute('id'))
  assert.equal(await control.getAttribute('aria-expanded'),'false')
  assert.equal(await rows.isVisible(),false,'phone starts with the nearest time group only')
  await control.tap()
  await rows.waitFor()
  assert.equal(await control.getAttribute('aria-expanded'),'true')
  for(const target of await controls(rows).all()){
    const box=await target.boundingBox()
    assert(box && box.height>=44,'expanded event is visible and tappable')
  }
}
async function geometry(page,width,height,scheme,forced=false){
  const rect=el=>el.boundingBox()
  const card=panel(page), chart=page.locator('.deskLead>.compare')
  const [a,b]=await Promise.all([rect(card),rect(chart)])
  assert(a&&b,'original main chart and schedule panel exist')
  const intersect=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*
    Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y))
  assert.equal(intersect,0,'main chart cannot be covered by the schedule')
  const dims=await page.evaluate(()=>({w:innerWidth,scrollW:document.documentElement.scrollWidth,
    scheme:matchMedia('(prefers-color-scheme:light)').matches?'light':'dark',forced:matchMedia('(forced-colors:active)').matches,
    bg:getComputedStyle(document.body).backgroundColor,panel:getComputedStyle(document.querySelector('.nextEvent')).backgroundColor}))
  assert.equal(dims.w,width); assert(dims.scrollW<=width+1); assert.equal(dims.scheme,scheme);assert.equal(dims.forced,forced)
  for(const h of await card.locator('button:visible').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().height)))assert(h>=44,'button height '+h)
  if(width<=670){
    assert.deepEqual(await controls(card).filter({visible:true}).evaluateAll(els=>els.map(e=>e.id)),ids.map(id=>prefix+id))
    assert(b.y>=a.y+a.height,'schedule precedes mobile chart')
    if(width===390 && !forced) assert(b.y<988,'chart must move up from the original 988px')
    await expandLater(page)
    await assertTitle(page,row(fed))
    await toggle(page).tap()
    await following(page).waitFor({state:'hidden'})
    assert.equal(await toggle(page).getAttribute('aria-expanded'),'false')
    await nextFrame(page)
    const after=await rect(chart), scroll=await page.evaluate(()=>scrollY)
    assert(Math.abs(after.y+scroll-b.y)<=2,'collapse restores chart position')
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
    await nextFrame(page)
  }else{
    assert.equal(await toggle(page).count(),0)
    await assertTitle(page,row(fed))
  }
  console.log(JSON.stringify({case:'layout',width,height,...dims,chart:b,card:a}))
}
async function matrix(){
  for(const [width,height] of [[390,844],[320,640],[768,1024],[1440,900]]){
    for(const scheme of ['dark','light']){
      const page=await open({width,height,scheme})
      try{
        await button(page,ids[0]).waitFor()
        await assertNames(page,ids,[fed])
        const card=panel(page), bea=card.locator('.head a')
        assert.equal(await bea.getAttribute('href'),'https://www.bea.gov/news/schedule')
        assert.equal(await bea.getAttribute('target'),'_blank')
        assert.match(await bea.innerText(),/BEA.*2026/)
        assert.equal(await card.locator('a[href="https://www.bea.gov/news/schedule"]').count(),1)
        assert.equal(await card.locator('time').first().getAttribute('datetime'),row(ids[0]).iso)
        assert.match(await card.innerText(),/同时公布\s*2\s*项/)
        const times=await assertTimeOnce(card,row(ids[0]))
        for(const id of ids){
          await assertTitle(page,row(id),width===390)
          await assertAccessibleTime(page,row(id))
        }
        if(width===390){
          assert.equal(await page.evaluate(()=>scrollY),0)
          const status=await rendered(card,'未公布')
          assert(status.length && status.every(parts=>parts.every(r=>r.bottom<=height)),'first-view release status')
          assert(times.every(r=>r.bottom<=height),'common time above fold')
        }
        await geometry(page,width,height,scheme)
        await shot(page,'after-'+width+'x'+height+'-os-'+scheme)
        if(scheme==='dark' && (width===390||width===1440)){
          // Use a nonzero reading position as well as the initial top-of-page visit.
          if(width===1440){
            await page.evaluate(()=>window.scrollTo({top:180,behavior:'instant'}))
            await nextFrame(page)
            assert((await page.evaluate(()=>scrollY))>0)
          }
          for(const id of ids) await assertRoute(page,id,width===1440,width===390)
          if(width===390){
            await expandLater(page)
            await button(page,fed).scrollIntoViewIfNeeded()
            await nextFrame(page)
            await assertRoute(page,fed)
            assert.equal(await toggle(page).getAttribute('aria-expanded'),'true')
          }
        }
      } finally {await close(page)}
    }
  }
  // #home is intentionally dark even under an ordinary OS light preference.
  // Capture a genuine additional light system paint, not a test-only skin.
  const page=await open({scheme:'light',forced:true})
  try {await button(page,ids[0]).waitFor();await geometry(page,390,844,'light',true)
    await shot(page,'after-390x844-system-high-contrast-light')
  }finally{await close(page)}
}
async function edges(){
  for(const [t,lead,later] of [[boundary-1,ids,[fed]],[boundary,[fed],january]]){
    const page=await open({time:t})
    try {await button(page,lead[0]).waitFor();await assertNames(page,lead,later)
      if(t===boundary){
        await expandLater(page)
        await assertTimeOnce(following(page),row(january[0]))
        for(const id of january)await assertAccessibleTime(page,row(id))
        assert.equal(await panel(page).locator('.head a').getAttribute('href'),row(fed).url)
      }
      console.log('PASS exact-time switch',new Date(t).toISOString(),lead,later)
    }finally{await close(page)}
  }
  // UTC midnight is not NY new year; at 05:00Z the same real BEA release's
  // official link changes year. Remove *only* the January Fed in this fixture.
  const subset=calendar.items.filter(e=>e.id!==fed)
  for(const [time,path] of [['2027-01-01T04:59:59.999Z','/next-year'],['2027-01-01T05:00:00Z','']]){
    const page=await open({time,items:subset})
    try {
      await button(page,january[0]).waitFor()
      assert.equal(await panel(page).locator('.head a').getAttribute('href'),'https://www.bea.gov/news/schedule'+path)
      console.log('PASS New York publication year',time,path||'/schedule')
    }finally{await close(page)}
  }
}

async function synthetic(){
  // Only the test publication changes. In 2031 all bundled static events
  // are in the past, so the app's normal merge/selection is still exercised.
  const now='2031-06-01T00:00:00Z', iso='2031-06-01T01:00:00Z'
  const same='https://www.bls.gov/schedule/', dif='https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm'
  const make=(id,props={})=>({...row(ids[0]),id:'qa-'+id,title:'模拟排期 '+id,source:'BLS',url:same,iso,...props})
  const e1=make('a',{title:'模拟同名排期'}),e2=make('b',{title:e1.title,source:'另一家测试机构',
    iso:'2031-06-01T09:00:00+08:00'}),e3=make('c',{source:'美联储',url:dif}),
    e4=make('d',{url:'未核实网址'}), next=make('e',{iso:'2031-06-01T01:00:01Z'})
  const four=[e1,e2,e3,e4], idsOf=rows=>rows.map(x=>x.id)
  const ns=await open({time:now,items:[next,e3,{...e1},e4,e2,make('low',{score:3}),e1]})
  try {
    await button(ns,e1.id).waitFor();await assertNames(ns,idsOf(four),[])
    assert.match(await panel(ns).locator('.head').innerText(),/今日/)
    assert.equal(await panel(ns).locator('.head a').count(),0,'different institutions must not share a heading link')
    assert.equal(await panel(ns).locator('a[href]').count(),3)
    for (const [e,href] of [[e1,same],[e2,same],[e3,dif],[e4,null]]) {
      const trigger=button(ns,e.id)
      // The nearest unambiguous per-event container must own the right link.
      const aa=await trigger.evaluate(el=>{
        let p=el.parentElement
        while(p && p.querySelectorAll('button[id^=schedule-]').length===1){
          const links=[...p.querySelectorAll('a')]; if(links.length)return links.map(a=>({href:a.href,target:a.target}))
          p=p.parentElement
        }
        return []
      })
      assert.deepEqual(aa,href?[{href,target:'_blank'}]:[],'per-event safe source '+e.id)
      await assertAccessibleTime(ns,e)
    }
    await assertTimeOnce(panel(ns),e1)
    console.log('PASS four simultaneous releases, duplicate ID, same title distinct IDs, zones, three-star exclusion, mixed/invalid source')
  } finally{await close(ns)}

  const first=make('first'), second=make('second',{iso:'2031-06-01T01:00:01Z'})
  const later=four.map(e=>({...e,iso:'2031-06-01T02:20:00Z',url:same,source:'BLS'}))
  const tail=await open({time:now,items:[...later.slice().reverse(),make('last',{iso:'2031-06-02T01:00:00Z'}),second,first]})
  try {
    await button(tail,first.id).waitFor()
    await assertNames(tail,[first.id],[second.id,...idsOf(later)])
    await expandLater(tail)
    assert.equal(await panel(tail).locator('.eventLink time').first().getAttribute('datetime'),first.iso)
    assert.match(await following(tail).innerText(),/09:00:01/,'one-second-apart release has its own precise stamp')
    await assertTimeOnce(following(tail),later[0])
    assert.equal(await following(tail).locator('a[href="'+same+'"]').count(),2,'following single and four-event groups each have one validated source')
    console.log('PASS later budget stops after a whole four-event boundary group; separates releases one second apart')
  }finally{await close(tail)}
  for(const empty of [false,true]){
    const page=await open({time:now,items:empty?[make('past',{iso:'2029-12-01T01:00:00Z'})]:[first]})
    try {
      if(empty) {
        const link=panel(page).getByRole('button',{name:/查看日历/})
        await link.waitFor()
        assert.equal(await controls(panel(page)).count(),0)
        await link.tap()
        await page.waitForURL(url=>url.hash.split('?')[0]==='#calendar')
      } else {
        const btn=button(page,first.id);await btn.waitFor()
        await assertNames(page,[first.id],[]);assert.doesNotMatch(await panel(page).innerText(),/同时公布/)
        assert.equal(await btn.locator('time').innerText(),'09:00')
        assert.match(await btn.innerText(),/北京时间.*未公布/)
      }
      console.log('PASS',empty?'empty calendar navigation':'single release presentation')
    }finally{await close(page)}
  }
}

try {
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
  origin='http://127.0.0.1:'+server.address().port
  base=origin+'/tidal-macro/'
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
  console.log('DOM replay:',process.version, browser.browserType().name(),browser.version())
  if(process.argv.includes('--baseline')) await baseline()
  else {await matrix();await edges();await synthetic()}
} finally {
  await browser?.close()
  server.close()
}

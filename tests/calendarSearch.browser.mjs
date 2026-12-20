// Independent offline acceptance on the actual single-file Pages bundle.
import assert from 'node:assert/strict'
import {readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {storeFixture,storedPublication} from './storeFixture.mjs'
const pub=storedPublication(), cal=JSON.parse(pub.raw.calendar), html=readFileSync('public/index.html')
const base='http://127.0.0.1/tidal-macro/', frozen='2026-12-20T02:00:00Z'
const dec=['auto-gdp-2026-12-23','auto-pce-2026-12-23'], jan=['auto-fed-2027-01-27','auto-gdp-2027-01-28','auto-pce-2027-01-28']
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
const out=process.env.DOT002_SCREENSHOTS; if(out) mkdirSync(out,{recursive:true})
const shot=(p,name)=>out?p.screenshot({path:join(out,name+'.png'),animations:'disabled'}):null
const dialog=p=>p.getByRole('dialog',{name:'站内搜索'}), box=p=>dialog(p).getByRole('textbox')
const launcher=p=>p.getByRole('button',{name:'搜索',exact:true})
const rows=p=>dialog(p).locator('[data-search-target^="calendar/"]')
const ids=p=>rows(p).evaluateAll(els=>els.map(e=>e.dataset.searchTarget.slice(9)))
const open=async(p,q)=>{await launcher(p).click();await box(p).fill(q)}
const sleepFrames=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
const state=new WeakMap()
async function page({w=390,h=844,tz='Asia/Shanghai',hash='#home',scheme='dark',forced='none',time=frozen,items,gate,offlineData=false}={}){
  const p=await browser.newPage({viewport:{width:w,height:h},isMobile:w<700,hasTouch:w<700,timezoneId:tz,colorScheme:scheme,forcedColors:forced,deviceScaleFactor:1,reducedMotion:'reduce',serviceWorkers:'block'})
  p.setDefaultTimeout(6000)
  const requests=[],errors=[],ext=[],fixture=storeFixture(pub)
  state.set(p,{requests,errors,ext,fixture})
  if(items)fixture.set('calendar',{...cal,items})
  p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',async r=>{
    const u=new URL(r.request().url());requests.push(u.pathname)
    if(u.origin!=='http://127.0.0.1'){ext.push(u.origin);return r.abort()}
    if(u.pathname==='/tidal-macro/')return r.fulfill({body:html,contentType:'text/html; charset=utf-8'})
    const f=/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.exec(u.pathname)
    if(f){if(offlineData)return r.fulfill({status:503});if(gate&&f[1]==='calendar')await gate;return fixture.fulfill(r,f[1])}
    return r.fulfill({status:404})
  })
  await p.clock.setFixedTime(new Date(time));await p.goto(base+hash);await launcher(p).waitFor()
  if(!gate&&!offlineData)await p.locator('.status:not([data-state=pending])').first().waitFor()
  await p.evaluate(()=>document.fonts.ready);await sleepFrames(p);return p
}
async function close(p){const s=state.get(p);assert.deepEqual(s.errors,[]);/* Startup quote fallback may attempt OKX; all external traffic aborted. Compare per-query separately. */await p.close()}
async function red(){
 const p=await page()
 try{await open(p,'2026-12-23');await sleepFrames(p)
  console.log('baseline actual UI:',await dialog(p).innerText(),'calendar target IDs=',JSON.stringify(await ids(p)))
  await shot(p,'before-390-search')
  assert.deepEqual(await ids(p),dec,'Search must yield exactly these calendar IDs, in order')
 }finally{await close(p)}
}
const all=p=>dialog(p).locator('button[data-search-target]')
const choice=(p,id)=>dialog(p).locator('button[data-search-target="calendar/'+id+'"]')
const more=p=>dialog(p).getByRole('button',{name:'显示更多结果'})
const focus=async target=>{await target.waitFor();await target.evaluate(el=>new Promise((ok,no)=>{
  const deadline=performance.now()+3000;function check(){if(document.activeElement===el)ok();else if(performance.now()>deadline)no(Error('wrong focus: '+document.activeElement?.outerHTML.slice(0,170)));else requestAnimationFrame(check)}check()
}))}
const expectedDay=async(p,q,expected)=>{await box(p).fill(q);await sleepFrames(p);assert.deepEqual(await ids(p),expected,q)}
const withPage=async(opts,fn)=>{const p=await page(opts);try{await fn(p)}finally{await close(p)}}
const savedHash='#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const getEvent=id=>cal.items.find(e=>e.id===id)
const labels=['美国 2026 年第 3 季度 GDP 第三次估算','美国 2026 年 11 月个人收入与 PCE']
async function texts(p,strings){for(const [i,t] of strings.entries())assert((await rows(p).nth(i).innerText()).includes(t),t)}
async function firstMatch(){
 await withPage({},async p=>{await open(p,'2026-12-23');await expectedDay(p,'2026-12-23',dec)
   assert.equal(await all(p).first().getAttribute('data-search-target'),'calendar/'+dec[0])
   assert.match(await dialog(p).getByRole('group').first().getAttribute('aria-label'),/经济日程.*北京时间/)
   for(const [i,label] of labels.entries()){
     const e=rows(p).nth(i),t=await e.innerText(),r=await e.boundingBox()
     assert(t.includes(label)&&t.includes('21:30')&&t.includes('BEA')&&t.includes('即将公布'));assert(r.y>=0&&r.y+r.height<=844)
   }
   assert.equal(await dialog(p).evaluate(el=>el.scrollTop),0);await shot(p,'after-390-double')})
}
async function variants(){
 await withPage({},async p=>{await open(p,'');for(const [q,v] of [['２０２６／１２／２３',dec],['2026年12月23日',dec],['2026-12-23 PCE',[dec[1]]],['GDP 2026/12/23',[dec[0]]]])await expectedDay(p,q,v)})
}
async function zones(){
 for(const tz of ['Asia/Shanghai','America/New_York','UTC'])await withPage({tz},async p=>{
   await open(p,'');await expectedDay(p,'2027-01-28',jan);await texts(p,['03:00','21:30','21:30'])
   if(tz==='Asia/Shanghai')await shot(p,'fed-beijing-cross-day')
   await box(p).fill('2027-01-27');assert(!(await ids(p)).includes(jan[0]))
 })
}
async function pickBack(p,id,{key=false,detail,scroll,save,label}={}){
 const prev=p.url(),button=choice(p,id),y=await p.evaluate(()=>scrollY)
 if(scroll)assert(y>0,'start from nonzero reading position')
 if(key){await button.focus();await button.press('Enter')}else if(p.viewportSize().width<700)await button.tap();else await button.click()
 await dialog(p).waitFor({state:'hidden'});assert.equal(new URL(p.url()).hash.split('?')[0],'#calendar/'+id)
 const row=p.locator('.agenda article[data-event="'+id+'"][aria-current=true]'),target=row.locator('button.wide')
 await focus(target);assert.equal(await target.locator('b').innerText(),label||getEvent(id)?.title||detail)
 if(detail)assert.equal(await row.locator('.scheduleDetail h3').innerText(),detail)
 if(save)await shot(p,save+'-detail')
 await p.goBack();await focus(launcher(p));await sleepFrames(p);assert.equal(p.url(),prev);assert.equal(await dialog(p).count(),0)
 const after=await p.evaluate(()=>scrollY);if(scroll)assert(Math.abs(after-y)<=2,'restored scroll '+y+' -> '+after)
 if(save)await shot(p,save+'-back');console.log('navigation',JSON.stringify({id,viewport:p.viewportSize(),before:y,after,focus:await launcher(p).getAttribute('id')}))
}
async function oldPair(){
 await withPage({},async p=>{for(const [i,id] of ['dec26','nov26'].entries()){
   await open(p,'2026-12-10');await expectedDay(p,'2026-12-10',['dec26','nov26']);await texts(p,['03:00','21:30'])
   await pickBack(p,id,{label:['美联储 12 月利率决议','美国 11 月 CPI 月率'][i]})
 }})
}
async function history(){
 await withPage({},async p=>{
   await open(p,'');await expectedDay(p,'2022-09-13 CPI',['us22']);const b=choice(p,'us22'),t=await b.innerText()+' '+await b.ariaSnapshot()
   assert.match(t,/20:30/);assert.match(t,/历史日程/);assert.doesNotMatch(t,/8[.．][135]|低于预期|高于预期|实际值|答案|个人笔记|超预期/)
   await shot(p,'historical-cpi');await pickBack(p,'us22',{label:'美国 8 月 CPI 同比'})
   await open(p,'');await expectedDay(p,'2026-12-16',['ecec']);assert.match(await choice(p,'ecec').innerText(),/三星|3\s*星|★★★/)
 })
}
async function pagination(){
 const expected=cal.items.filter(e=>e.source==='BEA').map(e=>e.id);assert.equal(expected.length,38)
 const timestamp=e=>Date.parse(getEvent(e).iso),now=Date.parse(frozen)
 expected.sort((a,b)=>{const ta=timestamp(a),tb=timestamp(b);const af=ta>now,bf=tb>now;return Number(bf)-Number(af)||(af?ta-tb:tb-ta)||(a<b?-1:a>b?1:0)})
 await withPage({w:1440,h:900},async p=>{await open(p,'BEA')
  const n=+(await dialog(p).getByRole('status').innerText()).match(/匹配\s*(\d+)/)[1]
  assert.equal(await all(p).count(),30);assert(n>=38);const seen=await ids(p)
  await shot(p,'desktop-bea-first');while(await more(p).count()){const was=await all(p).count();await more(p).click();assert.equal(await all(p).count(),Math.min(was+30,n))}
  const targets=await all(p).evaluateAll(es=>es.map(e=>e.dataset.searchTarget))
  assert.equal(new Set(targets).size,n);assert.deepEqual(await ids(p),expected);assert.deepEqual(seen,expected.slice(0,seen.length))
  await shot(p,'desktop-bea-expanded');console.log('BEA',JSON.stringify({all:n,calendar:expected.length,tail:expected.at(-1)}))
  await expectedDay(p,'2026-12-23',dec);await box(p).fill('BEA');assert.equal(await all(p).count(),30)
  await box(p).fill('');assert.equal(await all(p).first().getAttribute('data-search-target'),'home')
  await box(p).press('Escape');await open(p,'');assert.equal(await box(p).inputValue(),'');assert.equal(await all(p).first().getAttribute('data-search-target'),'home')
 })
}
async function boundaries(){
 const e=getEvent(dec[0]),make=(id,title,iso)=>({...e,id,title,iso})
 const items=[make('x-dupe','保留首次','2028-02-28T20:15:00Z'),make('x-dupe','不得替换','2028-03-01T20:15:00Z'),make('x-z','同名对照','2028-02-29T04:15:00+08:00'),make('x-a','同名对照','2028-02-28T20:15:00Z'),make('x-bad','无效时刻','not-a-time')]
 await withPage({items},async p=>{await open(p,'');await expectedDay(p,'2028-02-29',['x-a','x-dupe','x-z'])
   await texts(p,['04:15','04:15','04:15']);assert.equal((await choice(p,'x-dupe').innerText()).includes('保留首次'),true)
   await expectedDay(p,'2028-03-02',[]);await expectedDay(p,'2027-02-29',[])
   assert.match(await dialog(p).innerText(),/日期无效/);await shot(p,'invalid-date')
   await expectedDay(p,'2028-02-28',[]);assert.match(await dialog(p).innerText(),/当前日历未收录这一天的事件/);await expectedDay(p,'无效时刻',[])
 })
 for(const [time,word] of [['2026-12-23T13:29:59.999Z','即将公布'],['2026-12-23T13:30:00.000Z','历史日程']]){
  await withPage({time},async p=>{await open(p,'');await expectedDay(p,'2026-12-23',dec);await texts(p,[word,word])})
 }
 let release;const gate=new Promise(ok=>{release=ok})
 await withPage({gate,items},async p=>{try{
  await open(p,'2028-02-29');assert.equal(await choice(p,'x-z').count(),0);const before=await dialog(p).innerText();assert.doesNotMatch(before,/当前日历未收录这一天/)
  assert.match(before,/加载|读取|同步|核验/);release();await choice(p,'x-z').waitFor();assert.equal(await box(p).inputValue(),'2028-02-29')
  await pickBack(p,'x-z',{detail:'同名对照'})
 }finally{release()}})
}
async function returnTrips(){
 for(const [w,h] of [[390,844],[1440,900]])await withPage({w,h,hash:savedHash},async p=>{
  await p.evaluate(()=>scrollTo({top:180,behavior:'instant'}));await sleepFrames(p)
  for(const [i,id] of dec.entries()){await open(p,'2026-12-23');await pickBack(p,id,{detail:labels[i],scroll:true,key:w===1440,save:w+'-'+(i?'pce':'gdp')})}
  await p.keyboard.press('Tab');const selected=await p.evaluate(()=>document.activeElement.outerHTML.slice(0,150))
  await sleepFrames(p);assert.equal(await p.evaluate(()=>document.activeElement.outerHTML.slice(0,150)),selected)
 })
}
async function regress(){
 await withPage({w:1440,h:900},async p=>{
  await launcher(p).press('Control+k');await focus(box(p))
  for(const [term,target] of [['BTC','asset/btc'],['QQQ','asset/qqq'],['MU','asset/mu'],['纳指','asset/nasdaq'],['通胀','asset/cpi'],['经济日历','calendar']]){
   await box(p).fill(term);assert.equal(await all(p).first().getAttribute('data-search-target'),target,term)
  }
  // Obtain an actual news title from the same default public snapshot rather
  // than assume every syndicated title survives editorial headline rendering.
  await box(p).fill('CoinDesk');const news=dialog(p).locator('[data-search-target^="story/"]').first()
  const target=await news.getAttribute('data-search-target'),title=await news.locator('span').first().innerText()
  assert(JSON.parse(pub.raw.news).items.some(item=>'story/'+item.url===target));await box(p).fill(title)
  assert.equal(await all(p).first().getAttribute('data-search-target'),target)
  await box(p).fill('2026-12-23');const prev=p.url(),index=await p.evaluate(()=>navigation.currentEntry.index)
  await box(p).dispatchEvent('keydown',{key:'Enter',isComposing:true});assert.equal(p.url(),prev)
  await box(p).dispatchEvent('keydown',{key:'Enter',repeat:true});assert.equal(p.url(),prev)
  await box(p).press('Enter');await p.waitForURL(u=>u.hash.split('?')[0]==='#calendar/'+dec[0])
  assert.equal(await p.evaluate(()=>navigation.currentEntry.index),index+1)
 })
 await withPage({hash:'#stocks'},async p=>{await open(p,'AAPL')
  assert.equal(await all(p).first().getAttribute('data-search-target'),'market-stock/AAPL')
  await dialog(p).getByRole('button',{name:'筛选股市列表'}).click()
  const dir=p.locator('.stock-directory-list-page'),stock=dir.locator('[data-stock-code=AAPL]')
  assert.equal(await dir.locator('[data-stock-code]').count(),1);await stock.waitFor()
  // Public-host-only favorite toggles have a separate fully intercepted marketBoard.browser.mjs regression.
  await dir.getByRole('button',{name:/清除筛选/}).click();assert((await dir.locator('[data-stock-code]').count())>1)
 })
}
async function otherPages(){
 for(const hash of ['#calendar','#news','#stocks'])await withPage({hash},async p=>{
  const agenda=p.locator('.agenda'),history=agenda.getByRole('button',{name:'历史回放',exact:true}),filter=agenda.getByLabel('重要程度')
  if(hash==='#calendar'){await history.click();await filter.selectOption('5')}
  await open(p,'2026-12-23');await pickBack(p,dec[1],{detail:labels[1]})
  if(hash==='#calendar'){assert.equal(await history.getAttribute('aria-pressed'),'true');assert.equal(await filter.inputValue(),'5')}
  await open(p,'2027-02-30');assert.match(await dialog(p).innerText(),/日期无效/);assert.equal(await all(p).count(),0)
  await box(p).press('Enter');await focus(box(p));assert.equal(new URL(p.url()).hash.split('?')[0],hash)
  await box(p).fill('no-result-xyz990');assert.equal(await all(p).count(),0);assert.doesNotMatch(await dialog(p).innerText(),/日期无效/);await box(p).press('Escape');await focus(launcher(p))
 })
 await withPage({offlineData:true},async p=>{
   await open(p,'2022-09-13 CPI');await choice(p,'us22').waitFor()
   await box(p).fill('2099-03-11');assert.equal(await rows(p).count(),0);assert.doesNotMatch(await dialog(p).innerText(),/美国 8 月 CPI 同比/)
   await box(p).press('Escape');await focus(launcher(p))
 })
}
async function layout(){
 for(const [w,h] of [[320,640],[390,844],[768,1024],[1440,900]]){
  for(const [scheme,forced] of [['dark','none'],['light','none'],['light','active']])await withPage({w,h,scheme,forced},async p=>{
   await open(p,'2026-12-23');await expectedDay(p,'2026-12-23',dec)
   await box(p).press('Tab');await focus(dialog(p).getByRole('button',{name:'关闭搜索'}))
   await p.keyboard.press('Tab');await focus(rows(p).first());await p.keyboard.press('Tab');await focus(rows(p).nth(1))
   const bg=await p.evaluate(()=>({body:getComputedStyle(document.body).backgroundColor,modal:getComputedStyle(document.querySelector('dialog')).backgroundColor,light:matchMedia('(prefers-color-scheme:light)').matches,forced:matchMedia('(forced-colors:active)').matches,scrollWidth:document.documentElement.scrollWidth}))
   assert.equal(bg.light,scheme==='light');assert.equal(bg.forced,forced==='active');assert(bg.scrollWidth<=w+1)
   const focusStyle=await rows(p).nth(1).evaluate(el=>{const c=getComputedStyle(el);return [el.matches(':focus-visible'),c.outlineStyle,c.outlineWidth,c.boxShadow]})
   assert(focusStyle[0]&&((focusStyle[1]!=='none'&&parseFloat(focusStyle[2])>0)||focusStyle[3]!=='none'))
   for(const [i,id] of dec.entries()){
    const b=choice(p,id),r=await b.boundingBox(),a=await b.ariaSnapshot();assert(r.height>=44&&r.x>=0&&r.x+r.width<=w+1&&r.y>=0&&r.y+r.height<=h)
    assert.equal(await b.locator('button,a,input').count(),0)
    for(const s of [labels[i],'2026','12','23','21:30','BEA','即将公布'])assert(a.includes(s),a)
    const cut=await b.evaluate(el=>[...el.querySelectorAll('span,small,b,strong')].filter(n=>n.clientWidth>1&&n.scrollWidth>n.clientWidth+1).map(n=>n.textContent));assert.deepEqual(cut,[])
   }
   console.log('layout',JSON.stringify({w,h,scheme,forced,...bg}))
   if(w===390&&forced==='active')await shot(p,'forced-390')
   if(w===320&&scheme==='dark'){await p.setViewportSize({width:320,height:330});await box(p).fill('2027-01-28');await dialog(p).getByRole('button',{name:'关闭搜索'}).click();await focus(launcher(p))}
  })
 }
}
async function unaffected(){
 await withPage({},async p=>{
  const panel=p.locator('.nextEvent'),controls=panel.locator('button[id^=schedule-]')
  assert.deepEqual(await controls.evaluateAll(es=>es.map(e=>e.id.slice(9))),[...dec,jan[0]])
  assert.deepEqual(await panel.locator('.following button[id^=schedule-]').evaluateAll(es=>es.map(e=>e.id.slice(9))),[jan[0]])
  assert(await p.locator('.deskLead>.compare').isVisible());await open(p,'');const s=state.get(p),old=s.requests.length
  for(const q of ['2026-12-23','QQQ','BEA','2022-09-13 CPI','_nothing_']){await box(p).fill(q);await sleepFrames(p)}
  const delta=s.requests.slice(old);assert.deepEqual(delta,[],'new request while typing')
  await box(p).press('Escape');assert(await p.locator('.deskLead>.compare').isVisible())
  await p.goto(base+'#news');await p.locator('.newsline').first().tap();await p.locator('.story h1').waitFor()
  await p.goto(base+'#stocks');await p.locator('[data-stock-code=AAPL] .stock-dir-open').tap();await p.waitForURL(u=>u.hash.includes('market-stock')&&u.hash.includes('AAPL'))
 })
}
const checks=[firstMatch,variants,zones,oldPair,history,pagination,boundaries,returnTrips,regress,otherPages,layout,unaffected]
try{
 if(process.argv.includes('--baseline'))await red()
 else{
  let failed=0
  for(const [index,check] of checks.entries()){const tag='D2-'+String(index+1).padStart(2,'0')
   try{await check();console.log('PASS',tag)}catch(error){failed++;console.error('FAIL',tag,error.stack)}}
  assert.equal(failed,0,failed+' acceptance groups failed')
 }
}finally{await browser.close()}

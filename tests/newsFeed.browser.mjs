// Independent, offline user-path regression. No product helper is used as the oracle.
// Optional NEWS_BASELINE_HTML points to the HTML from the matching clean origin/main.
// With --baseline, record the unpaged DOM and deliberately fail its initial-30 gate.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {storeFixture,storedPublication} from './storeFixture.mjs'

const pub=storedPublication(), data=JSON.parse(pub.raw.news), html=readFileSync('public/index.html')
const orig=process.env.NEWS_BASELINE_HTML?readFileSync(process.env.NEWS_BASELINE_HTML):null
const out=process.env.NEWS_QA_OUT
if(out)mkdirSync(out,{recursive:true})
const shot=(p,name)=>out?p.screenshot({path:join(out,name+'.png'),animations:'disabled'}):null
const save=(name,val)=>out&&writeFileSync(join(out,name+'.json'),JSON.stringify(val,null,2))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
const base='http://127.0.0.1/tidal-macro/', clock='2026-12-20T02:00:00Z', suffix='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const frame=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
const rows=p=>p.locator('.feed button.newsline'), more=p=>p.locator('.feed').getByRole('button',{name:/显示更多/}), source=p=>p.getByLabel('选择来源'), rank=p=>p.getByLabel('筛选等级'), term=p=>p.locator('.feed .filters input')
const list=p=>rows(p).evaluateAll(es=>es.map(e=>({url:e.dataset.return,title:e.querySelector('b')?.textContent,iso:e.querySelector('time')?.dateTime,score:e.querySelector('.stars')?.textContent.length,source:e.querySelector('div small')?.textContent})))
const urls=async p=>(await list(p)).map(x=>x.url)
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
const set=new WeakMap()
async function make({w=390,h=({320:640,390:844,768:1024,1440:900}[w]),body=html,time=clock,tz='Asia/Shanghai',feed,hash='#news'+suffix,color='dark',forced='none',hold=null}={}){
 const p=await browser.newPage({viewport:{width:w,height:h},isMobile:w<600,hasTouch:w<600,locale:'zh-CN',timezoneId:tz,colorScheme:color,forcedColors:forced,serviceWorkers:'block',reducedMotion:'reduce'})
 p.setDefaultTimeout(6500)
 const s={fx:storeFixture(pub),req:[],ext:[],errors:[],console:[],hold,offline:false}
 set.set(p,s); if(feed)s.fx.set('news',feed)
 p.on('pageerror',e=>s.errors.push(e.message));p.on('console',m=>{if(m.type()==='error')s.console.push(m.text())})
 await p.route('**/*',async route=>{
  const u=new URL(route.request().url());if(u.origin!=='http://127.0.0.1'){s.ext.push(u.origin);return route.abort()}
  s.req.push(u.pathname)
  if(u.href===base)return route.fulfill({contentType:'text/html; charset=utf-8',body})
  const f=/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.exec(u.pathname)
  if(f){if(s.offline)return route.abort();if(f[1]==='news'&&s.hold)await s.hold;return s.fx.fulfill(route,f[1])}
  return route.fulfill({status:404})
 })
 await p.clock.setFixedTime(new Date(time))
 const t=performance.now();await p.goto(base+hash,{waitUntil:'domcontentloaded'})
 if(!hold)await ready(p)
 s.ms=+(performance.now()-t).toFixed(1)
 return p
}
async function ready(p){await p.locator('.status:not([data-state=pending])').first().waitFor();await p.evaluate(()=>document.fonts.ready);await frame(p)}
const height=p=>p.evaluate(()=>document.documentElement.scrollHeight)
const close=async p=>{assert.deepEqual(set.get(p).errors,[]);await p.close()}
const focus=async el=>{await el.waitFor();await el.evaluate(n=>new Promise((r,j)=>{const end=performance.now()+4000;function step(){if(document.activeElement===n)return r();if(performance.now()>end)return j(Error('wrong focus: '+document.activeElement?.outerHTML.substring(0,150)));requestAnimationFrame(step)}step()}))}
const activate=(p,el,key='Enter')=>p.viewportSize().width<600?el.tap():el.press(key)
async function readOld(body,w){
 const p=await make({body,w}),latest=await list(p),initialHeight=await height(p),ms=set.get(p).ms
 await shot(p,'old-'+w+'-latest')
 await btn(p,'重要').click();const important=await list(p);await shot(p,'old-'+w+'-important')
 await source(p).selectOption('CoinDesk');const coins=await urls(p)
 await term(p).fill('不会匹配的测试词');assert.equal(await rows(p).count(),0);await shot(p,'old-'+w+'-empty')
 const q=await make({body,w,hash:'#home'+suffix}),home=await urls(q)
 await close(q);await close(p)
 return {latest,important,coins,home,initialHeight,ms}
}
async function baseline(){
 const actual=[]
 for(const w of [390,1440]){const o=await readOld(html,w);save('old-'+w,o);actual.push(o.latest.length)
  console.log('OLD',w,o.latest.length,new Set(o.latest.map(x=>x.url)).size,o.initialHeight,o.latest[0].iso,o.latest[30].iso,o.latest.at(-1).iso,o.coins.length)}
 assert.deepEqual(actual,[30,30],'D3-01: only the initial 30 news buttons may be mounted')
}
const sha=arr=>createHash('sha256').update(arr.join('\n')).digest('hex')
const known={latest:'e58a1bd3c81e0c91f6ac6fcd9584815aef9ea7bf5a8bacddf4c497a2921b91f5',important:'037c821428ce633c959217403b696ed48962aa021432a5aed7e1921c162004cc',home:'ceebf8be03cb0b487405e9d26d6d4d5577f39d97cfff2f24155557bbbff71693'}
const visit=p=>p.evaluate(()=>({href:location.href,length:history.length,entry:history.state?.tidalEntry}))
const day=iso=>new Date(new Date(iso).valueOf()+8*3600000).toISOString().slice(0,10), hm=iso=>new Date(Date.parse(iso)+8*3600000).toISOString().slice(11,16)
const byUrl=(p,url)=>p.locator('button.newsline[data-return="'+url+'"]')
const layout=async p=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow')
const groups=async p=>p.locator('.feed').evaluate(e=>[...e.querySelectorAll('h3,h4,[role=heading]')].map(n=>n.textContent.trim()).filter(t=>/\d{4}/.test(t)).map(t=>{const m=t.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);assertDate(m,t);return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');function assertDate(m,t){if(!m)throw Error('missing full date in heading '+t)}}))
async function validateDates(p){
 const items=await list(p),d=items.map(x=>day(x.iso)).filter((x,i,all)=>!i||x!==all[i-1]);assert.deepEqual(await groups(p),d)
 for(const i of [0,29,30,59,60].filter(i=>i<items.length))assert.equal((await rows(p).nth(i).locator('time').innerText()).trim(),hm(items[i].iso))
}
async function append(p,total,keyboard='Enter'){
 const before=await rows(p).count(), stay=await visit(p), s=set.get(p), old=rows(p).first(), handle=await old.elementHandle(), req=s.req.length,ext=s.ext.length
 const m=more(p),rest=total-before,next=Math.min(rest,30);assert(rest>0)
 const name=(await m.innerText()).replace(/\s/g,''); assert.match(name,new RegExp('显示更多'+next+'条.*剩余'+rest+'条'))
 await m.scrollIntoViewIfNeeded()
 if(p.viewportSize().width>=600){
  await rows(p).last().focus();await p.keyboard.press('Tab');await focus(m)
 }
 const oldY=await p.evaluate(()=>scrollY),start=performance.now();await activate(p,m,keyboard);await frame(p)
 const ms=+(performance.now()-start).toFixed(1)
 assert.equal(await rows(p).count(),before+next);assert(await handle.evaluate(n=>n.isConnected),'old row replaced');await handle.dispose()
 assert.deepEqual(await visit(p),stay);assert.equal(s.req.length,req,'append must not fetch local data');assert.equal(s.ext.length,ext,'append must not fetch external data')
 if(p.viewportSize().width>=600){const target=rows(p).nth(before);await focus(target);assert(await target.evaluate(n=>{const r=n.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0}));await p.keyboard.press('Tab');if(next>1)await focus(rows(p).nth(before+1))}
 else {const newY=await p.evaluate(()=>scrollY);assert(Math.abs(newY-oldY)<=2,'touch append jumped '+oldY+' -> '+newY)}
 const live=await p.locator('.feed [aria-live=polite],.feed [role=status]').allTextContents()
 assert(live.some(t=>t.includes(String(before+next))),'missing progress status')
 if(before+next===total){assert.equal(await more(p).count(),0);assert(!await p.evaluate(()=>document.activeElement===document.body),'tail focus on body')}
 return ms
}
async function pages(w,prior){
 const p=await make({w}),first=await list(p);assert.equal(first.length,30);if(prior)assert.deepEqual(first.map(x=>x.url),prior.latest.slice(0,30).map(x=>x.url))
 const h=await height(p);assert(h<(prior?.initialHeight||12000));await validateDates(p);await layout(p);await shot(p,'new-'+w+'-first')
 const s=set.get(p),before={w,height:h,initial:set.get(p).ms},times=[]
 for(const n of [60,90,120,136]){times.push(await append(p,136,n===90?'Space':'Enter'));assert.equal(await rows(p).count(),n);await validateDates(p)}
 const full=await urls(p);assert.equal(new Set(full).size,136);assert.equal(sha(full),known.latest);if(prior)assert.deepEqual(full,prior.latest.map(x=>x.url))
 console.log('D3-01/02/03/07',JSON.stringify({...before,counts:[30,60,90,120,136],appendMs:times,fullUnique:136,fullOrder:sha(full),unexpected:set.get(p).ext}))
 await shot(p,'new-'+w+'-tail'); await close(p)
}
const fixtureRow=(i,iso,extra={})=>({url:'https://fixture.invalid/d3/'+i,source:'验收样本',score:4,topic:'other',title:'独立验收样本 '+i,raw:'QA fixture '+i,iso:iso||new Date(Date.UTC(2026,11,16,0,0,-i)).toISOString(),...extra})
async function boundaries(){
 for(const n of [0,1,29,30,31,59,60,61]){
  const es=Array.from({length:n},(_,i)=>fixtureRow(i,undefined,{title:i<2?'同名公告':'独立验收样本 '+i}))
  const feed={...data,items:[...es,fixtureRow(951,'2099-01-01T00:00:00Z'),fixtureRow(952,'invalid')]}
  const p=await make({feed});await term(p).fill('验收样本');await frame(p)
  assert.equal(await rows(p).count(),Math.min(30,n));while(await more(p).count())await append(p,n);assert.deepEqual(await urls(p),es.map(x=>x.url));await validateDates(p);await close(p)
 }
 const es=[fixtureRow(0,'2025-12-31T16:00:00Z'),fixtureRow(1,'2025-12-31T15:59:59Z')]
 for(const tz of ['UTC','America/New_York','Asia/Shanghai']){const p=await make({tz,feed:{...data,items:es}});await source(p).selectOption('验收样本');await validateDates(p);assert.deepEqual(await groups(p),['2026-01-01','2025-12-31']);if(tz==='UTC')await shot(p,'cross-year');await close(p)}
 console.log('D3-03/04 3 timezones +-1s; 0,1,29,30,31,59,60,61; invalid/future/same-name')
}
async function filters(prior){
 const p=await make({w:1440}),initial=await visit(p), beforeOptions=await source(p).locator('option').allTextContents()
 for(const s of [...new Set(data.items.map(e=>e.source))])assert(beforeOptions.includes(s),s)
 await append(p,136);await append(p,136,'Space')
 await btn(p,'最新').click();assert.equal(await rows(p).count(),90)
 const pick=data.items.find(e=>e.url.includes('2026-123-sec-charges'));assert(pick);await term(p).fill(pick.raw);await focus(term(p))
 assert.deepEqual(await urls(p),[pick.url]);await rank(p).selectOption('3');await source(p).selectOption(pick.source);assert.equal(await rows(p).count(),0)
 await btn(p,'清空筛选').click();await focus(term(p));assert.equal(await rows(p).count(),30)
 await term(p).press('Home');await term(p).dispatchEvent('compositionstart',{data:''});await p.keyboard.insertText('没有匹配的中文组合');await term(p).dispatchEvent('compositionend',{data:'没有匹配的中文组合'});await focus(term(p));assert.equal(await term(p).inputValue(),'没有匹配的中文组合');assert.equal(await term(p).evaluate(e=>e.selectionStart),'没有匹配的中文组合'.length);assert.equal(await rows(p).count(),0);await term(p).fill('')
 await btn(p,'重要').click();await focus(btn(p,'重要'));assert.equal(await rows(p).count(),30)
 while(await more(p).count())await append(p,136)
 let all=await list(p);assert.equal(sha(all.map(x=>x.url)),known.important);if(prior)assert.deepEqual(all.map(x=>x.url),prior.important.map(x=>x.url));assert(all.every((e,i)=>!i||all[i-1].score>=e.score))
 await source(p).focus();await source(p).selectOption('CoinDesk');await focus(source(p));assert.equal(await rows(p).count(),25);assert.equal(await more(p).count(),0)
 await source(p).selectOption('全部来源');assert.equal(await rows(p).count(),30);await append(p,136);await btn(p,'最新').click();assert.equal(await rows(p).count(),30);assert.deepEqual(await visit(p),initial)
 await close(p);console.log('D3-05/06 important order/focus/options/coinciding ranks, unique raw and empty/clear/IME')
}
async function openRow(p,i,tag){
 const b=rows(p).nth(i),key=await b.getAttribute('data-return'),label=await b.locator('b').innerText(),count=await rows(p).count()
 await b.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));if(p.viewportSize().width>=600)await b.focus();await frame(p)
 const a={key,label,count,y:await p.evaluate(()=>scrollY),prior:await visit(p),source:await source(p).inputValue(),term:await term(p).inputValue(),rank:await rank(p).inputValue(),sort:await p.locator('.feed .seg [aria-pressed=true]').innerText()};assert(a.y>0);if(tag)await shot(p,tag+'-before')
 await activate(p,b);await p.waitForURL(u=>u.hash.startsWith('#story/'+encodeURIComponent(key)));await p.locator('.viewport h1').waitFor();if(tag)await shot(p,tag+'-detail');return a
}
async function back(p,a,via='browser',stable=true,tag){
 if(via==='browser')await p.goBack();else await activate(p,p.getByRole('button',{name:/新闻中心/}).first())
 await p.waitForURL(a.prior.href);const target=byUrl(p,a.key);await focus(target);await frame(p)
 assert.equal(await source(p).inputValue(),a.source);assert.equal(await term(p).inputValue(),a.term);assert.equal(await rank(p).inputValue(),a.rank);assert.equal(await p.locator('.feed .seg [aria-pressed=true]').innerText(),a.sort)
 const now=await p.evaluate(()=>scrollY)
 if(stable){assert.equal(await rows(p).count(),a.count);assert(Math.abs(a.y-now)<=2,'return '+a.y+' -> '+now)}
 console.log('RETURN',JSON.stringify({w:p.viewportSize().width,index:await target.evaluate(n=>[...document.querySelectorAll('.feed .newsline')].indexOf(n)+1),url:a.key,from:a.y,to:now,method:via,focus:await target.getAttribute('data-return'),address:new URL(p.url()).hash,source:a.source,rank:a.rank,term:a.term,sort:a.sort,shown:await rows(p).count(),stable}))
 if(tag)await shot(p,tag+'-back')
}
async function movement(w){
 const p=await make({w});await append(p,136);let a=await openRow(p,44,w+'-45');await back(p,a,'app',true,w+'-45')
 while(await more(p).count())await append(p,136)
 const b=await openRow(p,135,w+'-tail');await back(p,b,'browser',true,w+'-tail');await p.goForward();await p.waitForURL(u=>u.hash.startsWith('#story/'));await back(p,b)
 await close(p)
 const q=await make({w,feed:{...data,items:Array.from({length:85},(_,i)=>fixtureRow(i))}});await source(q).selectOption('验收样本');await btn(q,'重要').click();await append(q,85)
 for(const i of [33,53]){a=await openRow(q,i);await back(q,a,i===33?'browser':'app');await q.goForward();await q.waitForURL(u=>u.hash.startsWith('#story/'));await back(q,a)}
 // Traverse real navigation, not another manually manufactured history entry.
 await navigate(q,'市场总览');await q.getByRole('button',{name:/新闻中心/}).first().click();await term(q).waitFor();assert.equal(await rows(q).count(),30);assert.equal(await source(q).inputValue(),'全部来源');await close(q)
}
async function navigate(p,label){
 if(p.viewportSize().width<600){const menu=p.getByRole('button',{name:/打开导航|导航菜单|打开菜单/}).first();if(await menu.count())await menu.tap()}
 const link=p.getByRole('button',{name:label,exact:true});await activate(p,link.last())
}
let rev=0
async function amend(p,items){const s=set.get(p);const checked=new Date(Date.parse(clock)-600000+1000*++rev).toISOString();s.fx.setBuilt(checked);s.fx.set('news',{...data,checked,items});const changed=p.waitForResponse(async r=>r.url().includes('store/news.json')&&(await r.json()).checked===checked);await p.getByRole('button',{name:'同步缓存',exact:true}).click();await changed}
async function changed(w){
 const es=Array.from({length:95},(_,i)=>fixtureRow(i)),p=await make({w,feed:{...data,items:es}})
 await source(p).selectOption('验收样本');await term(p).fill('验收样本');await append(p,95)
 const a=await openRow(p,58,w+'-move');const title='独立验收样本 修订后的标题'
 const newer=[...Array.from({length:5},(_,i)=>fixtureRow(600+i,new Date(Date.UTC(2026,11,17,0,0,-i)).toISOString())),...es.map((e,i)=>i===58?{...e,title,raw:title}:e)]
 await amend(p,newer);await p.getByRole('heading',{name:title}).waitFor();
 const focusTrace=[];await p.exposeFunction('recordNewsFocus',value=>focusTrace.push(value));await p.evaluate(()=>document.addEventListener('focusin',ev=>window.recordNewsFocus([ev.target.dataset?.return||null,ev.target.hasAttribute('data-return-heading')])));
 await back(p,a,'browser',false,w+'-move');assert.deepEqual(focusTrace.filter(([key,head])=>key||head),[[a.key,false]],'restoration must focus the original news identity just once')
 assert.equal(await rows(p).count(),90);assert.equal(await rows(p).nth(63).getAttribute('data-return'),a.key);assert.equal(await rows(p).nth(63).locator('b').innerText(),title);assert.equal(await p.locator('.returnStatus').count(),0)
 let b=await openRow(p,63);await back(p,b,'app');await p.goForward();await p.waitForURL(u=>u.hash.startsWith('#story/'))
 // Keep the URL present in 'all', then remove it: separate reasons.
 await amend(p,newer.map(e=>e.url===a.key?{...e,title:'更新公告',raw:'更新公告',source:'其他源'}:e));await p.getByRole('heading',{name:'更新公告'}).waitFor();await p.goBack()
 const note=p.locator('.returnStatus'),heading=p.getByRole('heading',{name:'全球财经快讯'})
 await note.filter({hasText:'已不符合当前筛选'}).waitFor();await focus(heading);assert.equal(await source(p).inputValue(),'验收样本')
 await p.goForward();await amend(p,newer.filter(e=>e.url!==a.key));await p.getByText('本地缓存未收录这条报道。',{exact:false}).waitFor();await p.goBack();await note.filter({hasText:'已不在当前快照中'}).waitFor();await focus(heading)
 // Reload the actual entry with a withheld but checksum-valid replacement batch.
 const wait=Promise.withResolvers(),s=set.get(p);s.hold=wait.promise;s.fx.set('news',{...data,items:newer});s.fx.setBuilt(new Date(Date.parse(clock)-200000).toISOString())
 try{await p.reload({waitUntil:'domcontentloaded'});await p.locator('.status[data-state=pending]').waitFor();assert.equal(await note.count(),0);await term(p).click()}finally{s.hold=null;wait.resolve()}
 await byUrl(p,a.key).waitFor({state:'attached'});await frame(p);await focus(term(p));assert.equal(await note.count(),0)
 await close(p)
}
async function coverage(){
 const gate=Promise.withResolvers(),p=await make({hold:gate.promise})
 const note=p.locator('[data-news-coverage]')
 try{await note.filter({hasText:'正在核对'}).waitFor();assert.equal(await p.locator('[data-news-empty]').count(),0)}finally{set.get(p).hold=null;gate.resolve()}
 await ready(p);await note.filter({hasText:'BLS 本批未更新'}).waitFor();await append(p,136);assert.match(await note.innerText(),/不代表最新消息/)
 // The button synchronizes the *batch* without being a manual filter change.
 const next=[fixtureRow(990,'2026-12-19T09:00:00Z'),...data.items];await amend(p,next);await byUrl(p,next[0].url).waitFor({state:'attached'});assert.equal(await rows(p).count(),60)
 set.get(p).offline=true;await p.reload({waitUntil:'domcontentloaded'});await note.filter({hasText:/保留/}).waitFor();await ready(p);assert(!/本批未更新/.test(await note.innerText()))
 await close(p)
 const empty=await make({feed:{...data,items:[]}});await term(empty).fill('独立验收样本');await empty.getByRole('button',{name:'清空筛选'}).waitFor();assert.equal(await rows(empty).count(),0);await close(empty)
 // Before the oldest built-in story a valid empty feed is genuinely empty,
 // not a no-match result; no clear action should be injected.
 const priorClock='2020-01-01T00:00:00Z',q=await make({time:priorClock,feed:{...data,items:[]}})
 await q.getByText('当前快照暂无可展示的新闻。').waitFor();assert.equal(await q.getByRole('button',{name:'清空筛选'}).count(),0);await close(q)
 console.log('D3-12 waiting, BLS partial retention, new batch retained 60, offline retained, valid empty and unmatched')
}
async function nonNews(){
 const p=await make({hash:'#home'+suffix});const home=await urls(p);assert(home.length>0&&home.length<=6);assert.equal(sha(home),known.home);assert.equal(await more(p).count(),0);assert.deepEqual(await groups(p),[])
 const link=rows(p).first(),key=await link.getAttribute('data-return');await link.tap();await p.waitForURL(u=>u.hash.startsWith('#story/'));await p.goBack();await rows(p).first().waitFor();assert.deepEqual(await urls(p),home)
 await p.getByRole('button',{name:/新闻中心/}).first().tap();await term(p).waitFor()
 const target=data.items.find(i=>i.url.includes('2026-123-sec-charges'));assert.equal(await byUrl(p,target.url).count(),0)
 await p.getByRole('button',{name:'搜索',exact:true}).click();const dialog=p.getByRole('dialog',{name:'站内搜索'});const box=dialog.getByRole('textbox')
 await box.fill('Uncle Nearest');const choice=dialog.locator('[data-search-target^="story/"]').filter({hasText:/Uncle Nearest/}).first();await choice.tap();await p.waitForURL(u=>u.hash.startsWith('#story/'+encodeURIComponent(target.url)));await close(p)
 console.log('D3-13 home compact exact ordered URLs and off-page news in global search')
}
async function display(){
 for(const w of [320,390,768,1440]){
  const text='LONGTOKEN'.repeat(25)+' 超长国际金融公告'.repeat(10)
  const feed={...data,items:[fixtureRow(0,'2026-12-18T01:00:00Z',{title:text,raw:text}),...data.items]}
  const p=await make({w,feed,forced:w===320?'active':'none',color:w===768?'light':'dark'})
  await layout(p);await validateDates(p)
  const b=byUrl(p,feed.items[0].url);assert.equal(await b.locator('b').innerText(),text)
  assert(await b.evaluate(e=>e.clientHeight>=44&&e.scrollWidth<=e.clientWidth+1&&e.querySelector('b').scrollWidth<=e.clientWidth+1),'long text overflow')
  assert((await rows(p).evaluateAll(es=>Math.min(...es.map(n=>n.getBoundingClientRect().height))))>=44)
  for(const i of [0,1,20]){const item=rows(p).nth(i);const label=await item.getAttribute('aria-label'),x=(await list(p))[i];assert(label.includes(x.title)&&label.includes(day(x.iso))&&label.includes(hm(x.iso))&&label.includes('北京时间'))}
  await p.locator('.feed .filters select').last().focus();await p.keyboard.press('Tab');await focus(rows(p).first());assert(await rows(p).first().evaluate(n=>n.matches(':focus-visible')&&getComputedStyle(n).outlineStyle!=='none'))
  await shot(p,'viewport-'+w);await close(p)
 }
 console.log('D3-15 320/390/768/1440, full date/source names, long Chinese/English and high contrast')
}
async function timing(){
 const summarize=xs=>[...xs].sort((a,b)=>a-b)[1]
 for(const w of [390,1440]){
  const old=[],fresh=[],added=[],rowsAt=[],errs=[],ext=[],consoleErrors=[]
  for(let i=0;i<3;i++){
   if(orig){const p=await make({w,body:orig});old.push(set.get(p).ms);assert.equal(await rows(p).count(),136);await close(p)}
   const p=await make({w});fresh.push(set.get(p).ms);rowsAt.push(await rows(p).count());added.push(await append(p,136));errs.push(...set.get(p).errors);ext.push(...set.get(p).ext);consoleErrors.push(...set.get(p).console);await close(p)
  }
  const r={w,initial:{before:old,after:fresh,oldMedian:summarize(old),newMedian:summarize(fresh)},append:{before:null,after:added,median:summarize(added)},mounted:rowsAt,errors:errs,blockedOutside:ext,console:consoleErrors}
  console.log('D3-16',JSON.stringify(r));save('performance-'+w,r)
 }
}
try{
 if(process.argv.includes('--baseline'))await baseline()
 else {
  const groupsToRun={pages:async()=>{for(const w of [390,1440])await pages(w,orig&&await readOld(orig,w))},boundaries,filters:()=>filters(null),movement:async()=>{for(const w of [390,1440])await movement(w)},changed:async()=>{for(const w of [390,1440])await changed(w)},coverage,nonNews,display,timing}
  const args=process.argv.slice(2);for(const [name,fn] of Object.entries(groupsToRun)){if(args.length&&!args.includes(name))continue
   try{await fn();console.log('PASS '+name)}catch(error){console.error('FAIL '+name,error);process.exitCode=1}
  }
 }
}finally{await browser.close()}

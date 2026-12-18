// True browser navigation against the known #296 public release inputs; no external requests are made.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {chromium} from 'playwright'

const [store,htmlFile='public/index.html',evidence]=process.argv.slice(2)
const want=process.env.TIDAL_BTC_EXPECT||'fixed'
assert(['fixed','missing'].includes(want) && store)
const root='https://disketr.github.io/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const origin=root+'#btc'+query
const html=readFileSync(htmlFile),sha=b=>createHash('sha256').update(b).digest('hex')
const inputs=Object.fromEntries(['market','news','calendar','report','version'].map(k=>[k,readFileSync(join(store,k+'.json'))]))
const market=JSON.parse(inputs.market)
const catalog=[
 ['fed',['real','usd','us10y','nasdaq','globalm2','m2','liquidity']],
 ['etf',['etf','ibitFlow','fbtcFlow','mstrbtc','mstr','spotvol']],
 ['stable',['stable','netflow','inflow','outflow','mvrv','addresses','exchange','issuance','fees']],
 ['oi',['oi','funding','lsr','liquidations','longliq','shortliq','totaloi','dvol','futurevol']],
 ['fear',['fear','vix','dvol']],
]
assert(catalog.every(([,rows])=>rows.every(x=>market.series[x])))
const total=catalog.reduce((n,[,rows])=>n+rows.length,0)
assert.equal(total,34)
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const results=[]
const state=()=>({href:location.href,x:scrollX,y:scrollY,visit:history.state?.tidalEntry,
                  nav:navigation.currentEntry?.key,index:navigation.currentEntry?.index,
                  active:document.activeElement?.dataset.return??null,tag:document.activeElement?.tagName,
                  spot:history.state?.tidalSpot??null,returnFrom:history.state?.tidalFrom??null})
const paint=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
const originKey=(g,id)=>'btc-card:'+g+':'+id
async function run(width){
 const mobile=width===390
 const p=await browser.newPage({viewport:{width,height:mobile?844:1024},isMobile:mobile,hasTouch:mobile,locale:'zh-CN'})
 const row={width,items:[],errors:[]};results.push(row)
 const press=loc=>mobile?loc.tap():loc.click()
 p.on('pageerror',e=>row.errors.push(String(e)))
 const setup=async()=>{
  await p.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))
  await p.addInitScript(()=>{
   const taps=[];window.btcTapTrace=taps
   document.addEventListener('pointerdown',e=>taps.push({trusted:e.isTrusted,pointer:e.pointerType,key:e.target?.closest('[data-return]')?.dataset.return??null}),true)
  })
  await p.route('**/*',r=>{
   const u=new URL(r.request().url()),url=u.origin+u.pathname
   if(url===root)return r.fulfill({body:html,contentType:'text/html; charset=utf-8'})
   const k=Object.keys(inputs).find(k=>url===root+'store/'+k+'.json')
   return k?r.fulfill({body:inputs[k],contentType:'application/json'}):r.abort()
  })
  await p.goto(root+'#home'+query)
  await p.locator('.status[data-state=synced]').first().waitFor({timeout:12000})
 }
 const nav=async()=>{if(mobile)await press(p.getByRole('button',{name:'打开菜单',exact:true}))
   await press(p.getByRole('navigation',{name:'主要导航'}).getByRole('button',{name:'比特币分析',exact:true}))
   await p.waitForURL(origin)
 }
 const hit=row=>row.evaluate(el=>{
  const b=el.getBoundingClientRect(),e=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
  return {top:b.top,bottom:b.bottom,viewport:innerHeight,
   header:document.querySelector('header.top')?.getBoundingClientRect()?.bottom??0,
   hit:!!e&&el.contains(e),visible:b.width>0&&b.height>0&&b.bottom>0&&b.top<innerHeight}
 })
 const lists=p.locator('.statGrid')
 const byKey=k=>lists.locator('button[data-return='+JSON.stringify(k)+']')
 const siteReturn=p.getByRole('button',{name:'← 返回比特币分析',exact:true})
 const gotoDetail=async(ctrl,id,k)=>{
  await ctrl.scrollIntoViewIfNeeded()
  assert((await hit(ctrl)).hit)
  const from=await p.evaluate(state),point=await hit(ctrl)
  await press(ctrl)
  await p.waitForURL(root+'#asset/'+id+query)
  const h=p.locator('[data-page-title]').filter({hasText:market.series[id].name})
  assert.equal((await h.innerText()).trim(),market.series[id].name)
  const there=await p.evaluate(state),tap=await p.evaluate(()=>btcTapTrace.at(-1))
  assert(tap?.trusted && tap.pointer===(mobile?'touch':'mouse'))
  if(want==='fixed') {
   assert.equal(tap.key,k);assert.equal(there.returnFrom?.page,'btc')
   assert.equal(there.returnFrom.entry,from.visit)
   await siteReturn.waitFor()
  } else assert.equal(there.returnFrom,null)
  return {from,point,there}
 }
 try{
  await setup();await nav()
  const counts=await lists.evaluateAll(grids=>grids.map(g=>g.querySelectorAll('button').length))
  assert.deepEqual(counts,catalog.map(([,x])=>x.length))
  if(want==='missing'){
    const c=lists.nth(0).getByRole('button',{name:new RegExp(market.series.m2.name)}).first()
    const s=await gotoDetail(c,'m2',originKey('fed','m2'))
    assert.equal(await siteReturn.count(),0)
    await p.goBack({waitUntil:'commit'})
    await p.waitForURL(origin)
    await paint(p)
    const x=await p.evaluate(state)
    assert.equal(x.visit,s.from.visit);assert.equal(x.nav,s.from.nav)
    assert.equal(x.active,null); assert(!(await c.evaluate(v=>v===document.activeElement)))
    row.original={target:'fed/m2',noSiteReturnOrOriginReceipt:true,nativeBackLostFocus:true,destination:s.there,returned:x}
    return
  }
  const keyLists=await lists.evaluateAll(grids=>grids.map(g=>Array.from(g.querySelectorAll('button'),e=>e.dataset.return)))
  assert.deepEqual(keyLists,catalog.map(([g,rows])=>rows.map(id=>originKey(g,id))))
  assert.equal(new Set(keyLists.flat()).size,34)
  const otherGroup=d=>d==='oi'?'fear':'oi'
  for(const [g,items] of catalog)for(const id of items)for(const arm of ['native','site']){
    const k=originKey(g,id),w={group:g,id,key:k,arm};row.items.push(w)
    try{
     const ctrl=byKey(k)
     assert.equal(await ctrl.count(),1)
     const stage=await gotoDetail(ctrl,id,k);w.source=stage.from;w.arrival=stage.there
     if(id==='m2'||id==='dvol') {
      // Same-document navigation and a real document refresh are different.
      // Exercise the refreshed destination for both distinct DVOL origins.
      await p.reload({waitUntil:'domcontentloaded'})
      await siteReturn.waitFor()
      assert.equal((await p.evaluate(state)).returnFrom.entry,stage.from.visit)
      w.refreshedDetail=true
     }
     if(arm==='native')await p.goBack({waitUntil:'commit'});else await press(siteReturn)
     await p.waitForURL(origin)
     await p.waitForFunction(key=>document.activeElement?.dataset.return===key,k,{timeout:5000})
     await paint(p)
     const end=await p.evaluate(state),after=await hit(ctrl)
     assert.equal(end.nav,stage.from.nav);assert.equal(end.visit,stage.from.visit);assert.equal(end.index,stage.from.index)
     assert.equal(end.spot?.key,k);assert.equal(end.active,k);assert.equal(end.href,origin)
     const safe=point=>point.top>=point.header+6&&point.bottom<=point.viewport-6
     const exact=(from,actual,actualState)=>{
       assert(Math.abs(actual.top-from.point.top)<=5,'source card lost its safe original viewport position')
       assert(Math.abs(actualState.y-from.from.y)<=5,'source scroll position drifted from a safe origin')
     }
     assert(after.visible&&after.hit&&safe(after))
     assert(Math.abs(end.spot.top-stage.point.top)<=2,'saved trigger coordinate must be the one actually used')
     if(safe(stage.point)) exact(stage,after,end)
     else{
       // The shared return rule intentionally centers a clipped source rather
       // than refocusing it at an inaccessible viewport edge.
       assert(Math.abs((after.top+after.bottom)/2-after.viewport/2)<=5,'a clipped origin did not return to safe center')
       const centered=await gotoDetail(ctrl,id,k)
       assert(safe(centered.point),'the naturally centered source is eligible for exact restoration')
       if(arm==='native')await p.goBack({waitUntil:'commit'});else await press(siteReturn)
       await p.waitForURL(origin)
       await p.waitForFunction(key=>document.activeElement?.dataset.return===key,k,{timeout:5000})
       await paint(p)
       const stable=await p.evaluate(state),stableBox=await hit(ctrl)
       assert.equal(stable.visit,centered.from.visit);assert.equal(stable.nav,centered.from.nav)
       assert.equal(stable.spot.key,k);assert(stableBox.hit&&safe(stableBox))
       exact(centered,stableBox,stable)
       w.clippedThenExactFromNaturalSafeOrigin={centered,stable,stableBox}
     }
     if(id==='dvol') assert(!(await byKey(originKey(otherGroup(g),id)).evaluate(v=>v===document.activeElement)))
     w.results={after,end,before:stage.point}
    }catch(e){w.error=e.stack;await p.goto(origin);await paint(p)}
   }
   // A fresh address cannot borrow a previous card merely because the ID is the same.
   await p.goto('about:blank')
   await p.goto(root+'#asset/dvol'+query)
   await p.locator('[data-page-title]').filter({hasText:market.series.dvol.name}).waitFor()
   assert.equal(await siteReturn.count(),0)
   assert.equal((await p.evaluate(state)).returnFrom,null)
   row.directEntryDidNotBorrow=true
   assert.equal(row.items.length,total*2)
   assert.deepEqual(row.errors,[])
 }finally{await p.close()}
}
let failure
try{for(const width of [1440,390])await run(width)}catch(e){failure=e}
finally{
 await browser.close()
 const result={want,html:sha(html),inputs:Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,sha(v)])),
   browser:browser.version(),reportedFixture:'Published public bytes, controlled local Chromium; not live Pages or a physical iPhone',results}
 if(evidence)writeFileSync(evidence,JSON.stringify(result,null,2)+'\n',{flag:'wx'})
 console.log(JSON.stringify({want,html:result.html,widths:results.map(r=>({width:r.width,
  count:r.items.length,passed:r.items.filter(t=>t.results).length,missingOriginal:r.original?.nativeBackLostFocus??false,
  failures:r.items.filter(t=>t.error).map(t=>[t.group,t.id,t.arm,t.error.split('\n')[0]])})),failure:failure&&String(failure)}))
}
if(failure)throw failure
if(results.some(r=>r.items.some(x=>x.error)))process.exitCode=1

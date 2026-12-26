// Exact public snapshots, real browser navigation; no credentials or external sites.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'

const [store,markup='public/index.html',evidence]=process.argv.slice(2)
const expectOld=process.env.TIDAL_FED_RETURN_EXPECT_OLD==='1'
const ORIGIN='https://disketr.github.io/tidal-macro/'
const filter='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const root=ORIGIN+'#home'+filter, fed=ORIGIN+'#fed'+filter, graph=ORIGIN+'#graph/fed'+filter
const keys=['market','news','calendar','report','version']
const raw=Object.fromEntries(keys.map(k=>[k, readFileSync(join(store,k+'.json'))]))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const manifest=JSON.parse(raw.version)
assert.equal(sha(Buffer.concat(keys.slice(0,-1).map(k=>raw[k]))),manifest.hash)
const market=JSON.parse(raw.market), html=readFileSync(markup)
const dates=market.fedwatch.meetings.map(a=>a.meeting)
assert(dates.length>=2)
const picked=dates.at(-1)
const caseRows=[]
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const paint=p=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
const app={mode:'controlled-original-snapshot',htmlSHA256:sha(html),marketSnapshot:manifest.hash,dates,expectedBroken:expectOld,cases:caseRows}
try {
 for(const width of [1440,390]) {
   const touch=width===390
   const c=await browser.newContext({viewport:{width,height:touch?844:960},isMobile:touch,hasTouch:touch,locale:'zh-CN',serviceWorkers:'block'})
   await c.addInitScript(()=>{
     window.fedPress=[]
     document.addEventListener('pointerdown', e=>{
       const key=e.target.closest('[data-return]')?.dataset.return
       if (key==='fed') window.fedPress.push({trusted:e.isTrusted,pointer:e.pointerType,key})
     },true)
   })
   await c.route('**/*',r=>{
     const url=new URL(r.request().url())
     const page=url.origin+url.pathname
     if(page===ORIGIN) return r.fulfill({body:html,contentType:'text/html; charset=utf-8'})
     const target=keys.find(k=>page===ORIGIN+'store/'+k+'.json')
     return target ? r.fulfill({body:raw[target],contentType:'application/json'}) : r.abort()
   })
   const p=await c.newPage()
   p.setDefaultTimeout(6000)
   await p.clock.setFixedTime(Date.parse(manifest.built))
   const hit=target=>target.evaluate(e=>{
     const g=e.getBoundingClientRect()
     const at=document.elementFromPoint(g.x+g.width/2,g.y+g.height/2)
     return {focused:document.activeElement===e,hit:!!at&&e.contains(at),y:g.top,scrollY:scrollY,id:e.dataset.return}
   })
   const row={width,flows:[],publicNoPrivate:[],errors:[]};caseRows.push(row)
   p.on('pageerror',e=>row.errors.push(String(e)))
   p.on('request',r=>{if(/\/api\/v1\/|\/ws\/v1\/|alpaca|finnhub/i.test(r.url()))row.publicNoPrivate.push(r.url())})
   p.on('websocket',r=>{if(/\/ws\/v1\/|alpaca|finnhub/i.test(r.url()))row.publicNoPrivate.push(r.url())})
   const tap=l=>touch?l.tap():l.click()
   const visit=page=>page.evaluate(()=>({entry:history.state?.tidalEntry, key:window.navigation?.currentEntry?.key,spot:history.state?.tidalSpot||null}))
   const evidenceFor=page=>page.locator('.watchEvidence details')
   const summary= page=>evidenceFor(page).locator('summary')
   const expanded=page=>evidenceFor(page).evaluate(el=>el.open)
   const openFed=async()=>{
     if(touch)await tap(p.getByRole('button',{name:'打开菜单',exact:true}))
     await tap(p.getByRole('button',{name:'美联储政策',exact:true}))
     await p.waitForURL(fed)
     await summary(p).waitFor()
   }
   const nativeChange=async (el,value)=>{
     const {options,was}=await el.evaluate(select=>{
       window.fedKeys=[]
       for(const type of ['keydown','input','change']) select.addEventListener(type,event=>{
         window.fedKeys.push({type,key:event.key,value:select.value,trusted:event.isTrusted})
       })
       return {options:Array.from(select.options,o=>({value:o.value,label:o.label})),was:select.selectedIndex}
     })
     const want=options.findIndex(o=>o.value===value)
     assert(want>=0&&was>=0&&want!==was)
     const arrow=want>was?'ArrowDown':'ArrowUp', count=Math.abs(want-was)
     for(let i=0;i<count;i++) await el.press(arrow)
     // Desktop macOS Chromium can deliver every arrow to a native menu
     // without committing a change in headless mode. Select by typing the
     // visible label instead. CDP sends real key events even for Chinese
     // characters (keyboard.type would insert text without keydown).
     if(process.platform==='darwin'&&!touch&&await el.inputValue()===options[was].value) {
       const label=options[want].label
       const prefix=Array.from(label).map((_,i)=>Array.from(label).slice(0,i+1).join(''))
         .find(s=>options.filter(o=>o.label.startsWith(s)).length===1)
       assert(prefix,'expected a unique keyboard prefix')
       const keys=await c.newCDPSession(p)
       try {
         for(const key of prefix) {
           await keys.send('Input.dispatchKeyEvent',{type:'keyDown',key,text:key,unmodifiedText:key})
           await keys.send('Input.dispatchKeyEvent',{type:'keyUp',key})
         }
       } finally {await keys.detach()}
     }
     assert.equal(await el.inputValue(),value)
     const events=await p.evaluate(()=>window.fedKeys)
     assert.equal(events.filter(e=>e.type==='keydown'&&e.key===arrow&&e.trusted).length,count)
     for(const type of ['input','change'])
       assert(events.some(e=>e.type===type&&e.trusted&&e.value===value),type+' must commit the keyboard target')
     ;(row.keyboard??=[]).push({value,events})
   }
   const meeting=p.getByRole('combobox',{name:'会议日期',exact:true})
   const liquidity=p.getByRole('combobox',{name:'美元流动性指标',exact:true})
   const trigger=p.locator('.viewport button[data-return=fed]')
   const inline=p.getByRole('button',{name:'← 返回联储政策',exact:true})
   try {
     await p.goto(root)
     await p.locator('.top .status[data-state=synced]').waitFor({timeout:11000})
     await openFed()
     assert.equal(await expanded(p),false)
     await nativeChange(meeting,picked)
     await nativeChange(liquidity,'globalm2')
     for (const [opened,backWay] of [[true,'native'],[true,'inline'],[false,'native'],[false,'inline']]) {
       if(await expanded(p)!==opened)await tap(summary(p))
       assert.equal(await expanded(p),opened)
       const tally=p.getByRole('list',{name:'目标区间分档概率'})
       if(opened)assert((await tally.locator('li').count())>0 && await tally.isVisible())
       await trigger.scrollIntoViewIfNeeded()
       const prior=await hit(trigger), source=await visit(p)
       assert(prior.hit)
       await tap(trigger)
       await p.waitForURL(graph)
       assert.equal(await p.locator('.graphTitle b').innerText(),'联储释放宽松信号')
       assert.deepEqual(await p.evaluate(()=>window.fedPress.at(-1)),{trusted:true,pointer:touch?'touch':'mouse',key:'fed'})
       if(backWay==='inline')await tap(inline)
       else await p.goBack({waitUntil:'commit'})
       await p.waitForURL(fed)
       await paint(p)
       const nxt=await hit(trigger), restored=await visit(p), open=await expanded(p)
       assert.equal(restored.entry,source.entry)
       assert.equal(restored.key,source.key)
       assert.equal(restored.spot?.key,'fed')
       assert(nxt.hit && nxt.focused)
       assert.equal(await meeting.inputValue(),picked)
       assert.equal(await liquidity.inputValue(),'globalm2')
       if (expectOld && opened) {
         assert.equal(open,false,'must reproduce the missing native disclosure in original source')
         assert.equal(restored.spot?.open?.includes('fed-watch-evidence'),false)
         if(!touch)assert(Math.abs(nxt.y-prior.y)>160)
       } else {
         assert.equal(open,opened)
         if (!expectOld) assert.equal(restored.spot?.open?.includes('fed-watch-evidence'),opened)
         assert(Math.abs(nxt.y-prior.y)<=12, JSON.stringify({width,opened,backWay,prior,nxt}))
       }
       const result={opened,backWay,actual:open,prior,nxt,entry:restored.entry,marked:restored.spot?.open}
       if(backWay==='native' && opened) {
         await p.goForward({waitUntil:'commit'})
         await p.waitForURL(graph)
         assert.equal(await p.locator('.graphTitle b').innerText(),'联储释放宽松信号')
         await p.goBack({waitUntil:'commit'})
         await p.waitForURL(fed)
         await paint(p)
         assert.equal(await expanded(p),!expectOld)
         assert((await hit(trigger)).focused)
         result.forwardRoundTrip=true
       }
       row.flows.push(result)
     }
     if (!await expanded(p)) await tap(summary(p))
     assert.equal(await expanded(p),true)
     const clean=await c.newPage()
     try {
       await clean.clock.setFixedTime(Date.parse(manifest.built))
       await clean.goto(fed)
       await summary(clean).waitFor()
       assert.equal(await expanded(clean),false)
       assert.equal(await clean.getByRole('combobox',{name:'会议日期',exact:true}).inputValue(),dates[0])
       assert.equal(await clean.getByRole('combobox',{name:'美元流动性指标',exact:true}).inputValue(),'liquidity')
       assert(!(await visit(clean)).spot)
       assert.equal(await expanded(p),true)
       assert.equal(await clean.locator('.watchEvidence details[data-panel]').count(),expectOld?0:1)
       await clean.goto(root)
       await clean.locator('header.top h1').waitFor()
       assert.equal(await clean.locator('.watchEvidence details[data-panel]').count(),0)
       const compact=await evidenceFor(clean).count()
       if(compact===1) assert.equal(await expanded(clean),false)
       row.independentVisits={cleanFedClosed:true,compactHomeCount:compact,compactHomeNoMark:true,originalTabStillOpen:true}
     } finally {await clean.close()}
     assert.deepEqual(row.publicNoPrivate,[])
     assert.deepEqual(row.errors,[])
   } finally {await c.close()}
 }
} finally {
 await browser.close()
 if(evidence)writeFileSync(evidence,JSON.stringify(app,null,2)+'\n')
}
console.log(JSON.stringify(caseRows.map(r=>({width:r.width,proved:r.flows.length,independentVisits:r.independentVisits}))))

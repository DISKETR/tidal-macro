// TIDAL_NAV_STORE=/path/to/archive node --experimental-strip-types tests/searchDismissal.browser.mjs
// Use the five public snapshot JSON files from a 68-series archive with SNDK,
// and Playwright Chromium (or CHROMIUM_PATH). The clock and data are fixed.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {chromium} from 'playwright'

const base='https://disketr.github.io/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const home=base+'#home'+query, quote=base+'#asset/sndk'+query
const archive=process.env.TIDAL_NAV_STORE, arm=process.env.TIDAL_DISMISSED_EXPECT||'fixed'
assert(archive&&['fixed','comparison'].includes(arm))
const files=new Map(['market','news','calendar','report','version'].map(k=>[k,readFileSync(join(archive,k+'.json'))]))
const market=JSON.parse(files.get('market'))
assert.equal(Object.keys(market.series).length,68)
assert(market.series.sndk?.points?.length>1)
const html=readFileSync(process.env.TIDAL_DISMISSED_HTML||'public/index.html')
const sha=x=>createHash('sha256').update(x).digest('hex')
const proof={arm,entry:home,html:sha(html),inputs:Object.fromEntries([...files].map(([k,v])=>[k,sha(v)])),cases:[]}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
proof.chromium=browser.version()
const state=page=>page.evaluate(()=>dismissalProof.read())
const trace=page=>page.evaluate(()=>dismissalProof.dump())
const paint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))))
const key=(type,k,n)=>({type,key:k,code:k,windowsVirtualKeyCode:n,nativeVirtualKeyCode:n,modifiers:0})

async function scenario(width){
  const touch=width===390
  const page=await browser.newPage({viewport:{width,height:touch?844:1024},hasTouch:touch,isMobile:touch,locale:'zh-CN'})
  const test={width,touch,errors:[]};proof.cases.push(test)
  page.on('pageerror',e=>test.errors.push(e.message))
  const cdp=await page.context().newCDPSession(page)
  const dialog=page.locator('dialog.searchDialog[open]')
  const input=dialog.getByRole('textbox',{name:'搜索资产、指标、新闻',exact:true})
  try{
    await page.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))
    await page.route('**/*',req=>{
      const u=new URL(req.request().url()), path=u.origin+u.pathname
      if(path===base)return req.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const id=path.startsWith(base+'store/') && /^([a-z]+)\.json$/.exec(path.slice((base+'store/').length))?.[1]
      return id&&files.has(id)?req.fulfill({body:files.get(id),contentType:'application/json'}):req.abort()
    })
    await page.addInitScript(()=>{
      const tokens=new WeakMap(), tape=[]
      let next=0
      const id=x=>{if(!x)return null;if(!tokens.has(x))tokens.set(x,++next);return tokens.get(x)}
      function shape(e){
        if(!e)return null
        const r=e.getBoundingClientRect(), v=visualViewport, x=v?.offsetLeft??0,y=v?.offsetTop??0
        const width=v?.width??innerWidth,height=v?.height??innerHeight
        const cx=r.left+r.width/2,cy=r.top+r.height/2
        const layoutHit=e.contains(document.elementFromPoint(cx,cy))
        // DOM hit testing may still report a layout-viewport point outside the zoomed window.
        const visualHit=layoutHit&&cx>=x&&cy>=y&&cx<x+width&&cy<y+height
        return {r:{top:r.top,bottom:r.bottom,left:r.left,right:r.right},view:{x,y,width,height},
          visible:r.width>0&&r.height>0&&r.left>=x&&r.top>=y&&r.right<=x+width&&r.bottom<=y+height,
          whollyClipped:r.right<=x||r.bottom<=y||r.left>=x+width||r.top>=y+height,
          hit:visualHit,layoutHit}
      }
      function read(){
        const d=document.querySelector('dialog.searchDialog'), i=d?.querySelector('input')
        const active=document.activeElement, e=navigation.currentEntry
        return {dialog:id(d),connected:!!d?.isConnected,open:!!d?.open,input:id(i),value:i?.value??null,
          total:document.querySelectorAll('dialog[open]').length,active:id(active),activeTag:active?.tagName,activeId:active?.id,
          launcher:shape(document.getElementById('global-search')),scale:visualViewport?.scale??1,y:scrollY,
          url:location.href,historyLength:history.length,slot:e?.key,index:e?.index,entry:history.state?.tidalEntry}
      }
      for(const type of ['keydown','focusin','cancel','close','pointerdown','popstate'])window.addEventListener(type,e=>{
        if(type==='keydown'&&!['Enter','Escape'].includes(e.key))return
        tape.push({event:e,type,k:e.key,t:performance.now(),trusted:e.isTrusted,target:id(e.target),
          oldDialog:id(e.target.closest?.('dialog.searchDialog')),ptr:e.pointerType,state:read()})
      },{capture:true,passive:true})
      window.dismissalProof={read,dump:()=>tape.map(({event,...x})=>({...x,prevented:event.defaultPrevented}))}
    })
    const response=await page.goto(home,{waitUntil:'domcontentloaded'})
    assert.equal(sha(await response.body()),proof.html)
    await page.locator('header.top .status[data-state=synced]').waitFor()
    if(touch){
      await page.keyboard.press('End')
      await page.locator('.viewport footer').scrollIntoViewIfNeeded() // Fixture positioning before the real tap.
    }
    const surface=page.locator(touch?'.viewport footer':'header.top')
    const point=await surface.evaluate((root,phone)=>{
      const r=root.getBoundingClientRect(), interactive='button,a,input,textarea,select,[role=button],[tabindex]'
      const controls=phone?[...document.querySelectorAll(interactive)].map(x=>x.getBoundingClientRect()).filter(x=>x.width&&x.height):[]
      for(let y=Math.max(4,Math.ceil(r.top)+4);y<Math.min(r.bottom-4,innerHeight-4);y+=5)
        for(let x=Math.max(4,Math.ceil(r.left)+4);x<Math.min(r.right-4,innerWidth-4);x+=8){
          if(controls.some(q=>Math.hypot(Math.max(q.left-x,x-q.right,0),Math.max(q.top-y,y-q.bottom,0))<20))continue
          const hit=document.elementFromPoint(x,y)
          if(root.contains(hit)&&!hit.closest(interactive))return {x,y}
        }
    },touch)
    assert(point,'use a real blank area, not programmatic blur')
    if(touch)await page.touchscreen.tap(point.x,point.y)
    else await page.mouse.click(point.x,point.y)
    const start=test.before=await state(page)
    assert.equal(start.activeTag,'BODY')
    assert((await trace(page)).some(e=>e.type==='pointerdown'&&e.trusted&&e.ptr===(touch?'touch':'mouse')))
    await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:4})
    await paint(page)
    const clipped=test.clipped=await state(page)
    assert.equal(clipped.scale,4)
    assert(clipped.launcher?.whollyClipped&&!clipped.launcher.hit)
    assert.equal(clipped.activeTag,'BODY')
    await page.keyboard.press('Control+k');await input.waitFor()
    await page.keyboard.type('SNDK')
    await dialog.locator('[data-search-target="asset/sndk"]').waitFor()
    const old=test.beforeEscape=await state(page)
    assert(old.open&&old.connected&&old.active===old.input&&old.value==='SNDK')
    const offset=(await trace(page)).length
    await Promise.all([key('rawKeyDown','Escape',27),key('keyUp','Escape',27),
      key('rawKeyDown','Enter',13),key('keyUp','Enter',13)].map(x=>cdp.send('Input.dispatchKeyEvent',x)))
    await page.locator('dialog.searchDialog').waitFor({state:'detached'})
    await paint(page)
    const after=test.after=await state(page)
    const events=test.events=(await trace(page)).slice(offset)
    const escape=events.find(e=>e.type==='keydown'&&e.k==='Escape')
    const enter=events.find(e=>e.type==='keydown'&&e.k==='Enter')
    const cancelled=events.find(e=>e.type==='cancel'&&e.target===old.dialog)
    test.gap=(enter?.t??NaN)-(escape?.t??NaN)
    assert(escape?.trusted&&enter?.trusted&&cancelled?.trusted&&!cancelled.prevented,'actual native Escape and Enter; do not cancel the browser dialog')
    test.realClosedInput=!!(enter.state.connected&&!enter.state.open&&!enter.state.total&&
      enter.oldDialog===old.dialog&&enter.target===old.input&&escape.state.launcher.whollyClipped&&!escape.state.launcher.hit)
    assert(test.realClosedInput,'the event did not actually hit the closed, connected old input; the race is unverified')
    if(arm==='comparison'){
      assert.equal(after.url,quote,'the old build must reproduce unintended selection in this exact native window')
      assert.notEqual(after.slot,start.slot)
      assert.equal(after.index,start.index+1)
      return
    }
    assert(!enter.prevented,'a dismissed editor does not consume the real key')
    for(const field of ['url','slot','index','entry','historyLength'])assert.equal(after[field],start[field],field+' remains unchanged')
    assert.equal(after.activeTag,'BODY','do not steal focus for a clipped launcher or result')
    assert.equal(after.total,0)
    assert.equal(after.y,clipped.y,'the canceled app action must not scroll the document')
    assert(!events.some(e=>e.type==='focusin'&&e.state.activeId==='global-search'),'no hidden launcher focus')
    assert.deepEqual(test.errors,[])
    await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:1})
    await paint(page)
    await page.keyboard.press('Meta+k');await input.waitFor()
    const fresh=test.fresh=await state(page)
    assert(fresh.open&&fresh.input===fresh.active&&fresh.value===''&&fresh.dialog!==old.dialog)
    await page.keyboard.type('SNDK')
    await dialog.locator('[data-search-target="asset/sndk"]').waitFor()
    await page.keyboard.press('Enter');await page.waitForURL(quote)
    const title=page.getByRole('heading',{name:market.series.sndk.name,exact:true})
    await title.waitFor();await paint(page)
    assert(await title.evaluate(el=>el===document.activeElement),'a real fresh result claims its title')
    const landed=test.landed=await state(page)
    assert.equal(landed.index,start.index+1)
    assert.notEqual(landed.slot,start.slot)
    await page.goBack();await page.waitForURL(home);await paint(page)
    const restored=test.restored=await state(page)
    for(const field of ['url','slot','index','entry'])assert.equal(restored[field],start[field],field+' after native Back')
  }catch(e){test.failure=e.stack||String(e);throw e}
  finally{await page.close()}
}
const failures=[]
try{
  for(const width of [1440,390])try{await scenario(width)}catch(e){failures.push(e)}
  if(failures.length)throw new AggregateError(failures,'Native search dismissal regression results')
}finally{
  await browser.close()
  if(process.env.TIDAL_DISMISSED_PROOF)writeFileSync(process.env.TIDAL_DISMISSED_PROOF,JSON.stringify(proof,null,2)+'\n',{flag:'wx'})
  console.log(JSON.stringify(proof,null,2))
}

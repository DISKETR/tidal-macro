// TIDAL_NAV_STORE=/path/to/frozen/public/store node tests/factorReturn.browser.mjs
// Uses real Chromium events against frozen public snapshots, not live network requests.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'

const address='https://disketr.github.io/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd', home=address+'#home'+query
const labels={us10y:'10Y 美债',vix:'VIX',etf:'ETF 净流量',fear:'恐惧与贪婪'}
const input=process.env.TIDAL_NAV_STORE
assert(input,'provide the five frozen public store JSON files')
const parts=new Map(['market','news','calendar','report','version'].map(key=>[key,readFileSync(join(input,key+'.json'))]))
const market=JSON.parse(parts.get('market')),version=JSON.parse(parts.get('version'))
for(const id of Object.keys(labels))assert(market.series[id]?.points.length>1,id)
const html=readFileSync(process.env.FACTOR_RETURN_HTML || 'public/index.html')
const arm=process.env.FACTOR_RETURN_EXPECT || 'candidate'
assert(['baseline','candidate'].includes(arm))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const receipt={arm,html:sha(html),entry:home,input:Object.fromEntries([...parts].map(([k,v])=>[k,sha(v)])),cases:[]}
const evidence=process.env.FACTOR_RETURN_PROOF
const group=process.env.FACTOR_RETURN_GROUP || 'all'
assert(['all','core','held','controls','receipt'].includes(group))
assert(arm==='candidate'||!['controls','receipt'].includes(group),'these controls require an owned factor history entry')
const selector='.viewport .panel.logic button.factor'
const slot=['path','key','index','entry']
const sameVisit=one=>Object.fromEntries(slot.map(k=>[k,one[k]]))
const assertVisit=(old,back)=>assert.deepEqual(sameVisit(old),sameVisit(back))
const settled=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
const state=page=>page.evaluate(()=>factorReturnProof.read())
const trace=page=>page.evaluate(()=>factorReturnProof.events)
const preceding=page=>page.evaluate(()=>{
  const current=navigation.currentEntry
  const row=navigation.entries().find(entry=>entry.index===current.index-1)
  return row ? {url:row.url,key:row.key,index:row.index} : null
})
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,
  args:['--disable-dev-shm-usage','--disable-background-networking']})
receipt.browser=browser.version()

async function observe(width,id,mode) {
  const touch=width===390
  const page=await browser.newPage({viewport:{width,height:touch?844:1024},isMobile:touch,hasTouch:touch,
    deviceScaleFactor:1,locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
  const row={width,id,mode,interaction:touch?'Chromium emulated touch':'Chromium desktop',pageErrors:[]}
  receipt.cases.push(row)
  page.on('pageerror',error=>row.pageErrors.push(error.message))
  page.setDefaultTimeout(8500)
  const holding=mode.startsWith('held')
  let hold=false, requested=0, release
  const pending=new Promise(r=>release=r)
  const press=key=>page.keyboard.press(key)
  const click=loc=>touch?loc.tap():loc.click()
  const factor=(key=id)=>page.locator(selector).filter({has:page.getByText(labels[key],{exact:true})})
  const asset=address+'#asset/'+id+query
  const status=which=>page.locator('header.top .status[data-state='+which+']')
  const back=page.getByRole('button',{name:'← 返回市场总览',exact:true})
  const title=page.getByRole('heading',{name:market.series[id].name,exact:true})
  const photo=async tag=>{
    if (process.env.FACTOR_RETURN_SCREENSHOTS)
      await page.screenshot({path:join(process.env.FACTOR_RETURN_SCREENSHOTS,[width,id,mode,tag].join('-')+'.png')})
  }
  try {
    await page.clock.setFixedTime(new Date(Date.parse(version.built)+3000))
    await page.route('**/*',async request=>{
      const url=new URL(request.request().url()), path=url.origin+url.pathname
      if(path===address || path===address+'index.html')return request.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const name=path.startsWith(address+'store/') && /^([a-z]+)\.json$/.exec(path.slice((address+'store/').length))?.[1]
      if(name==='market' && hold){ requested++;await pending }
      return name&&parts.has(name)?request.fulfill({body:parts.get(name),contentType:'application/json'}):request.abort()
    })
    await page.addInitScript(()=>{
      const events=[],doc=crypto.randomUUID(),ids=new WeakMap()
      let next=0
      const readNode=e=>{
        if(e&&!ids.has(e))ids.set(e,++next)
        const box=e?.getBoundingClientRect(), header=document.querySelector('header.top')
        const head=header?.getBoundingClientRect().bottom??0, clear=header?.contains(e)?0:head
        const hit=box&&document.elementFromPoint((box.left+box.right)/2,(box.top+box.bottom)/2)
        return {focus:e===document.activeElement,tag:e?.tagName,id:e?.id,anchor:e?.dataset?.return??null,node:e&&ids.get(e),
          board:e?.dataset?.asset??null,factor:e?.matches?.('.logic .factor')||false,name:e?.innerText?.trim().slice(0,120),
          y:scrollY,x:scrollX,top:box?.top,bottom:box?.bottom,head,height:innerHeight,
          visible:!!(hit&&e!==document.body&&e.contains(hit)&&box.top>=clear&&box.bottom<=innerHeight)}
      }
      const read=()=>{
        const n=window.navigation?.currentEntry, s=history.state
        return {path:location.hash, key:n?.key??null, index:n?.index??null, entry:s?.tidalEntry??null,
          from:s?.tidalFrom??null,spot:s?.tidalSpot??null,doc,active:readNode(document.activeElement),
          phase:document.querySelector('header.top .status')?.dataset.state??null}
      }
      for(const type of ['keydown','click','pointerdown','focusin','popstate'])window.addEventListener(type,event=>{
        if(events.length>6000)return
        const e=event.target?.closest?.('.logic .factor, .contextReturn')
        if(type==='keydown' && !['Enter','Tab','Escape','ArrowDown'].includes(event.key))return
        if(type==='click' && !e)return
        events.push({type,keyDown:event.key,shift:event.shiftKey,trusted:event.isTrusted,pt:event.pointerType,
          t:performance.now(),path:location.hash,target:e&&readNode(e),active:readNode(document.activeElement)})
      },true)
      Object.defineProperty(window,'factorReturnProof',{value:{events,read,readNode}})
    })
    const first=await page.goto(mode==='shared-address'?asset:home,{waitUntil:'domcontentloaded'})
    assert.equal(sha(await first.body()),receipt.html)
    await status('synced').waitFor()
    if(mode==='shared-address'){
      await title.waitFor()
      row.direct=await state(page)
      assert.equal(row.direct.path,'#asset/'+id+query)
      assert.equal(row.direct.from,null)
      assert.equal(await back.count(),0,'a copied exact route cannot invent a contextual return')
      row.outcome='direct-without-source'
      assert.deepEqual(row.pageErrors,[])
      return
    }
    await factor().waitFor({state:'visible'})
    assert.equal(await factor().count(),1)
    row.start=await state(page)
    assert.equal(row.start.path,'#home'+query)
    if(mode==='keyboard'){
      let steps=0
      while(steps<160 && !await factor().evaluate(e=>e===document.activeElement&&e.matches(':focus-visible'))) {
        await press('Tab');steps++
      }
      assert(await factor().evaluate(e=>e===document.activeElement&&e.matches(':focus-visible')),'physical Tab reaches the factor')
      row.tabSteps=steps
      const initial=await factor().evaluate(e=>factorReturnProof.readNode(e))
      if(initial.bottom>initial.height-6){
        // A genuine reader's keyboard scroll creates room below the focused row.
        await press('ArrowDown')
        await page.waitForFunction(()=>{const a=factorReturnProof.read().active;return a.bottom<=a.height-6})
      }
      await settled(page)
    }else{
      // Put the reader at the actual control before the real pointer action.
      await factor().scrollIntoViewIfNeeded()
      await settled(page)
    }
    row.source=await factor().evaluate(e=>factorReturnProof.readNode(e))
    assert(row.source.y>200 && row.source.visible,'original reader has reached the real deep factor')
    if(mode==='keyboard')await press('Enter')
    else await click(factor())
    await page.waitForURL(asset)
    await title.waitFor()
    row.open=await state(page)
    assert.equal(row.open.path,'#asset/'+id+query)
    assert(!row.open.path.includes('factor'))
    assert(row.open.index===row.start.index+1 && row.open.key!==row.start.key && row.open.entry!==row.start.entry)
    row.activation=(await trace(page)).filter(e=>e.type==='click'&&e.target?.factor).at(-1)
    assert(row.activation?.trusted && row.activation.target.name.includes(labels[id]),'actual targeted activation')
    if(mode==='keyboard')assert((await trace(page)).some(e=>e.type==='keydown'&&e.keyDown==='Enter'&&e.trusted&&e.target?.factor))
    else assert.equal(row.activation.pt,touch?'touch':'mouse')
    row.originalContext=await back.count()
    if(mode.startsWith('reload')||holding){
      hold=holding
      const doc=await page.reload({waitUntil:'domcontentloaded'})
      assert.equal(sha(await doc.body()),receipt.html)
      if(holding)await status('pending').waitFor()
      else {await status('synced').waitFor();await title.waitFor()}
      row.reloaded=await state(page)
      assertVisit(row.open,row.reloaded)
      assert.notEqual(row.open.doc,row.reloaded.doc,'actual full document replacement in the same visit')
    }
    row.context=await back.count()
    if(arm==='baseline'){
      assert.equal(row.originalContext,0,'unmarked legacy source offered no in-app return')
      assert.equal(row.context,0)
      assert.equal(row.open.from,null)
    }else{
      assert.equal(row.originalContext,1)
      if(!holding) assert.equal(row.context,1)
      assert.equal(row.open.from.page,'home')
      assert(row.open.from.factor.source.token.startsWith('factor:'))
      assert.equal(row.open.from.factor.source.id,id)
      assert.equal(row.open.from.factor.source.entry,row.start.entry)
      assert.deepEqual(row.open.from.factor.source.native,{key:row.start.key,index:row.start.index})
      assert.deepEqual(row.open.from.factor.native,{key:row.open.key,index:row.open.index})
      assert.equal(row.open.from.board,undefined,'ordinary factor is not a Board tile')
    }
    if(mode==='receipt-entry' || mode==='receipt-token'){
      // In the isolated page, keep both real slots and the actual old button.
      const old=row.open.from.factor.source.token
      await page.goBack({waitUntil:'domcontentloaded'})
      await page.waitForURL(home);await factor().waitFor()
      await click(factor())
      await page.waitForURL(asset);await title.waitFor();await back.waitFor()
      const before=row.beforeMutation=await state(page)
      const prior=row.realPrevious=await preceding(page)
      const originalNode=await back.evaluate(e=>factorReturnProof.readNode(e).node)
      assert.notEqual(before.from.factor.source.token,old)
      assert.equal(prior.url,home)
      assert.equal(prior.key,row.start.key)
      await photo('legitimate-before-lab-mutation')
      row.injected=await page.evaluate(({old,mode})=>{
        const record=structuredClone(history.state)
        if(mode==='receipt-entry')record.tidalFrom.factor.entry='controlled-other-app-visit'
        else record.tidalFrom.factor.source.token=old
        history.replaceState(record,'',location.href)
        return structuredClone(history.state.tidalFrom.factor)
      },{old,mode})
      assertVisit(before,await state(page))
      assert.deepEqual(await preceding(page),prior)
      assert.equal(await back.evaluate(e=>factorReturnProof.readNode(e).node),originalNode,
        'actual old rendered JSX control, not a replacement or emulated handler')
      const from=(await trace(page)).length
      await click(back)
      // Native Back is asynchronous. Record the trusted click and allow an
      // asynchronous wrong traversal to show up before asserting the slot.
      await settled(page);await page.waitForTimeout(160);await settled(page)
      row.actions=(await trace(page)).slice(from)
      assert(row.actions.some(e=>e.type==='click' && e.trusted&&e.target?.name.includes('返回市场总览')))
      row.stayed=await state(page)
      assertVisit(before,row.stayed)
      assert.deepEqual(await preceding(page),prior)
      await photo('stays-on-asset')
      row.outcome='invalidated-context-cannot-traverse'
      assert.deepEqual(row.pageErrors,[])
      return
    }
    if(mode==='reload-site'&&arm==='candidate')await click(back)
    else await page.goBack({waitUntil:'domcontentloaded'})
    await page.waitForURL(home)
    if(holding){
      await status('pending').waitFor()
      await page.locator('.viewport .deskPending').waitFor()
      assert.equal(await factor().count(),0,'held market has not mounted the ordinary factor')
      assert(requested>0,'actual public market request was intercepted after reload')
      row.beforeRelease=await state(page)
      assertVisit(row.start,row.beforeRelease)
      if(mode==='held-key'){
        const t=(await trace(page)).length
        await press('Tab')
        assert((await trace(page)).slice(t).some(e=>e.type==='keydown'&&e.keyDown==='Tab'&&e.trusted))
        row.afterEarlyInput=await state(page)
        assert.equal(row.afterEarlyInput.phase,'pending')
        assert.notEqual(row.afterEarlyInput.active.tag,'BODY')
      }
      if(mode==='held-replaced'){
        // Deliberate lab-only replacement, not a behavior observed in production.
        row.replacement=await page.evaluate(()=>{
          const old=history.state
          const {factor,...unowned}=old.tidalSpot
          history.replaceState({...old,tidalSpot:unowned},'',location.href)
          return {factor:factor.id,key:unowned.key,provenanceRemoved:true}
        })
        assert.equal(row.replacement.factor,id)
      }
      hold=false
      release()
    }
    await status('synced').waitFor()
    await factor().waitFor()
    await settled(page)
    row.back=await state(page)
    row.intended=await factor().evaluate(e=>factorReturnProof.readNode(e))
    assertVisit(row.start,row.back)
    await photo('return')
    if(arm==='baseline'){
      assert.equal(row.back.active.tag,'BODY')
      assert(!row.intended.focus,'old path demonstrably does not return focus')
      row.outcome='inherited-focus-loss'
    }else if(mode==='held-key'){
      assert(!row.intended.focus,'a genuinely chosen control wins during delayed market load')
      assert.equal(row.back.active.node,row.afterEarlyInput.active.node)
      assert.equal(row.back.active.anchor,row.afterEarlyInput.active.anchor)
      row.outcome='reader-kept'
    }else if(mode==='held-replaced'){
      assert(!row.intended.focus,'a stale same-name spot cannot reclaim keyboard focus')
      assert.equal(row.back.active.tag,'BODY')
      assert.equal(row.back.active.y,row.beforeRelease.active.y,'no scroll to the lost receipt')
      row.outcome='invalid-live-receipt-rejected'
    }else{
      assert(row.intended.focus&&row.intended.visible,'real original factor is in focus and wholly visible')
      assert.equal(row.intended.anchor,'home:factor:'+id)
      assert.equal(row.intended.x,0)
      const y=row.activation.target
      if(y.top>=y.head+6 && y.bottom<=y.height-6){
        assert(Math.abs(row.intended.top-y.top)<=2,'preserve readable original viewport position')
        assert(Math.abs(row.intended.y-y.y)<=2,'unchanged snapshot preserves original document position')
      }
      if(mode==='keyboard'){
        await press('Tab')
        row.firstTab=await state(page)
        assert(row.firstTab.active.factor&&row.firstTab.active.name.includes(labels.etf),'physical next Tab moves from VIX to adjacent ETF')
        await press('Shift+Tab')
        assert(await factor().evaluate(e=>e===document.activeElement),'physical reverse Tab goes back to source')
      }
      row.outcome='factored'
    }
    if(mode==='different-source'){
      const board=page.locator('.dashboard button.tileOpen[data-asset=vix]')
      await click(board)
      await page.waitForURL(asset)
      await title.waitFor()
      row.boardArrival=await state(page)
      assert(row.boardArrival.from?.board?.source.id==='vix' && !row.boardArrival.from.factor)
      assert.notEqual(row.open.entry,row.boardArrival.entry)
      await page.goBack({waitUntil:'domcontentloaded'})
      await page.waitForURL(home);await board.waitFor();await settled(page)
      row.boardReturn=await state(page)
      assertVisit(row.start,row.boardReturn)
      assert.equal(row.boardReturn.active.anchor,'board-tile:vix')
      const search=page.locator('#global-search')
      await click(search)
      const dialog=page.getByRole('dialog',{name:'站内搜索'})
      await dialog.getByRole('textbox').waitFor()
      await page.keyboard.type('VIX')
      await click(dialog.locator('button[data-search-target="asset/vix"]'))
      await page.waitForURL(asset);await title.waitFor()
      row.searchArrival=await state(page)
      assert.equal(row.searchArrival.from?.trigger,'global-search')
      assert.equal(row.searchArrival.from?.factor,undefined)
      assert.equal(await back.count(),0)
      await page.goBack({waitUntil:'domcontentloaded'})
      await page.waitForURL(home);await settled(page)
      row.searchReturn=await state(page)
      assertVisit(row.start,row.searchReturn)
      assert.equal(row.searchReturn.active.id,'global-search')
      assert(row.searchReturn.active.visible && await search.evaluate(e=>e===document.activeElement),
        'same real, sticky search launcher owns the focus, not either asset source')
      row.outcome='three-real-sources-kept-distinct'
    }
    if(mode==='receipt-transplant'){
      // Prior slot is another real first-party page, never a lab-created external URL.
      if(touch)await click(page.getByRole('button',{name:'打开菜单',exact:true}))
      const nav=page.locator('nav[aria-label="主要导航"]:visible')
      await click(nav.getByRole('button',{name:'历史复盘',exact:true}))
      await page.waitForURL(/#replay/);await page.locator('.casePage').first().waitFor()
      row.other=await state(page)
      await page.goto(asset,{waitUntil:'domcontentloaded'})
      await status('synced').waitFor();await title.waitFor()
      const ordinary=row.ordinary=await state(page)
      assert.notEqual(ordinary.key,row.open.key)
      assert.equal(ordinary.from,null)
      assert.equal(await back.count(),0)
      const prior=row.realPrevious=await preceding(page)
      assert.equal(prior.key,row.other.key)
      assert(new URL(prior.url).hash.startsWith('#replay'))
      await page.evaluate(old=>{
        history.replaceState({...history.state,tidalFrom:old},'',location.href)
      },row.open.from)
      await page.reload({waitUntil:'domcontentloaded'})
      await status('synced').waitFor();await title.waitFor()
      row.afterFreshDocument=await state(page)
      assertVisit(ordinary,row.afterFreshDocument)
      assert.notEqual(ordinary.doc,row.afterFreshDocument.doc)
      assert.deepEqual(row.afterFreshDocument.from,row.open.from)
      assert.deepEqual(await preceding(page),prior)
      assert.equal(await back.count(),0,'a stale factor cannot advertise returning Home from an unrelated slot')
      await photo('stale-context-not-rendered')
      row.outcome='copied-factor-with-real-replay-prior-rejected'
    }
    if(mode==='flow-control'){
      await click(page.locator('.etfPanel').getByRole('button',{name:'明细 ↗',exact:true}))
      await page.waitForURL(asset);await title.waitFor()
      row.flowArrival=await state(page)
      assert.equal(row.flowArrival.from,null)
      assert.equal(await back.count(),0)
      await page.goBack({waitUntil:'domcontentloaded'})
      await page.waitForURL(home);await settled(page)
      row.flowReturn=await state(page)
      assertVisit(row.start,row.flowReturn)
      assert.equal(row.flowReturn.active.tag,'BODY')
      row.outcome='same-etf-unowned-flow-does-not-borrow'
    }
    if(mode==='cancel'){
      row.previous=await state(page)
      await page.evaluate(expected=>{
        const cancel=event=>{
          if(event.destination.url!==expected || event.navigationType!=='push')return
          navigation.removeEventListener('navigate',cancel)
          event.preventDefault()
          Object.defineProperty(window,'factorCancelProof',{value:{trusted:event.isTrusted,canceled:event.defaultPrevented}})
        }
        navigation.addEventListener('navigate',cancel)
      },asset)
      await click(factor())
      const blocked=await page.evaluate(()=>window.factorCancelProof)
      assert(blocked?.trusted&&blocked.canceled,'cancel exactly one genuine native navigation')
      row.cancelled=await state(page)
      assertVisit(row.start,row.cancelled)
      assert.deepEqual(row.cancelled.spot,row.previous.spot,'do not discard the real earlier ticket')
      assert.equal(row.cancelled.active.y,row.previous.active.y,'do not scroll the reader on cancellation')
      await page.goForward({waitUntil:'domcontentloaded'})
      await page.waitForURL(asset);await title.waitFor()
      assertVisit(row.open,await state(page))
      await page.goBack({waitUntil:'domcontentloaded'})
      await page.waitForURL(home);await factor().waitFor();await settled(page)
      row.afterOldForward=await state(page)
      assertVisit(row.start,row.afterOldForward)
      assert.equal(row.afterOldForward.active.anchor,'home:factor:'+id)
      row.outcome='controlled-cancel-keeps-older-pair'
    }
    assert.deepEqual(row.pageErrors,[])
  } catch(error) {
    row.error=error.stack
    await photo('unexpected').catch(()=>{})
  } finally {
    hold=false
    release()
    row.activeDocumentEvents=await trace(page).catch(()=>[])
    await page.close()
  }
}
try {
  for(const width of [1440,390])
    for(const id of Object.keys(labels)){
      if(group==='all' || group==='core')
        for(const mode of ['native','reload-native',...(arm==='candidate'?['reload-site']:[]),...(id==='vix'?['keyboard']:[])])
          await observe(width,id,mode)
      if(group==='all' || group==='held'){
        await observe(width,id,'held')
        if(arm==='candidate'&&id==='us10y')await observe(width,id,'held-key')
      }
      if(arm==='candidate' && (group==='all' || group==='controls')){
        if(id==='vix') for(const mode of ['different-source','cancel','held-replaced','shared-address'])
          await observe(width,id,mode)
        if(id==='etf')await observe(width,id,'flow-control')
      }
      if(arm==='candidate' && id==='vix' && (group==='all' || group==='receipt'))
        for(const mode of ['receipt-transplant','receipt-entry','receipt-token'])await observe(width,id,mode)
    }
} finally {
  await browser.close()
  if(evidence)writeFileSync(evidence,JSON.stringify(receipt,null,2)+'\n')
  console.log(JSON.stringify({browser:receipt.browser,arm,html:receipt.html,cases:receipt.cases.map(c=>({width:c.width,
    id:c.id,mode:c.mode,outcome:c.outcome,sourceY:c.source?.y,backY:c.back?.active.y,
    focus:c.back?.active.tag,error:c.error||null}))},null,2))
}
assert(receipt.cases.length>0 && receipt.cases.every(c=>!c.error),'inspect preserved individual failures before another run')

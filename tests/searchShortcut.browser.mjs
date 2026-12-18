// Scoped Chromium proof for X07a/b, not the full browser gate. No physical
// close is blocked, fake trusted event dispatched, or native delay inserted.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'

const base='https://disketr.github.io/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd', home=base+'#home'+query
const store=process.env.TIDAL_NAV_STORE
assert(store,'provide the approved public fixture')
const data=new Map(['version','market','news','calendar','report'].map(key=>[key,readFileSync(join(store,key+'.json'))]))
const market=JSON.parse(data.get('market')), body=readFileSync(process.env.TIDAL_X07B_HTML||'public/index.html')
const arm=process.env.TIDAL_X07B_EXPECT||'candidate'
assert(['baseline','candidate'].includes(arm))
assert(market.series.sndk)
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const receipt={arm,html:sha(body),market:sha(data.get('market')),browser:browser.version(),cases:[]}
const state=page=>page.evaluate(()=>shortcutProof.read())
const trace=page=>page.evaluate(()=>shortcutProof.dump())
const frame=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
const closeDOM=page=>page.locator('dialog.searchDialog').waitFor({state:'detached'})

async function check(width) {
  const touch=width===390, page=await browser.newPage({viewport:{width,height:touch?844:1024},hasTouch:touch,isMobile:touch,locale:'zh-CN'})
  const click=el=>touch?el.tap():el.click()
  try{
    await page.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))
    await page.route('**/*',r=>{
      const u=new URL(r.request().url()), path=u.origin+u.pathname
      if(path===base)return r.fulfill({body,contentType:'text/html; charset=utf-8'})
      const key=path.startsWith(base+'store/')&&/^([a-z]+)\.json$/.exec(path.slice((base+'store/').length))?.[1]
      return key&&data.has(key)?r.fulfill({body:data.get(key),contentType:'application/json'}):r.abort()
    })
    await page.addInitScript(()=>{
      const tokens=new WeakMap(), log=[]
      let next=0
      const id=e=>{if(!e)return null;if(!tokens.has(e))tokens.set(e,++next);return tokens.get(e)}
      const read=()=>{
        const door=document.querySelector('dialog.searchDialog'), input=door?.querySelector('input'), active=document.activeElement
        return {dialog:id(door),open:!!door?.open,total:document.querySelectorAll('dialog[open]').length,
          input:id(input),text:input?.value,active:id(active),activeId:active?.id,tag:active?.tagName,
          name:active?.getAttribute('aria-label'),y:scrollY,path:location.hash,
          index:navigation.currentEntry?.index,slot:navigation.currentEntry?.key,entry:history.state?.tidalEntry}
      }
      for(const type of ['keydown','close','focusin'])document.addEventListener(type,event=>{
        if(type==='keydown'&&!/^(Escape|Tab|Enter|k)$/i.test(event.key))return
        if(type==='close'&&!event.target.matches?.('dialog.searchDialog'))return
        log.push({event,type,t:performance.now(),key:event.key,ctrl:event.ctrlKey,meta:event.metaKey,
          trusted:event.isTrusted,...read()})
      },true)
      window.shortcutProof={read,dump:()=>log.map(({event,...rest})=>({...rest,prevented:event.defaultPrevented}))}
    })
    await page.goto(home)
    await page.locator('.status[data-state=synced]').first().waitFor()
    const launcher=page.getByRole('button',{name:'搜索',exact:true})
    const dialog=page.getByRole('dialog',{name:'站内搜索',exact:true})
    const editor=dialog.getByRole('textbox',{name:'搜索资产、指标、新闻',exact:true})
    const anchor=await state(page)
    await click(launcher);await editor.waitFor();await page.keyboard.press('Escape');await closeDOM(page)
    for(const first of ['Control','Meta'])for(const second of ['Control','Meta']){
      const proof={width,first,second};receipt.cases.push(proof)
      await page.keyboard.press(first+'+k')
      await editor.waitFor()
      await page.keyboard.type('OldQuery8672')
      const previous=await state(page)
      const cursor=(await trace(page)).length
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'}) // visual/native close, not React DOM detach
      await page.keyboard.press(second+'+k')
      await frame(page)
      const actual=proof.state=await state(page)
      const log=proof.events=(await trace(page)).slice(cursor).filter(e=>e.type==='keydown')
      assert.equal(log.length,2)
      assert(log.every(e=>e.trusted))
      assert.equal(log[0].key,'Escape');assert.equal(log[1].key,'k')
      assert.equal(log[1].open,false)
      proof.gap=log[1].t-log[0].t
      proof.overlap=log[1].dialog===previous.dialog
      assert(log[1].prevented,'recognized bare shortcut does not fall through to the location bar')
      if(arm==='baseline'&&!actual.open&&proof.overlap){
        proof.outcome='old-window-physical-key-lost'
        await closeDOM(page)
        continue
      }
      assert(actual.open)
      proof.outcome='reopened'
      assert.equal(actual.total,1);assert.notEqual(actual.dialog,previous.dialog)
      assert.equal(actual.active,actual.input);assert.equal(actual.text,'')
      assert.equal(actual.slot,anchor.slot)
      await page.keyboard.type('MU');await page.keyboard.press(first+'+k')
      const same=await state(page)
      assert.equal(same.dialog,actual.dialog);assert.equal(same.text,'MU')
      await page.keyboard.press('Tab')
      assert.equal((await state(page)).name,'关闭搜索')
      await page.keyboard.press('Shift+Tab')
      assert.equal((await state(page)).active,actual.input)
      await page.keyboard.press('Escape');await closeDOM(page)
      assert.equal((await state(page)).activeId,'global-search')
    }
    if(arm==='baseline')return // old arm reports the physical race; candidate runs the guarded extras.
    const ctrl={width,kind:'focus/menu controls'};receipt.cases.push(ctrl)
    for(const chord of ['Control+Alt+k','Meta+Shift+k','Control+Meta+k']){
      const n=(await trace(page)).length
      await page.keyboard.press(chord)
      const received=(await trace(page)).slice(n).find(e=>e.key?.toLowerCase()==='k')
      assert(received?.trusted&&!received.prevented)
      assert.equal((await state(page)).total,0)
    }
    if(touch){
      await click(page.getByRole('button',{name:'打开菜单',exact:true}))
      const menu=page.getByRole('dialog',{name:'站点导航',exact:true})
      await menu.waitFor()
      for(const chord of ['Control+k','Meta+k']){
        await page.keyboard.press(chord)
        assert(await menu.isVisible())
        const shown=await state(page)
        assert(!shown.open&&shown.total===1)
      }
      await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'})
    }
    // Set genuinely ownerless focus with a real blank hit. At mobile the
    // footer is away from Chrome's enlarged header button touch targets.
    const ownerless=async()=>{
      const blank=page.locator(touch?'.viewport footer':'header.top')
      if(touch)await blank.scrollIntoViewIfNeeded()
      const point=await blank.evaluate((el,touch)=>{
        const r=el.getBoundingClientRect(), forbidden='button,a,input,textarea,select,[role=button],[tabindex]'
        const controls=touch?[...document.querySelectorAll(forbidden)].map(b=>b.getBoundingClientRect())
          .filter(b=>b.width&&b.height):[]
        for(let y=Math.ceil(r.top)+4;y<Math.min(r.bottom-4,innerHeight-4);y+=7)
          for(let x=Math.ceil(r.left)+4;x<Math.min(r.right-4,innerWidth-4);x+=8){
            if(touch&&controls.some(b=>Math.hypot(Math.max(b.left-x,x-b.right,0),Math.max(b.top-y,y-b.bottom,0))<24))continue
            const hit=document.elementFromPoint(x,y)
            if(hit&&el.contains(hit)&&!hit.closest(forbidden))return {x,y}
          }
      },touch)
      assert(point)
      if(touch)await page.touchscreen.tap(point.x,point.y);else await page.mouse.click(point.x,point.y)
      assert.equal((await state(page)).tag,'BODY')
    }
    for(const direction of ['Tab','Shift+Tab']){
      await ownerless()
      const before=await state(page)
      await page.keyboard.press('Meta+k');await editor.waitFor()
      const from=(await trace(page)).length
      await page.keyboard.press('Escape')
      await page.keyboard.press(direction)
      const keys=(await trace(page)).slice(from).filter(e=>e.type==='keydown')
      assert.deepEqual(keys.map(e=>e.key),['Escape','Tab'])
      const [escape,tab]=keys
      assert(escape.trusted&&tab.trusted&&tab.t-escape.t<50,'actual original rapid Tab gate; not a settled substitute')
      assert.equal(tab.activeId,'global-search')
      assert.equal(tab.y,before.y)
      assert.equal(tab.slot,before.slot)
      await closeDOM(page)
      receipt.cases.push({width,kind:'ownerless escape',direction,gap:tab.t-escape.t,tab})
    }
    await ownerless()
    await page.keyboard.press('Control+k');await editor.waitFor();await page.keyboard.type('SNDK')
    await dialog.locator('[data-search-target="asset/sndk"]').waitFor()
    await page.keyboard.press('Enter');await page.waitForURL(base+'#asset/sndk'+query)
    const heading=page.getByRole('heading',{name:market.series.sndk.name,exact:true})
    await heading.waitFor();await frame(page)
    assert(await heading.evaluate(el=>el===document.activeElement))
    ctrl.selected=await state(page)
    assert.equal(ctrl.selected.index,anchor.index+1)
    await page.goBack();await page.waitForURL(home)
    ctrl.back=await state(page)
    assert.equal(ctrl.back.slot,anchor.slot);assert.equal(ctrl.back.total,0)
  } finally {await page.close()}
}

try{
  for(const width of [1440,390])await check(width)
  assert(receipt.cases.some(e=>e.width===1440 && e.overlap),'desktop settled-only run is not a real rapid window proof')
  if(arm==='baseline')assert(receipt.cases.some(e=>e.width===1440&&e.outcome==='old-window-physical-key-lost'))
}finally{
  await browser.close()
  if(process.env.TIDAL_X07B_PROOF)writeFileSync(process.env.TIDAL_X07B_PROOF,JSON.stringify(receipt,null,2)+'\n')
  console.log(JSON.stringify(receipt,null,2))
}

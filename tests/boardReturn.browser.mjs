// TIDAL_NAV_STORE=/path/to/archive node --experimental-strip-types tests/boardReturn.browser.mjs
// Supply the five public snapshot JSON files (the default MU case needs the 68-series archive)
// and Playwright Chromium, or set CHROMIUM_PATH. Real keys, clicks and native Back are exercised
// against fixed data and a controlled clock, not a production deployment.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'

const base='https://disketr.github.io/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd', home=base+'#home'+query
const archive=process.env.TIDAL_NAV_STORE
assert(archive,'provide the approved frozen public store')
const inputs=new Map(['market','news','calendar','report','version'].map(key=>[key,readFileSync(join(archive,key+'.json'))]))
const market=JSON.parse(inputs.get('market'))
const symbols=(process.env.BOARD_RETURN_SYMBOLS || process.env.BOARD_RETURN_SYMBOL || 'mu').split(',')
const group=process.env.BOARD_RETURN_CASESET || 'all'
const arm=process.env.BOARD_RETURN_EXPECT || 'candidate'
assert(['baseline','candidate'].includes(arm))
for(const symbol of symbols)assert(market.series[symbol]?.points?.length>1,'test the named observed series: '+symbol)
const html=readFileSync(process.env.BOARD_RETURN_HTML || 'public/index.html')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
const receipt={arm,html:sha(html),entry:home,browser:browser.version(),symbols,group,cases:[],
  input:Object.fromEntries([...inputs].map(([k,v])=>[k,sha(v)]))}
const state=page=>page.evaluate(()=>boardReturnProof.read())
const trace=page=>page.evaluate(()=>boardReturnProof.events)
const paint=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
const sameVisit=(a,b)=>{for(const key of ['path','key','index','entry'])assert.equal(a[key],b[key],key)}
const prefs=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('tidal-macro:dashboard')))

async function scenario(width,mode,symbol) {
  const touch=width===390
  const page=await browser.newPage({viewport:{width,height:touch?844:1024},isMobile:touch,hasTouch:touch,locale:'zh-CN'})
  page.setDefaultTimeout(8000)
  const result={width,mode,symbol,reads:[]}, errors=[]
  receipt.cases.push(result)
  page.on('pageerror',error=>errors.push(error.message))
  let hold=false, requested=false, release
  const gate=new Promise(r=>release=r)
  try{
    await page.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))
    await page.route('**/*',async request=>{
      const url=new URL(request.request().url()), path=url.origin+url.pathname
      if(path===base)return request.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const key=path.startsWith(base+'store/') && /^([a-z]+)\.json$/.exec(path.slice((base+'store/').length))?.[1]
      if(key==='market' && hold){requested=true;await gate}
      return key&&inputs.has(key)?request.fulfill({body:inputs.get(key),contentType:'application/json'}):request.abort()
    })
    await page.addInitScript(()=>{
      const ids=new WeakMap(), events=[]
      let count=0
      const id=node=>{if(!node)return null;if(!ids.has(node))ids.set(node,++count);return ids.get(node)}
      function read(){
        const e=document.activeElement, rect=e?.getBoundingClientRect(), nav=navigation.currentEntry
        const header=document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0
        const hit=rect && document.elementFromPoint((rect.left+rect.right)/2,(rect.top+rect.bottom)/2)
        const tile=e?.closest('.tile')
        return {path:location.hash,key:nav?.key,index:nav?.index,entry:history.state?.tidalEntry,
          from:history.state?.tidalFrom?.entry,ui:document.querySelector('header.top .status')?.dataset.state,
          node:id(e),tag:e?.tagName,name:e?.getAttribute('aria-label')||e?.textContent?.trim().slice(0,70),
          asset:e?.dataset.asset,tile:tile?.querySelector('[data-asset]')?.dataset.asset,anchor:e?.dataset.return,
          y:scrollY,top:rect?.top,bottom:rect?.bottom,header,height:innerHeight,visible:!!(hit&&e!==document.body&&e.contains(hit))}
      }
      for(const type of ['keydown','focusin'])document.addEventListener(type,event=>{
        if(type==='keydown' && !['Tab','Enter'].includes(event.key))return
        events.push({type,keyDown:event.key,shift:event.shiftKey,trusted:event.isTrusted,t:performance.now(),...read()})
      },true)
      document.addEventListener('click',event=>{
        const target=event.target.closest?.('button.tileOpen[data-asset]')
        if(target){
          const {top,bottom}=target.getBoundingClientRect()
          events.push({type:'tileActivation',asset:target.dataset.asset,trusted:event.isTrusted,
            top,bottom,y:scrollY,t:performance.now()})
        }
      },true)
      window.boardReturnProof={read,events}
    })
    const click=el=>touch?el.tap():el.click()
    const status=page.locator('header.top .status')
    await page.goto(home)
    await page.locator('header.top .status[data-state=synced]').waitFor()
    const board=page.getByRole('region',{name:/全球行情.*我的看板/})
    await click(board.getByRole('button',{name:'自定义看板',exact:true}))
    await click(board.getByRole('button',{name:'全部隐藏',exact:true}))
    for(const key of [symbol,'gold'])await click(board.locator('[data-add="'+key+'"]'))
    await click(board.getByRole('button',{name:'保存看板',exact:true}))
    result.saved=await prefs(page)
    assert.deepEqual(result.saved,{version:1,cards:[symbol,'gold'],pinned:[],days:90})
    const tile=board.locator('button.tileOpen[data-asset="'+symbol+'"]')
    const sign=result.source=await state(page)
    assert.equal(sign.path,'#home'+query)
    if(mode==='loaded-site'){
      for(let i=0;i<20 && !(await tile.evaluate(el=>el===document.activeElement));i++)await page.keyboard.press('Tab')
      assert(await tile.evaluate(el=>el===document.activeElement),'real Tab selects the actual configured tile')
      await page.keyboard.press('Enter')
    }else await click(tile)
    await page.waitForURL(base+'#asset/'+symbol+query)
    assert(!page.url().includes('board-tile'))
    result.sourceActivation=(await trace(page)).filter(e=>e.type==='tileActivation').at(-1)
    assert(result.sourceActivation?.trusted && result.sourceActivation.asset===symbol,'actual trusted activation of the exact card')
    result.detail=await state(page)
    const pending=mode.startsWith('held')
    if(pending){
      hold=true
      await page.reload({waitUntil:'domcontentloaded'})
      await page.locator('header.top .status[data-state=pending]').waitFor()
    }else await page.getByRole('heading',{name:market.series[symbol].name,exact:true}).waitFor()
    const method=mode==='loaded-site'?'site':'native'
    const backToBoard=page.getByRole('button',{name:'← 返回市场总览',exact:true})
    result.contextLink=await backToBoard.count()
    if(arm==='candidate'){
      assert.equal(result.detail.from,sign.entry,'exact at source')
      assert.equal(result.contextLink,1)
    }
    if(method==='site' && arm==='candidate')await click(backToBoard)
    else await page.goBack({waitUntil:'domcontentloaded'})
    await page.waitForURL(home)
    if(pending){
      await page.locator('.viewport .deskPending').waitFor()
      assert.equal(await board.count(),0,'Home defers mounting the entire custom board during a real initial read')
    }else await board.waitFor()
    await paint(page)
    const back=result.beforeRelease=await state(page)
    sameVisit(back,sign)
    if(pending){
      assert(requested,'candidate received genuine withheld market request')
      assert.equal(await status.getAttribute('data-state'),'pending','still pending at first interaction')
      assert.equal(await tile.count(),0,'no live card can claim focus before the market observation is available')
      result.pendingPrefs=await prefs(page)
      assert.deepEqual(result.pendingPrefs,result.saved,'reload preserved the actual local board order')
      assert.notEqual(back.asset,symbol)
      if(mode==='held-tab'){
        const start=(await trace(page)).length
        await page.keyboard.press('Tab')
        const keys=(await trace(page)).slice(start).filter(e=>e.type==='keydown')
        assert(keys.some(e=>e.keyDown==='Tab'&&e.trusted),'physical Tab while still pending')
        result.firstTab=keys.find(e=>e.keyDown==='Tab'&&e.trusted)
        assert.equal(result.firstTab.ui,'pending')
        result.afterTab=await state(page)
        assert.notEqual(result.afterTab.asset,symbol)
      }
      release()
      await page.locator('header.top .status[data-state=synced]').waitFor()
      await tile.waitFor()
      await paint(page)
    }
    const actual=result.returned=await state(page)
    sameVisit(actual,sign)
    if(mode==='held-tab'){
      assert.notEqual(actual.asset,symbol)
      assert.equal(actual.node,result.afterTab.node,'late data must not steal an already chosen focus')
      assert.equal(actual.tag,result.afterTab.tag)
      assert.equal(actual.name,result.afterTab.name)
      assert.deepEqual(await prefs(page),result.saved)
      result.outcome='reader-kept'
    }else if(arm==='baseline'){
      assert.notEqual(actual.asset,symbol,'observed old Back must reproduce lack of tile focus')
      result.outcome='old-return-without-tile-focus'
    }else{
      assert.equal(actual.asset,symbol)
      assert.equal(actual.anchor,'board-tile:'+symbol)
      assert(actual.visible)
      assert(actual.top>=actual.header && actual.bottom<=actual.height,'whole originating card is in reach, not just its center')
      result.readingMovement=actual.top-result.sourceActivation.top
      assert.deepEqual(await prefs(page),result.saved,'the saved board survives native returns or reload')
      result.outcome='focused'
      if(!pending){
        const start=(await trace(page)).length
        await page.keyboard.press('Tab')
        const keys=(await trace(page)).slice(start).filter(e=>e.type==='keydown')
        assert.equal(keys[0]?.asset,symbol,'the first physical Tab starts at the real card')
        assert(keys[0]?.trusted)
        const next=result.next=await state(page)
        assert.equal(next.tag,'SUMMARY')
        assert.equal(next.tile,symbol,'continues to this quote source, not a header menu')
        await page.keyboard.press('Shift+Tab')
        assert.equal((await state(page)).asset,symbol)
        await click(board.locator('.boardHint button'))
        await page.waitForURL(url=>url.hash.startsWith('#cross'))
        await page.goBack();await page.waitForURL(home);await paint(page)
        const other=result.afterUnrelatedBack=await state(page)
        sameVisit(other,sign)
        assert.notEqual(other.asset,symbol,'cross-market shortcut may not borrow the older tile anchor')
      }
    }
    assert.deepEqual(errors,[])
  } catch(error){
    result.error=error.stack
    throw error
  } finally {
    release()
    result.trace=await trace(page).catch(()=>[])
    await page.close()
  }
}

try{
  for(const width of [1440,390]){
    const modes=group==='matrix'?['loaded-native']:arm==='baseline'?['loaded-native','held-idle','held-tab']:
      ['loaded-native','loaded-site','held-idle','held-tab']
    for(const symbol of symbols)for(const mode of modes){
      if(group==='loaded' && mode.startsWith('held'))continue
      if(group==='held' && !mode.startsWith('held'))continue
      await scenario(width,mode,symbol)
    }
  }
}finally{
  await browser.close()
  if(process.env.BOARD_RETURN_PROOF)writeFileSync(process.env.BOARD_RETURN_PROOF,JSON.stringify(receipt,null,2)+'\n')
  console.log(JSON.stringify(receipt,null,2))
}

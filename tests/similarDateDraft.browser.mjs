import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {analogs} from '../ui/analogs.js'
import {readMarketSeries} from '../ui/market.js'
import {storeFixture} from './storeFixture.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const day=86400000,iso=t=>new Date(t).toISOString()
const paint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
const route='#replay/similar?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const locator='.matchQuery input[name="date"]'
const fixed='2026-09-30'

// Deterministic in-browser refresh. Only this test gets simulated new BTC
// closes and a coherent late publication; no fixture ever reaches a site or
// a checked-in public store. Separately exercised with original #308 bytes.
export async function checkSimilarDateDraft(browser,base,publication,widths=[1440,390]) {
  const warm=JSON.parse(readFileSync('public/store/market.json'))
  const btc=warm.series.btc,last=Date.parse(btc.points.at(-1)[0])
  for(let d=1;d<=5;d++)btc.points.push([iso(last+day*d).slice(0,10),btc.points.at(-1)[1]+100*d])
  const now=last+6*day+4*3600000
  warm.asOf=iso(now-999)
  btc.asOf=iso(now-4000)
  btc.retrievedAt=iso(now-2000)
  const late=storeFixture(publication),early=storeFixture(publication)
  late.setBuilt(iso(now));late.set('market',warm)
  const latest=analogs(readMarketSeries(warm),now+1000,{btcOnly:true}).target?.date
  const joint=analogs(readMarketSeries(warm),now+1000,{}).target?.date || ''
  assert.equal(latest,iso(last+5*day).slice(0,10))

  for(const width of widths) for(const kind of ['draft','focused','idle','pinned']){
    const touch=width===390,context=await browser.newContext({viewport:{width,height:touch?844:1024},
      isMobile:touch,hasTouch:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
    let publish=false,held
    let unblock,announce
    const gate=new Promise(resolve=>{unblock=resolve}),blocked=new Promise(resolve=>{announce=resolve})
    await context.route('**/*',async r=>{
      const u=new URL(r.request().url()),home=new URL(base)
      if(u.origin!==home.origin || !u.pathname.startsWith(home.pathname))return r.abort()
      const file=u.pathname.slice(home.pathname.length)
      if(!file||file==='index.html')return r.continue()
      const name=/^store\/(market|news|calendar|report|version)\.json$/.exec(file)?.[1]
      if(!name)return r.abort()
      if(publish && name==='version' && !held){held=r.request().url();announce();await gate}
      return (publish?late:early).fulfill(r,name)
    })
    await context.addInitScript(()=>{
      window.matchDateInputEvents=[]
      for(const type of ['pointerdown','keydown','input'])addEventListener(type,e=>{
        if(e.target instanceof HTMLInputElement && e.target.name==='date')
          matchDateInputEvents.push({type,trusted:e.isTrusted,pointer:e.pointerType,key:e.key,value:e.target.value})
      },true)
    })
    const p=await context.newPage()
    p.setDefaultTimeout(7000)
    const errors=[];p.on('pageerror',e=>errors.push(e.message))
    const field=p.locator(locator),button=name=>p.locator('.matchQuery').getByRole('button',{name,exact:true})
    const opener=()=>p.locator('.matchQuery button[data-return="similar-replay-fallback"]')
    const ready=()=>p.locator('header.top .status[data-state="synced"]').waitFor()
    const press=loc=>touch?loc.tap():loc.click()
    const value=()=>field.inputValue()
    const focused=()=>field.evaluate(e=>e===document.activeElement)
    const visit=()=>p.evaluate(()=>[history.state?.tidalEntry,navigation.currentEntry?.key,location.hash])
    const anchor=date=>p.locator('.matchAnchor').filter({hasText:date}).waitFor()
    const expected=route+(kind==='pinned'?'&date='+fixed:'')+'&mode=btc'
    async function edit(makeDraft) {
      const pos={position:{x:15,y:12}}
      if(touch)await field.tap(pos); else await field.click(pos)
      assert(await focused())
      const prior=await value()
      if(makeDraft){
        const n=await p.evaluate(()=>matchDateInputEvents.length)
        await p.keyboard.press('ArrowDown')
        const events=await p.evaluate(i=>matchDateInputEvents.slice(i),n)
        assert(events.some(e=>e.trusted&&e.type==='keydown'&&e.key==='ArrowDown'),JSON.stringify(events))
        assert(events.some(e=>e.trusted&&e.type==='input'),JSON.stringify(events))
        assert.notEqual(await value(),prior,'native segment really changed before the late fixture')
      }
      return value()
    }
    try{
      await p.clock.setFixedTime(now+1000)
      await p.goto(base+expected);await ready()
      await press(opener())
      await p.waitForURL(base+'#replay?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd')
      publish=true
      await p.reload({waitUntil:'domcontentloaded'})
      // Await proof the native browser has requested version, not a timed
      // assumption. Keep a limit so test setup can't hide a dead request.
      let guard
      try{await Promise.race([blocked,new Promise((_,reject)=>{guard=setTimeout(()=>reject(Error('store version did not enter the delay gate')),6000)})])}
      finally{clearTimeout(guard)}
      await p.goBack({waitUntil:'commit'});await p.waitForURL(base+expected)
      await field.waitFor()
      const source=await visit(),before=await value()
      if(kind==='pinned')assert.equal(before,fixed)
      else assert(before && before!==latest,'must see an actual older fallback default before release')
      const draft=kind==='idle'?before:await edit(kind==='draft')
      await field.evaluate(el=>{window.dateNodeBeforeRefresh=el})
      const reply=p.waitForResponse(r=>r.url()===held && r.status()===200)
      unblock()
      assert.equal(sha(await (await reply).body()),sha(late.body('version')))
      await ready();await anchor(kind==='pinned'?fixed:latest);await paint(p)
      assert.deepEqual(await visit(),source)
      assert(await field.evaluate(el=>window.dateNodeBeforeRefresh===el && el.isConnected),'same native input must survive the source refresh')
      assert.equal(await value(),kind==='idle'?latest:draft)
      assert.equal(await focused(),kind!=='idle','only actual editing retains focus; refresh may not steal it')
      if(kind==='focused'){
        // Just focusing, without editing, does not freeze the next default
        // after the reader leaves the field.
        for(let i=0;i<6&&await focused();i++)await p.keyboard.press('Tab')
        assert(!await focused());assert.equal(await value(),latest)
      }
      if(kind==='draft'){
        // Leaving the date segments for the actual submit control is not
        // cancellation. This is the keyboard continuation after the native
        // Back / late source update, then real form submission.
        for(let i=0;i<6&&await focused();i++)await p.keyboard.press('Tab')
        assert(!await focused());assert.equal(await value(),draft)
        await press(button('按此日匹配'))
        assert.equal(new URLSearchParams(new URL(p.url()).hash.split('?')[1]).get('date'),draft)
        assert.equal(await value(),draft)
        await edit(true);await press(button('最近完整日'))
        assert.equal(p.url(),base+route+'&mode=btc');assert.equal(await value(),latest)
        await edit(true);await press(button('最近完整日'))
        assert.equal(await value(),latest,'the same unpinned route also explicitly discards a draft')
        await edit(true);await press(button('BTC 与美股'))
        assert.equal(p.url(),base+route);assert.equal(await value(),joint)
        await press(button('仅 BTC'))
        assert.equal(await value(),latest)
        await edit(true);await press(opener())
        await p.waitForURL(base+'#replay?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd')
        await p.goBack({waitUntil:'commit'})
        await p.waitForURL(base+route+'&mode=btc')
        assert.equal(await value(),latest,'draft was not saved across a different route visit')
        assert(await opener().evaluate(e=>e===document.activeElement),'existing #65 source focus remains')
      }
      assert.deepEqual(errors,[])
      console.log(width+'px OK · similar date '+kind+' · real browser delayed version and native visit')
    }finally{unblock();await context.close()}
  }
}

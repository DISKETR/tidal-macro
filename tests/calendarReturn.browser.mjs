import assert from 'node:assert/strict'

const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const row=(p,id)=>p.locator('.agenda article[data-event="'+id+'"]')
const settle=p=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
const entry=p=>p.evaluate(()=>history.state?.tidalEntry)
async function current(p,control) {
  return control.evaluate(e=>{
    const b=e.getBoundingClientRect(), header=document.querySelector('header.top').getBoundingClientRect().bottom
    return {focus:e===document.activeElement,active:document.activeElement.tagName,
      actionable:e.matches('button:not([disabled])'),inside:b.top>=header-1&&b.bottom<=innerHeight+1&&
        e.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))}
  })
}
async function returnFocus(p,control,label) {
  await control.waitFor()
  await settle(p)
  const s=await current(p,control)
  assert(s.focus&&s.actionable&&s.inside,label+': '+JSON.stringify(s))
}
const compatibleClock=Date.parse('2026-12-18T07:00:00Z')

export async function checkCalendarReturn(browser,base,clock,options={}) {
  const {widths=[1440,390],slots=['wide','num'],noNavigationAPI=false,
    nativeMode=noNavigationAPI?'absent':'standard',onlyCompatibility=false,onCheck=n=>console.log(n)}=options
  for (const width of widths) {
    const touch=width===390
    const p=await browser.newPage({viewport:{width,height:touch?844:1024},isMobile:touch,hasTouch:touch})
    p.setDefaultTimeout(9000)
    const issues=[]
    p.on('pageerror',e=>issues.push(String(e)))
    const button=name=>p.getByRole('button',{name,exact:true})
    const safeURL=route=>base+'#'+route+query
    const where=async route=>p.waitForURL(safeURL(route))
    const fresh=async route=>{
      // The repository's browser fixture serves exact file paths. A real
      // document transition does not need an unrelated local-server query.
      await p.goto('about:blank')
      await p.goto(safeURL(route))
      await where(route)
    }
    const observation=async(control,label)=>{
      await control.waitFor()
      const start=await p.evaluate(()=>window.calendarReturnEvents.length)
      if (touch) await control.tap()
      else await control.press('Enter')
      const events=await p.evaluate(start=>window.calendarReturnEvents.slice(start),start)
      const expected=touch?'pointerdown':'keydown'
      assert(events.some(e=>e.trusted && e.type===expected && (touch ? e.pointer==='touch' : e.key==='Enter')),label)
      assert(events.some(e=>e.type==='click'&&e.trusted),label+' did not activate')
    }
    const historyTab=()=>button('历史回放')
    const stars=()=>p.getByRole('combobox',{name:'重要程度'})
    const verifyPast=async()=>{assert.equal(await historyTab().getAttribute('aria-pressed'),'true');assert.equal(await stars().inputValue(),'3')}

    try {
      // Controlled fixture only: no external links or real provider calls.
      await p.route('https://**/*',r=>r.abort())
      await p.clock.setFixedTime(new Date(Math.max(compatibleClock,clock+300000)))
      await p.addInitScript(mode=>{
        if (mode==='absent') Object.defineProperty(window,'navigation',{value:undefined,configurable:true})
        if (['entry-missing','mixed','late-loss'].includes(mode)) {
          const nav=window.navigation
          if (!nav) throw Error('compatibility test needs Chromium Navigation API')
          const read=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(nav),'currentEntry').get.bind(nav)
          Object.defineProperty(nav,'currentEntry',{configurable:true,get:()=>{
            if (mode==='entry-missing' || window.calendarReturnLoseNative) return null
            const entry=read()
            return mode==='mixed' && entry ? {key:null,index:entry.index} : entry
          }})
        }
        window.calendarReturnEvents=[]
        for (const type of ['pointerdown','keydown','click']) addEventListener(type,e=>{
          window.calendarReturnEvents.push({type,trusted:e.isTrusted,pointer:e.pointerType,key:e.key})
        },true)
      },nativeMode)
      await p.goto(safeURL('calendar'))
      await where('calendar')
      await observation(historyTab(),'calendar selects real past tab')
      await stars().selectOption('3')
      await verifyPast()
      const origin=await entry(p)
      assert(origin)
      for (const slot of onlyCompatibility ? [] : slots) {
        const action=row(p,'xm').locator('button.'+slot)
        await observation(action,'original xm '+slot)
        await where('calendar/xm')
        await row(p,'xm').locator('.scheduleDetail').getByRole('heading',{name:'美国进出口价格指数'}).waitFor()
        const target=await entry(p)
        assert.notEqual(origin,target)
        assert.equal(await stars().inputValue(),'3')
        assert.equal(await row(p,'xm').locator('time').getAttribute('datetime'),'2026-12-17T13:30Z')
        await p.goBack()
        await where('calendar')
        assert.equal(await entry(p),origin)
        await verifyPast()
        await returnFocus(p,action,'xm exact '+slot+' Back')
        if(!touch){
          await p.keyboard.press(slot==='wide'?'Tab':'Shift+Tab')
          await returnFocus(p,row(p,'xm').locator(slot==='wide'?'.num':'.wide'),'native next/previous control')
        }
        await p.goForward()
        await where('calendar/xm')
        assert.equal(await entry(p),target)
        await row(p,'xm').locator('.scheduleDetail').waitFor()
        // Forward owns the detail and its heading, not a second source return.
        await returnFocus(p,row(p,'xm').locator('.wide'),'Forward uses destination title')
        await p.goBack()
        await where('calendar')
        await returnFocus(p,action,'xm exact '+slot+' second Back')
        onCheck(width+' '+slot+' exact Back/Forward and filter')
      }

      for (const [slot,path] of onlyCompatibility ? [['num','explicit']] : [['wide','native'],['num','explicit']]) {
        const control=row(p,'nov26').locator('button.'+slot)
        await observation(control,'ordinary CPI replay '+slot)
        await where('replay/nov26')
        await p.locator('.caseHeader').waitFor()
        if(path==='explicit') {
          const replayEntry=await entry(p)
          if (nativeMode==='late-loss') await p.evaluate(()=>{window.calendarReturnLoseNative=true})
          const info=await p.evaluate(()=>({hasAPI:!!window.navigation,
            rawEntry:!!window.navigation?.currentEntry,key:window.navigation?.currentEntry?.key ?? null,
            index:window.navigation?.currentEntry?.index ?? null}))
          if(nativeMode==='absent') assert(!info.hasAPI)
          if(nativeMode==='entry-missing'||nativeMode==='late-loss') assert(info.hasAPI&&!info.rawEntry)
          if(nativeMode==='mixed') assert(info.hasAPI&&info.rawEntry&&info.key===null&&Number.isInteger(info.index))
          await observation(p.getByRole('button',{name:/^返回日历/}),'existing explicit replay return')
          if (nativeMode==='mixed'||nativeMode==='late-loss') {
            await where('calendar/nov26')
            const fallback=await entry(p)
            assert(fallback && fallback!==replayEntry && fallback!==origin,
              'partial/native-proof loss must preserve fallback without claiming original entry')
            assert.equal(await p.evaluate(()=>history.state?.tidalFrom?.calendar),undefined)
            onCheck(width+' '+nativeMode+' correctly refuses the original-entry claim')
            continue
          }
        } else await p.goBack()
        await where('calendar')
        assert.equal(await entry(p),origin,'reuse original visit, not a lookalike Calendar')
        await verifyPast()
        await returnFocus(p,control,'ordinary CPI replay '+slot+' '+path+' exact return')
        onCheck(width+' replay '+path+' returned to exact '+slot+' ('+nativeMode+')')
      }
      if(onlyCompatibility){
        assert.deepEqual(issues,[])
        continue
      }

      await p.reload()
      await where('calendar')
      await row(p,'nov26').locator('.num').waitFor()
      await settle(p)
      assert.equal((await current(p,row(p,'nov26').locator('.num'))).focus,false,'reload must not replay an older return')
      if (touch) await observation(button('打开菜单'),'ordinary public navigation with an old calendar marker')
      await observation(p.getByRole('navigation',{name:'主要导航'}).getByRole('button',{name:'数据与来源',exact:true}),
        'leave calendar by an unrelated navigation control')
      await where('sources')
      await p.goBack()
      await where('calendar')
      await verifyPast()
      await settle(p)
      assert.equal((await current(p,row(p,'nov26').locator('.num'))).focus,false,
        'Back from another module must not claim an older calendar return')
      // A new document with a public deep link cannot invent an invoking row.
      await fresh('replay/nov26')
      const direct=await entry(p)
      assert.equal(await p.evaluate(()=>history.state?.tidalFrom),undefined)
      await observation(p.getByRole('button',{name:/^返回日历/}),'direct replay keeps ordinary calendar link')
      await where('calendar/nov26')
      assert.notEqual(await entry(p),direct)
      assert.equal(await p.evaluate(()=>history.state?.tidalFrom?.calendar),undefined)

      await p.goto(safeURL('home'))
      await where('home')
      const compact=p.locator('.agenda article button.num').first()
      const compactId=await compact.getAttribute('id')
      assert.match(compactId,/^timing-/)
      await observation(compact,'retain original compact trigger')
      await where('calendar/'+compactId.slice(7))
      await p.goBack()
      await where('home')
      await returnFocus(p,p.locator('#'+compactId),'compact exact original target, independent source')
      assert.deepEqual(issues,[])
      onCheck(width+' direct/reload guards + retained compact control')
    } finally { await p.close() }
  }
}

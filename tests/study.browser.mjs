import assert from 'node:assert/strict'
import {atlas} from '../content/atlas.ts'
import study from '../content/study-cases.json' with {type:'json'}

export async function checkStudy(browser,base) {
  const page=await browser.newPage({viewport:{width:320,height:280},isMobile:true,hasTouch:true})
  page.setDefaultTimeout(12000)
  const errors=[],external=[]
  page.on('pageerror',err=>errors.push(err.message))
  const key='macro-study.v1'
  const progress={passed:[0],checks:['existing'],notes:{'2026-01-02':'local fixture only'},course:1}
  const query='?days=30&assets=btc%2Cgold%2Cusd&hidden=gold'
  const section=page.getByRole('region',{name:'熬鹰 · 公开案例'})
  const tab=name=>page.getByRole('group',{name:'学习栏目'}).getByRole('button',{name,exact:true})
  const stored=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key)
  const visible=async target=>{
    assert(await target.evaluate(async el=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
      const b=el.getBoundingClientRect()
      return el===document.activeElement && b.height>=44 && b.top>=document.querySelector('.top').getBoundingClientRect().bottom &&
        b.bottom<=innerHeight && el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))
    }),String(target))
  }
  try {
    await page.route('https://**/*',r=>{external.push(r.request().url());return r.abort()})
    await page.addInitScript(({key,progress})=>{
      if (!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify(progress))
    },{key,progress})
    await page.goto(base+'#learn'+query)
    await page.locator('.lr-lesson[aria-pressed=true]').filter({hasText:'02'}).waitFor()
    await tab('熬鹰案例').tap()
    await section.waitFor()
    assert.equal(page.url(),base+'#learn/cases'+query)
    assert.equal(await tab('熬鹰案例').getAttribute('aria-pressed'),'true')
    assert.match(await section.innerText(),/本人公开自述，不是已独立核验的成交/)
    assert.doesNotMatch(await section.innerText(),/local fixture only/)
    assert.equal(await section.locator('article').count(),study.cases.length)
    assert.equal(await section.locator('img,iframe,video,audio,form').count(),0)
    const links=section.getByRole('link')
    assert.deepEqual(await links.evaluateAll(all=>all.map(a=>a.href)),[study.profile,...study.cases.map(c=>c.source)])
    assert(await links.evaluateAll(all=>all.every(a=>a.target==='_blank' && a.relList.contains('noreferrer'))))
    for(const [i,row] of study.cases.entries()) {
      const item=section.locator('article').nth(i)
      const summary=item.locator('summary')
      const text=await item.innerText()
      assert(text.includes(row.summary) && text.includes(row.exercise.question))
      assert(!text.includes(row.exercise.answer))
      await summary.tap()
      assert((await item.innerText()).includes(row.exercise.answer))
    }
    for(const width of [1440,768,390,320]) {
      await page.setViewportSize({width,height:width===320?280:900})
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
        [...document.querySelectorAll('.publicStudy,.publicStudy *,.lr-tabs,.lr-tabs button')].every(
          el=>!el.clientWidth || el.scrollWidth<=el.clientWidth+1)),width+'px')
    }
    await tab('研究笔记').focus()
    const targets=section.locator('a,summary')
    for(let i=0;i<7;i++) {
      await page.keyboard.press('Tab')
      await visible(targets.nth(i))
    }
    for(let i=5;i>=0;i--) {
      await page.keyboard.press('Shift+Tab')
      await visible(targets.nth(i))
    }
    await page.goBack()
    await page.locator('.lr-lesson[aria-pressed=true]').filter({hasText:'02'}).waitFor()
    await page.goForward()
    await section.waitFor()
    await page.reload()
    await section.waitFor()
    assert.deepEqual(await stored(),progress)
    await tab('研究笔记').tap()
    await page.locator('.lr-saved').filter({hasText:'2026-01-02'}).tap()
    assert.equal(await page.locator('.learning textarea').inputValue(),progress.notes['2026-01-02'])
    await page.locator('.learning textarea').fill('edited fixture')
    await tab('熬鹰案例').tap()
    await section.waitFor()
    await tab('观察清单').tap()
    const checks=page.locator('.lr-checks')
    await checks.waitFor()
    const destinations=checks.locator('.lr-step').getByRole('button',{name:/^查看/})
    assert.equal(await destinations.count(),12)
    assert.equal(new Set(await destinations.allTextContents()).size,12)
    const targetsForStudy=['calendar','us2y','oi','crowded','liquidity','claims','etf','expiry',
      'corepce','jobs','fedwatch','notes']
    for(const width of [1440,390]) {
      await page.setViewportSize({width,height:width===390?844:936})
      for(const [i,id] of targetsForStudy.entries()) {
        const isCalendar=id==='calendar',isNotes=id==='notes'
        const label=isCalendar?'查看经济日历':isNotes?'查看历史研究笔记':'查看'+atlas.find(metric=>metric.id===id).name
        assert.equal((await destinations.nth(i).innerText()).trim(),label+' ↗')
        await destinations.nth(i).tap()
        const target=isCalendar?'calendar':isNotes?'learn/notes':'atlas/'+id
        await page.waitForURL(base+'#'+target+query)
        if (isCalendar) await page.locator('.agenda').waitFor()
        else if (isNotes) await page.locator('.lr-saved').filter({hasText:'2026-01-02'}).waitFor()
        else await page.locator('.atlas section').getByRole('heading',{name:atlas.find(metric=>metric.id===id).name,exact:true}).first().waitFor()
        if (isNotes && width===390) break
        await page.goBack()
        await tab('观察清单').tap()
      }
    }
    await tab('反常行情').tap()
    await page.getByText('当价格没有按预想走').waitFor()
    const firstFaq=page.locator('.learning .lr-faq').first()
    assert.equal(await firstFaq.locator('[aria-expanded]').getAttribute('aria-expanded'),'false')
    assert.equal(await firstFaq.locator('.lr-explanation').count(),0)
    const writeReason=firstFaq.getByRole('button',{name:'写下我的解释'})
    assert(await writeReason.isVisible())
    const question=await firstFaq.locator('[aria-expanded]').evaluate(el=>
      [...el.childNodes].filter(node=>node.nodeType===3).map(node=>node.textContent.trim()).join(''))
    assert(question)
    await writeReason.tap()
    await page.waitForURL(base+'#learn/notes'+query)
    await page.locator('.learning textarea').waitFor()
    assert((await page.locator('.learning h3').last().innerText()).includes(question))
    await page.goBack()
    await tab('反常行情').tap()
    assert.equal(await firstFaq.locator('[aria-expanded]').getAttribute('aria-expanded'),'false')
    await firstFaq.locator('[aria-expanded]').tap()
    assert.match(await firstFaq.locator('.lr-explanation').innerText(),/信用危机/)
    await firstFaq.locator('.lr-explanation').getByRole('button',{name:/^查看/}).tap()
    await page.waitForURL(base+'#atlas/fed'+query)
    await page.locator('.atlas').waitFor()
    await page.goBack()
    await tab('学习路径').tap()
    await page.locator('.lr-lesson[aria-pressed=true]').filter({hasText:'02'}).waitFor()
    assert.deepEqual(await stored(),{...progress,notes:{'2026-01-02':'edited fixture'}})
    assert.deepEqual(external,[])
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320–1440px OK · public cases, sources, focus, Back, refresh and local study state')
  } finally { await page.close() }
}

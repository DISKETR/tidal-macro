import {showGraphTopics} from './graphTopic.mjs'
import assert from 'node:assert/strict'
import {traversalKey} from './linkTraversal.mjs'
import {atlas} from '../content/atlas.ts'
import study from '../content/study-cases.json' with {type:'json'}

const visit=page=>page.evaluate(()=>({url:location.href,entry:history.state?.tidalEntry,
  key:window.navigation?.currentEntry?.key??null}))
async function returnStudy(page,original,source,back=()=>page.goBack()) {
  assert(original.entry)
  await back()
  await page.waitForURL(original.url)
  assert.deepEqual(await visit(page),original)
  await source.waitFor()
  const target=await source.elementHandle()
  try {
    await page.waitForFunction(el=>{
      if (el!==document.activeElement) return false
      const rect=el.getBoundingClientRect()
      const sticky=document.querySelector('header.top').getBoundingClientRect().bottom
      const center=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)
      return rect.top>=sticky-1 && rect.bottom<=innerHeight+1 && el.contains(center)
    },target)
  } finally {await target.dispose()}
}

export async function checkStudy(browser,base) {
  const options={viewport:{width:320,height:280},isMobile:true,hasTouch:true}
  const linkKey=await traversalKey(browser,options,'link')
  const page=await browser.newPage(options)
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
      await page.keyboard.press(linkKey)
      await visible(targets.nth(i))
    }
    for(let i=5;i>=0;i--) {
      await page.keyboard.press('Shift+'+linkKey)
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
        const origin=await visit(page)
        const source=destinations.nth(i)
        assert.equal(await source.getAttribute('data-return'),'study-checklist:'+Math.floor(i/4)+':'+i%4)
        if(width===390) await source.tap()
        else await source.press('Enter')
        const target=isCalendar?'calendar':isNotes?'learn/notes':'atlas/'+id
        await page.waitForURL(base+'#'+target+query)
        if (isCalendar) await page.locator('.agenda').waitFor()
        else if (isNotes) await page.locator('.lr-saved').filter({hasText:'2026-01-02'}).waitFor()
        else await page.locator('.atlas section').getByRole('heading',{name:atlas.find(metric=>metric.id===id).name,exact:true}).first().waitFor()
        await returnStudy(page,origin,source)
        assert.equal(await tab('观察清单').getAttribute('aria-pressed'),'true')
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
    const origin=await visit(page)
    await writeReason.tap()
    await page.waitForURL(base+'#learn/notes'+query)
    await page.locator('.learning textarea').waitFor()
    assert((await page.locator('.learning h3').last().innerText()).includes(question))
    await returnStudy(page,origin,writeReason)
    assert.equal(await firstFaq.locator('[aria-expanded]').getAttribute('aria-expanded'),'false')
    await firstFaq.locator('[aria-expanded]').tap()
    assert.match(await firstFaq.locator('.lr-explanation').innerText(),/信用危机/)
    const firstMetric=firstFaq.locator('.lr-explanation').getByRole('button',{name:/^查看/})
    await firstMetric.tap()
    await page.waitForURL(base+'#atlas/fed'+query)
    await page.locator('.atlas').waitFor()
    await returnStudy(page,origin,firstMetric)
    assert.equal(await firstFaq.locator('[aria-expanded]').getAttribute('aria-expanded'),'true')
    await tab('学习路径').tap()
    await page.locator('.lr-lesson[aria-pressed=true]').filter({hasText:'02'}).waitFor()
    assert.deepEqual(await stored(),{...progress,notes:{'2026-01-02':'edited fixture'}})
    assert.deepEqual(external,[])
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320–1440px OK · public cases, sources, focus, Back, refresh and local study state')
  } finally { await page.close() }
  for(const width of [1440,390])await checkAllStudyPuzzles(browser,base,width)
  for(const width of [1440,390])await checkCourseReturns(browser,base,width)
  for(const width of [1440,390])await checkStudyVisitsReload(browser,base,width)
  await checkEarlyStudyReturn(browser,base)
}

function studyOptions(width) {
  const phone=width===390
  return {viewport:{width,height:phone?844:936},isMobile:phone,hasTouch:phone}
}

async function checkAllStudyPuzzles(browser,base,width) {
  const phone=width===390
  const options=studyOptions(width)
  const buttonKey=phone?null:await traversalKey(browser,options,'button')
  const page=await browser.newPage(options)
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  try {
    await page.route('https://**/*',route=>route.abort())
    const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd',learn=page.locator('.learning')
    const act=target=>phone?target.tap():target.click()
    const btn=(name,where=page)=>where.getByRole('button',{name,exact:typeof name==='string'})
    const tab=name=>btn(name,learn.getByRole('group',{name:'学习栏目'}))
    const puzzles=learn.locator('.lr-faq')
    const cases=[
      ['降息了，为什么 BTC 反而暴跌？','信用危机','fed'],
      ['CPI 降温，为什么市场还会跌？','先比预期','cpi'],
      ['为什么美元和黄金可以一起涨？','需要美元偿债','gold'],
      ['美股创新高，BTC 为什么没跟？','少数权重股','nasdaq'],
      ['ETF 连续净流入，币价怎么还跌？','ETF 只是买方之一','etf'],
      ['战争爆发后，BTC 为什么有时涨、有时跌？','能源价格冲击','war'],
      ['市场为什么在消息公布前就动了？','提前调整仓位','fedwatch'],
      ['怎样区分预期差、利好出尽和利空出尽？','事前共识','crowded']
    ]
    async function enter(mode) {
      if(mode==='course') {
        await act(tab('学习路径'))
        const fifth=learn.locator('.lr-lesson').nth(4)
        await act(fifth)
        assert.equal(await fifth.getAttribute('aria-pressed'),'true')
        await act(btn(/挑战反常行情/,learn))
      }else await act(tab('反常行情'))
      await learn.getByRole('heading',{name:'当价格没有按预想走'}).waitFor()
      assert.equal(await puzzles.count(),8)
      assert.equal(await puzzles.locator('[aria-expanded=true],.lr-explanation').count(),0)
    }
    const noteHeading=learn.locator('h3').last(),editor=learn.getByRole('textbox',{name:'研究笔记正文'})
    const backInPage=()=>act(btn(/返回交易学习/,page.locator('.viewport')))
    const openStudy=async()=>{
      if(phone)await act(btn('打开菜单'))
      await act(btn('交易学习',page.locator('nav:visible')))
    }
    for(const mode of ['tab','course']) {
      await page.goto('about:blank')
      await page.goto(base+'#home'+query)
      await openStudy()
      const preEntry=await visit(page)
      await enter(mode)
      assert.deepEqual(await visit(page),preEntry) // ordinary tab and fifth lesson stay in this visit
      for(const [i,[question,answer,id]] of cases.entries()) {
        const origin=await visit(page),row=puzzles.nth(i),toggle=row.locator('button[aria-expanded]')
        const write=btn('写下我的解释',row)
        const reveal=row.locator('.lr-explanation')
        const marker='本地回返测试 '+width+' '+mode+' '+i+'\n第二行只留在笔记里。'
        assert((await toggle.innerText()).includes(question))
        assert.equal(await toggle.getAttribute('aria-expanded'),'false')
        assert.equal(await reveal.count(),0)
        assert(await write.isVisible())
        assert.equal(await write.getAttribute('data-return'),'study-puzzle-note:'+id)

        if(i===0&&!phone) {
          await toggle.focus()
          await page.keyboard.press(buttonKey)
          assert(await write.evaluate(el=>document.activeElement===el))
          await page.keyboard.press('Enter')
        }else if(!phone)await write.press('Enter')
        else await act(write)
        await page.waitForURL(base+'#learn/notes'+query)
        await editor.waitFor()
        assert((await noteHeading.innerText()).includes(question))
        if(i===0||i===7) {
          await editor.fill(marker)
          assert.equal(await editor.inputValue(),marker)
          assert(!await page.evaluate(text=>JSON.stringify(history.state).includes(text),marker))
          assert(!page.url().includes(encodeURIComponent(marker)))
        }
        await returnStudy(page,origin,write)
        assert.equal(await tab('反常行情').getAttribute('aria-pressed'),'true')
        assert.equal(await toggle.getAttribute('aria-expanded'),'false')
        assert.equal(await reveal.count(),0)
        if(i===0) {
          await page.goForward()
          await page.waitForURL(base+'#learn/notes'+query)
          assert((await noteHeading.innerText()).includes(question))
          assert.equal(await editor.inputValue(),marker)
          await returnStudy(page,origin,write,backInPage)
          assert.equal(await toggle.getAttribute('aria-expanded'),'false')
        }

        if(phone)await act(toggle)
        else await toggle.press('Enter')
        assert.equal(await toggle.getAttribute('aria-expanded'),'true')
        await reveal.waitFor()
        const explicitAnswer=await reveal.innerText()
        assert(explicitAnswer.includes(answer)&&explicitAnswer.includes('如何证伪'),question)
        assert.equal(await puzzles.locator('.lr-explanation').count(),1)
        if(i===0||i===7) {
          if(phone)await act(write)
          else await write.press('Enter')
          await page.waitForURL(base+'#learn/notes'+query)
          assert((await noteHeading.innerText()).includes(question))
          assert.equal(await editor.inputValue(),marker)
          await returnStudy(page,origin,write)
          assert.equal(await toggle.getAttribute('aria-expanded'),'true')
          assert((await reveal.innerText()).includes(answer))
        }

        const item=atlas.find(row=>row.id===id)
        assert(item,id)
        const source=btn(/^查看/,reveal)
        assert.equal(await source.getAttribute('data-return'),'study-puzzle-metric:'+id)
        assert((await source.innerText()).includes('查看'+item.name))
        if(phone)await act(source)
        else await source.press('Enter')
        await page.waitForURL(base+'#atlas/'+id+query)
        const itemHeading=page.locator('.atlas section').getByRole('heading',{name:item.name,exact:true}).first()
        await itemHeading.waitFor()
        if(i===7) {
          // Main navigation creates an independent entry at the exact old URL.
          const metric=await visit(page)
          await openStudy()
          await page.waitForURL(origin.url)
          const separate=await visit(page)
          assert.notEqual(separate.entry,origin.entry)
          if(origin.key)assert.notEqual(separate.key,origin.key)
          await enter(mode)
          await page.goBack()
          await page.waitForURL(metric.url)
          assert.deepEqual(await visit(page),metric)
          await itemHeading.waitFor()
        }
        await returnStudy(page,origin,source)
        assert.equal(await toggle.getAttribute('aria-expanded'),'true')
        assert((await reveal.innerText()).includes(answer))
        assert.equal(await puzzles.locator('.lr-explanation').count(),1)
        if(i===7) {
          await page.goForward()
          await page.waitForURL(base+'#atlas/'+id+query)
          await itemHeading.waitFor()
          await returnStudy(page,origin,source,backInPage)
        }
        if(phone)await act(toggle)
        else await toggle.press('Enter')
        assert.equal(await toggle.getAttribute('aria-expanded'),'false')
        assert.equal(await reveal.count(),0)
      }
      await act(puzzles.first().locator('button[aria-expanded]'))
      assert.equal(await puzzles.locator('.lr-explanation').count(),1)
      const address=page.url()
      await page.reload()
      await enter(mode)
      await act(puzzles.first().locator('button[aria-expanded]'))
      assert.equal(await puzzles.locator('.lr-explanation').count(),1)
      await page.goto('about:blank')
      await page.goto(address)
      await enter(mode)
    }
    assert.deepEqual(errors,[])
    console.log(width+'px OK · eight puzzles × two real entry paths; note/Atlas returns, same-URL isolation, fresh and reload blind, exact readable focus')
  } finally {await page.close()}
}

async function checkCourseReturns(browser,base,width) {
  const phone=width===390
  const page=await browser.newPage({viewport:{width,height:phone?844:936},isMobile:phone,hasTouch:phone})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  try {
    await page.route('https://**/*',route=>route.abort())
    const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
    const learn=page.locator('.learning')
    const act=target=>phone?target.tap():target.press('Enter')
    const cases=[['replay','us22'],['replay','cut24'],['atlas','etf'],['replay','tariff'],['graph','msci']]
    await page.goto(base+'#learn'+query)
    assert.equal(await learn.locator('.lr-lesson').count(),5)
    for(const [i,[route,id]] of cases.entries()) {
      const lesson=learn.locator('.lr-lesson').nth(i)
      await act(lesson)
      const heading=await lesson.locator('strong').innerText()
      const answer=learn.locator('.lr-quiz button').first()
      await act(answer)
      const selected=await answer.getAttribute('class')
      assert.match(selected,/lr-ok|lr-no/)
      const sameLesson=async()=>{
        assert.equal(await lesson.getAttribute('aria-pressed'),'true')
        assert.equal(await answer.getAttribute('class'),selected)
      }
      const origin=await visit(page)
      const note=learn.locator('[data-return="study-lesson-note:'+i+'"]')
      await act(note)
      await page.waitForURL(base+'#learn/notes'+query)
      await learn.getByRole('textbox',{name:'研究笔记正文'}).waitFor()
      assert((await learn.locator('h3').last().innerText()).includes(heading))
      await returnStudy(page,origin,note)
      await sameLesson()

      const related=learn.locator('[data-return="study-lesson-case:'+i+'"]')
      await act(related)
      await page.waitForURL(base+'#'+route+'/'+id+query)
      if(route==='replay')assert.equal(await page.getByLabel('选择历史事件').inputValue(),id)
      if(route==='atlas')await page.locator('.atlas').getByRole('heading',{name:atlas.find(m=>m.id===id).name,exact:true}).first().waitFor()
      if(route==='graph') {
        await showGraphTopics(page.locator('.graph'),act)
        await page.locator('.graph').getByRole('button',{name:/MSCI/}).first().waitFor()
      }
      await returnStudy(page,origin,related)
      await sameLesson()
      if(i===0) {
        const graph=learn.locator('[data-return="study-lesson-graph:0"]')
        await act(graph)
        await page.waitForURL(base+'#graph/cpi%3Aus22'+query)
        assert.equal(await page.getByLabel('核验 CPI 事件').inputValue(),'us22')
        await returnStudy(page,origin,graph,()=>act(page.getByRole('button',{name:/返回交易学习/})))
        await sameLesson()
      }
    }
    const checklist=learn.getByRole('group',{name:'学习栏目'}).getByRole('button',{name:'观察清单',exact:true})
    await act(checklist)
    for(const period of [0,1,2]) {
      const record=learn.locator('[data-return="study-checklist-note:'+period+'"]')
      const section=learn.locator('.lr-checks section').nth(period)
      const title=await section.getByRole('heading',{level:3}).innerText()
      const origin=await visit(page)
      await act(record)
      await page.waitForURL(base+'#learn/notes'+query)
      await learn.getByRole('textbox',{name:'研究笔记正文'}).waitFor()
      assert((await learn.locator('h3').last().innerText()).includes(title+'观察'))
      await returnStudy(page,origin,record)
      assert.equal(await checklist.getAttribute('aria-pressed'),'true')
    }
    const firstRecord=learn.locator('[data-return="study-checklist-note:0"]')
    await act(firstRecord)
    await page.waitForURL(base+'#learn/notes'+query)
    const editor=learn.getByRole('textbox',{name:'研究笔记正文'})
    const fixture='只有本地保留的研究笔记。\n刷新不会自动选中。'
    const priorHeading=await learn.locator('h3').last().innerText()
    await editor.fill(fixture)
    assert.equal(await editor.inputValue(),fixture)
    await page.reload()
    await editor.waitFor()
    assert.notEqual(await learn.locator('h3').last().innerText(),priorHeading)
    assert.notEqual(await editor.inputValue(),fixture)
    assert(!await page.evaluate(text=>JSON.stringify(history.state).includes(text),fixture))
    await act(learn.locator('.lr-saved').filter({hasText:priorHeading}))
    assert.equal(await editor.inputValue(),fixture)
    assert.deepEqual(errors,[])
    console.log(width+'px OK · course and period notes, real case destinations, both first-course routes, quiz/course/trigger restored')
  } finally {await page.close()}
}

async function checkStudyVisitsReload(browser,base,width) {
  const phone=width===390
  const context=await browser.newContext({viewport:{width,height:phone?844:936},isMobile:phone,hasTouch:phone})
  const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
  const read=on=>on.evaluate(()=>({doc:window.studyDocNonce,entry:history.state?.tidalEntry,
    pending:history.state?.tidalStudyPending??null,from:history.state?.tidalFrom??null,
    key:window.navigation?.currentEntry?.key??null}))
  const errors=[]
  try {
    await context.addInitScript(()=>{
      if(location.protocol==='http:'||location.protocol==='https:')
        window.studyDocNonce=crypto.randomUUID()
    })
    await context.route('https://**/*',route=>route.abort())
    const page=await context.newPage()
    page.on('pageerror',error=>errors.push(error.message))
    page.setDefaultTimeout(12000)
    const learn=page.locator('.learning'),tab=name=>learn.getByRole('button',{name,exact:true})
    const act=control=>phone?control.tap():control.press('Enter')
    const source=key=>learn.locator('[data-return="'+key+'"]')
    const toggle=i=>learn.locator('.lr-faq').nth(i).locator('button[aria-expanded]')
    const open=learn.locator('.lr-faq button[aria-expanded=true]')
    const learnHome=async()=>{await page.goto('about:blank');await page.goto(base+'#learn'+query)}
    const cases=[
      ['tab',6,'study-puzzle-metric:fedwatch','atlas/fedwatch'],
      ['course',2,'study-puzzle-metric:gold','atlas/gold'],
      ['tab',2,'study-puzzle-note:crowded','learn/notes'],
      ['course',-1,'study-puzzle-note:fed','learn/notes'],
      ['checklist',-1,'study-checklist:2:1','atlas/jobs'],
      ['lesson',-1,'study-lesson-graph:0','graph/cpi%3Aus22'],
      ['lesson',-1,'study-lesson-note:3','learn/notes'],
    ]
    for(const [mode,index,key,path] of cases) {
      await learnHome()
      if(mode==='course') {
        await act(learn.locator('.lr-lesson').nth(4))
        await act(learn.getByRole('button',{name:/挑战反常行情/}))
      } else if(mode==='tab') await act(tab('反常行情'))
      else if(mode==='checklist')await act(tab('观察清单'))
      else if(mode==='lesson')await act(learn.locator('.lr-lesson').nth(key.endsWith(':3')?3:0))
      if(index>=0)await act(toggle(index))
      const origin=await visit(page)
      const start=await read(page)
      assert(start.doc)
      await act(source(key))
      await page.waitForURL(base+'#'+path+query)
      if(path.startsWith('atlas/'))await page.locator('.atlas').getByRole('heading',{
        name:atlas.find(item=>item.id===path.split('/')[1]).name,exact:true}).first().waitFor()
      else if(path.startsWith('graph'))assert.equal(await page.getByLabel('核验 CPI 事件').inputValue(),'us22')
      else await page.getByRole('textbox',{name:'研究笔记正文'}).waitFor()
      const arrived=await read(page)
      assert.notEqual(arrived.entry,start.entry)
      assert.equal(arrived.from.entry,start.entry)
      assert.equal(arrived.from.study.entry,arrived.entry)
      assert.equal(arrived.from.study.key,key)
      assert.equal(arrived.from.study.target,'#'+path+query)
      const repeat=key.endsWith(':fedwatch')?2:1
      for(let i=0;i<repeat;i++){
        if(i)await page.goForward()
        await page.waitForURL(base+'#'+path+query)
        const before=await read(page)
        const response=await page.reload()
        assert(response?.ok(),'real primary document response')
        const refreshed=await read(page)
        assert(refreshed.doc && refreshed.doc!==before.doc)
        assert.equal(refreshed.entry,arrived.entry)
        assert.deepEqual(refreshed.from,arrived.from)
        const inPage=i===1||key==='study-puzzle-note:crowded'
        await returnStudy(page,origin,source(key),inPage?()=>act(page.getByRole('button',{name:/返回交易学习/})):undefined)
        const restored=await read(page)
        assert.equal(restored.doc,refreshed.doc)
        assert.equal(restored.pending.token,arrived.from.study.token)
        assert.equal(restored.pending.key,key)
        if(mode==='course'||mode==='tab'){
          assert.equal(await tab('反常行情').getAttribute('aria-pressed'),'true')
          assert.equal(await open.count(),index>=0?1:0)
          if(index>=0)assert.equal(await toggle(index).getAttribute('aria-expanded'),'true')
        }else if(mode==='checklist')assert.equal(await tab('观察清单').getAttribute('aria-pressed'),'true')
        else assert.equal(await learn.locator('.lr-lesson').nth(key.endsWith(':3')?3:0).getAttribute('aria-pressed'),'true')
      }
      if(key.endsWith(':fedwatch')){
        const oldDocument=await read(page)
        const response=await page.reload()
        assert(response?.ok())
        const fresh=await read(page)
        assert.notEqual(fresh.doc,oldDocument.doc)
        assert.equal(fresh.entry,origin.entry)
        assert.equal(await tab('学习路径').getAttribute('aria-pressed'),'true')
        await act(tab('反常行情'))
        assert.equal(await open.count(),0)
        assert.equal(await learn.locator('.lr-explanation').count(),0)
        const copy=await context.newPage()
        copy.setDefaultTimeout(12000)
        try {
          await copy.goto(origin.url)
          const copied=await read(copy)
          assert.notEqual(copied.doc,fresh.doc)
          assert.notEqual(copied.entry,origin.entry)
          const cold=copy.getByRole('button',{name:'反常行情',exact:true})
          if(phone)await cold.tap()
          else await cold.press('Enter')
          assert.equal(await copy.locator('.lr-explanation').count(),0)
        } finally {await copy.close()}
      }
    }
    if(await page.evaluate(()=>!!window.navigation)){
      for(const mode of ['cancel','overlap']){
        await learnHome()
        await act(tab('反常行情'));await act(toggle(2))
        const origin=await visit(page),good=source('study-puzzle-metric:gold')
        await act(good)
        const target=page.url()
        await returnStudy(page,origin,good)
        const valid=await read(page)
        await page.evaluate(({target,mode})=>{
          const cancel=e=>{
            const destination=new URL(e.destination.url)
            if(!e.isTrusted||!e.cancelable||e.navigationType!=='push'||!e.destination.sameDocument||
                !destination.hash.startsWith('#learn/notes?'))return
            e.preventDefault()
            navigation.removeEventListener('navigate',cancel,true)
            window.studyCancelEvidence=e.defaultPrevented
            if(mode==='overlap')location.hash=new URL(target).hash
          }
          navigation.addEventListener('navigate',cancel,true)
        },{target,mode})
        const rejected=source('study-puzzle-note:crowded')
        await act(rejected)
        assert(await page.evaluate(()=>window.studyCancelEvidence))
        if(mode==='cancel'){
          assert.equal((await read(page)).pending.token,valid.pending.token)
          await page.evaluate(url=>{location.hash=new URL(url).hash},target)
        }
        await page.waitForURL(target)
        assert.equal((await read(page)).from,null)
        await page.goBack()
        await page.waitForURL(origin.url)
        assert.deepEqual(await visit(page),origin)
        assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('data-return')?.startsWith('study-')??false),false)
        assert.equal(await toggle(2).getAttribute('aria-expanded'),'true')
      }
    }
    assert.deepEqual(errors,[])
    console.log(width+'px OK · real destination reload Back/Forward, direct reload/share stay blind, precise anchors and canceled/reentered origins')
  } finally {await context.close()}
}

export async function checkEarlyStudyReturn(browser,base,
    modes=['tab','shift','idle','elsewhere','closed','checklist','generic']) {
  const failures=[]
  for(const width of [1440,390]) {
    const buttonKey=await traversalKey(browser,studyOptions(width),'button')
    for(const mode of modes) {
      try {await exerciseEarlyStudyReturn(browser,base,width,mode,buttonKey)}
      catch (error) {failures.push(new Error(width+'px / '+mode+': '+error.message,{cause:error}))}
    }
  }
  assert.equal(failures.length,0,failures.map(error=>error.message).join('\n'))
}

async function exerciseEarlyStudyReturn(browser,base,width,mode,buttonKey) {
  const phone=width===390
  const context=await browser.newContext(studyOptions(width))
  const page=await context.newPage(),errors=[]
  const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
  const version=/\/store\/version\.json(?:[?]|$)/
  const phase=page.locator('header.top .status')
  const learn=page.locator('.learning'),tab=name=>learn.getByRole('button',{name,exact:true})
  const act=target=>phone?target.tap():target.click()
  let held,release
  page.setDefaultTimeout(12000)
  page.on('pageerror',error=>errors.push(error.message))
  try {
    await context.addInitScript(()=>{
      if(location.protocol==='http:'||location.protocol==='https:'){
        window.studyEarlyDocument=crypto.randomUUID()
        window.studyEarlyFocus=[]
        document.addEventListener('focusin',event=>{
          window.studyEarlyFocus.push(event.target.dataset?.return??event.target.id??'')
        },true)
      }
    })
    await page.route('https://**/*',route=>route.abort())
    await page.route(version,async route=>{
      if(held)await held
      await route.continue()
    })
    await page.goto(base+'#home'+query)
    await phase.locator('xpath=self::*[@data-state!="pending"]').waitFor()
    if(phone)await act(page.getByRole('button',{name:'打开菜单'}))
    await act(page.locator('nav:visible').getByRole('button',{name:'交易学习'}))
    const origin=await visit(page)
    const generic=mode==='generic',checklist=mode==='checklist',closed=mode==='closed'
    const key=generic?'global-search':checklist?'study-checklist:2:1':closed?'study-puzzle-note:war':'study-puzzle-note:crowded'
    const target=generic?page.locator('#global-search'):learn.locator('[data-return="'+key+'"]')
    if(generic) {
      await act(target)
      const dialog=page.getByRole('dialog',{name:'站内搜索'})
      await dialog.getByRole('textbox').fill('MU')
      await act(dialog.locator('[data-search-target="asset/mu"]'))
      await page.waitForURL(base+'#asset/mu'+query)
      await page.getByRole('heading',{level:2,name:/MU/}).waitFor()
    }else if(checklist){
      await act(tab('观察清单'))
      await act(target)
      await page.waitForURL(base+'#atlas/jobs'+query)
      await page.locator('.atlas').getByRole('heading',{name:atlas.find(item=>item.id==='jobs').name,exact:true}).first().waitFor()
    }else{
      await act(tab('反常行情'))
      if(!closed)await act(learn.locator('.lr-faq').nth(7).locator('button[aria-expanded]'))
      await act(target)
      await page.waitForURL(base+'#learn/notes'+query)
      await learn.getByRole('textbox',{name:'研究笔记正文'}).waitFor()
    }
    const snapshot=()=>page.evaluate(key=>{
      const head=document.querySelector('header.top .status')
      const active=document.activeElement
      const node=key==='global-search'?document.getElementById(key)
        : [...document.querySelectorAll('.learning [data-return]')].find(el=>el.dataset.return===key)
      const task=active?.closest('.lr-faq')
      const check=active?.closest('.lr-step')
      const bounds=node?.getBoundingClientRect()
      const top=document.querySelector('header.top')?.getBoundingClientRect().bottom??0
      const correct=!!bounds && bounds.top>=top-2 && bounds.bottom<=innerHeight+2 &&
        node.contains(document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2))
      return {
        doc:window.studyEarlyDocument,phase:head?.dataset.state,entry:history.state?.tidalEntry,
        pending:history.state?.tidalStudyPending?.token??null,proof:history.state?.tidalFrom?.study?.token??null,
        active:active?.dataset.return||active?.id||active?.tagName,label:active?.getAttribute('aria-label')||active?.innerText?.trim().slice(0,68),
        tag:active?.tagName,task:task?[...document.querySelectorAll('.lr-faq')].indexOf(task):null,
        check:check?[...document.querySelectorAll('.lr-step')].indexOf(check):null,toggle:active?.hasAttribute('aria-expanded')??false,
        dialog:!!active?.closest('dialog[open]'),target:!!node,visible:correct,y:scrollY,pulses:window.studyEarlyFocus.slice(-15)
      }
    },key)
    const beforeReload=await snapshot()
    held=new Promise(resolve=>{release=resolve})
    const requested=page.waitForRequest(request=>version.test(request.url()),{timeout:12000})
    const response=await page.reload({waitUntil:'domcontentloaded'})
    assert(response?.ok())
    await requested
    await page.waitForLoadState('load')
    const destination=await snapshot()
    assert(destination.doc && destination.doc!==beforeReload.doc)
    assert.equal(destination.phase,'pending')
    await page.goBack({waitUntil:'domcontentloaded'})
    await page.waitForURL(origin.url)
    assert.deepEqual(await visit(page),origin)
    await target.waitFor({state:'visible'})
    const beforeKey=await snapshot()
    assert.equal(beforeKey.doc,destination.doc)
    assert.equal(beforeKey.phase,'pending')
    assert(beforeKey.target)
    if(!generic)assert(beforeKey.pending && beforeKey.pending===destination.proof)

    // Capture a real native Tab/Shift+Tab without focusing the expected
    // target from this test or waiting for anything beyond its DOM commit.
    if(mode==='tab'||mode==='closed'||checklist)await page.keyboard.press(buttonKey)
    if(mode==='shift')await page.keyboard.press('Shift+'+buttonKey)
    if(mode==='elsewhere'){
      await act(page.locator('#global-search'))
      await page.getByRole('dialog',{name:'站内搜索'}).getByRole('textbox').waitFor()
    }
    const afterKey=await snapshot()
    assert.equal(afterKey.phase,'pending')
    console.log('T29_EARLY_FOCUS',JSON.stringify({width,mode,beforeKey,afterKey}))
    if(generic)assert.notEqual(beforeKey.active,'global-search','generic anchor must still wait for sync')
    else{
      assert.equal(beforeKey.active,key,'keyboard origin not acquired before pending data completed')
      assert(beforeKey.visible,'exact pending focus is clipped or covered')
    }
    if(mode==='tab')assert.equal(afterKey.active,'study-puzzle-metric:crowded')
    if(mode==='shift')assert(afterKey.toggle&&afterKey.task===7)
    if(closed){
      assert(afterKey.toggle&&afterKey.task===6,'normal Tab after a closed sixth question enters the seventh')
      assert.equal(await learn.locator('.lr-explanation').count(),0)
    }
    if(checklist)assert.equal(afterKey.check,10,'native Tab lands on the next checklist row')
    if(mode==='elsewhere')assert(afterKey.dialog&&afterKey.tag==='INPUT')

    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const beforeSync=await snapshot()
    held=null
    release()
    await phase.locator('xpath=self::*[@data-state!="pending"]').waitFor()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const synced=await snapshot()
    assert.notEqual(synced.phase,'pending')
    assert.equal(synced.entry,origin.entry)
    if(generic)assert.equal(synced.active,'global-search')
    else{
      assert.deepEqual(synced.pulses,beforeSync.pulses,'a late update refocused the original control')
      assert.equal(synced.active,beforeSync.active)
      assert.equal(synced.task,beforeSync.task)
      assert.equal(synced.check,beforeSync.check)
      assert(Math.abs(synced.y-beforeSync.y)<=2,'a late update moved the layout away from the reader')
    }
    assert.deepEqual(errors,[])
    console.log('T29_EARLY_FOCUS_OK',width,mode,synced.phase)
  } finally {held=null;release?.();await context.close()}
}

import assert from 'node:assert/strict'
import {events} from '../lib/events.ts'

// Check focus after native keyboard navigation, without scrolling the
// expected element into view from the test. A focus ring can sit behind the
// sticky header even when the browser considers the link visible.
async function checkReplayFocus(page,base) {
  const summary=page.locator('.candleEvents summary')
  const fed=page.locator('.candleEvents a').filter({hasText:'美联储'})
  const bls=page.locator('.candleEvents a').filter({hasText:'BLS'})
  const memo=page.getByLabel('预判和失效条件')
  const disclosure=page.locator('.caseHeader .actions .primary')
  const end=page.getByRole('slider',{name:'终点'})
  const start=page.getByRole('slider',{name:'起点'})
  const check=async control=>{
    const state=await control.evaluate(async el=>{
      await new Promise(resolve=>requestAnimationFrame(resolve))
      const r=el.getBoundingClientRect()
      const header=document.querySelector('header.top').getBoundingClientRect().bottom
      const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)
      return {focused:el===document.activeElement,center:el.contains(hit),header,
        top:r.top,bottom:r.bottom,height:innerHeight,hit:hit?.className || hit?.tagName}
    })
    assert(state.focused && state.center && state.top>=state.header && state.bottom<=state.height,
      control+' '+JSON.stringify(state))
  }
  const key=async (stroke,control)=>{
    await page.keyboard.press(stroke)
    await check(control)
  }
  for (const height of [480,280]) {
    await page.setViewportSize({width:320,height})
    await page.goto('about:blank')
    await page.goto(base+'#replay/dec26?span=10080')
    await page.evaluate(()=>document.fonts.ready)
    await disclosure.click()
    await summary.press('Enter')
    await check(summary)
    for (const control of [fed,bls,memo]) await key('Tab',control)
    for (const control of [bls,fed,summary,end,start]) await key('Shift+Tab',control)

    // A shorter scroll container should reveal links within it as well.
    if (height===280) await page.addStyleTag({content:'.candleEvents{max-height:148px;overflow:auto}'})
    for (const control of [end,summary,fed,bls,memo,disclosure]) await key('Tab',control)
    await key('Enter',disclosure)
    assert.equal(await summary.count(),0)
    await key('Enter',disclosure)
    assert.equal(await summary.count(),1)
    for (const control of [memo,summary]) await key('Shift+Tab',control)
  }
  // Do not wait between keystrokes. A queued scroll from the memo must
  // neither cover the final link nor return the view to an earlier control.
  await page.setViewportSize({width:375,height:320})
  await page.goto('about:blank')
  await page.goto(base+'#replay/nov26?span=10080')
  await page.evaluate(()=>document.fonts.ready)
  await disclosure.click()
  await summary.press('Enter')
  await disclosure.focus()
  for (let i=0;i<3;i++) await page.keyboard.press('Shift+Tab')
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  await check(fed)
}

async function checkCpiAvailability(page,base) {
  await page.setViewportSize({width:320,height:480})
  await page.goto('about:blank')
  await page.goto(base+'#graph/cpi:cpi26?span=5')
  const audit=page.locator('.audit')
  const row=i=>audit.locator('[data-node="'+i+'"]')
  const reveal=page.getByRole('button',{name:'仅查看 · 揭晓历史数据'})
  await reveal.waitFor()
  assert.equal(await audit.count(),0)
  assert.equal(await page.locator('.conditional .seg [aria-pressed=true]').count(),0)
  const train=page.getByRole('button',{name:'提交盲测并核验'})
  assert.equal(await train.isDisabled(),true)
  await page.getByRole('button',{name:'符合预期',exact:true}).tap()
  await page.getByLabel('预判和失效条件').fill('公布值或与共识相同，同看美元、比特币再核对。')
  await page.getByLabel('美元指数',{exact:true}).check()
  assert.equal(await train.isDisabled(),true)
  await page.getByLabel('BTC/USDT',{exact:true}).check()
  assert.equal(await train.isEnabled(),true)
  await reveal.tap()
  assert.match(await page.locator('.caseHeader .tag').innerText(),/未计入盲测/)
  await audit.waitFor()
  assert.match(await audit.locator('.assessment').innerText(),/2\/6 个节点有可比依据/)
  assert.match(await audit.textContent(),/2026-11-10T13:29Z → 2026-11-10T13:34Z/)
  assert.equal(await audit.locator('li').filter({hasText:'数据不足'}).count(),4)
  assert.match(await row(5).innerText(),/-0\.56%/)
  assert.match(await row(4).innerText(),/美东 08:34 · 现货未开市/)
  for (const i of [1,2,3,4]) {
    assert.equal(await row(i).locator('strong').innerText(),'数据不足')
    assert(await row(i).locator('a').count()>0)
  }
  for (const [label,expected] of [['1 小时',/09:29 · 现货未开市/],['4 小时',/12:29 · 未收录该分钟指数/]]) {
    await page.locator('.interval').getByRole('button',{name:label,exact:true}).tap()
    await row(4).getByText(expected).waitFor()
    assert.match(await row(4).innerText(),/美东 08:29 · 现货未开市/)
    assert(await audit.evaluate(el=>[el,...el.querySelectorAll('li,dd,a')].every(e=>e.scrollWidth<=e.clientWidth+1)))
  }
  await page.getByRole('button',{name:'隐藏后续行情'}).tap()
  await audit.waitFor({state:'detached'})
  assert.doesNotMatch(await page.locator('.casePage').innerText(),/目标分钟|09:30:01|73,991\.60/)
}

// Exercise both independent and explicitly linked visits of the exact
// same event. Navigate through real controls rather than copying history.
async function checkTrainingChains(browser,base,clock,width) {
  const phone=width===390
  const context=await browser.newContext({viewport:{width,height:phone?844:936},isMobile:phone,hasTouch:phone})
  const errors=[]
  try {
    const page=await context.newPage()
    page.on('pageerror',error=>errors.push(error.message))
    page.setDefaultTimeout(12000)
    await page.route('https://**/*',r=>r.abort())
    await page.clock.setFixedTime(new Date(clock))
    const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
    await page.goto(base+'#home'+query)
    const click=target=>phone?target.tap():target.click()
    const button=(name,root=page)=>root.getByRole('button',{name})
    const nav=async (title,on=page)=>{
      if (phone) await click(button('打开菜单',on))
      await click(button(title,on.locator('nav:visible')))
    }
    const area=page.locator('.casePage')
    const tag=area.locator('.caseHeader .tag')
    const replay=()=>page.getByLabel('选择历史事件')
    const graph=()=>page.getByLabel('核验 CPI 事件')
    const show=mode=>tag.filter({hasText:mode==='trained'?'已提交盲测':'仅查看 · 未计入盲测'}).waitFor()
    const hidden=page=>page.locator('.casePage .caseHeader .tag').filter({hasText:'当时已知'})
    const blind=async (on=page)=>{
      await hidden(on).waitFor()
      assert.equal(await on.locator('.casePage .outcome,.casePage .audit').count(),0)
      assert.doesNotMatch(await on.locator('.casePage').innerText(),/8\.3%|21,913\.52/)
    }
    const noChoice=async(on=page)=>{
      assert.equal(await on.locator('.conditional .seg [aria-pressed=true]').count(),0)
      assert.equal(await button('提交盲测并核验',on).isDisabled(),true)
    }
    const entry=()=>page.evaluate(()=>({key:history.state?.tidalEntry,saved:history.state?.trainingReveal}))
    const sameEntry=key=>page.waitForFunction(key=>history.state?.tidalEntry===key,key)
    const notes=page.getByLabel('预判和失效条件')
    const guidance='同时核对美元和 BTC；背离时先验证实际读数。'

    await nav('历史复盘')
    await replay().selectOption('us22')
    assert.equal(await replay().inputValue(),'us22')
    await blind()
    await click(button('7 天',area))
    await click(button('符合预期',area))
    assert.doesNotMatch(page.url(),/hypothesis=/)
    await notes.fill(guidance)
    await area.getByLabel('美元指数',{exact:true}).check()
    await area.getByLabel('BTC/USDT',{exact:true}).check()
    await click(button('提交盲测并核验',area))
    await show('trained')
    const original=(await entry()).key
    await click(button(/历史相似行情/,area))
    await page.waitForURL(/#replay\/similar\?/)
    const similar=(await entry()).key

    await nav('财经新闻')
    const news=(await entry()).key
    const source=events.find(e=>e.id==='us22')
    await click(page.locator('.newsline').filter({hasText:source.title}).first())
    await page.getByRole('heading',{name:source.title,exact:true}).waitFor()
    const story=(await entry()).key
    await click(button(/事件复盘/))
    await replay().waitFor()
    assert.equal(await replay().inputValue(),'us22')
    const independent=(await entry()).key
    assert.notEqual(independent,original)
    await blind()
    assert.equal(await area.locator('.conditional .seg [aria-pressed=true]').count(),0)
    await click(button(/仅查看 · 揭晓实际结果与行情/,area))
    await show('browse')
    await click(button('隐藏后续行情',area))
    await blind()
    const fresh=(await entry()).saved

    for(const key of [story,news,similar]) {
      await page.goBack()
      await sameEntry(key)
    }
    await click(button(/返回事件回放/))
    await sameEntry(original)
    await show('trained')
    assert.equal(await button('符合预期',area).getAttribute('aria-pressed'),'true')
    assert.equal(await replay().inputValue(),'us22')
    assert.equal(await button('7 天',area).getAttribute('aria-pressed'),'true')
    assert.equal(await notes.inputValue(),guidance)
    assert.equal(await area.locator('.audit .picked').count(),2)
    const originalState=(await entry()).saved
    assert.notEqual(originalState.chainId,fresh.chainId)
    assert.equal(originalState.attempt,0)
    assert.equal(fresh.attempt,1)

    await click(button(/核对失效条件/,area))
    await graph().waitFor()
    assert.equal(await graph().inputValue(),'us22')
    await show('trained')
    const linked=await entry()
    assert.equal(linked.saved.chainId,originalState.chainId)
    assert.equal(linked.saved.attempt,originalState.attempt)

    // A copied deep link in a new document has no answer despite browser-
    // local notes being available in the same context.
    const copy=await context.newPage()
    await copy.route('https://**/*',r=>r.abort())
    await copy.clock.setFixedTime(new Date(clock))
    await copy.goto(page.url())
    await blind(copy)
    assert.equal(await copy.getByLabel('预判和失效条件').inputValue(),guidance)
    assert.equal(await copy.evaluate(()=>history.state?.trainingReveal ?? null),null)
    await noChoice(copy)
    // Legacy bookmarks may display a reference, never apply it. This tab
    // genuinely shares the note and both picks with the source page.
    await copy.goto('about:blank')
    await copy.goto(page.url()+'&hypothesis=lower')
    await blind(copy)
    assert.equal(await copy.getByLabel('预判和失效条件').inputValue(),guidance)
    assert.equal(await copy.locator('.casePage input:checked').count(),2)
    assert.match(await copy.locator('.legacyPracticeReference').innerText(),/链接参考情景：低于预期/)
    await noChoice(copy)
    assert.equal(await copy.evaluate(()=>history.state?.trainingReveal ?? null),null)
    await click(button('低于预期',copy))
    assert.equal(await button('提交盲测并核验',copy).isEnabled(),true)
    await copy.reload()
    await blind(copy)
    await noChoice(copy)

    // Exact cpi26 legacy URL → main navigation (not Case.next).
    await copy.goto(base+'#graph/cpi%3Acpi26'+query+'&hypothesis=lower')
    await blind(copy)
    assert.match(await copy.locator('.legacyPracticeReference').innerText(),/低于预期/)
    await noChoice(copy)
    await nav('历史复盘',copy)
    await copy.getByLabel('选择历史事件').waitFor()
    assert.equal(await copy.getByLabel('选择历史事件').inputValue(),'cpi26')
    assert.doesNotMatch(copy.url(),/hypothesis=/)
    await blind(copy)
    await noChoice(copy)
    await copy.close()

    await page.goBack()
    await sameEntry(original)
    await show('trained')
    await page.goForward()
    await sameEntry(linked.key)
    await show('trained')
    await click(button('隐藏后续行情',area))
    await blind()
    assert.equal(await area.locator('.conditional .seg [aria-pressed=true]').count(),0)
    assert.equal(await area.locator('input:checked').count(),2)
    await page.goBack()
    await sameEntry(original)
    await blind()
    await noChoice()
    await page.goForward()
    await sameEntry(linked.key)
    await blind()
    await noChoice()

    // Reverse direction: after redoing the graph, only its explicit
    // same-case replay link inherits the new "browse" disclosure.
    await click(button('仅查看 · 揭晓历史数据',area))
    await show('browse')
    await click(button(/在历史 K 线上验证/,area))
    await replay().waitFor()
    assert.equal(await replay().inputValue(),'us22')
    await show('browse')
    const reverse=(await entry()).saved
    assert.equal(reverse.chainId,originalState.chainId)
    assert.equal(reverse.attempt,originalState.attempt+1)
    assert.equal(reverse.reveal.mode,'browse')
    await page.reload()
    await blind()
    assert.deepEqual(errors,[])
    console.log(width+'px OK · independent same-event practice, graph↔replay handoff, own-chain redo, native Back/Forward, share and reload')
  } finally {
    // Close both tabs even if one fails during setup or an assertion.
    await context.close()
  }
}

export async function checkReplayControls(browser,base,clock) {
  const page=await browser.newPage({viewport:{width:320,height:480},isMobile:true,hasTouch:true,
    timezoneId:browser.browserType().name()==='webkit'?'Asia/Tokyo':'America/New_York'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(8500)
  try {
    await page.clock.install({time:new Date(clock)})
    await page.route('https://**/*',r=>r.abort())
    // Watch DOM commits, including conceal and reload, not just the final paint.
    await page.addInitScript(()=>{
      window.blindSamples={checked:0,violations:[]}
      new MutationObserver(()=>{
        const header=document.querySelector('.caseHeader')
        if (header?.querySelector('select')?.value!=='us22' ||
            !header.querySelector('.actions [aria-expanded=false]')) return
        const chart=header.querySelector('.replayChart')
        if (!chart) return
        window.blindSamples.checked++
        const text=chart.textContent+Array.from(chart.querySelectorAll('[aria-valuetext]'),n=>n.getAttribute('aria-valuetext')).join(' ')
        if (/20:3[1-9]|21,?913\.52|-3\.52%/.test(text) || chart.querySelector('.candleEvents,a,details') ||
            header.querySelector('a[href*="09132022"],a[href*="binance.vision"]') ||
            document.querySelector('.audit,.outcome') || /8\.3%/.test(header.textContent)) {
          window.blindSamples.violations.push(text)
        }
      }).observe(document,{subtree:true,childList:true,characterData:true,attributes:true})
    })
    const chart=page.getByRole('region',{name:'BTC/USDT 复盘 K 线'})
    const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true})
    const tap=name=>button(name,chart).tap()
    const reveal=button('仅查看 · 揭晓实际结果与行情')
    const hide=button('隐藏后续行情')
    const start=chart.getByRole('slider',{name:'起点'})
    const end=chart.getByRole('slider',{name:'终点'})
    const plotted=chart.getByRole('img',{name:/分钟聚合/})
    const move=chart.getByRole('status').locator('strong')
    const check=async (from,to,total)=>{
      await plotted.locator('svg text').first().waitFor()
      assert.equal(await plotted.count(),1)
      assert.equal(await chart.locator('svg').count(),1)
      assert.equal(await start.inputValue(),String(from))
      assert.equal(await end.inputValue(),String(to))
      assert.equal(await end.getAttribute('max'),String(total-1))
      const ticks=(await plotted.locator('svg text').allTextContents()).filter(t=>/^\d+,\d{3}/.test(t))
      assert(ticks.length>=2)
      assert.equal(new Set(ticks).size,ticks.length)
      const bad=await chart.evaluate(el=>[el,...el.querySelectorAll('button,input,summary,.candleEnd,.candleEvents,.candleReadout')]
        .filter(n=>n.clientWidth && (n.scrollWidth>n.clientWidth+1 ||
          (n.matches('button,input,summary') && (n.offsetWidth<44 || n.offsetHeight<44))))
        .map(n=>n.className || n.tagName))
      assert.deepEqual(bad,[])
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    }
    const blind=async()=>{
      await check(0,19,20)
      assert.equal(await start.getAttribute('aria-valuetext'),'2022-09-13 20:10 至 20:11')
      assert.equal(await end.getAttribute('aria-valuetext'),'2022-09-13 20:29 至 20:30')
      assert.equal(await move.textContent(),'+0.47%')
      const {checked,violations}=await page.evaluate(()=>window.blindSamples)
      assert(checked>0)
      assert.deepEqual(violations,[])
    }

    const expand=button('放大图表')
    const modal=page.getByRole('dialog',{name:'复盘 K 线大图'})
    const close=button('关闭大图',modal)
    const focused=async control=>assert(await control.evaluate(async el=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
      const b=el.getBoundingClientRect()
      return document.activeElement===el && el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))
    }),String(control))
    const open=async shown=>{
      const before=await chart.locator('.candleReadout').textContent()
      await expand.tap()
      await modal.locator('svg text').first().waitFor()
      await focused(close)
      assert.equal(await page.locator('.replayChart').count(),1)
      assert.equal(await modal.locator('.candleReadout').textContent(),before)
      assert((await modal.locator('h2').textContent()).includes(shown?'已揭晓':'仅事前'))
      assert.match(await modal.locator('.chartOrigin').innerText(),/北京时间.*观测窗口.*Binance 现货/s)
      assert(await modal.evaluate(el=>{
        const plot=el.querySelector('[role=img]').getBoundingClientRect()
        return el.scrollWidth<=innerWidth+1 && plot.top>=el.querySelector('.chartHeading').getBoundingClientRect().bottom-1 &&
          plot.bottom<=innerHeight+1 && plot.height>150 && plot.width>=innerWidth-50
      }))
    }
    const back=async()=>{
      await modal.waitFor({state:'detached'})
      await focused(expand)
    }

    const url=base+'#replay/us22?span=5&hypothesis=lower'
    await page.goto(url)
    await blind()
    assert.match(await page.locator('.legacyPracticeReference').innerText(),/低于预期/)
    assert.equal(await page.locator('.conditional .seg [aria-pressed=true]').count(),0)
    assert.match(await chart.locator('.candleInfo').innerText(),/事件固定窗口 5 分钟/)
    assert.match(await chart.locator('.candleReadout').innerText(),/可见区间.*20:11 至 20:30/)
    await tap('放大')
    await check(10,19,20)
    assert.equal(await page.locator('.conditional .seg [aria-pressed=true]').count(),0)
    await open(false)
    await check(10,19,20)
    await page.keyboard.press('Control+k')
    assert.equal(await page.locator('dialog[open]').count(),1)
    await button('前移',chart).press('Space')
    await check(5,14,20)
    await page.keyboard.press('Escape')
    await back()
    await check(5,14,20)
    assert.equal(page.url(),url)
    await tap('后移')
    await check(10,19,20)
    await start.tap({position:{x:48,y:22}})
    assert(Number(await start.inputValue())<10)
    await start.press('End')
    await check(18,19,20)
    await tap('复位')
    await blind()
    await reveal.tap()
    await check(0,24,25)
    await tap('放大')
    await tap('放大')
    await check(18,24,25)
    assert.equal(await move.textContent(),'-3.54%')
    await page.setViewportSize({width:568,height:320})
    await open(true)
    await start.press('ArrowRight')
    await check(19,24,25)
    assert.equal(await move.textContent(),'-3.52%')
    assert.deepEqual(await chart.locator('.candleEnd strong').allTextContents(),['22,713.69 USDT','21,913.52 USDT'])
    assert.equal(await end.getAttribute('aria-valuetext'),'2022-09-13 20:34 至 20:35')
    await chart.locator('summary').press('Enter')
    const links=chart.locator('.candleEvents a')
    assert.equal(await links.getAttribute('href'),events.find(e=>e.id==='us22').url)
    await tap('前移')
    await tap('前移')
    await check(13,18,25)
    assert.equal(await chart.locator('summary').count(),0)
    assert.equal(await plotted.getByText('事件',{exact:true}).count(),0)
    await tap('复位')
    await chart.locator('summary').tap()
    await links.waitFor()
    assert.equal(page.url(),url)
    await close.tap()
    await back()
    await check(0,24,25)
    await hide.tap()
    await blind()
    await reveal.press('Enter')
    await tap('放大')
    await open(true)
    // Force a concealment while open, even though the underlying button
    // is inert to normal clicks. Do not let a stale chart survive a commit.
    await page.locator('.caseHeader .actions .primary').evaluate(el=>el.click())
    await modal.waitFor({state:'detached'})
    await blind()
    await reveal.tap()
    await open(true)
    await page.reload()
    await blind()
    assert.equal(await modal.count(),0)
    await reveal.tap()
    await open(true)
    await page.goto(base+'#replay/tariff?span=60')
    await modal.waitFor({state:'detached'})
    await page.locator('.caseHeader select').filter({has:page.locator('option:checked[value=tariff]')}).waitFor()
    await page.setViewportSize({width:320,height:568})
    await open(false)
    assert.doesNotMatch(await modal.innerText(),/去杠杆|清算放大|100%/)
    assert.match(await modal.innerText(),/内嵌档案，未逐根复核/)
    await page.goBack()
    await modal.waitFor({state:'detached'})
    await blind()

    await page.getByLabel('选择历史事件').selectOption('nov26')
    await button('7 天').tap()
    await page.setViewportSize({width:320,height:280})
    await check(0,19,20)
    assert.equal(await chart.locator('details').count(),0)
    await reveal.tap()
    await check(0,23,24)
    await open(true)
    assert.match(await chart.locator('.pending').textContent(),/2026-12-12 07:06/)
    assert.equal(await page.locator('.results [aria-current] strong').textContent(),'数据不足')
    assert.equal(await plotted.getByText('事件',{exact:true}).count(),1)
    await chart.locator('summary').tap()
    assert.deepEqual(await chart.locator('.candleEvents time').allTextContents(),['2026-12-10 03:00','2026-12-10 21:30'])
    assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(n=>n.href)),
      ['dec26','nov26'].map(id=>events.find(e=>e.id===id).url))
    await check(0,23,24)
    await chart.locator('summary').focus()
    for (const control of [links.first(),links.last()]) {
      await page.keyboard.press('Tab')
      await focused(control)
    }
    await page.keyboard.press('Shift+Tab')
    await focused(links.first())
    await tap('放大')
    // Change the selected span while the dialog owns the active plot.
    await page.locator('.interval button').filter({hasText:'1 小时'}).evaluate(el=>el.click())
    await modal.waitFor({state:'detached'})
    await check(0,31,32)
    await hide.tap()
    await check(0,19,20)
    await open(false)
    assert.equal(await chart.locator('details').count(),0)
    assert.equal(await modal.locator('.pending').count(),0)
    await close.tap()
    await back()
    await checkReplayFocus(page,base)
    await checkCpiAvailability(page,base)
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320×568/480/280, 375×320 and 568×320 OK · replay dialog, focus, zoom, pan, exact closes, conceal/reload, grouped events and partial window')
  } finally {
    await page.close()
  }
  for(const width of [1440,390]) await checkTrainingChains(browser,base,clock,width)
}

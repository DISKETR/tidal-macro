import {showGraphTopics} from './graphTopic.mjs'
import assert from 'node:assert/strict'
import {traversalKey} from './linkTraversal.mjs'
import {openNewsRow} from './newsBatch.mjs'
import {events} from '../lib/events.ts'

// Check focus after native keyboard navigation, without scrolling the
// expected element into view from the test. A focus ring can sit behind the
// sticky header even when the browser considers the link visible.
async function checkReplayFocus(page,base,linkKey) {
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
    for (const control of [fed,bls,memo]) await key(linkKey,control)
    for (const control of [bls,fed,summary,end,start]) await key('Shift+'+linkKey,control)

    // A shorter scroll container should reveal links within it as well.
    if (height===280) await page.addStyleTag({content:'.candleEvents{max-height:148px;overflow:auto}'})
    for (const control of [end,summary,fed,bls,memo,disclosure]) await key(linkKey,control)
    await key('Enter',disclosure)
    assert.equal(await summary.count(),0)
    await key('Enter',disclosure)
    assert.equal(await summary.count(),1)
    for (const control of [memo,summary]) await key('Shift+'+linkKey,control)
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
  for (let i=0;i<3;i++) await page.keyboard.press('Shift+'+linkKey)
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
    await openNewsRow(page,page.locator('.newsline').filter({hasText:source.title}).first(),click)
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

async function checkSubmittedEvidenceIsolation(browser,base,clock,width) {
  const phone=width===390
  const context=await browser.newContext({viewport:{width,height:phone?844:936},isMobile:phone,hasTouch:phone})
  const errors=[]
  const mount=async()=>{
    const p=await context.newPage()
    p.setDefaultTimeout(12000)
    p.on('pageerror',error=>errors.push(error.message))
    await p.route('https://**/*',route=>route.abort())
    await p.clock.setFixedTime(new Date(clock))
    return p
  }
  const act=locator=>phone?locator.tap():locator.click()
  const button=(page,name,root=page)=>root.getByRole('button',{name,exact:typeof name==='string'})
  const note=page=>page.getByLabel('预判和失效条件')
  const tag=page=>page.locator('.caseHeader .tag')
  const checkbox=(page,name)=>page.getByRole('checkbox',{name,exact:true})
  const picks=async page=>{
    const names=await page.locator('.casePage .hypothesis label').filter({has:page.locator('input:checked')}).allTextContents()
    return names.map(s=>s.trim())
  }
  const audits=page=>page.locator('.casePage .audit .picked').evaluateAll(rows=>rows.map(node=>
    node.closest('li').querySelector('.row b').textContent.trim().replace(/^\d+\s+/,'')))
  const visit=page=>page.evaluate(()=>({entry:history.state?.tidalEntry,key:globalThis.navigation?.currentEntry?.key,
    receipt:history.state?.trainingReveal??null}))
  const stateIs=(page,label)=>tag(page).filter({hasText:label}).waitFor()
  const blind=async page=>{
    await stateIs(page,'当时已知')
    assert.equal(await page.locator('.casePage .audit,.casePage .outcome').count(),0)
    assert.equal(await note(page).getAttribute('readonly'),null)
  }
  const first='A：提交瞬间只用美元指数和比特币。', second='B：共享草稿改看短端利率。'
  const third='C：新提交冻结这一句，不应进入历史或分享链接。', newest='D：刷新前在另一个标签更新共享草稿。'
  const aSignals=['美元指数','BTC/USDT'], bSignals=['政策利率预期','美债 2 年期收益率']
  const prepared=async (page,expected,signals)=>{
    await stateIs(page,'已提交盲测')
    assert.equal(await note(page).inputValue(),expected)
    assert.notEqual(await note(page).getAttribute('readonly'),null)
    assert.deepEqual(await picks(page),signals)
    assert.deepEqual(await audits(page),signals)
    assert.match(await page.locator('.hypothesis legend').innerText(),/本次提交/)
    const payload=(await visit(page)).receipt
    for(const text of [first,second,third,newest]){
      assert(!page.url().includes(encodeURIComponent(text)))
      assert(!JSON.stringify(payload).includes(text))
    }
  }
  try {
    const p=await mount()
    const nav=async name=>{
      if(phone)await act(button(p,'打开菜单'))
      await act(button(p,name,p.locator('nav:visible')))
    }
    await p.goto(base+'#home'+trainingQuery)
    await nav('历史复盘')
    await p.getByLabel('选择历史事件').selectOption('us22')
    await act(button(p,/查看历史传导图/))
    await p.getByLabel('核验 CPI 事件').waitFor()
    const aURL=p.url(), a=await visit(p)
    await act(button(p,'高于预期'))
    await note(p).fill(first)
    for(const name of aSignals)await checkbox(p,name).check()
    await act(button(p,'提交盲测并核验'))
    await prepared(p,first,aSignals)
    await act(button(p,/在历史 K 线上验证/))
    await p.getByLabel('选择历史事件').waitFor()
    await prepared(p,first,aSignals)
    const linked=await visit(p)
    assert.equal(linked.receipt.reveal.mode,'trained')
    assert.equal(typeof linked.receipt.reveal.submissionId,'number')

    await nav('历史复盘')
    await p.getByLabel('选择历史事件').selectOption('us22')
    const b=await visit(p)
    assert.notEqual(b.entry,linked.entry)
    await blind(p)
    assert.equal(b.receipt,null)
    await act(button(p,'低于预期'))
    await note(p).fill(second)
    for(const name of aSignals)await checkbox(p,name).uncheck()
    for(const name of bSignals)await checkbox(p,name).check()
    await checkbox(p,bSignals[1]).uncheck()
    assert.deepEqual(await picks(p),[bSignals[0]])

    const returnA=async()=>{
      for(let i=0;i<3;i++)await p.goBack()
      await p.waitForURL(aURL)
      const landed=await visit(p)
      assert.equal(landed.entry,a.entry)
      assert.equal(landed.key,a.key)
      await prepared(p,first,aSignals)
      assert.equal(landed.receipt.reveal.submissionId,linked.receipt.reveal.submissionId)
    }
    await returnA()
    await p.goForward()
    await p.getByLabel('选择历史事件').waitFor()
    await prepared(p,first,aSignals)
    await p.goForward();await p.goForward()
    assert.equal((await visit(p)).entry,b.entry)
    await blind(p)
    assert.equal(await note(p).inputValue(),second)
    assert.equal(await button(p,'低于预期').getAttribute('aria-pressed'),'true')
    await returnA()

    const copy=await mount()
    await copy.goto(aURL)
    await blind(copy)
    assert.deepEqual(await picks(copy),[bSignals[0]])
    assert.equal(await note(copy).inputValue(),second)
    assert.equal((await visit(copy)).receipt,null)
    assert.equal(await copy.locator('.conditional [aria-pressed=true]').count(),0)

    // Explicit Replay → Graph carries the same frozen submission, not the
    // currently shared draft. Retrying this practice makes that draft editable.
    await act(button(p,/在历史 K 线上验证/))
    await prepared(p,first,aSignals)
    await act(button(p,/核对失效条件/))
    await p.waitForURL(aURL)
    await prepared(p,first,aSignals)
    await act(button(p,'隐藏后续行情'))
    await blind(p)
    assert.equal(await note(p).inputValue(),second)
    assert.deepEqual(await picks(p),[bSignals[0]])
    assert.equal(await p.locator('.conditional [aria-pressed=true]').count(),0)
    await act(button(p,'仅查看 · 揭晓历史数据'))
    await stateIs(p,'仅查看 · 未计入盲测')
    assert.equal(await note(p).inputValue(),second)
    assert.deepEqual(await audits(p),[])
    assert(!(await visit(p)).receipt?.reveal?.submissionId)

    await act(button(p,'隐藏后续行情'))
    await act(button(p,'低于预期'))
    await checkbox(p,bSignals[1]).check()
    await note(p).fill(third)
    await act(button(p,'提交盲测并核验'))
    await prepared(p,third,bSignals)
    await act(button(p,/在历史 K 线上验证/))
    await prepared(p,third,bSignals)
    await note(copy).fill(newest)
    await prepared(p,third,bSignals)
    await p.reload()
    await blind(p)
    assert.equal(await note(p).inputValue(),newest)
    assert.equal(await p.locator('.conditional [aria-pressed=true]').count(),0)
    assert.deepEqual(errors,[])
    console.log(width+'px OK · submitted evidence and text frozen across separate same-case drafts, Back/Forward and explicit handoff; copy and reload stay blind')
  } finally {await context.close()}
}

const trainingQuery='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
async function trainingPage(browser,clock,width,isMobile=width===390) {
  const phone=width===390
  const page=await browser.newPage({viewport:{width,height:phone?844:936},isMobile,hasTouch:phone})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('https://**/*',route=>route.abort())
  await page.clock.setFixedTime(new Date(clock))
  const act=target=>phone?target.tap():target.click()
  const button=(name,root=page)=>root.getByRole('button',{name,exact:typeof name==='string'})
  const nav=async name=>{
    if(phone)await act(button('打开菜单'))
    await act(button(name,page.locator('nav:visible')))
  }
  return {page,act,button,nav,phone,errors}
}

async function checkAnalogyButtons(browser,base,clock,width) {
  const {page,act,button,nav,errors}=await trainingPage(browser,clock,width)
  const graph=page.locator('.viewport .graph').first()
  const analogy=graph.locator('.replayAnalogy'), action=analogy.locator('.analogyEntry')
  const visit=()=>page.evaluate(()=>({entry:history.state?.tidalEntry,from:history.state?.tidalFrom,href:location.href}))
  const canRead=async focused=>assert(await action.evaluate((el,focused)=>{
    const b=el.getBoundingClientRect(), top=document.querySelector('header.top').getBoundingClientRect().bottom
    return b.height>=44 && b.left>=0 && b.right<=innerWidth+1 && b.top>=top-1 && b.bottom<=innerHeight+1 &&
      el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)) && (!focused||el===document.activeElement)
  },focused))
  const cases=[
    ['fed','联储释放宽松信号',false,'cut24','2024-09-19 02:00'],
    ['etf','ETF 流入，BTC 仍下跌',false,'etp24','2024-01-11 22:30'],
    ['oi','杠杆清算连锁反应',false,'tariff','2025-10-11 05:00'],
    ['hike','联储加息或指引偏鹰',false,'dec26','2026-12-10 03:00'],
    ['cool','CPI 降温，风险资产下跌',false,'nov26','2026-12-10 21:30'],
    ['priced','利好或利空提前兑现',false,'us22','2022-09-13 20:30'],
    ['priced','利好或利空提前兑现',true,'us22','2022-09-13 20:30']
  ]
  async function select([topic,name,reverse,id,at]) {
    const direction=reverse?'反向情景':'传导路径'
    await showGraphTopics(graph,act)
    await act(button(name,graph.locator('.pills')))
    await act(button(direction,graph))
    await act(graph.locator('.nodes button').nth(1))
    const key='replay-analogy:'+topic+':'+(reverse?'reverse':'forward')+':'+id
    assert.equal(await action.getAttribute('data-return'),key)
    assert.equal(await analogy.getAttribute('data-case-id'),id)
    assert.match(await action.innerText(),/（北京）.*BTC\/USDT 现货 K 线/)
    assert.match(await analogy.locator('.analogyScope').innerText(),/不代表因果/)
    assert((await analogy.locator('.analogyTime').innerText()).includes(at))
    if(id==='nov26')assert.match(await analogy.locator('.analogyTime').innerText(),/统计期与口径：2026-11/)
    await action.scrollIntoViewIfNeeded()
    await canRead(false)
    return {key,id,at,direction,name,source:await visit()}
  }
  async function blind(s) {
    const select=page.getByLabel('选择历史事件'), head=page.locator('.caseHeader')
    await select.waitFor()
    assert.equal(await select.inputValue(),s.id)
    assert((await head.innerText()).includes(s.at))
    assert.match(await head.locator('.tag').innerText(),/当时已知/)
    assert.doesNotMatch(await head.innerText(),/8\.3%|21,913\.52|清算放大|100%/)
    assert.equal(await page.locator('.casePage .outcome,.casePage .audit').count(),0)
    assert.equal(await page.evaluate(()=>history.state?.trainingReveal??null),null)
    if(s.id==='tariff')assert.match(await head.locator('h2').innerText(),/关税消息与美股盘后观察/)
  }
  async function open(s,withOrigin=true) {
    await act(action)
    await page.waitForURL(base+'#replay/'+s.id+trainingQuery)
    await blind(s)
    const target=await visit()
    assert.equal(target.from?.entry??null,withOrigin?s.source.entry:null)
    if(withOrigin)assert.notEqual(target.entry,s.source.entry)
    return target
  }
  async function back(s) {
    await page.waitForURL(s.source.href)
    await action.waitFor()
    assert.equal(await action.getAttribute('data-return'),s.key)
    assert.equal(await graph.locator('.pills button[aria-pressed=true]').textContent(),s.name)
    assert.equal(await graph.locator('.graphTitle b').innerText(),s.name)
    assert.equal(await button(s.direction,graph).getAttribute('aria-pressed'),'true')
    assert.equal(await graph.locator('.nodes button').nth(1).getAttribute('aria-pressed'),'true')
    await page.waitForFunction(key=>document.activeElement?.getAttribute('data-return')===key,s.key)
    await canRead(true)
  }
  const returnLink=page.locator('.contextReturn').filter({hasText:'返回传导图'})
  try {
    await page.goto(base+'#home'+trainingQuery)
    await nav('事件传导图')
    for(const row of cases) {
      const s=await select(row), target=await open(s)
      await page.goBack();await back(s)
      assert.notEqual((await open(s)).entry,target.entry)
      await act(returnLink);await back(s)
    }
    const forward=await select(cases[5]),first=await open(forward)
    await nav('事件传导图')
    const reverse=await select(cases[6]),second=await open(reverse)
    assert.equal(first.href,second.href)
    assert.notEqual(first.entry,second.entry)
    assert.notEqual(forward.key,reverse.key)
    await page.goBack();await back(reverse)
    await page.goBack();await page.waitForURL(first.href)
    assert.equal((await visit()).entry,first.entry)
    await blind(forward)
    await act(returnLink);await back(forward)

    if(await page.evaluate(()=>!!window.navigation)) {
      await page.evaluate(target=>{
        const seen=[]
        const on=event=>{
          const hash=new URL(event.destination.url).hash
          if(hash===target && event.navigationType==='push' && event.destination.sameDocument && event.cancelable)
            event.preventDefault()
          seen.push({hash,type:event.navigationType,canceled:event.defaultPrevented})
        }
        navigation.addEventListener('navigate',on)
        window.cancelAnalogy=()=>{navigation.removeEventListener('navigate',on);delete window.cancelAnalogy;return seen}
      },'#replay/us22'+trainingQuery)
      const before=await visit(),y=await page.evaluate(()=>scrollY)
      await action.press('Enter')
      const trace=await page.evaluate(()=>window.cancelAnalogy())
      assert(trace.some(e=>e.hash==='#replay/us22'+trainingQuery&&e.type==='push'&&e.canceled))
      assert.deepEqual(await visit(),before)
      assert(Math.abs(await page.evaluate(()=>scrollY)-y)<=2)
      await canRead(true)
    }
    await page.evaluate(()=>{for(const k of ['replaceState','pushState'])history[k]=()=>{throw new DOMException('fixture denied','SecurityError')}})
    await open(forward,false)
    assert.equal(await returnLink.count(),0)
    await page.goBack();await page.waitForURL(forward.source.href)
    assert.equal(await action.getAttribute('data-return'),forward.key)
    assert.deepEqual(errors,[])
    console.log(width+'px OK · seven priced analogies, real returns/focus, equal URLs, trust, cancellation and read-only')
  } finally {await page.close()}
}

async function checkDisclosureScroll(browser,base,clock,width,isMobile=width===390) {
  const {page,act,button,nav,phone,errors}=await trainingPage(browser,clock,width,isMobile)
  const keyboard=isMobile && browser.browserType().name()==='webkit'
  const area=page.locator('.casePage')
  const readable=locator=>locator.evaluate(el=>{
    const b=el.getBoundingClientRect(),top=document.querySelector('header.top').getBoundingClientRect().bottom
    return b.top>=top && b.bottom<=innerHeight && el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
  })
  try {
    await page.goto(base+'#home'+trainingQuery)
    await nav('历史复盘')
    const event=phone?'cpi26':'us22'
    await page.getByLabel('选择历史事件').selectOption(event)
    await act(button('高于预期',area))
    await page.getByLabel('预判和失效条件').fill('分别确认公布值、美元和 BTC/USDT。')
    for(const signal of ['美元指数','BTC/USDT'])await area.getByLabel(signal,{exact:true}).check()

    const testHandoff=async (fromName,toName)=>{
      const from=button(fromName,area),to=button(toName,area)
      await from.scrollIntoViewIfNeeded()
      await from.focus()
      await from.evaluate(async el=>{
        const raf=requestAnimationFrame.bind(window),cancel=cancelAnimationFrame.bind(window)
        await new Promise(resolve=>raf(()=>raf(resolve)))
        el.addEventListener('click',()=>{
          const held=new Map(), trusted={wheel:0,key:null}
          let id=0
          const observe=event=>{if(event.isTrusted)trusted.wheel++}
          const keydown=event=>{if(event.isTrusted)trusted.key=event.key}
          document.addEventListener('wheel',observe,{capture:true,passive:true})
          document.addEventListener('keydown',keydown,true)
          window.requestAnimationFrame=run=>{held.set(--id,run);return id}
          window.cancelAnimationFrame=job=>job<0?held.delete(job):cancel(job)
          window.studyFrames={trusted,
            step(){for(const [k,fn] of [...held])if(held.delete(k))fn(performance.now())},
            async stable(){let y=scrollY,streak=0
              for(let i=0;i<24&&streak<4;i++){await new Promise(raf);streak=scrollY===y?streak+1:0;y=scrollY}
              return y
            },
            dispose(){
              window.requestAnimationFrame=raf;window.cancelAnimationFrame=cancel
              document.removeEventListener('wheel',observe,true)
              document.removeEventListener('keydown',keydown,true)
              for(const fn of held.values())raf(fn)
              held.clear();delete window.studyFrames
            }}
        },{capture:true,once:true})
      })
      try {
        if(phone)await from.tap()
        else await page.keyboard.press('Enter')
        await to.waitFor()
        // The real render has committed while all candidate RAF work is
        // held. The very first browser frame must not observe BODY here.
        assert(await to.evaluate(el=>el===document.activeElement),'commit focus before a held repaint: '+fromName)
        assert(await readable(to),'commit geometry before a held repaint: '+fromName)
        await page.evaluate(()=>window.studyFrames.step())
        assert(await readable(to),fromName)
        assert(await to.evaluate(el=>el===document.activeElement))
        const {before,delta}=await page.evaluate(()=>{
          const y=scrollY,max=document.scrollingElement.scrollHeight-innerHeight
          return {before:y,delta:y>max/2?-1600:1600}
        })
        if(keyboard) {
          const key=delta>0?'End':'Home'
          await page.keyboard.press(key)
          await page.waitForFunction(({before,key})=>window.studyFrames.trusted.key===key&&Math.abs(scrollY-before)>100,
            {before,key},{polling:25})
        } else {
          await page.mouse.move(width-12,120)
          await page.mouse.wheel(0,delta)
          await page.waitForFunction(before=>window.studyFrames.trusted.wheel>0&&Math.abs(scrollY-before)>100,before,{polling:25})
        }
        const reading=await page.evaluate(()=>window.studyFrames.stable())
        assert(!await readable(to),'trusted scroll takes replacement out of reader\'s current viewport')
        await page.evaluate(()=>{for(let i=0;i<3;i++)window.studyFrames.step()})
        assert(Math.abs(await page.evaluate(()=>window.studyFrames.stable())-reading)<=2,fromName+' should not take the reader back')
        assert(await to.evaluate(el=>el===document.activeElement))
      } finally {await page.evaluate(()=>window.studyFrames?.dispose())}
    }
    const hide='隐藏后续行情',browse='仅查看 · 揭晓实际结果与行情'
    await testHandoff('提交盲测并核验',hide)
    await area.getByText('已提交盲测',{exact:true}).waitFor()
    await testHandoff(hide,browse)
    assert.equal(await area.locator('.conditional [aria-pressed=true]').count(),0)
    assert.equal(await area.locator('input:checked').count(),2)
    const ordinary=button(browse,area)
    await ordinary.evaluate(el=>{if(document.activeElement===el)el.blur()})
    assert(await ordinary.evaluate(el=>el!==document.activeElement))
    await act(ordinary)
    await area.getByText('仅查看 · 未计入盲测',{exact:true}).waitFor()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert(await readable(button(hide,area)))
    await act(button(hide,area))
    await page.getByLabel('选择历史事件').selectOption('etp24')
    await act(button('揭晓实际结果与行情',area))
    await area.getByText('已揭晓',{exact:true}).waitFor()
    await act(button(hide,area))
    await area.getByText('当时已知',{exact:true}).waitFor()
    assert.deepEqual(errors,[])
    console.log(width+'px OK · '+(phone?'tap':'Enter')+', earliest readable focus, trusted '+
      (keyboard?'Home/End':'wheel')+' before correction, hide and no-prediction browse')
  } finally {await page.close()}
}

async function checkReceiptReentry(browser,base,clock,width) {
  const {page,act,button,nav,phone,errors}=await trainingPage(browser,clock,width)
  try {
    // The original 65-series fixture has the registered MU identity but no
    // quote. A real archived batch can exercise the populated detail instead.
    const fixture=await page.request.get(new URL('store/market.json',base).href)
    assert(fixture.ok())
    const {series}=await fixture.json()
    await fixture.dispose()
    const hasMu=!!series.mu?.points?.length
    const titleName=hasMu?'美光科技 MU':'MU · 快照暂缺'
    const missingNote=series.mu?'本批未收录此标的的有效观测':'本批未收录此标的'
    await page.addInitScript(()=>{
      if(!window.navigation||!/^https?:$/.test(location.protocol))return
      localStorage.removeItem('hypous22');localStorage.removeItem('signals:us22')
      const engine=window.navigation,events=[],scrolls=[]
      let consent=null
      const originalScroll=window.scrollTo.bind(window)
      window.scrollTo=(...args)=>{if(consent)scrolls.push(args);return originalScroll(...args)}
      engine.addEventListener('navigate',event=>{
        if(!consent||event.navigationType!=='push'||!event.hashChange||
            !event.destination.sameDocument||!event.isTrusted)return
        const row={hash:new URL(event.destination.url).hash,canCancel:event.cancelable,canceled:false}
        events.push(row)
        if(!consent.pending||consent.hash!==row.hash)return
        consent.pending=false
        if(consent.cancel) {
          event.preventDefault();row.canceled=event.defaultPrevented
          if(consent.next) location.hash=consent.next // not an app navigation or metadata write
        }
      },{capture:true})
      window.ownVisit={arm(x){consent={...x,pending:true}},
        state:()=>({events,scrolls,key:engine.currentEntry.key,origin:history.state?.tidalFrom??null,
          training:history.state?.trainingReveal??null})}
    })
    const prepare=async (practice)=>{
      const area=page.locator('.casePage')
      if(practice) {
        await nav('历史复盘')
        await page.getByLabel('选择历史事件').selectOption('us22')
        await act(button(/查看历史传导图/,area))
        await page.getByLabel('核验 CPI 事件').waitFor()
        await act(button('高于预期',area))
        await page.getByLabel('预判和失效条件').fill('核对美元、BTC/USDT 和公布值。')
        for(const name of ['美元指数','BTC/USDT'])await area.getByLabel(name,{exact:true}).check()
        await act(button('提交盲测并核验',area))
        await area.getByText('已提交盲测',{exact:true}).waitFor()
        const action=button(/在历史 K 线上验证/,area)
        return ()=>phone?action.tap():action.press('Enter')
      }
      await act(button('搜索'))
      const dialog=page.getByRole('dialog',{name:'站内搜索'}),input=dialog.getByRole('textbox',{name:'搜索资产、指标、新闻'})
      await input.fill('MU')
      const result=dialog.locator('[data-search-target="asset/mu"]')
      await result.waitFor()
      assert.equal(await result.locator('.searchIdentity').innerText(),hasMu?'MU':'MU · 本批暂无行情')
      return ()=>phone?result.tap():input.press('Enter')
    }
    const sample=()=>page.evaluate(()=>window.ownVisit.state())
    const repaint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    for(const [practice,mode] of [[true,'normal'],[true,'cancel'],[true,'same'],[true,'other'],[true,'early'],
      [false,'normal'],[false,'same'],[false,'other'],[false,'early']]) {
      await page.goto('about:blank')
      await page.goto(base+'#home'+trainingQuery)
      await page.waitForLoadState('load')
      await page.locator('.status:not([data-state=pending])').first().waitFor()
      if(!await page.evaluate(()=>!!window.ownVisit)) {
        assert.notEqual(browser.browserType().name(),'chromium','native regression must use the real Chromium engine')
        console.log(width+'px · native event API unavailable, no claim on controlled native overlap')
        return
      }
      const activate=await prepare(practice)
      const hash=(practice?'#replay/us22':'#asset/mu')+trainingQuery
      const next=mode==='same'?hash:mode==='other'?hash.replace('days=7&','days=30&'):null
      const before=await sample(),source=page.url()
      await page.evaluate(({hash,next,mode,practice})=>{
        window.ownVisit.arm({hash,next,cancel:['cancel','same','other'].includes(mode)})
        if(mode!=='early')return
        // Controlled legal route fallback, not an assertion about a real
        // loading engine's capabilities. The browser still navigates natively.
        Object.defineProperty(window,'navigation',{value:undefined,configurable:true})
        Object.defineProperty(document,'readyState',{get:()=> 'interactive',configurable:true})
        const push=history.pushState.bind(history),replace=history.replaceState.bind(history)
        history.pushState=(state,unused,url)=>{
          if(new URL(url,location.href).hash===hash)throw new DOMException('fixture: push denied','SecurityError')
          return push(state,unused,url)
        }
        if(!practice)history.replaceState=(state,unused,url)=>{
          if(location.hash===hash)throw new DOMException('fixture: metadata denied','SecurityError')
          return replace(state,unused,url)
        }
      },{hash,next,mode,practice})
      await activate()
      await page.waitForURL(mode==='cancel'?source:base+(next||hash))
      await repaint()
      const after=await sample()
      assert.deepEqual(after.events.map(e=>e.hash),next?[hash,next]:[hash])
      assert.deepEqual(after.events.map(e=>e.canceled),next?[true,false]:[mode==='cancel'])
      assert(after.events.every(e=>e.canCancel))
      assert.equal(after.key===before.key,mode==='cancel')
      if(mode==='cancel')assert.equal(after.training?.reveal?.mode,'trained')
      else if(practice){
        const head=page.locator('.caseHeader')
        if(mode==='normal'){
          assert.equal(after.training?.reveal?.mode,'trained')
          assert(after.origin?.entry)
        }else{
          assert.equal(after.training,null)
          assert.equal(after.origin,null)
          assert.equal(await head.locator('.tag').innerText(),'当时已知')
          assert.equal(await head.locator('.conditional [aria-pressed=true]').count(),0)
          assert.equal(await page.locator('.casePage .results,.casePage .audit').count(),0)
          assert(await button('提交盲测并核验',head).isDisabled())
        }
      } else {
        // Cold MU has a real destination as well, but uses the H2
        // fallback and must not expose an invented quote or provider link.
        const exactTitle=page.getByRole('heading',{level:2,name:titleName,exact:true})
        const panel=page.locator('.viewport section.panel').filter({has:exactTitle})
        const title=panel.getByRole('heading',{level:2,name:titleName,exact:true})
        await title.waitFor()
        assert.equal(await title.count(),1)
        assert.equal(await title.getAttribute('data-page-title')!==null,hasMu)
        if (!hasMu) {
          await panel.getByText(missingNote+'，暂无可核对的读数或变化。',{exact:true}).waitFor()
          assert.equal(await panel.locator('a[href],[role=img],svg').count(),0)
        }
        if(mode==='normal'||mode==='early'){
          const heading=await title.elementHandle()
          try {
            await page.waitForFunction(el=>document.activeElement===el,heading)
            assert(await title.evaluate(el=>{
              const rect=el.getBoundingClientRect()
              const sticky=document.querySelector('header.top').getBoundingClientRect().bottom
              const center=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)
              return rect.top>=sticky-1 && rect.bottom<=innerHeight+1 && el.contains(center)
            }),'the focused MU heading should be readable in this viewport')
          } finally {await heading.dispose()}
          if(mode==='normal')assert.equal(after.origin?.trigger,'global-search')
          else assert.equal(after.origin,null)
        }else{
          assert.equal(after.origin,null)
          assert(await title.evaluate(el=>el!==document.activeElement))
        }
      }
      if(['cancel','same','other'].includes(mode))assert.deepEqual(after.scrolls,[],'no rejected turn may reset scroll')
    }
    assert.deepEqual(errors,[])
    console.log(width+'px OK · real Search and Case callers, native repeated cancellations, owned fallback but no false origin or blind reveal · '+Object.keys(series).length+' series / '+titleName)
  } finally {await page.close()}
}

// A real Back to the same visit must not depend on taking the optional
// historical K-line detour before choosing another case or leaving.
async function checkOrdinaryDisclosureBack(browser,base,clock,width) {
  for(const mode of ['trained picker','browse picker','new attempt calendar','non-CPI picker']) {
    const {page,nav,act,button,errors}=await trainingPage(browser,clock,width)
    const area=page.locator('.casePage'),status=area.locator('.caseHeader .tag')
    const note=page.getByLabel('预判和失效条件')
    const trained=mode==='trained picker'||mode==='new attempt calendar',nonCpi=mode==='non-CPI picker'
    const selected=page.getByLabel(nonCpi?'选择历史事件':'核验 CPI 事件')
    const state=()=>page.evaluate(()=>({hash:location.hash,entry:history.state?.tidalEntry,
      nativeKey:globalThis.navigation?.currentEntry?.key,length:history.length,record:history.state?.trainingReveal??null}))
    const visible=async (tag,reason)=>{
      await status.filter({hasText:tag}).waitFor()
      assert.equal(await area.locator('.actions .primary').getAttribute('aria-expanded'),'true')
      if(trained){
        assert.equal(await note.inputValue(),reason)
        assert.notEqual(await note.getAttribute('readonly'),null)
        assert.equal(await area.locator('.audit .picked').count(),2)
      }else assert.equal(await area.locator('.audit .picked').count(),0)
    }
    const blind=async()=>{
      await status.filter({hasText:'当时已知'}).waitFor()
      assert.equal(await area.locator('.actions .primary').getAttribute('aria-expanded'),'false')
      assert.equal(await area.locator('.audit,.outcome').count(),0)
    }
    try {
      await page.goto(base+'#home'+trainingQuery)
      await nav('历史复盘')
      await page.getByLabel('选择历史事件').selectOption(nonCpi?'etp24':'us22')
      if(!nonCpi)await act(button(/查看历史传导图/,area))
      await selected.waitFor()
      const original=await state(),tag=trained?'已提交盲测':nonCpi?'已揭晓':'仅查看 · 未计入盲测'
      let reason='第一次提交依据：核对美元指数和现货比特币。'
      const submit=async(direction)=>{
        await act(button(direction,area))
        await note.fill(reason)
        for(const name of ['美元指数','BTC/USDT'])await page.getByRole('checkbox',{name,exact:true}).check()
        await act(button('提交盲测并核验',area))
        await visible(tag,reason)
      }
      if(trained)await submit('高于预期')
      else await act(button(nonCpi?'揭晓实际结果与行情':'仅查看 · 揭晓历史数据',area))
      if(mode==='new attempt calendar'){
        const old=(await state()).record.reveal.submissionId
        await act(button('隐藏后续行情',area));await blind()
        assert.equal((await state()).record.reveal,null)
        reason='重练第二次的依据：先排除数据口径差异。'
        await submit('低于预期')
        assert.notEqual((await state()).record.reveal.submissionId,old)
      }
      await visible(tag,reason)
      const committed=await state()
      assert.equal(committed.length,original.length)
      assert.equal(committed.hash,original.hash)
      assert.equal(committed.entry,original.entry)
      assert.equal(committed.nativeKey,original.nativeKey)
      assert.equal(committed.record.entry,original.entry)
      assert.equal(committed.record.reveal.mode,trained?'trained':'browse')
      assert(!JSON.stringify(committed.record).includes(reason))
      assert(!page.url().includes(encodeURIComponent(reason)))

      if(mode==='new attempt calendar'){
        await act(button(/返回日历/,area))
        await page.waitForURL(/#calendar/)
      }else{
        const to=nonCpi?'us22':'cpi26'
        if(browser.browserType().name()==='chromium'){
          await selected.press('ArrowDown')
          // On macOS ArrowDown opens the native menu without committing.
          // Every case starts with a 20xx date. Native typeahead selects
          // the next matching event and fires a real change on this visit.
          if(process.platform==='darwin' && await selected.evaluate(el=>el.matches(':open')))
            await page.keyboard.press('2')
        }else await selected.selectOption(to)
        await page.waitForURL(new RegExp(to+'\\?'))
        assert.equal(await selected.inputValue(),to)
        await blind()
      }
      const destination=await state()
      assert.notEqual(destination.entry,original.entry)
      assert.equal(destination.record,null)
      async function back() {
        await page.goBack()
        await page.waitForURL(base+original.hash)
        const restored=await state()
        assert.equal(restored.entry,original.entry)
        assert.equal(restored.nativeKey,original.nativeKey)
        assert.deepEqual(restored.record,committed.record)
        await visible(tag,reason)
      }
      await back()
      await page.goForward()
      await page.waitForURL(base+destination.hash)
      assert.equal((await state()).record,null)
      await back()
      await page.reload()
      await blind()
      assert.deepEqual(errors,[])
      console.log(width+'px OK · '+mode+' native Back/Forward keeps only the same visit; reload remains blind')
    } finally {await page.close()}
  }
}

export async function checkReplayControls(browser,base,clock) {
  const options={viewport:{width:320,height:480},isMobile:true,hasTouch:true,
    timezoneId:browser.browserType().name()==='webkit'?'Asia/Tokyo':'America/New_York'}
  const linkKey=await traversalKey(browser,options,'link')
  const page=await browser.newPage(options)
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
    const currentVisit=()=>page.evaluate(()=>({
      url:location.href,
      entry:history.state?.tidalEntry??null,
      nativeKey:window.navigation?.currentEntry?.key??null,
      disclosure:history.state?.trainingReveal?.reveal??null
    }))
    const visibleWindow=async()=>({
      window:await chart.locator('.candleInfo').textContent(),
      readout:await chart.locator('.candleReadout').textContent(),
      first:await start.getAttribute('aria-valuetext'),
      last:await end.getAttribute('aria-valuetext'),
      closes:await chart.locator('.candleEnd strong').allTextContents(),
      selectedResult:await page.locator('.outcome .results [aria-current=true]').textContent()
    })
    const tag=page.locator('.caseHeader .tag')
    await reveal.tap()
    await open(true)
    await check(0,24,25)
    const original=await currentVisit()
    const disclosed=await visibleWindow()
    assert(original.entry)
    assert.equal(original.disclosure?.mode,'browse')
    assert.match(await tag.innerText(),/仅查看 · 未计入盲测/)
    assert.match(await page.locator('.outcome h2').innerText(),/8\.3%/)
    assert.match(disclosed.window,/事件固定窗口 5 分钟/)
    assert.equal(disclosed.last,'2022-09-13 20:34 至 20:35')
    assert.equal(disclosed.closes.at(-1),'21,913.52 USDT')

    await page.goto(base+'#replay/tariff?span=60')
    await modal.waitFor({state:'detached'})
    await page.locator('.caseHeader select').filter({has:page.locator('option:checked[value=tariff]')}).waitFor()
    const tariff=await currentVisit()
    assert(tariff.entry)
    assert.notEqual(tariff.entry,original.entry)
    if (original.nativeKey) assert.notEqual(tariff.nativeKey,original.nativeKey)
    assert.equal(tariff.disclosure,null)
    assert.match(await tag.innerText(),/当时已知/)
    assert.equal(await page.locator('.casePage .outcome,.casePage .audit').count(),0)
    await page.setViewportSize({width:320,height:568})
    await open(false)
    assert.doesNotMatch(await modal.innerText(),/去杠杆|清算放大|100%/)
    assert.match(await modal.innerText(),/内嵌档案，未逐根复核/)
    await page.goBack()
    await modal.waitFor({state:'detached'})
    // The same history slot restores an explicit disclosure, not its dialog.
    assert.deepEqual(await currentVisit(),original)
    await check(0,24,25)
    assert.deepEqual(await visibleWindow(),disclosed)
    assert.match(await tag.innerText(),/仅查看 · 未计入盲测/)
    assert.match(await page.locator('.outcome h2').innerText(),/8\.3%/)
    assert.equal(await modal.count(),0)

    // Exercise the original full blind/chart check after a real concealment.
    const samplesBeforeHide=await page.evaluate(()=>window.blindSamples.checked)
    await hide.tap()
    await blind()
    assert((await page.evaluate(()=>window.blindSamples.checked))>samplesBeforeHide)
    assert.equal((await currentVisit()).disclosure,null)
    assert.equal(await modal.count(),0)

    // Reopen before leaving, so a fresh document at precisely the same URL
    // cannot pass by inheriting an already-concealed training state.
    await reveal.tap()
    await check(0,24,25)
    assert.equal((await currentVisit()).disclosure?.mode,'browse')
    await page.goto('about:blank')
    await page.goto(original.url)
    await blind()
    const fresh=await currentVisit()
    assert.equal(fresh.url,original.url)
    assert(fresh.entry)
    assert.notEqual(fresh.entry,original.entry)
    assert.equal(fresh.disclosure,null)
    assert.equal(await page.locator('.conditional .seg [aria-pressed=true]').count(),0)
    assert.equal(await modal.count(),0)
    console.log('OK · plain Back restores exact revealed 5-minute replay without its dialog; true Hide and fresh same-URL document stay blind')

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
      await page.keyboard.press(linkKey)
      await focused(control)
    }
    await page.keyboard.press('Shift+'+linkKey)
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
    await checkReplayFocus(page,base,linkKey)
    await checkCpiAvailability(page,base)
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' 320×568/480/280, 375×320 and 568×320 OK · replay dialog, focus, zoom, pan, exact closes, conceal/reload, grouped events and partial window')
  } finally {
    await page.close()
  }
  for(const width of [1440,390]) await checkTrainingChains(browser,base,clock,width)
  for(const width of [1440,390]) await checkSubmittedEvidenceIsolation(browser,base,clock,width)
  for(const width of [1440,390]) await checkOrdinaryDisclosureBack(browser,base,clock,width)
  for(const width of [1440,390]) await checkAnalogyButtons(browser,base,clock,width)
  for(const width of [1440,390]) await checkDisclosureScroll(browser,base,clock,width)
  // Playwright rejects mouse.wheel in mobile WebKit. Keep the mobile tap
  // and keyboard scroll above, then repeat at the same touch size with a wheel.
  if(browser.browserType().name()==='webkit')await checkDisclosureScroll(browser,base,clock,390,false)
  for(const width of [1440,390]) await checkReceiptReentry(browser,base,clock,width)
}

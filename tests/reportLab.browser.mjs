// node tests/reportLab.browser.mjs
// TIDAL_V03_STORE optionally supplies a verified public snapshot with matching
// sample editions. The two same-day signed issues are in the repository.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {evidenceHref,issueRecord} from '../ui/evidence.js'
import {buildResearchTask} from '../ui/reportLab.js'
import {researchCases} from '../ui/reportLabCases.js'
import {publicationAt,storedPublication,storeFixture} from './storeFixture.mjs'

const root='https://research.test/tidal-macro/'
const html=readFileSync('public/index.html')
const publication=process.env.TIDAL_V03_STORE?publicationAt(process.env.TIDAL_V03_STORE):storedPublication()
const {reports}=JSON.parse(publication.raw.report)
const [a,b]=['136','137'].map(id=>JSON.parse(readFileSync('content/report-editions/'+id+'.json')))
const selection={days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0}
const pinned=report=>evidenceHref('report',report.day,selection,issueRecord(report))
const taskA=buildResearchTask(a),taskB=buildResearchTask(b)
function sampleFor(report) {
  const task=buildResearchTask(report)
  return researchCases.find(entry=>entry.id===task?.id)
}
const daysWithSample=reports.filter(sampleFor).map(report=>report.day)
assert.equal(a.day,b.day)
assert.notEqual(taskA.id,taskB.id)
assert.deepEqual([taskA.facts.length,taskB.facts.length],[8,8])
const marker='松林回声离线校验'
const view={title:marker,refs:['btc','eth'],
  inference:'若两种资产同向走强，可能反映风险偏好回升。',
  confirm:'核对后续同一时段两者的方向能否继续一致。',
  refute:'若两者走势持续相反，应重新考虑共同因素。',
  limit:'存档中相邻观测不能单独证明因果关系。'}
const answer=task=>({id:task.id,views:[view]})
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})

async function check(width) {
  const touch=width<600,errors=[],fixture=storeFixture(publication)
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:touch,hasTouch:touch,
    serviceWorkers:'block',acceptDownloads:true,locale:'zh-CN'})
  try {
    await ctx.routeWebSocket('**/*',ws=>{errors.push('unexpected socket');ws.close()})
    await ctx.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url())
      if (JSON.stringify([url.href,req.headers(),req.postData()]).includes(marker) ||
          url.href.includes(encodeURIComponent(marker))) errors.push('draft in request')
      if (req.method()==='GET' && url.href===root)
        return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      const name=url.href.startsWith(root) && /^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.exec(url.pathname)?.[1]
      if (req.method()==='GET' && name) return fixture.fulfill(route,name)
      errors.push('unapproved '+req.resourceType()+' '+url.origin)
      return route.abort()
    })
    // Capture only the writes initiated by this page, leaving the OS clipboard untouched.
    await ctx.addInitScript(()=>{
      window.clipboardWrites=[]
      Object.defineProperty(navigator,'clipboard',{value:{
        writeText:async text=>{
          if (window.rejectCopy) throw new DOMException('Denied','NotAllowedError')
          window.clipboardWrites.push(text)
        }
      }})
    })
    const page=await ctx.newPage()
    const screenshot=name=>process.env.REPORT_LAB_SCREENSHOTS && page.screenshot({
      path:process.env.REPORT_LAB_SCREENSHOTS+'/'+width+'-'+name+'.png'})
    page.setDefaultTimeout(10000)
    page.on('pageerror',err=>errors.push(err.message))
    await page.clock.setFixedTime(new Date(publication.meta.built))
    const lab=page.locator('.report-lab'),summary=lab.locator(':scope > summary')
    const dates=page.locator('select[aria-label="历史日报"]')
    const input=lab.getByLabel('粘贴模型 JSON'),alert=lab.locator('[role=alert]')
    const imported=lab.locator('[data-reading=import]'),sample=lab.locator('[data-reading=sample]')
    const button=(name,scope=lab)=>scope.getByRole('button',{name,exact:true})
    async function activate(target) {
      if (touch) return target.tap()
      await target.focus()
      assert(await target.evaluate(el=>document.activeElement===el))
      await page.keyboard.press('Enter')
    }
    async function save(name,scope) {
      const pending=page.waitForEvent('download')
      await activate(button(name,scope))
      const download=await pending
      assert.equal(await download.failure(),null)
      return new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(await download.path()))
    }
    async function fits() {
      assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(
        'html,.report-lab,.report-lab :is(summary,button,textarea,[data-reading],[data-fact])'
      )].filter(el=>el.clientWidth && (el.scrollWidth>el.clientWidth+1 ||
        el.getBoundingClientRect().right>innerWidth+1 || el.getBoundingClientRect().left< -1))
        .map(el=>el.className||el.tagName)),[])
    }
    async function noPrivateState() {
      const state=await page.evaluate(()=>[location.href,history.state,{...sessionStorage}])
      const saved=JSON.stringify([state,await ctx.storageState({indexedDB:true})])
      assert(!saved.includes(marker) && !saved.includes(encodeURIComponent(marker)),'draft in storage or navigation')
    }
    async function open(report,marked=daysWithSample) {
      await page.locator('.rp-asof a[href="'+pinned(report)+'"]').waitFor()
      const labels=await dates.evaluate(el=>Array.from(el.options).filter(o=>o.value).map(o=>[o.value,o.label]))
      assert.deepEqual(labels,reports.map(r=>[r.day,r.day+(marked.includes(r.day)?' · AI 样例':'')]))
      await summary.waitFor()
      assert.match(await summary.innerText(),/AI 研究/)
      assert.equal(await lab.evaluate(el=>el.open),false)
      assert.equal(await input.isVisible(),false)
      await activate(summary)
      await input.waitFor()
      assert.equal(await input.inputValue(),'')
      assert.equal(await imported.count(),0)
      assert.equal(await alert.isVisible(),false)
      assert.equal(await lab.locator('a[data-evidence]').count(),0)
      if (report===a || report===b) {
        assert.equal(await page.locator('.rp-quotes a[data-evidence]').count(),8)
        assert.equal(await page.locator('.rp-content a[data-evidence][href*="metric="]').count(),15)
      }
      const task=buildResearchTask(report)
      const match=researchCases.find(entry=>entry.id===task.id)
      const rows=await lab.locator('[data-fact]').evaluateAll(nodes=>nodes.map(el=>[el.dataset.fact,el.innerText]))
      assert.equal(rows.length,task.facts.length)
      assert.match(await lab.locator('.lab-work > p').first().innerText(),/北京时间/)
      assert.doesNotMatch(await lab.locator('.lab-facts').innerText(),/北京时间/)
      // Units can move to the next line together. Do not strand the last
      // character of a price or timestamp, e.g. the 司 in USD/盎司 at 320.
      const orphans=await lab.locator('[data-fact] :is(strong,small)').evaluateAll(nodes=>nodes.filter(el=>{
        const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),range=document.createRange()
        const lines=[]
        while(walker.nextNode()) {
          const node=walker.currentNode
          for(const {index} of node.data.matchAll(/\S/g)) {
            range.setStart(node,index)
            range.setEnd(node,index+1)
            lines.push(Math.round(range.getBoundingClientRect().bottom))
          }
        }
        return lines.length>1 && lines.at(-1)!==lines.at(-2)
      }).map(el=>el.textContent))
      assert.deepEqual(orphans,[])
      for (const fact of task.facts) {
        const line=rows.find(([key])=>key===fact.key)?.[1]
        assert(line?.includes(fact.name) && line.includes(fact.value) && line.includes(fact.move),fact.key)
      }
      assert.equal(await sample.count(),match?1:0)
      if (match) {
        // Native selects can silently clip the selected text even when the
        // surrounding document has no overflow. Measure with this control's font.
        const {room,needed}=await dates.evaluate(el=>{
          const style=getComputedStyle(el),probe=document.createElement('span')
          probe.style.cssText='position:fixed;visibility:hidden;white-space:pre'
          for (const key of ['fontFamily','fontSize','fontWeight','letterSpacing','fontVariantNumeric'])
            probe.style[key]=style[key]
          probe.textContent=el.selectedOptions[0].label
          document.body.append(probe)
          const needed=probe.getBoundingClientRect().width
          probe.remove()
          return {room:el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),needed}
        })
        assert(needed<=room+1,'AI 样例 label needs '+needed+'px, available '+room+'px at '+width)
        for(const item of match.views) assert((await sample.textContent()).includes(item.title))
        await sample.evaluate(el=>el.scrollIntoView({block:'center'}))
        await screenshot(report.day)
        assert.deepEqual(JSON.parse(await save('导出样例')),match)
      } else {
        const hint=await lab.locator('.lab-empty').innerText()
        assert.match(hint,/暂无匹配/)
        assert.equal(hint.includes('历史日报'),marked.length>0)
        if (marked.length) assert.match(hint,/AI 样例/)
      }
      await fits()
    }
    async function reject(raw) {
      await input.fill(raw)
      await activate(button('校验并研读'))
      await alert.waitFor()
      assert.match(await alert.innerText(),/\p{Script=Han}/u)
      assert(await input.evaluate(el=>el===document.activeElement && el.getAttribute('aria-invalid')==='true'))
      assert.equal(await imported.count(),0)
      assert.equal(await input.inputValue(),raw)
      await noPrivateState()
    }
    async function accept(task) {
      const raw=JSON.stringify(answer(task),null,2)
      await input.fill(raw)
      await activate(button('校验并研读'))
      await imported.waitFor()
      assert.equal(await input.inputValue(),raw)
      assert.equal(await alert.isVisible(),false)
      const text=await imported.innerText()
      assert.match(text,/来源未核验/)
      assert(await imported.evaluate(el=>el.contains(document.activeElement)))
      for(const key of ['title','inference','confirm','refute','limit']) assert(text.includes(view[key]),key)
      for(const key of view.refs) {
        const fact=task.facts.find(f=>f.key===key)
        assert(text.includes(fact.name) && text.includes(fact.value),key)
      }
      await noPrivateState()
      await fits()
    }

    await page.goto(root+pinned(a))
    await open(a)
    await summary.evaluate(el=>el.scrollIntoView({block:'center'}))
    await screenshot('facts')
    const original=await save('导出 Markdown',page)
    assert.deepEqual(await page.evaluate(()=>window.clipboardWrites),[])
    await activate(button('复制研究任务'))
    await page.waitForFunction(()=>window.clipboardWrites.length)
    assert.deepEqual(await page.evaluate(()=>window.clipboardWrites),[taskA.prompt])
    assert.equal(await save('下载研究任务'),taskA.prompt)
    await page.evaluate(()=>{window.rejectCopy=true})
    await activate(button('复制研究任务'))
    const fallback=lab.getByLabel('本期研究任务')
    await fallback.waitFor()
    assert.equal(await fallback.inputValue(),taskA.prompt)
    assert(await fallback.evaluate(el=>el.readOnly && el===document.activeElement))
    await activate(lab.getByText('查看提示词与证据',{exact:true}))
    await input.fill(marker)
    await activate(summary)
    assert.equal(await input.isVisible(),false)
    await activate(summary)
    assert.equal(await input.inputValue(),marker)
    // A manual paste must be rejected before maxlength can clip it to a
    // different document. Dispatch only this field's event, never OS paste.
    assert.equal(await input.getAttribute('maxlength'),'12000')
    const blocked=await input.evaluate(el=>{
      el.focus()
      el.select()
      const clipboardData=new DataTransfer()
      clipboardData.setData('text/plain','文'.repeat(12001))
      return !el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}))
    })
    assert(blocked)
    await alert.waitFor()
    assert.match(await alert.innerText(),/12,?000/)
    assert.equal(await input.inputValue(),marker)
    await reject('{')
    await reject(JSON.stringify(answer(taskB)))
    await reject(JSON.stringify({id:taskA.id,views:[{...view,refs:['btc','btc']}]}))
    await reject(JSON.stringify({id:taskA.id,views:[{...view,inference:'未经证据核验的涨幅达到 80%。'}]}))
    await accept(taskA)
    await imported.evaluate(el=>el.scrollIntoView({block:'center'}))
    await screenshot('answer')
    assert.deepEqual(JSON.parse(await save('导出研读')),answer(taskA))
    assert.equal(await save('导出 Markdown',page),original)
    const signed=await save('下载签发原稿',page)
    assert.deepEqual(JSON.parse(signed.split('\n~~~json\n')[1].split('\n~~~\n')[0]),a)
    assert(!signed.includes(marker))
    await activate(button('清空'))
    assert(await input.evaluate(el=>el===document.activeElement))
    assert.equal(await imported.count(),0)
    assert.equal(await input.inputValue(),'')
    await accept(taskA)
    // Check actual animation frames for a blank body during same-day navigation.
    await page.evaluate(()=>{
      window.blankReport=false
      const watch=()=>{
        if (!document.querySelector('.rp-content .rp-entry')) window.blankReport=true
        window.frame=requestAnimationFrame(watch)
      }
      watch()
    })
    await activate(page.locator('[aria-label="同日版本"] a[href="'+pinned(b)+'"]'))
    await open(b)
    assert.equal(await save('下载研究任务'),taskB.prompt)
    await reject(JSON.stringify(answer(taskA)))
    await accept(taskB)
    await page.goBack()
    await open(a)
    assert.equal(await page.evaluate(()=>{cancelAnimationFrame(window.frame);return window.blankReport}),false)
    await input.fill(marker)
    await page.reload()
    await open(a)
    await noPrivateState()

    let matches=0
    for(const [i,report] of reports.entries()) {
      const hasSample=daysWithSample.includes(report.day)
      if (i && !hasSample) continue
      await dates.selectOption(report.day)
      await open(report)
      if (hasSample) matches++
    }
    if (matches) {
      // Synthetic revisions have the same date, timestamp and market values.
      // Old examples must not follow the date to a different signed payload.
      const revised=reports.map(r=>daysWithSample.includes(r.day)
        ? {...r,lead:r.lead+'〔离线测试修订〕'} : r)
      fixture.set('report',{reports:revised})
      await page.goto('about:blank')
      await page.goto(root+pinned(revised.find(r=>r.day===daysWithSample[0])))
      await open(revised.find(r=>r.day===daysWithSample[0]),[])
    }
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({width,input:touch?'touch':'keyboard',matches,sameDay:'A → B → A',
      facts:taskA.facts.length,metricLinks:15,downloads:true,privateState:false,
      revisionsWithoutLabels:matches,pasteBlocked:true,foldRetained:true}))
  } finally {await ctx.close()}
}
try {
  for(const width of [320,390,1440]) await check(width)
} finally {await browser.close()}

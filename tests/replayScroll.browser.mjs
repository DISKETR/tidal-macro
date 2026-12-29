import {showGraphTopics} from './graphTopic.mjs'
import assert from 'node:assert/strict'

const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const replay='#replay/us22'+query
const visit=page=>page.evaluate(()=>({
  href:location.href,entry:history.state?.tidalEntry,native:navigation.currentEntry.key,
  from:history.state?.tidalFrom?.entry,reveal:history.state?.trainingReveal??null
}))

// Gate only frames queued during the final traversal. Leave native history,
// scrolling, focus, and the real Enter event untouched.
function armReturn({source,replay}) {
  const raf=window.requestAnimationFrame.bind(window), cancel=window.cancelAnimationFrame.bind(window)
  const pending=new Map()
  const trace=window.returnTrace={keys:[],canceled:[],returned:false}
  let id=0
  window.requestAnimationFrame=fn=>{
    if(location.href!==source.href)return raf(fn)
    pending.set(--id,fn)
    return id
  }
  window.cancelAnimationFrame=key=>{if(!pending.delete(key))cancel(key)}
  addEventListener('hashchange',()=>{
    trace.returned=location.href===source.href
    // A probe verifies the two orders even if a future fix needs no frame.
    requestAnimationFrame(()=>{trace.frameRan=true})
  },{once:true})
  window.finishReturn=()=>{
    window.requestAnimationFrame=raf
    trace.frames=pending.size-1
  }
  window.releaseReturn=async()=>{
    for(const [id,fn] of pending)raf(t=>{if(pending.delete(id))fn(t)})
    await new Promise(resolve=>raf(()=>raf(resolve)))
    window.cancelAnimationFrame=cancel
  }
  addEventListener('keydown',e=>{
    if(e.key==='Enter')trace.keys.push({y:scrollY,key:e.target.dataset.return,trusted:e.isTrusted,
      frameRan:!!trace.frameRan})
  },true)
  navigation.addEventListener('navigate',event=>{
    if(event.navigationType==='push' && event.destination.sameDocument &&
       new URL(event.destination.url).hash===replay && event.cancelable){
      event.preventDefault()
      trace.canceled.push(event.defaultPrevented)
    }
  })
}

async function scenario(browser,base,clock,width,frameFirst) {
  const phone=width===390
  const page=await browser.newPage({viewport:{width,height:phone?844:936},isMobile:phone,hasTouch:phone})
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const act=el=>phone?el.tap():el.click()
  const button=(name,root=page)=>root.getByRole('button',{name,exact:true})
  const graph=page.locator('.viewport .graph').first()
  const action=graph.locator('.replayAnalogy .analogyEntry')
  const topic=graph.locator('.pills button').filter({hasText:/^利好或利空提前兑现$/})
  const node=graph.locator('.nodes button').nth(1)
  async function open(reverse) {
    if(phone)await act(button('打开菜单'))
    await act(button('事件传导图',page.locator('nav:visible')))
    await showGraphTopics(graph,act)
    await act(topic)
    await act(button(reverse?'反向情景':'传导路径',graph))
    await act(node)
    await action.scrollIntoViewIfNeeded()
    const source=await visit(page)
    const origin=await sample(false)
    await act(action)
    await page.waitForURL(base+replay)
    await blind()
    const target=await visit(page)
    assert.equal(target.from,source.entry)
    assert.notEqual(target.entry,source.entry)
    return {source,target,origin}
  }
  async function blind() {
    const select=page.getByLabel('选择历史事件')
    await select.waitFor()
    assert.equal(await select.inputValue(),'us22')
    const head=page.locator('.caseHeader')
    assert.match(await head.innerText(),/2022-09-13 20:30/)
    assert.match(await head.locator('.tag').innerText(),/当时已知/)
    assert.doesNotMatch(await head.innerText(),/8\.3%|21,913\.52|清算放大|100%/)
    assert.equal(await page.locator('.casePage .outcome,.casePage .audit').count(),0)
    assert.equal((await visit(page)).reveal,null)
  }
  const anchor=reverse=>'replay-analogy:priced:'+(reverse?'reverse':'forward')+':us22'
  async function returned(source,reverse) {
    await page.waitForURL(source.href)
    await page.waitForFunction(key=>document.activeElement?.dataset.return===key,anchor(reverse),{polling:20})
    assert.deepEqual(await visit(page),source)
    assert.equal(await action.getAttribute('data-return'),anchor(reverse))
    for(const control of [topic,node,button(reverse?'反向情景':'传导路径',graph)])
      assert.equal(await control.getAttribute('aria-pressed'),'true')
  }
  async function sample(requireFocus=true) {
    const point=await action.evaluate(el=>{
      const b=el.getBoundingClientRect(),top=document.querySelector('header.top').getBoundingClientRect().bottom
      return {y:scrollY,top:b.top,focused:el===document.activeElement,readable:b.height>=44 && b.left>=0 &&
        b.right<=innerWidth+1 && b.top>=top-1 && b.bottom<=innerHeight+1 &&
        el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))}
    })
    assert((!requireFocus || point.focused) && point.readable,JSON.stringify(point))
    return {y:point.y,top:point.top}
  }
  try {
    await page.route('https://**/*',route=>route.abort())
    await page.clock.setFixedTime(new Date(clock))
    await page.goto(base+'#home'+query)
    const first=await open(false),second=await open(true)
    assert.equal(first.target.href,second.target.href)
    assert.notEqual(first.target.native,second.target.native)
    assert.notEqual(first.target.entry,second.target.entry)
    await page.goBack()
    await returned(second.source,true)
    await page.goBack()
    await page.waitForURL(first.target.href)
    await blind()
    assert.deepEqual(await visit(page),first.target)
    await page.evaluate(armReturn,{source:first.source,replay})
    await act(page.locator('.contextReturn').filter({hasText:'返回传导图'}))
    await page.waitForFunction(()=>window.returnTrace.returned,null,{polling:20})
    await returned(first.source,false)
    const before=await sample()
    await page.evaluate(()=>window.finishReturn())
    const stack=()=>page.evaluate(()=>({length:history.length,index:navigation.currentEntry.index,
      entries:navigation.entries().map(e=>[e.key,e.url])}))
    const historyBefore=await stack()
    const release=()=>page.evaluate(()=>window.releaseReturn())
    if(frameFirst)await release()
    await page.keyboard.press('Enter')
    if(!frameFirst)await release()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const after=await sample()
    const trace=await page.evaluate(()=>window.returnTrace)
    console.log('QA-119-R1',width,frameFirst?'frame-first':'key-first',{origin:first.origin,before,...trace,after})
    assert.deepEqual(trace.canceled,[true])
    assert.equal(trace.keys.length,1)
    assert.equal(trace.frameRan,true)
    assert.equal(trace.keys[0].frameRan,frameFirst)
    assert.equal(trace.keys[0].key,anchor(false))
    assert(trace.keys[0].trusted)
    assert.deepEqual(await visit(page),first.source)
    assert.deepEqual(await stack(),historyBefore)
    assert.deepEqual(errors,[])
    for(const k of ['y','top']) {
      const values=[first.origin[k],before[k],after[k]]
      if(k==='y')values.splice(2,0,trace.keys[0].y)
      assert(Math.max(...values)-Math.min(...values)<=2,k+' drift '+values.join(' → '))
    }
  } finally {await page.close()}
}

export async function checkReplayScroll(browser,base,clock) {
  for(const width of [1440,390])for(const first of [false,true])
    await scenario(browser,base,clock,width,first)
}

import {showGraphTopics} from './graphTopic.mjs'
import assert from 'node:assert/strict'

const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const risk=[['oi','持仓量'],['funding','资金费率'],['longliq','多头爆仓'],['shortliq','空头爆仓']]
const controls = [
  {id:'comparison-similar',panel:'.panel.compare',label:'历史相似行情 ↗',route:/^replay\/similar$/,body:'.matches'},
  {id:'comparison-correlation',panel:'.panel.compare',label:'相关性分析 ↗',route:/^cross\/nasdaq$/,body:'.correlation'},
  {id:'compact-graph',panel:'.viewport > .graph',label:'展开推演 ↗',route:/^graph\/cpi$/,body:'.viewport > .graph .pills'},
  {id:'etf-detail',panel:'.etfPanel',label:'明细 ↗',route:/^asset\/etf$/,body:'[data-page-title]'},
  {id:'risk-analysis',panel:'risk-head',label:'更多 ↗',route:/^btc$/,body:'main'},
  ...risk.map(([id,name])=>({id:'risk-'+id,panel:'risk-head',label:new RegExp(name),route:new RegExp('^asset/'+id+'$'),
    body:'[data-page-title]',alreadyTracked:true}))
]
const exact=name=>typeof name==='string'
const routePath=url=>decodeURIComponent(new URL(url).hash.slice(1).split('?')[0])
const spot=locator=>locator.evaluate(el=>{
  const b=el.getBoundingClientRect(), hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)
  return {active:el===document.activeElement,hit:!!hit&&el.contains(hit),tag:document.activeElement?.tagName,
    label:el.innerText.trim(),top:b.top,native:navigation.currentEntry?.key}
})
async function focusWithin(page,loc) {
  const el=await loc.elementHandle()
  try {await page.waitForFunction(node=>document.activeElement===node,el,{timeout:1850})}
  catch {return spot(loc)}
  finally {await el.dispose()}
  return spot(loc)
}
export async function checkHomeDrilldownReturn(page,base,width,{collect=false,extraNegative=true}={}) {
  const home=base+'#home'+query
  const press=loc=>width===390?loc.tap():loc.click()
  const ready=async()=>{
    await page.waitForURL(home)
    await page.locator('header.top .status[data-state=synced]').waitFor()
  }
  await page.goto(home)
  await ready()
  const evidence=[]
  for(const c of controls) {
    const e={id:c.id,width};evidence.push(e)
    try {
      const scope=c.panel==='risk-head'?page.locator('section.panel').filter({has:page.getByRole('heading',{name:'合约与清算',exact:true})}):page.locator(c.panel).first()
      const trigger=scope.getByRole('button',{name:c.label,exact:exact(c.label)})
      await trigger.waitFor()
      e.source=await spot(trigger)
      e.marker=await trigger.getAttribute('data-return')
      await press(trigger)
      await page.waitForURL(url=>c.route.test(routePath(url)))
      e.dest=page.url()
      if(c.id==='compact-graph')await showGraphTopics(page.locator('.viewport > .graph'),press)
      await page.locator(c.body).first().waitFor()
      if(c.id==='compact-graph')assert.equal(await page.locator('.viewport > .graph .pills button').count(),12)
      e.destinationHasHomeSource=await page.evaluate(()=>history.state?.tidalFrom?.page==='home')
      await page.goBack()
      await ready()
      e.returned=await focusWithin(page,trigger)
      assert.equal(e.returned.native,e.source.native,c.id+' not original native source slot')
      assert(e.returned.active&&e.returned.hit,c.id+' lost the visible exact original source button after Back')
      assert(e.destinationHasHomeSource,c.id+' omitted its actual home-origin receipt')
      if(c.id==='comparison-similar') {
        // The restored button is already naturally focused. Re-enter via
        // the keyboard, go Back again, then continue native tab order.
        await page.keyboard.press('Enter')
        await page.waitForURL(url=>c.route.test(routePath(url)))
        await page.locator(c.body).waitFor()
        await page.goBack()
        await ready()
        const keyboardReturn=await focusWithin(page,trigger)
        assert(keyboardReturn.active&&keyboardReturn.hit)
        assert.equal(keyboardReturn.native,e.source.native)
        await page.keyboard.press('Tab')
        const following=scope.getByRole('button',{name:'美股行业对照 ↗',exact:true})
        assert.equal(await following.evaluate(el=>el===document.activeElement),true)
        e.keyboardAndNextTab=true
      }
      e.status='pass'
    } catch(err) {
      e.status='fail';e.reason=String(err.message??err).slice(0,280)
      if(!collect)throw err
      if(page.url()!==home) {await page.goto(home);await ready()}
    }
  }
  if(extraNegative) {
    // Fresh direct documents must not claim the preceding Home button,
    // even if the copied hash can describe precisely the same destination.
    for(const c of evidence.filter(x=>!controls.find(z=>z.id===x.id).alreadyTracked&&x.dest)) {
      await page.goto('about:blank')
      await page.goto(c.dest)
      await page.locator('header.top .status[data-state=synced]').waitFor()
      assert.equal(await page.evaluate(()=>history.state?.tidalFrom??null),null,c.id+' fabricated origin in a fresh direct document')
      c.directNoOrigin=true
    }
    // The same shared comparison component on its full, non-Home page
    // must not stamp an unrelated control with the Home focus identity.
    await page.goto(base+'#cross/nasdaq'+query)
    await page.locator('header.top .status[data-state=synced]').waitFor()
    const standalone=page.getByRole('button',{name:'历史相似行情 ↗',exact:true})
    await standalone.waitFor()
    assert.equal(await standalone.getAttribute('data-return'),null)
    await press(standalone)
    await page.waitForURL(url=>routePath(url)==='replay/similar')
    assert.notEqual(await page.evaluate(()=>history.state?.tidalFrom?.page),'home')
    evidence.find(x=>x.id==='comparison-similar').nonHomeNoOrigin=true
  }
  await page.goto(home)
  return evidence
}

// Offline only. node tests/nvdaResearch.browser.mjs [--webkit]
// STORE_DIR supplies the unrelated homepage data. All NVDA cases below are synthetic.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const engine=process.argv.includes('--webkit')?webkit:chromium
const publication=publicationAt(process.env.STORE_DIR || 'public/store')
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const output=process.env.SCREENSHOT_DIR
if (output) mkdirSync(output,{recursive:true})
console.log(engine.name(),createHash('sha256').update(html).digest('hex'))
const site='https://example.test/tidal-macro/'
const checked='2026-12-26T13:52:11Z'
const built='2026-12-26T13:53:00Z'
// Dec 24 was a 13:00 New York close, then a holiday and a weekend.
const dates=['10','11','14','15','16','17','18','21','22','23','24'].map(d=>'2026-12-'+d)
const last=dates.at(-1),previous=dates.at(-2)
const close=last+'T18:00:00Z',prior=previous+'T21:00:00Z'
function marketWithClose(price) {
  const market=JSON.parse(publication.raw.market)
  market.asOf=checked
  for (const [key,symbol,name] of [['nvda','NVDA','英伟达'],['soxx','SOXX','iShares 半导体 ETF SOXX'],
    ['nasdaq','^IXIC','纳斯达克综合']]) {
    if (market.errors) delete market.errors[key]
    market.series[key]={name,frequency:'日线',unit:key==='nasdaq'?'点':'USD',source:'Yahoo Finance · '+symbol,
      url:'https://finance.yahoo.com/quote/'+encodeURIComponent(symbol)+'/',asOf:close,retrievedAt:checked,
      points:dates.map(date=>[date,key==='nvda' && date===last?price:100])}
  }
  return market
}

const bases={
  nvidia:'investor.nvidia.com/news/press-release-details/2026/',
  media:'finance.yahoo.com/news/',policy:'www.federalregister.gov/documents/2026/12/24/',
  micron:'investors.micron.com/news/press-release/',blog:'blogs.nvidia.com/blog/',
  wire:'news.google.com/rss/articles/',arm:'newsroom.arm.com/blog/',sk:'news.skhynix.com/en/'
}
const sources=Object.fromEntries(Object.keys(bases).map(id=>[id,{ok:true,at:checked}]))
const item=(source,title,iso,id)=>({source,title,iso,url:'https://'+bases[source]+id})
const feed=(...items)=>({sources,items:items.sort((a,b)=>b.iso.localeCompare(a.iso))})
const company=item('nvidia','NVIDIA wins a major GPU contract',previous+'T21:00:01Z','contract')
const results=item('nvidia','NVIDIA raises revenue guidance',last+'T14:00:00Z','outlook')
const policy=item('policy','US bans NVIDIA H200 exports to China',close,'restriction')
const supply=item('micron','Micron expands HBM capacity for NVIDIA',last+'T17:00:00Z','capacity')
const approval=item('policy','US approves NVIDIA H200 exports to China',close,'approval')
const shortage=item('micron','Micron cuts HBM capacity for NVIDIA',last+'T16:00:00Z','shortage')
const earlier=item('nvidia','NVIDIA loses a major GPU contract',prior,'loss')
const after=item('nvidia','NVIDIA cuts revenue guidance',last+'T18:00:01Z','reduction')
const future=item('nvidia','NVIDIA reports record revenue','2026-12-26T14:00:00Z','future')
const rumor=item('media','Rumor: NVIDIA raises revenue guidance',close,'rumor.html')

async function saveJudgment(page,press,button) {
  await press(button)
  const editor=page.locator('dialog.trackingEditor[open]')
  const field=name=>editor.getByRole('textbox',{name,exact:true})
  const draft=await field('事前证据').inputValue()
  assert(draft.includes(earlier.title) && draft.includes(previous),draft)
  assert(!draft.includes(company.title) && !draft.includes(after.title),draft)
  assert.match(draft,/利空/)
  assert.doesNotMatch(draft,/SOXX|纳指|跑赢|跑输|日涨跌/)
  const due=editor.locator('input[type=datetime-local]')
  for (const input of [field('判断'),field('失效条件'),due]) assert.equal(await input.inputValue(),'')
  const edited=draft+'\n需复核订单细节。'
  await field('事前证据').fill(edited)
  await field('判断').fill('等待订单变更确认')
  await field('失效条件').fill('订单恢复')
  await due.fill('2027-01-05T10:00')
  await press(editor.getByRole('button',{name:'保存判断'}))
  await editor.waitFor({state:'detached'})
  return edited
}

async function exercise(browser,width) {
  const mobile=width===390
  const page=await browser.newPage({viewport:{width,height:mobile?844:900},hasTouch:mobile,isMobile:mobile,
    locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
  page.setDefaultTimeout(7000)
  const errors=[]
  const fixture=storeFixture(publication)
  fixture.setBuilt(built)
  await page.clock.setFixedTime(new Date(built))
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',msg=>{if (msg.type()==='error') errors.push(msg.text())})
  await page.context().routeWebSocket('**/*',ws=>{errors.push('Unexpected websocket');ws.close()})
  await page.context().route('**/*',route=>{
    const url=route.request().url()
    if (url===site) return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
    const file=url.startsWith(site) && /^store\/(market|news|calendar|report|version)\.json(?:\?|$)/.exec(url.slice(site.length))?.[1]
    if (file) return fixture.fulfill(route,file)
    errors.push('Unexpected request '+new URL(url).origin)
    return route.abort()
  })
  const panel=page.locator('.nvdaPanel')
  const select=panel.getByRole('combobox',{name:'美股交易日'})
  const press=control=>mobile?control.tap():control.press('Enter')
  const shot=async tag=>{
    if (output) await panel.screenshot({path:join(output,engine.name()+'-'+width+'-'+tag+'.png')})
  }
  async function load(price,nvda) {
    const news=JSON.parse(publication.raw.news)
    fixture.set('news',{...news,checked,nvda})
    const market=marketWithClose(price)
    if (price===null) delete market.series.nvda
    fixture.set('market',market)
    if (page.url()==='about:blank') await page.goto(site+'#asset/tracking')
    else await page.reload()
    await page.locator('.top .status[data-state=synced]').waitFor()
    await press(panel.locator('.nvdaToggle'))
    await select.waitFor()
    await page.locator('.trackingBar .trackingPrimary:enabled').waitFor()
    assert.deepEqual(await select.locator('option').evaluateAll(options=>options.map(o=>o.value)),dates.slice(1).reverse())
    await select.selectOption(last)
    if (price===null) assert.equal(await panel.locator('.nvdaStrength').innerText(),'证据不足')
    else assert.equal(await panel.locator('.nvdaTrend b').innerText(),price.toFixed(2))
  }
  const day=panel.locator('.nvdaDay')
  const live=panel.locator('.nvdaLive')
  const guide=panel.getByRole('button',{name:/最近有明确影响/})
  const button=panel.getByRole('button',{name:'记录 NVDA 判断'})
  async function verify(label,date=last) {
    assert.equal(await day.getAttribute('data-date'),date)
    assert.equal(await day.locator('.nvdaVerdict').innerText(),label)
    assert.equal(await button.isDisabled(),label==='证据不足')
    for (const key of ['.nvdaReason','.nvdaCounter']) assert((await day.locator(key).innerText()).trim().length>4)
    assert.equal(await day.locator('.nvdaCategory').count(),4)
  }
  async function evidence(scope,category,event) {
    const block=scope.locator('.nvdaCategory[data-category="'+category+'"]')
    const direction=[policy,earlier,after,shortage].includes(event)?'利空':'利多'
    const summary=block.locator('summary')
    assert.equal(await summary.locator('b').innerText(),direction)
    assert.match(await summary.innerText(),/1 条/)
    if (await block.getAttribute('open')===null) await press(block.locator('summary'))
    const row=block.locator('.nvdaEvent[data-source="'+event.source+'"]')
    const link=row.getByRole('link')
    assert(await link.isVisible())
    assert((await link.innerText()).includes(event.title))
    assert.equal(await link.getAttribute('href'),event.url)
    assert.equal(await link.getAttribute('target'),'_blank')
    assert.match(await link.getAttribute('rel'),/noreferrer/)
    assert.equal(Date.parse(await row.locator('time').getAttribute('datetime')),Date.parse(event.iso))
    const impact=await row.locator('.nvdaImpact').innerText()
    assert(impact.includes(direction) && impact.length>6,impact)
  }
  async function fits() {
    assert.deepEqual(await page.locator('html,.nvdaPanel,.nvdaCategory,.nvdaEvent,.nvdaMarket,.nvdaFacts dd')
      .evaluateAll(nodes=>nodes.filter(node=>node.clientWidth && (node.scrollWidth>node.clientWidth+2 ||
        node.getBoundingClientRect().left < -1 || node.getBoundingClientRect().right>innerWidth+1))
        .map(node=>node.className || node.tagName)),[])
  }

  for (const price of [110,90]) {
    await load(price)
    await verify('证据不足')
    assert.match(await panel.locator('.nvdaIssues').innerText(),/缺|未|不足|不可用/)
    assert.equal(await day.locator('.nvdaEvent').count(),0)
    assert.equal(await guide.count(),0)
    assert.equal(await day.locator('.nvdaCategory summary b').count(),0)
    const background=day.locator('.nvdaFinancial')
    await press(background.locator('summary'))
    assert.match(await background.innerText(),/背景/)
    assert.match(await background.locator('a').getAttribute('href'),/^https:\/\/investor\.nvidia\.com\//)
    assert(Date.parse(await background.locator('time').getAttribute('datetime'))<=Date.parse(close))
    await verify('证据不足')
    await load(price,feed(company,results,supply))
    await verify('利多')
    assert.equal(await panel.locator('.nvdaStrength').innerText(),price===110?'走强':'走弱')
    console.log(width,'close',price,'legacy: insufficient, three positives: bullish')
  }
  await load(110,feed(earlier,after))
  await verify('证据不足')
  assert.equal(await guide.locator('time').getAttribute('datetime'),previous)
  assert.match(await guide.innerText(),/12\/23.*利空/)
  assert.equal(await panel.locator('.nvdaStrength').innerText(),'走强')
  await press(guide)
  await verify('利空',previous)
  assert.equal(await guide.count(),0)
  assert.equal(await select.inputValue(),previous)
  assert.equal(await panel.locator('.nvdaTrend b').innerText(),'100.00')
  if (mobile) await select.selectOption(last)
  else {
    assert(await select.and(page.locator(':focus')).isVisible())
    await page.keyboard.type(last)
  }
  await verify('证据不足')
  assert(await guide.isVisible())
  assert.equal(await panel.locator('.nvdaTrend b').innerText(),'110.00')
  console.log(width,'recent event jump and return passed')
  await load(110,feed(company,{...company,source:'media',url:'https://'+bases.media+'copy.html'}))
  await verify('利多')
  assert.equal(await day.locator('.nvdaEvent').count(),1,'Syndicated title counted twice')
  await load(null,feed(policy))
  await verify('利空')
  await load(110,feed(policy))
  await verify('利空')
  await load(90,feed(approval,shortage))
  await verify('分歧')
  await evidence(day,'policy',approval)
  await evidence(day,'supply',shortage)
  await load(110,feed(rumor))
  await verify('证据不足')
  await load(110,{...feed(company),sources:{...sources,nvidia:{ok:false,at:checked}}})
  await verify('证据不足')
  assert.match(await panel.locator('.nvdaIssues').innerText(),/缓存|未更新/)
  await load(110,feed(future))
  await verify('证据不足')
  assert(!(await panel.textContent()).includes(future.title))
  await load(110,feed(earlier,company,results,supply,policy,after))
  await verify('分歧')
  assert.deepEqual(await day.locator('.nvdaWindow time').evaluateAll(nodes=>nodes.map(t=>Date.parse(t.dateTime))),
    [Date.parse(prior),Date.parse(close)])
  assert.equal(await day.locator('.nvdaEvent').count(),4)
  for (const [key,event] of Object.entries({company,earnings:results,policy,supply})) await evidence(day,key,event)
  assert.match(await live.innerText(),/收盘后至今/)
  assert.equal(await live.locator('.nvdaLiveVerdict').innerText(),'利空')
  await press(live.locator(':scope > summary'))
  await evidence(live,'earnings',after)
  assert.equal(await live.locator('.nvdaEvent').count(),1)
  await press(panel.locator('.nvdaMethod > summary'))
  const method=await panel.locator('.nvdaMethod').innerText()
  assert.match(method,/美东/)
  assert.match(method,/晚|补录|滞后|延迟|当时尚未收录/)
  assert.match(await panel.locator('.nvdaMarket').innerText(),/不参与消息判断/)
  assert.match(await panel.innerText(),/不.*(预测|建议|归因|因果)/)
  await fits()
  await shot('mixed')
  if (mobile) await select.selectOption(previous)
  else await select.pressSequentially(previous)
  await verify('利空',previous)
  await evidence(day,'company',earlier)
  assert.equal(await day.locator('.nvdaEvent').count(),1)
  assert.equal(await live.locator('.nvdaLiveVerdict').innerText(),'利空')
  const saved=await saveJudgment(page,press,button)
  await load(90)
  await verify('证据不足')
  await press(page.locator('.trackingRow button[aria-expanded=false]'))
  const facts=await page.locator('.trackingFacts dd').allTextContents()
  for (const value of [saved,'等待订单变更确认','订单恢复']) assert(facts.includes(value))
  console.log(width,'four domains, conflict, early close, after-hours, prior close, record reload passed')
  assert.deepEqual(errors,[])
  await page.context().close()
  console.log(width,'passed')
}

const browser=await engine.launch({executablePath:engine===webkit?process.env.WEBKIT_PATH:process.env.CHROMIUM_PATH})
try {
  for (const width of [1440,390]) await exercise(browser,width)
} finally {
  await browser.close()
}

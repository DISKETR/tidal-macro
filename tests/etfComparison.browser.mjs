// node tests/etfComparison.browser.mjs
// Offline synthetic controls on the repository snapshot. Optionally also
// check a TIDAL_V03_STORE publication, with a TIDAL_TFTC_SAMPLE public
// aggregate slice when that publication predates the second source.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {publicationAt,storedPublication,storeFixture} from './storeFixture.mjs'

const html=readFileSync('public/index.html'),root='https://example.test/tidal-macro/'
const pub=storedPublication(),source='https://www.tftc.io/bitcoin-etf-flows'
const built='2026-12-24T23:31:00Z',asOf='2026-12-24T23:30:00Z',latest='2026-12-24'
const dates=[11,14,15,16,17,18,21,22,23,24].map(day=>'2026-12-'+day)
const reference={
  name:'美国现货 BTC ETF 净流量（TFTC 对照）',unit:'百万美元',frequency:'美股交易日',
  url:source,source:'The Commoner Bitcoin ETF Tracker by TFTC · Data provided by SoSoValue',
  delay:'TFTC 合计 · CC BY 4.0 · 截取近期交易日，美元换算为百万美元并四舍五入，可能修订，不计入归因',
  asOf:latest,retrievedAt:'2026-12-24T22:00:00Z',
  points:[['2026-11-25',0],...dates.map((date,i)=>[date,[12,13,-7,0,18,7,-98,1,63,-1234.5][i]])]
}

// Force a known positive BTC move and, separately, an eligible positive
// Farside flow. The opposite TFTC value must not even change an active score.
const market=JSON.parse(pub.raw.market)
market.asOf=asOf
delete market.series.etfTftc
Object.assign(market.series.btc,{points:[['2026-12-23',100],[latest,101]],asOf,retrievedAt:asOf})
const old=market.series.etf
assert.equal(old.asOf,'2026-12-11')
const current={...old,asOf:latest,retrievedAt:asOf,points:[...old.points,[latest,105]]}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})

async function check(width) {
  const touch=width<600,errors=[],ctx=await browser.newContext({serviceWorkers:'block',
    viewport:{width,height:844},isMobile:touch,hasTouch:touch,locale:'zh-CN'})
  try {
    const p=await ctx.newPage()
    p.setDefaultTimeout(9000)
    p.on('pageerror',e=>errors.push(e.message))
    let fixture
    await ctx.routeWebSocket('**/*',socket=>{errors.push('unexpected socket');socket.close()})
    await ctx.route('**/*',route=>{
      const req=route.request(),url=req.url().split(/[?#]/)[0]
      if (url===root) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const name=url.startsWith(root+'store/') && /^(market|news|calendar|report|version)\.json$/.exec(url.slice((root+'store/').length))?.[1]
      if (name && req.method()==='GET') return fixture.fulfill(route,name)
      if (req.resourceType()!=='image') errors.push('unexpected request '+url)
      return route.abort()
    })
    const block=p.locator('[data-etf-comparison]'),details=block.locator('details'),summary=details.locator('summary')
    const primary=block.locator('[data-etf-source="etf"]'),ref=block.locator('[data-etf-source="etfTftc"]')
    const table=block.locator('table'),score=p.locator('[data-score=etf]')
    async function fits() {
      assert.deepEqual(await p.locator('html,.viewport,[data-etf-comparison],[data-etf-comparison] :is(details,table,td,th,summary)').evaluateAll(
        els=>els.filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>[el.tagName,el.clientWidth,el.scrollWidth])),[],width+'px')
    }
    async function load(data,time=built,publication=pub) {
      // Navigating to #btc twice can leave the old document and its synced
      // badge intact. Require a new request carrying this fixture's bytes.
      await p.goto('about:blank')
      fixture=storeFixture(publication)
      fixture.set('market',data)
      fixture.setBuilt(time)
      await p.clock.setFixedTime(new Date(time))
      const [response]=await Promise.all([
        p.waitForResponse(r=>r.url().split('?')[0]===root+'store/market.json'),
        p.goto(root+'#btc')
      ])
      assert.equal(response.request().method(),'GET')
      assert.equal(response.status(),200)
      assert.ok((await response.body()).equals(fixture.body('market')),'unexpected market publication')
      await p.locator('header.top .status[data-state=synced]').waitFor()
      await block.waitFor()
      await fits()
      // Compare every original explanation and card, including used/background
      // tags. Ignore only the newly inserted comparison and its own controls.
      return p.locator('.panel.hero,[data-btc-group]').evaluateAll(els=>els.map(el=>{
        const copy=el.cloneNode(true)
        copy.querySelectorAll('[data-etf-comparison]').forEach(e=>e.remove())
        return [copy.textContent,[...copy.querySelectorAll('[data-evidence]')].map(b=>[b.dataset.return,b.dataset.evidence])]
      }))
    }
    async function visit(tftc,etf=old,cache=false) {
      const series={...market.series,etf}
      if (tftc) series.etfTftc=tftc
      return load({...market,series,errors:cache?{etfTftc:'offline control'}:{}})
    }
    async function attribution() {
      const text=await block.innerText()
      assert.match(text,/Data provided by SoSoValue/)
      assert.match(text,/截至/)
      assert.match(text,/百万美元/)
      assert.match(text,/四舍五入/)
      assert.match(text,/不计入归因|不参与归因/)
      for (const [url,label] of [[source,'The Commoner Bitcoin ETF Tracker by TFTC'],
        ['https://creativecommons.org/licenses/by/4.0/','CC BY 4.0']]) {
        const link=block.locator('a[href="'+url+'"]').filter({hasText:label})
        assert.ok(await link.isVisible(),label)
      }
    }
    async function expand() {
      assert.equal(await table.isVisible(),false)
      if (touch) await summary.tap()
      else {await summary.focus();await summary.press('Enter')}
      await table.waitFor()
      await fits()
      return table.locator('tbody tr').evaluateAll(rows=>rows.map(tr=>[...tr.cells].map(c=>c.innerText.trim())))
    }
    async function capture(name) {
      if (!process.env.TIDAL_ETF_SCREENSHOTS) return
      await p.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
      await p.screenshot({path:join(process.env.TIDAL_ETF_SCREENSHOTS,name+'-'+width+'.png'),
        fullPage:true,clip:await block.boundingBox()})
    }
    const control=await visit()
    assert.equal(await ref.getAttribute('data-state'),'missing')
    assert.match(await ref.innerText(),/未收录/)
    assert.equal(await table.count(),0)
    assert.equal(await p.locator('[data-btc-group=etf] .statGrid button').count(),6)
    assert.equal(await p.locator('[data-btc-group=etf] .statGrid [data-evidence=basis]').count(),0)
    assert.deepEqual(await visit(reference),control)
    assert.equal(await ref.getAttribute('data-state'),'current')
    assert.equal(await primary.getAttribute('data-state'),'stale')
    assert.match(await primary.innerText(),/较早交易日/)
    assert.match(await primary.innerText(),/2026-12-11/)
    assert.match(await ref.innerText(),/2026-12-24/)
    assert.equal(await ref.locator('b').innerText(),'-1,234.5 百万美元')
    const text=await block.innerText()
    assert.match(text,/TFTC 比原来源晚 9 个交易日/)
    assert.match(text,/13\s*个?自然日/)
    await attribution()
    const rows=await expand()
    await capture('comparison')
    assert.deepEqual(rows.map(r=>r[0]).sort(),dates)
    const day=d=>rows.find(r=>r[0]===d)
    assert.equal(day(latest)[1],'—')
    assert.equal(day(latest)[2],'-1,234.5')
    assert.equal(day('2026-12-16')[2],'0.0')
    assert.equal(day('2026-12-11')[1],'-197.20')
    if (touch) await summary.tap()
    else await summary.press('Space')
    await table.waitFor({state:'hidden'})

    const active=await visit(null,current)
    assert.match(await score.innerText(),/2 分 · 上限 2/)
    assert.deepEqual(await visit(reference,current),active)
    assert.equal(await primary.getAttribute('data-state'),'current')
    assert.match(await block.innerText(),/同一交易日/)
    assert.deepEqual(await visit(reference,old,true),control)
    assert.equal(await ref.getAttribute('data-state'),'cached')
    assert.match(await ref.innerText(),/缓存/)
    assert.deepEqual(await expand(),rows)
    for (const patch of [{source:'Unverified'},{retrievedAt:'2026-12-24T23:30:01Z'},
      {retrievedAt:'2026-12-24T21:59:59Z'},{asOf:'2026-12-23'},
      {points:[['2026-11-24',0],...reference.points]},
      {points:[[latest,-1000000]]},{points:[[latest,-1234.56]]}]) {
      assert.deepEqual(await visit({...reference,...patch}),control)
      assert.equal(await ref.getAttribute('data-state'),'invalid')
      assert.match(await ref.innerText(),/待核实/)
      assert.equal(await ref.locator('b').count(),0)
      assert.doesNotMatch(await block.innerText(),/1,?234\.5|1,?000,?000/)
      assert.equal(await table.count(),0)
    }
    await visit(reference,{...old,source:'Unverified'})
    assert.equal(await primary.getAttribute('data-state'),'invalid')
    assert.ok((await expand()).every(r=>r[1]==='—'))
    console.log(width,'synthetic ETF controls passed, including active and paused attribution')

    if (process.env.TIDAL_V03_STORE || process.env.TIDAL_TFTC_SAMPLE) {
      const publication=process.env.TIDAL_V03_STORE?publicationAt(process.env.TIDAL_V03_STORE):pub
      const data=JSON.parse(publication.raw.market)
      if (process.env.TIDAL_TFTC_SAMPLE) {
        const slice=JSON.parse(readFileSync(process.env.TIDAL_TFTC_SAMPLE))
        data.series.etfTftc=slice.series.etfTftc
        if (Date.parse(slice.asOf)>Date.parse(data.asOf)) data.asOf=slice.asOf
      }
      const time=new Date(Math.max(Date.parse(data.asOf),Date.parse(publication.meta.built))).toISOString()
      const sample=data.series.etfTftc
      assert.ok(sample?.points?.length,'supply a valid public TFTC aggregate with TIDAL_TFTC_SAMPLE')
      await load(data,time,publication)
      await attribution()
      assert.ok((await ref.innerText()).includes(sample.asOf))
      const fmt=(value,digits)=>value===undefined?'—':value.toLocaleString('en-US',
        {minimumFractionDigits:digits,maximumFractionDigits:digits})
      assert.equal(await ref.locator('b').innerText(),fmt(sample.points.at(-1)[1],1)+' 百万美元')
      const displayed=await expand()
      assert.equal(displayed.length,10)
      const left=new Map(data.series.etf?.points),right=new Map(sample.points)
      for (const [day,a,b] of displayed) {
        assert.equal(a,fmt(left.get(day),2),day+' Farside')
        assert.equal(b,fmt(right.get(day),1),day+' TFTC')
      }
      await capture('public')
      console.log(width,'offline public ETF aggregate',sample.asOf,process.env.TIDAL_TFTC_SAMPLE?'mixed fixture':'publication')
    }
    assert.deepEqual(errors,[])
  } finally {await ctx.close()}
}
try {
  for (const width of [320,390,1440]) await check(width)
} finally {await browser.close()}

// Offline. Optionally set TIDAL_NAV_STORE, BTC_HISTORY_SHOTS and the selected
// engine's CHROMIUM_PATH or WEBKIT_PATH. Run with --webkit for WebKit.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'
import {traversalKey} from './linkTraversal.mjs'

const base='https://history.test/tidal-macro/',html=readFileSync('public/index.html')
const publication=publicationAt(process.env.TIDAL_NAV_STORE||'public/store')
const market=JSON.parse(publication.raw.market),now=Date.parse(publication.meta.built)+1000
const shots=process.env.BTC_HISTORY_SHOTS
const units={btc:'%',real:' bp',usd:'%',nasdaq:'%',etf:' 百万美元',etfTftc:' 百万美元',
  stable:'%',netflow:' BTC',oi:'%',fear:' 点'}
const factors=Object.keys(units).slice(1)
const labels={same:'同向',opposite:'反向',flat:'持平',missing:'缺档'}

// Independently recompute the two clean archives from their original points.
// No UI, history model, direction helper or rounded prices in this reference.
function calendar(data) {
  const last=data.series.btc.points.at(-1)[0]
  const day=n=>new Date(Date.parse(last)-n*86400000).toISOString().slice(0,10)
  const points={}
  for(const key of Object.keys(units)){
    const series=data.series[key]
    const map=points[key]=new Map(series?.points)
    if(['btc','usd','oi'].includes(key) && series)map.delete(series.points.at(-1)[0])
    if(key==='usd'||key==='real')
      for(const d of map.keys())if([0,6].includes(new Date(d).getUTCDay()))map.delete(d)
  }
  return Array.from({length:30},(_,i)=>{
    const row={date:day(i+1)}
    for(const [key,map] of Object.entries(points)){
      const a=map.get(day(i+2)),b=map.get(row.date)
      if(['etf','etfTftc','netflow'].includes(key))row[key]=b
      else if(a!==undefined && b!==undefined)
        row[key]=key==='fear'?b-a:key==='real'?(b-a)*100:100*(b-a)/a
    }
    return row
  })
}

function direction(row,id) {
  const product=row.btc*row[id]
  return Number.isNaN(product)?'missing':product>0?'same':product<0?'opposite':'flat'
}
function counts(rows,id) {
  const result={same:0,opposite:0,flat:0,missing:0,total:rows.length}
  for(const row of rows)result[direction(row,id)]++
  return {...result,available:rows.length-result.missing}
}
function value(text,key,expected,where) {
  text=text.replace(/\s+/g,' ')
  if(expected===undefined){
    assert.match(text,/未收录|缺测|交易日|周末|仅至|末点未定|未结束|缓存|待核实/,where+' missing reason: '+text)
    assert.doesNotMatch(text,/%|百万美元|BTC|bp|\d+\.\d+/,where+' unexpected value')
    return
  }
  assert(text.endsWith(units[key]),where+' unit: '+text)
  const raw=text.slice(0,-units[key].length).replaceAll(',','')
  assert.match(raw,/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i,where)
  const actual=Number(raw)
  assert.equal(Math.sign(actual),Math.sign(expected),where+' sign: '+text)
  const tolerance=Math.min(.005,Math.abs(expected)*.05)+1e-10
  assert(Math.abs(actual-expected)<=tolerance,where+' expected '+expected+', got '+text)
}

const useWebKit=process.argv.includes('--webkit')
const browser=await (useWebKit?webkit:chromium).launch({
  executablePath:useWebKit?process.env.WEBKIT_PATH:process.env.CHROMIUM_PATH
})
console.log(browser.browserType().name(),createHash('sha256').update(html).digest('hex'),publication.meta.hash)

async function run(width) {
  const touch=width<600,errors=[]
  const page=await browser.newPage({viewport:{width,height:touch?844:960},isMobile:touch,hasTouch:touch,
    locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
  try {
    let fixture
    page.setDefaultTimeout(8000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.setFixedTime(now)
    await page.routeWebSocket('**/*',socket=>{errors.push('unexpected socket');socket.close()})
    await page.route('**/*',route=>{
      const url=route.request().url().split(/[?#]/)[0]
      if(url===base)return route.fulfill({contentType:'text/html; charset=utf-8',body:html})
      const key=url.startsWith(base) && /^store\/(version|market|calendar|news|report)\.json$/.exec(url.slice(base.length))?.[1]
      if(key && route.request().method()==='GET')return fixture.fulfill(route,key)
      if(route.request().resourceType()!=='image')errors.push('unexpected request '+url)
      return route.abort()
    })
    const root=page.getByRole('region',{name:'BTC 逐日对照',exact:true})
    const date=root.getByRole('combobox',{name:'对照日期'}),factor=root.getByRole('combobox',{name:'对照指标'})
    const range=n=>root.locator('button[data-days="'+n+'"]')
    const table=root.locator('[data-history-table]'),sources=root.locator('[data-history-sources]')
    const chart=root.locator('svg[data-history-chart]')
    const scores=()=>page.locator('.panel.hero,[data-btc-group]').allTextContents()
    async function load(data) {
      await page.goto('about:blank')
      fixture=storeFixture(publication)
      if(data)fixture.set('market',data)
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.url().split('?')[0]===base+'store/market.json'),
        page.goto(base+'#btc')
      ])
      assert((await response.body()).equals(fixture.body('market')),'wrong market publication')
      await page.locator('.top .status[data-state=synced]').waitFor()
      await root.waitFor()
      assert.equal(await page.locator('.panel.hero + [data-btc-history] + [data-btc-group]').count(),1)
      assert.equal(await page.locator('[data-score]').count(),5)
      assert.equal((await scores()).length,6)
    }
    async function press(locator) {
      if(touch)return locator.tap()
      await locator.focus()
      assert(await locator.evaluate(el=>el===document.activeElement))
      await page.keyboard.press('Enter')
    }
    async function fits() {
      assert.deepEqual(await page.locator('html,.viewport,[data-btc-history],[data-btc-history] *').evaluateAll(
        els=>els.filter(el=>el instanceof HTMLElement && el.clientWidth && el.scrollWidth>el.clientWidth+1)
          .map(el=>[el.tagName,el.className,el.clientWidth,el.scrollWidth])),[],width+'px')
    }
    async function capture(name) {
      await fits()
      if(shots)await root.screenshot({path:join(shots,width+'-'+name+'.png')})
    }
    async function windowSize(rows) {
      const dates=rows.map(row=>row.date)
      assert.equal(await root.getAttribute('data-end'),dates[0])
      assert((await root.innerText()).includes(dates[0]+' UTC'))
      assert.equal(await root.getAttribute('data-days'),String(rows.length))
      for(const n of [7,30])assert.equal(await range(n).getAttribute('aria-pressed'),String(n===rows.length))
      assert.deepEqual(await date.evaluate(el=>Array.from(el.options,o=>o.value)),dates)
      assert.deepEqual(await chart.locator('g[data-history-day]').evaluateAll(els=>els.map(el=>el.dataset.historyDay)),dates.reverse())
    }
    async function check(rows,row,id) {
      const state=await root.evaluate(el=>{
        const text=selector=>el.querySelector(selector).innerText.trim()
        return {date:el.dataset.date,id:el.dataset.factor,btc:text('[data-history-btc] strong'),
          selected:text('[data-history-selected] strong'),label:text('[data-history-selected] span'),
          highlighted:Array.from(el.querySelectorAll('g[data-selected=true]'),g=>g.dataset.historyDay),
          stats:Object.fromEntries(Array.from(el.querySelectorAll('[data-stat]'),b=>[b.dataset.stat,Number(b.innerText)])),
          cells:Array.from(el.querySelectorAll('tr[data-history-item]'),tr=>[
            tr.dataset.historyItem,...Array.from(tr.cells,c=>c.innerText.trim()).slice(1)])}
      })
      const where=row.date+' '+id
      assert.equal(state.date,row.date)
      assert.equal(state.id,id)
      assert.deepEqual(state.highlighted,[row.date])
      assert.deepEqual(state.stats,counts(rows,id),where)
      value(state.btc,'btc',row.btc,row.date+' BTC')
      value(state.selected,id,row[id],where)
      assert(state.label.includes(labels[direction(row,id)]),where)
      assert.deepEqual(state.cells.map(cell=>cell[0]).sort(),[...factors].sort())
      for(const [key,reading,sign,coverage] of state.cells){
        value(reading,key,row[key],row.date+' '+key)
        assert.equal(sign,labels[direction(row,key)],row.date+' '+key)
        assert.equal(coverage,counts(rows,key).available+'/'+rows.length,key)
      }
    }
    async function showTable() {
      assert.equal(await table.locator('table').isVisible(),!touch)
      if(touch)await press(table.locator('summary'))
      await table.locator('table').waitFor()
    }
    // INT-140-03: WebKit can ignore min-height on native selects. Measure
    // the actual targets, independently of the surrounding labels.
    async function pickerTargets(open) {
      assert.equal(await table.evaluate(el=>el.open),open)
      await date.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      const targets=await Promise.all([date,factor].map(control=>control.evaluate(el=>{
        const {x,y,width,height}=el.getBoundingClientRect()
        return {width,height,hit:el.contains(document.elementFromPoint(x+width/2,y+height/2))}
      })))
      console.log('INT-140-03',width,open?'open':'closed',targets)
      for(const box of targets)assert(box.width>=44 && box.height>=44 && box.hit,JSON.stringify(box))
    }
    const pickDay=async row=>{
      if(touch)await chart.locator('g[data-history-day="'+row.date+'"]').tap()
      else await date.selectOption(row.date)
      assert.equal(await date.inputValue(),row.date)
    }

    // QA-140-01: a focused summary can move below the fold when the table
    // collapses. Do not scroll to, focus or screenshot the locator after Enter.
    if(!touch){
      const tab=await traversalKey(browser,{viewport:page.viewportSize(),serviceWorkers:'block'},'button')
      const title=table.locator('summary'),next=sources.locator('summary')
      async function move(key,target) {
        await page.keyboard.press(key)
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
        assert(await target.evaluate(el=>el===document.activeElement),key+' to '+target)
      }
      for(const height of [900,768]){
        await page.setViewportSize({width,height})
        await load()
        await page.evaluate(()=>document.fonts.ready)
        await page.locator('[data-score=fear]').focus()
        await move(tab,range(7))
        await move(tab,range(30))
        await move('Enter',range(30))
        assert.equal(await range(30).getAttribute('aria-pressed'),'true')
        for(const target of [date,factor,title])await move(tab,target)
        for(const open of [false,true]){
          await move('Enter',title)
          assert.equal(await table.evaluate(el=>el.open),open)
          const state=await title.evaluate(el=>{
            const box=el.getBoundingClientRect()
            return {top:box.top,bottom:box.bottom,header:document.querySelector('header.top').getBoundingClientRect().bottom,
              viewport:innerHeight,hit:el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))}
          })
          console.log('QA-140-01',height,open?'open':'closed',state)
          if(shots)await page.screenshot({path:join(shots,width+'-'+height+(open?'-open':'-closed')+'.png')})
          assert(state.top>=state.header && state.bottom<=state.viewport && state.hit,'summary obscured: '+JSON.stringify(state))
          await move(tab,next)
          await move('Shift+'+tab,title)
        }
      }
      await page.setViewportSize({width,height:960})
    }

    await load()
    const before=await scores(),rows=calendar(market),week=rows.slice(0,7)
    await windowSize(week)
    assert.deepEqual(await factor.evaluate(el=>Array.from(el.options,o=>o.value).sort()),[...factors].sort())
    assert.equal(await date.inputValue(),week[0].date)
    assert.equal(await factor.inputValue(),'stable')
    const text=await root.innerText()
    for(const rule of [/上排/,/下排/,/各自缩放/,/同日不等于同刻/,/修订/,/不代表当时已知/,/不证明因果/,/不参与评分/])
      assert.match(text,rule)
    await capture('week')
    await pickerTargets(!touch)
    await showTable()
    await check(week,week[0],'stable')
    if(touch)await pickDay(week[1])
    else {
      // Native macOS selects support type-ahead even when arrows open the picker.
      await date.focus()
      await page.keyboard.press('2')
      assert.equal(await date.inputValue(),week[1].date)
      await page.keyboard.press('Tab')
      assert(await factor.evaluate(el=>el===document.activeElement))
      await page.keyboard.press('t')
      assert.equal(await factor.inputValue(),'etfTftc')
    }
    for(const id of factors){
      await factor.selectOption(id)
      await check(week,week[1],id)
      if(!counts(week,id).available)
        assert.match(await root.locator('[data-history-stats]').innerText(),/无可配对数据/)
      await fits()
    }
    await factor.selectOption('etfTftc')
    await capture('flows')
    await press(range(30))
    await windowSize(rows)
    await check(rows,rows[1],'etfTftc')
    for(const row of rows){
      await date.selectOption(row.date)
      await check(rows,row,'etfTftc')
    }
    for(const id of factors){
      await factor.selectOption(id)
      await check(rows,rows.at(-1),id)
    }
    await capture('month')
    await press(table.locator('summary'))
    await pickerTargets(false)
    await date.selectOption(rows[0].date)
    await factor.selectOption('stable')
    assert.equal(await root.getAttribute('data-date'),rows[0].date)
    assert.equal(await root.getAttribute('data-factor'),'stable')
    value(await root.locator('[data-history-selected] strong').innerText(),'stable',rows[0].stable,'collapsed')
    // Reopen before reading the visible table cells for the same selection.
    await press(table.locator('summary'))
    await pickerTargets(true)
    await check(rows,rows[0],'stable')
    await date.selectOption(rows.at(-1).date)
    await factor.selectOption('fear')
    await check(rows,rows.at(-1),'fear')
    await press(range(7))
    await windowSize(week)
    await check(week,week[0],'fear')
    await press(sources.locator('summary'))
    const notes=await sources.innerText()
    for(const rule of [/Farside/,/TFTC/,/互不补值/,/Data provided by SoSoValue/,/百万美元/,/延迟/])assert.match(notes,rule)
    for(const url of ['https://www.tftc.io/bitcoin-etf-flows','https://creativecommons.org/licenses/by/4.0/'])
      assert(await sources.locator('a[href="'+url+'"]').isVisible())
    await fits()
    assert.deepEqual(await scores(),before)
    await press(page.locator('[data-score=etf]'))
    await page.locator('[data-btc-group=etf] h2:focus').waitFor()

    // A BTC gap invalidates both the absent day and its successor, while
    // leaving the genuine factor reading visible and the current score alone.
    const gap=structuredClone(market)
    gap.series.btc.points=gap.series.btc.points.filter(([day])=>day!==week[4].date)
    await load(gap)
    const sparse=calendar(gap).slice(0,7)
    await showTable()
    for(const row of sparse.slice(3,5)){
      await pickDay(row)
      await check(sparse,row,'stable')
    }
    assert.deepEqual(await scores(),before)
    const bad=structuredClone(market)
    bad.series.btc.source='unverified'
    await load(bad)
    assert.match(await root.locator('[data-history-issue]').innerText(),/来源|待核实/)
    assert.equal(await root.locator('svg,select,table,[data-history-stats],[data-history-btc]').count(),0)
    await fits()
    assert.deepEqual(errors,[])
    console.log({width,touch,end:week[0].date,coverage:Object.fromEntries(factors.map(id=>
      [id,[counts(week,id).available,counts(rows,id).available]])),gap:true,invalid:true})
  } finally {await page.close()}
}
try {
  for(const width of [320,390,1440])await run(width)
} finally {await browser.close()}

// Offline desktop regression. Optionally supply the same public overnight
// snapshot directory and clock as stockVisual.browser.mjs. For a premarket
// snapshot with a retained IEX print, set STOCK_VISUAL_SOURCE=IEX.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'
import {sample} from './stockDesktopFixture.mjs'
import {publicationAt,storeFixture} from './storeFixture.mjs'

const site='https://disketr.github.io/tidal-macro/'
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const snapshot=process.env.TIDAL_STOCK_VISUAL_DIR
const clock=process.env.STOCK_VISUAL_TIME || (snapshot?'2026-12-29T08:27:04Z':'2026-12-21T05:16:30Z')
const source=process.env.STOCK_VISUAL_SOURCE || 'BOATS'
assert(['BOATS','IEX'].includes(source))
const store=storeFixture(publicationAt(snapshot || 'public/store'))
const fixtures=snapshot?null:sample()
const csv=snapshot?readFileSync(join(snapshot,'daily.csv'),'utf8'):
  ['date,open,high,low,close,volume,sox,ixic,event,source',
    ...tradingCalendar.dates.filter(day=>day<clock.slice(0,10)).slice(-250).map((day,i)=>
      [day,'135.00','139.00','130.00','138.00',100000+i,'6000.00','21000.00','',''].join(','))
  ].join('\n')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
console.log(browser.version(),createHash('sha256').update(html).digest('hex'),clock)

try {
  const p=await browser.newPage({locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block',reducedMotion:'reduce'})
  const errors=[]
  p.on('pageerror',error=>errors.push(error.message))
  p.setDefaultTimeout(12000)
  await p.clock.setFixedTime(new Date(clock))
  await p.routeWebSocket('**/*',socket=>socket.close())
  await p.route('**/*',route=>{
    const url=route.request().url().split(/[?#]/)[0]
    const send=(body,contentType='application/json')=>route.fulfill({body,contentType,headers:{'Access-Control-Allow-Origin':'*'}})
    if(url===site)return send(html,'text/html; charset=utf-8')
    if(url==='https://disketr.github.io/nvda/data/daily.csv')return send(csv,'text/csv')
    const key=url.startsWith(site+'store/')&&url.match(/\/(market|report|calendar|news|version)\.json$/)?.[1]
    if(key)return store.fulfill(route,key)
    const match=url.match(/^https:\/\/raw\.githubusercontent\.com\/DISKETR\/tidal-macro\/(public-(?:iex|sessions)-v1)\/(NVDA|night|daily)\.json$/)
    if(match){
      const name=match[1]+'-'+match[2]
      if(snapshot)return send(readFileSync(join(snapshot,name+'.json')))
      if(fixtures[name])return send(JSON.stringify(fixtures[name]))
    }
    return route.abort()
  })
  const settle=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const fits=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
  const btn=name=>p.getByRole('button',{name,exact:true})
  const sizes=[[1280,720],[1366,768],[1280,800],[1440,899],[1440,900],[1440,901],[1920,1080],[2560,1440],[1152,720],[1093,614]]
  await p.goto(site+'#market-stock?symbol=NVDA')
  await p.locator('.stock-stamp[data-quote-source="'+source+'"]').waitFor()
  await p.locator('[data-market-volume]').first().waitFor({state:'attached'})
  await p.locator('.venue-meta').filter({hasText:'图至'}).waitFor()
  const quoteStamp=await p.locator('.stock-stamp').innerText()
  if(source==='IEX')assert.match(quoteStamp,/盘后.*\d\d:\d\d:\d\d 美东.*较早成交.*IEX.*非逐笔/s)
  else assert.match(quoteStamp,/夜盘分钟价.*\d\d:\d\d 美东.*BOATS 延迟至少 15 分钟/s)
  assert.match(await p.locator('.venue-meta').innerText(),/图至.*\d\d:\d\d 美东.*BOATS \+ SIP · 延迟至少 15 分钟，可能与最新价格不同/s)
  const summary=await p.locator('.stock-quote').textContent()
  let topAt899
  for(const [width,height] of sizes){
    await p.setViewportSize({width,height})
    await settle()
    await fits()
    const stats=await p.evaluate(()=>{
      const rect=selector=>document.querySelector(selector).getBoundingClientRect()
      const plot=rect('.watch-market-plot')
      const bars=[...document.querySelectorAll('[data-market-volume]')]
      const fullyVisible=e=>{
        const r=e.getBoundingClientRect()
        return r.top>=0&&r.bottom<=innerHeight&&r.height>0&&r.left>=0&&r.right<=innerWidth+.1
      }
      const phase=rect('.desk-id [data-market-phase]'),heading=rect('.desk-id h1')
      const essential=['.stock-stamp','.venue-meta','.watch-market-time-band','.watch-market-volume-key','.watch-market-readout']
      const controls=[...document.querySelectorAll('[data-watch-nav] button,.study-types button')].filter(e=>e.offsetHeight)
      return {top:plot.top,height:plot.height,bottom:plot.bottom,bars:bars.length,visible:bars.filter(fullyVisible).length,
        controls:controls.length,usable:controls.filter(e=>fullyVisible(e)&&e.offsetHeight>=44&&e.getBoundingClientRect().top>=plot.bottom-.5).length,
        phaseBelow:phase.top>=heading.bottom,missing:essential.filter(s=>!fullyVisible(document.querySelector(s)))}
    })
    console.log('stock',width,height,stats)
    assert(stats.phaseBelow&&stats.height>=346)
    if(height>=900)assert(stats.height>=Math.min(510,height*.48)-.1)
    if(width===1440){
      if(height===899)topAt899=stats.top
      assert(Math.abs(stats.top-topAt899)<1,'the quote row moved when only height changed')
      // The in-memory series already fits the whole 96-bar window and
      // therefore has no oldest/latest navigation pair.
      assert(stats.controls>=(snapshot?10:8)&&stats.usable===stats.controls,'chart controls left the first screen')
    }
    assert(stats.bars>0)
    if(!snapshot)assert.equal(stats.bars,fixtures['public-sessions-v1-NVDA'].sessions.overnight.length)
    if(height>=720){
      assert.equal(stats.visible,stats.bars)
      assert.equal(stats.missing.length,0)
      assert(stats.bottom<=height)
    }
    assert.equal(await p.locator('.stock-quote').textContent(),summary)
  }
  // Stress the layout with independent text lengths, without bypassing
  // data validation or changing any of the quote or chart calculations.
  for(const width of [1920,1440,1093,768,651,650,390,320]){
    await p.setViewportSize({width,height:844})
    for(const value of ['123,456.78','800,000.1234','999,999,999.9999','—']){
      const conflicts=await p.locator('.stock-quote').evaluate((root,value)=>{
        const price=root.querySelector('.quote-last')
        price.classList.toggle('long-price',value.length>8)
        for(const el of root.querySelectorAll('.quote-last,[data-reference-price],dd'))el.textContent=value
        // A grid cell can fit while its rendered digits overflow into another cell.
        const boxes=[...root.querySelectorAll('.iex-price>*,dl>div')].map(e=>e.getBoundingClientRect())
        const digits=document.createRange()
        digits.selectNodeContents(price)
        const text=digits.getBoundingClientRect()
        const cell=price.getBoundingClientRect()
        return text.left<cell.left-.5||text.right>cell.right+.5||boxes.some((a,i)=>
          a.left<0||a.right>innerWidth||boxes.slice(i+1).some(b=>
            a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top))
      },value)
      assert.equal(conflicts,false,width+'px '+value)
      await fits()
    }
    console.log('long and missing quotes',width)
  }

  await p.setViewportSize({width:1280,height:720})
  await p.goto(site+'#asset/tracking')
  const toggle=p.locator('.nvdaToggle')
  await toggle.locator('time').waitFor()
  assert.match(await toggle.innerText(),/消息/)
  assert.equal(await toggle.getAttribute('aria-expanded'),'false')
  await toggle.press('Enter')
  await p.locator('#nvda-message').waitFor()
  assert.equal(p.url(),site+'#asset/tracking')
  await toggle.press('Space')
  await p.locator('#nvda-message').waitFor({state:'hidden'})
  await btn('英伟达研究台').press('Enter')
  await p.locator('.nvChartPlot svg').waitFor()
  const pick=p.getByLabel('研究日期',{exact:true})
  for(const [width,height] of sizes){
    await p.setViewportSize({width,height})
    await settle()
    await fits()
    const controls=await p.locator('.nrNavigation button').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().toJSON()))
    assert.equal(controls.length,6)
    assert(controls.every(r=>r.height>=44&&Math.abs(r.top-controls[0].top)<1))
    const plot=await p.locator('.nvChartPlot svg').boundingBox()
    assert(plot.height>=288)
    assert((await p.locator('.nvChartPlot svg g rect:nth-of-type(2)').count())>1)
    assert((await p.locator('.nvChartPlot svg text').filter({hasText:/^\d\d-\d\d$/}).count())>1)
    if(height>=720)assert(plot.y>=0&&plot.y+plot.height<=height)
    console.log('research',width,height,plot)
  }
  await p.setViewportSize({width:1280,height:720})
  await pick.selectOption({index:1})
  const previous=await pick.inputValue()
  await btn('逐日验证').press('Enter')
  await p.locator('.njSummary').waitFor()
  // The built-in constant-price series has no directional predictions.
  if(snapshot)await p.locator('.njRecord').first().waitFor()
  else await p.getByText('当前筛选暂无符合条件的到期样本。',{exact:true}).waitFor()
  await p.getByLabel('筛选结果',{exact:true}).selectOption({index:1})
  assert.equal(await pick.inputValue(),previous)
  await btn('返回研究跟踪').press('Enter')
  await p.locator('.nvdaEntry .trackingLink:focus').waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'),'false')
  assert.deepEqual(errors,[])
} finally {await browser.close()}

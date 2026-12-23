// Focused Home drawing regression; does not replace or modify the whole-site
// loading, interaction or 5× performance gates in tests/browser.mjs.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {once} from 'node:events'
import http from 'node:http'
import {chromium,webkit} from 'playwright'
import {site} from './site.mjs'
import {frozenMarketDecodedSHA256,readFrozenMarket} from './frozenMarketFixture.mjs'

process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const fixture=site(), market=fixture.read('market')
const html=readFileSync(join(fixture.root,'public/index.html'),'utf8')
const embedded=readFrozenMarket(html)
assert.equal(createHash('sha256').update(JSON.stringify(embedded)).digest('hex'),frozenMarketDecodedSHA256)
const route='#home?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const targets=['.compare .homePlot','.etfPanel .homePlot']
const time=Math.max(Date.parse('2026-12-15T13:09:50Z'),Date.parse(market.asOf)+1000)
const server=http.createServer((req,res)=>{
  const f=req.url.slice('/tidal-macro/'.length)||'index.html'
  if(!req.url.startsWith('/tidal-macro/')||!/^(index\.html|store\/(version|market|news|calendar|report)\.json)$/.test(f))
    return void res.writeHead(404).end()
  res.setHeader('Content-Type',f==='index.html'?'text/html; charset=utf-8':'application/json')
  res.end(readFileSync(join(fixture.root,'public',f)))
})

async function check(browser,base,width,local) {
  const phone=width<768
  const page=await browser.newPage({viewport:{width,height:phone?844:900},hasTouch:phone,isMobile:phone})
  const errors=[]
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  const real=Promise.withResolvers()
  const timer=setTimeout(()=>real.reject(Error('Market request did not reach the fixture')),15000)
  real.promise.catch(()=>{})
  try {
    await page.route('https://**/*',r=>r.abort())
    await page.route('https://www.okx.com/**',r=>r.fulfill({status:503,headers:{'Access-Control-Allow-Origin':'*'},body:''}))
    await page.route('**/store/market.json',r=>{clearTimeout(timer);real.resolve(r)},{times:1})
    await page.clock.setFixedTime(new Date(time))
    await page.addInitScript(()=>{
      const probe=window.firstHomeChartFrame={result:null}
      const frame=()=>{
        if (!document.querySelector('.conditionGrid'))return void requestAnimationFrame(frame)
        const plot=document.querySelector('.compare .homePlot svg')
        const flow=document.querySelector('.etfPanel .homePlot svg')
        probe.result=[
          !!plot?.querySelector('path[fill="none"][d]'),
          !!flow?.querySelector('rect[fill="var(--market-up)"],rect[fill="var(--market-down)"]'),
        ]
      }
      requestAnimationFrame(frame)
    })
    await page.goto(base+route)
    await page.getByRole('region',{name:'宏观与市场观察'}).getByRole('status').waitFor()
    const request=await real.promise
    if(local)await request.abort()
    else await request.continue()
    await page.locator('.conditionGrid').waitFor()
    await page.waitForFunction(()=>window.firstHomeChartFrame.result)
    assert.deepEqual(await page.evaluate(()=>window.firstHomeChartFrame.result),[true,true],
      'both complete graphs already exist in the first frame with actual Home data')
    assert.equal(await page.locator('.conditionGrid .conditionLine').count(),12)
    const comparison=page.locator(targets[0]),flow=page.locator(targets[1])
    const dates=(await page.locator('.compare .chartBasis').textContent()).match(/\d{4}-\d{2}-\d{2}/g)
    assert.equal(dates.length,2)
    const etf=(local?embedded:market).series.etf.points.slice(-30)
    assert(etf.length>=2)
    async function interact(host,[x,y],date) {
      if(phone)await page.touchscreen.tap(x,y)
      else await page.mouse.move(x,y)
      await page.waitForFunction(({which,date})=>document.querySelector(which+' .homePlotTip')?.textContent?.startsWith(date),
        {which:host===flow?targets[1]:targets[0],date})
      return (await host.locator('.homePlotTip').textContent()).replace(/\s+/g,'')
    }
    for(const last of [false,true]){
      let point
      await comparison.scrollIntoViewIfNeeded()
      point=await comparison.evaluate((host,last)=>{
        const svg=host.querySelector('svg'),rect=svg.getBoundingClientRect()
        const path=svg.querySelector('path[fill="none"][d]')
        const edge=path.getPointAtLength(last?path.getTotalLength():0)
        return [Math.round(rect.left+edge.x*rect.width/Number(svg.getAttribute('width'))),
          Math.round(rect.top+edge.y*rect.height/Number(svg.getAttribute('height')))]
      },last)
      assert.match(await interact(comparison,point,dates[last?1:0]),/比特币.*纳斯达克.*黄金.*美元指数/)
      await flow.scrollIntoViewIfNeeded()
      const i=last?etf.length-1:0,[date,value]=etf[i]
      point=await flow.evaluate((host,last)=>{
        const svg=host.querySelector('svg')
        const bars=[...svg.querySelectorAll('rect[fill="var(--market-up)"],rect[fill="var(--market-down)"]')]
        const bar=last?bars.at(-1):bars[0],r=bar.getBoundingClientRect()
        const x=Math.round(r.left+r.width*(last ? .88 : .12)), y=Math.round(r.top+r.height/2)
        if(r.height>0&&r.width>2) {
          // Probe on the real painted outer part of the two edge bars.
          if(document.elementFromPoint(x,y)!==bar)throw Error('Edge gesture would miss the painted ETF bar')
          return [x,y]
        }
        // A zero-height bar has no painted surface but still has a true date.
        return [Math.round(r.left+r.width/2),Math.round(svg.getBoundingClientRect().top+40)]
      },last)
      const digits=Math.abs(value)<.01?5:2
      const expected=value.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits})
      assert.equal(await interact(flow,point,date),date+'ETF日净流量'+expected)
    }
    assert.deepEqual(errors,[])
    console.log(browser.browserType().name()+' '+width+'px: true first graphs, real first/last date hover or touch')
  } finally {clearTimeout(timer);await page.close()}
}

try{
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port+'/tidal-macro/'
  const name=process.argv[2]||'chromium'
  const type=name==='webkit'?webkit:chromium
  assert(['webkit','chromium'].includes(name))
  const executablePath=process.env[name==='webkit'?'WEBKIT_PATH':'CHROMIUM_PATH']
  const browser=await type.launch(executablePath?{executablePath}:{})
  try{
    await check(browser,base,1440,false)
    await check(browser,base,390,true)
  }finally{await browser.close()}
}finally{server.close();fixture.cleanup()}

import assert from 'node:assert/strict'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {bjTime} from '../ui/freshness.js'
import {storeFixture} from './storeFixture.mjs'

// Capture the first committed UI and each visible transition, including
// changes before the first animation frame. Ignore the empty HTML shell.
function recordHome(offline) {
  if (offline) Object.defineProperty(navigator,'onLine',{get:()=>false})
  const history=window.startup={dom:[],frames:[]}
  function sample(list) {
    const find=s=>document.querySelector(s)
    const header=find('.top .status')?.textContent
    if (!header) return
    const loading=find('.conditions [role=status]')?.textContent
    const labor=find('[data-condition=labor] summary')?.textContent || ''
    const cards=find('.brief,.signals,.dashboard,.conditionGrid')
    const snapshot=find('.conditions .head small')?.textContent
    const stale=find('.conditions')?.textContent.includes('采集已过期')
    let state='unexpected '+[header,loading,labor,snapshot].join('/')
    if (loading==='正在加载最新数据' && header==='加载中' && !cards && !labor && !snapshot && !stale)
      state='loading'
    if (!loading && snapshot && labor && cards) {
      if (header.includes('本地快照') && labor.includes('采集已过期') && !/分歧|相对[高低]位/.test(labor))
        state='local'
      if (header.includes('定时快照')) {
        if (stale && labor.includes('采集已过期') && labor.includes('观测缺失')) state='partial'
        if (!stale && labor.includes('分歧 · 同降')) state='fresh'
      }
    }
    if (list.at(-1)!==state) list.push(state)
  }
  new MutationObserver(()=>sample(history.dom)).observe(document,{subtree:true,childList:true,characterData:true})
  function frame() {
    sample(history.frames)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

export async function checkStartup(browser,base,root,market,snapshot,publication) {
  const engine=browser.browserType().name()
  const time=Math.max(Date.parse('2026-12-15T13:09:50Z'),Date.parse(market.asOf)+1000)
  // With TIDAL_SNAPSHOT use the actual Mac response unchanged. In the
  // self-contained run vary only timestamps in the old test fixture.
  const fresh=structuredClone(market)
  if (!snapshot) {
    fresh.asOf=new Date(time-60000).toISOString()
    for (const item of Object.values(fresh.series)) item.retrievedAt=fresh.asOf
  }
  const partial=structuredClone(fresh)
  // Cross the 48h boundary during the request without running the 30s
  // periodic clock. The first real render must use the completion time.
  partial.series.jobs.retrievedAt=new Date(time-48*3600000+30000).toISOString()
  delete partial.series.unemployment
  const file=pathToFileURL(join(root,'public','index.html')).href
  const cases=snapshot ? ['fresh'] : ['fresh','partial','failure','timeout','version-timeout','offline','file']
  for (const mode of cases) {
    const page=await browser.newPage({viewport:{width:320,height:280},isMobile:true,hasTouch:true})
    const errors=[]
    page.setDefaultTimeout(12000)
    page.on('pageerror',e=>errors.push(e.message))
    const check=async (...states)=>{
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      await page.waitForFunction(count=>window.startup.frames.length>=count,states.length)
      const readings=await page.evaluate(()=>window.startup)
      for (const [phase,actual] of Object.entries(readings))
        assert.deepEqual(actual,states,engine+' '+mode+' '+phase+' '+JSON.stringify(actual))
    }
    const hold=async file=>{
      const {resolve,reject,promise}=Promise.withResolvers()
      const timer=setTimeout(()=>reject(Error('No '+file+' request in '+mode)),15000)
      await page.route('**/store/'+file+'.json',r=>{
        clearTimeout(timer)
        resolve(r)
      },{times:1})
      return {pending:promise}
    }
    try {
      if (engine==='chromium' && ['fresh','failure','timeout'].includes(mode)) {
        const client=await page.context().newCDPSession(page)
        await client.send('Emulation.setCPUThrottlingRate',{rate:5})
      }
      if (mode.endsWith('timeout') || mode==='partial') await page.clock.install({time:new Date(time)})
      else await page.clock.setFixedTime(new Date(time))
      await page.route('https://**/*',r=>r.abort())
      await page.route('https://www.okx.com/**',r=>r.fulfill({
        status:503,headers:{'Access-Control-Allow-Origin':'*'},body:''
      }))
      await page.addInitScript(recordHome,mode==='offline')
      const local=mode==='file' || mode==='offline'
      const fixture=storeFixture(publication)
      if (!snapshot) fixture.set('market',mode==='partial'?partial:fresh)
      if (!local) await fixture.install(page,base)
      let fetches=0
      page.on('request',r=>{if (r.url().includes('/store/')) fetches++})
      const first=local ? null : await hold(mode==='version-timeout'?'version':'market')
      await page.goto((mode==='file'?file:base)+'#home')
      if (local) {
        await page.locator('.conditionGrid').waitFor()
        await check('local')
        assert.equal(fetches,0)
      } else {
        const status=page.getByRole('region',{name:'宏观与市场观察'}).getByRole('status')
        await status.waitFor()
        const request=await first.pending
        await check('loading')
        if (mode==='fresh') {
          for (const width of [320,1440,390]) {
            await page.setViewportSize({width,height:width===320?280:900})
            assert(await status.evaluate(el=>{
              const rect=el.getBoundingClientRect()
              return document.documentElement.scrollWidth<=innerWidth && rect.width>0 &&
                rect.top>=document.querySelector('.top').getBoundingClientRect().bottom && rect.bottom<=innerHeight
            }),engine+' '+width+'px loading must be visible')
          }
        }
        if (mode==='partial') await page.clock.setSystemTime(new Date(time+31000))
        if (mode.endsWith('timeout')) await page.clock.fastForward(8100)
        else if (mode==='failure') await request.abort()
        else await fixture.fulfill(request,'market')
        await page.locator('.conditionGrid').waitFor()
        const expected=mode.endsWith('timeout') || mode==='failure' ? 'local' : mode
        await check('loading',expected)
        if (expected!=='local') {
          assert.equal(await page.locator('.conditions .head small').textContent(),'快照 '+bjTime(fresh.asOf)+' 北京时间')
          assert.equal(await page.locator('.conditionLine').count(),12)
        }
        if (mode.endsWith('timeout')) {
          // Late responses cannot start another fetch or lift the failure
          // fence. Keep the original invalid late marker stimulus, and
          // sign the separate held-market fixture exactly as served.
          const count=fetches
          if (mode==='version-timeout') await request.fulfill({json:{hash:'late'}})
          else await fixture.fulfill(request,'market')
          await check('loading','local')
          assert.equal(fetches,count)
          const retry=await hold('market')
          await page.clock.fastForward(60000)
          const marketRequest=await retry.pending
          await check('loading','local')
          await fixture.fulfill(marketRequest,'market')
          await page.locator('[data-condition=labor] summary').filter({hasText:'分歧 · 同降'}).waitFor()
          await check('loading','local','fresh')
        }
        if (mode==='partial') {
          fixture.set('market',fresh)
          const retry=await hold('market')
          await page.getByRole('button',{name:'同步缓存'}).tap()
          const marketRequest=await retry.pending
          await page.clock.fastForward(8100)
          await check('loading','partial')
          await fixture.fulfill(marketRequest,'market')
          await page.locator('[data-condition=labor] summary').filter({hasText:'分歧 · 同降'}).waitFor()
          await check('loading','partial','fresh')
        }
      }
      assert.deepEqual(errors,[],mode)
    } finally { await page.close() }
  }
  console.log(engine+' first DOM and frames OK · '+cases.join(', ')+' · '+fresh.asOf)
}

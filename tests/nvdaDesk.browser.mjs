// Offline: node tests/nvdaDesk.browser.mjs [--webkit]
// Optional INDEX_HTML, STORE_DIR, NVDA_CSV (matching the snapshot clock), SCREENSHOT_DIR.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'
import {tradingCalendar} from '../ui/stockResearch/usTradingDates.js'
import {newYork} from '../ui/freshness.js'

const site='https://example.test/tidal-macro/'
const endpoint='https://disketr.github.io/nvda/data/daily.csv'
const desk=site+'#asset/nvda-research'
const html=readFileSync(process.env.INDEX_HTML || 'public/index.html')
const publication=publicationAt(process.env.STORE_DIR || 'public/store')
const store=storeFixture(publication)
const now=Date.parse(publication.meta.built)+1000
const {date,minutes}=newYork(now)
const sessions=tradingCalendar.dates.filter(d=>d<date || (d===date && minutes>=(tradingCalendar.short.includes(d)?780:960)))
// Leave an intentional gap at the end. The historical close must retain its own date.
const csv=process.env.NVDA_CSV ? readFileSync(process.env.NVDA_CSV,'utf8') :
  ['date,open,high,low,close,volume,sox,ixic,event,source',...sessions.slice(-251,-1).map((d,i)=>
    [d,'100.00','106.00','99.00',(101+i%5).toFixed(2),100000+i,'6000.00','21000.00','',''].join(','))].join('\n')
const rows=csv.trim().split(/\r?\n/).slice(1).map(line=>line.split(','))
const last=rows.at(-1)[0],previous=rows.at(-2)[0]
const sha=b=>createHash('sha256').update(b).digest('hex')
const engine=process.argv.includes('--webkit')?webkit:chromium
const output=process.env.SCREENSHOT_DIR
if(output) mkdirSync(output,{recursive:true})
console.log(engine.name(),sha(html),publication.meta.hash,sha(csv),last,sessions.at(-1))
const browser=await engine.launch({executablePath:engine===chromium?process.env.CHROMIUM_PATH:process.env.WEBKIT_PATH})
try {
  for(const width of [1440,390]){
    const mobile=width===390
    const page=await browser.newPage({viewport:{width,height:mobile?844:900},hasTouch:mobile,isMobile:mobile,
      locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
    page.setDefaultTimeout(12000)
    const errors=[]
    let requests=0,offline=false
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.setFixedTime(now)
    await page.context().routeWebSocket('**/*',s=>s.close())
    await page.context().route('**/*',route=>{
      const url=route.request().url()
      if(url===endpoint){
        requests++
        return route.fulfill({status:offline?503:200,body:offline?'':csv,contentType:'text/csv',
          headers:{'Access-Control-Allow-Origin':'*'}})
      }
      const path=url.split(/[?#]/)[0]
      if(path===site) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
      const key=path.startsWith(site+'store/') && path.match(/\/store\/(market|calendar|report|news|version)\.json$/)?.[1]
      return key?store.fulfill(route,key):route.abort()
    })
    const root=page.locator('.nvResearch')
    const pick=root.getByLabel('研究日期',{exact:true})
    const chart=root.locator('.nvdaChart')
    const slider=chart.getByRole('slider')
    const button=(name,scope=root)=>scope.getByRole('button',{name,exact:true})
    const act=el=>mobile?el.tap():el.click()
    const ready=async()=>{
      await slider.waitFor()
      assert.equal(page.url(),desk)
      assert.equal(await pick.inputValue(),sessions.at(-1))
      assert((await slider.getAttribute('aria-valuetext')).includes(last))
      const readout=await slider.getAttribute('aria-valuetext')
      assert(readout.includes('收'+Number(rows.at(-1)[4])) && readout.includes('成交'+rows.at(-1)[5]+'股'),readout)
      if(last===sessions.at(-1)){
        const quotes=(await root.locator('.nrQuotes strong').allInnerTexts()).map(s=>Number(s.replaceAll(',','')))
        assert.deepEqual(quotes,[4,1,2,3,5].map(i=>Number(rows.at(-1)[i])))
      }else{
        assert((await root.locator('.nrGap').innerText()).includes(sessions.at(-1)))
        assert.equal(await root.locator('.nrQuotes').count(),0)
        assert.match(await root.innerText(),/暂不判断/)
      }
    }
    const shot=async name=>{
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
      if(output) await page.screenshot({path:join(output,engine.name()+'-'+width+'-'+name+'.png'),fullPage:true})
    }
    for(const [hash,entry,back] of [['asset/tracking','英伟达研究台','返回研究跟踪'],['market-stock?symbol=NVDA','深度研究','返回NVDA 个股详情']]){
      const before=requests
      await page.goto(site+'#'+hash)
      await page.locator('.status[data-state=synced]').first().waitFor({state:'attached'})
      const launch=button(entry,page)
      const tracking=entry==='英伟达研究台'
      const sourceDate=page.locator('.nvdaPanel select[aria-label="美股交易日"]')
      if(tracking) await act(page.locator('.nvdaToggle'))
      if(tracking) await sourceDate.selectOption(previous)
      await launch.scrollIntoViewIfNeeded()
      if(tracking){
        await page.evaluate(()=>scrollTo({top:48,behavior:'instant'}))
        assert.equal(await page.evaluate(()=>scrollY),48)
      }
      await launch.focus()
      assert.equal(requests,before,'no prefetch')
      const origin=page.url(),y=await page.evaluate(()=>scrollY)
      const top=await launch.evaluate(el=>el.getBoundingClientRect().top)
      await act(launch)
      if(tracking){
        await slider.waitFor()
        assert.equal(await pick.inputValue(),previous)
        assert((await slider.getAttribute('aria-valuetext')).includes(previous))
        assert.equal(await button('最新').getAttribute('aria-pressed'),'false')
        await shot('from-tracking')
        await act(button('最新'))
      }
      await ready()
      if(tracking){
        assert(requests>before)
        await shot('overview')
        for(const name of ['1月','3月','6月','1年']){
          const range=button(name,chart)
          await act(range)
          assert.equal(await range.getAttribute('aria-pressed'),'true')
          assert.equal(await pick.inputValue(),sessions.at(-1))
        }
        await pick.selectOption(last)
        if(mobile) await act(button('上一个交易日',chart))
        else await slider.press('ArrowLeft')
        assert.equal(await pick.inputValue(),previous)
        const readout=await slider.getAttribute('aria-valuetext')
        for(const value of [previous,'收'+Number(rows.at(-2)[4]),'成交'+rows.at(-2)[5]]) assert(readout.includes(value),readout)
        for(const name of ['每日研判','新闻与事件','同业比较','研究总览']){
          const tab=button(name)
          await act(tab)
          assert.equal(await tab.getAttribute('aria-pressed'),'true')
          assert.equal(await pick.inputValue(),previous)
          if(name==='每日研判'){
            assert.match(await root.innerText(),/确认条件/)
            assert.match(await root.innerText(),/失效条件/)
            assert.equal(await root.locator('tbody tr').count(),4)
          }
          if(name==='新闻与事件'){
            assert.equal(await root.getByText(/收盘后至今/).count(),0)
            assert.match(await root.innerText(),/消息研判/)
          }
          if(name==='同业比较'){
            const peers=root.locator('.nvPeers')
            await act(button('1 日',peers))
            const comparison=await peers.innerText()
            assert(comparison.includes(previous) || /暂无|不足|缺/.test(comparison),comparison)
          }
          await shot(name)
        }
        await act(button('回到最新',chart))
        assert.equal(await pick.inputValue(),last)
        await act(button('最新'))
        await ready()
      }
      await act(button(back,page))
      await page.waitForURL(origin)
      await launch.waitFor()
      await page.waitForFunction(el=>el===document.activeElement,await launch.elementHandle())
      if(tracking) assert.equal(await sourceDate.inputValue(),previous,'research date must not overwrite tracking')
      const delta=Math.abs(await page.evaluate(()=>scrollY)-y)
      const shift=Math.abs(await launch.evaluate(el=>el.getBoundingClientRect().top)-top)
      console.log(width,entry,origin,'source day',tracking?previous:'latest','start',y,top,'return delta',delta,'button shift',shift)
      assert(shift<=2)
      assert(delta<=2)
    }
    offline=true
    await page.goto('about:blank')
    await page.goto(desk)
    const retry=root.getByRole('button',{name:/重试|重新加载/})
    await retry.waitFor()
    assert.equal(await slider.count(),0)
    offline=false
    await act(retry)
    await ready()
    offline=true
    await act(root.getByRole('button',{name:/刷新日线|重试/}))
    await root.getByText(/沿用本次会话/).first().waitFor()
    await ready()
    assert.deepEqual(errors,[])
    console.log(width,'direct error and retry OK')
    await page.close()
  }
} finally {await browser.close()}

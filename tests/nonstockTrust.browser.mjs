// FE-030. Use one frozen publication and block all external traffic.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'

const root='https://disketr.github.io/tidal-macro/'
const html=readFileSync(process.env.TIDAL_NONSTOCK_HTML||'public/index.html')
const digest=createHash('sha256').update(html).digest('hex').slice(0,12)
const files=new Map(['version','market','news','calendar','report'].map(k=>[
  root+'store/'+k+'.json',readFileSync(join(process.env.TIDAL_NAV_STORE||'public/store',k+'.json'))]))
const built=Date.parse(JSON.parse(files.get(root+'store/version.json')).built)
const dest=process.env.TIDAL_NONSTOCK_EVIDENCE
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,
  args:['--proxy-server=http://127.0.0.1:9','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
  for(const width of (process.env.TIDAL_VISUAL_WIDTHS||'320,390,1440').split(',').map(Number)){
    const mobile=width<650,errors=[]
    const page=await browser.newPage({viewport:{width,height:mobile?844:960},locale:'zh-CN',isMobile:mobile,
      hasTouch:mobile,reducedMotion:'reduce',serviceWorkers:'block'})
    page.setDefaultTimeout(6500)
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.setFixedTime(new Date(built+1000))
    await page.route('**/*',r=>{
      const u=new URL(r.request().url()),path=u.origin+u.pathname
      if(path===root)return r.fulfill({body:html,contentType:'text/html;charset=utf-8'})
      if(files.has(path))return r.fulfill({body:files.get(path),contentType:'application/json'})
      return r.abort()
    })
    const press=el=>mobile?el.tap():el.click()
    const snap=async name=>{
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow')
      if(dest)await page.screenshot({path:join(dest,digest+'-'+width+'-'+name+'.png')})
    }
    try{
      const bad=page.locator('[data-unavailable-case]'),picker=page.getByLabel('选择历史事件')
      await page.goto(root+'#replay/not-a-case')
      await bad.getByRole('heading',{name:'未收录此案例'}).waitFor()
      assert.equal(await picker.inputValue(),'')
      assert.equal(await page.locator('.casePage,.outcome,.hypothesis,.audit').count(),0)
      assert.equal(new URL(page.url()).hash,'#replay/not-a-case')
      await snap('invalid')
      await picker.selectOption('cut24')
      await page.locator('.casePage').waitFor()
      assert.equal(new URL(page.url()).hash.split('?')[0],'#replay/cut24')
      assert.equal(await picker.inputValue(),'cut24')
      await page.goBack()
      await press(bad.getByRole('button',{name:/返回日历/}))
      await page.waitForURL(u=>u.hash.split('?')[0]==='#calendar')
      await page.goto(root+'#replay')
      await page.locator('.casePage').waitFor()
      assert.equal(await picker.inputValue(),'cpi26')
      await page.goto(root+'#replay/similar')
      await page.getByRole('heading',{name:'历史相似行情',exact:true}).waitFor()
      assert.equal(await page.locator('.casePage,[data-unavailable-case]').count(),0)

      await page.goto(root+'#atlas/corecpi')
      const atlas=page.locator('.atlas'),input=atlas.getByLabel('筛选指标'),title=atlas.locator('#metric-heading')
      const chart=atlas.locator('.historyChart svg').first()
      await chart.waitFor()
      const selected=await title.innerText()
      await input.fill('no-results-304981')
      const empty=atlas.locator('[data-atlas-empty]')
      await empty.waitFor()
      assert.match(await empty.innerText(),/上次查看/)
      assert.equal(await title.innerText(),selected)
      assert.equal(await atlas.locator('.historyChart,.atlasTeaching,.big,.ilist button').count(),0)
      await snap('empty')
      await press(atlas.getByRole('button',{name:'清空筛选'}))
      await chart.waitFor()
      assert.equal(await title.innerText(),selected)
      assert.equal(await input.inputValue(),'')
      assert.equal(await atlas.locator('.ilist [aria-pressed="true"]').getAttribute('data-return'),'atlas-row:corecpi')
      assert.equal(new URL(page.url()).hash,'#atlas/corecpi')

      await page.goto(root+'#cross')
      const plot=page.locator('.rollingPlot'),axis=plot.locator('svg text[text-anchor="end"]')
      await axis.first().waitFor()
      await plot.scrollIntoViewIfNeeded()
      const initialTicks=await axis.allTextContents()
      assert(initialTicks.length>=2&&new Set(initialTicks).size===initialTicks.length)
      assert(initialTicks.every(t=>/^-?\d\.\d\d$/.test(t)&&t!=='-0.00'),JSON.stringify(initialTicks))
      await snap('cross')
      await page.goto('about:blank')
      await page.goto(root+'#cross/m2?days=1825&assets=btc%2Cm2&window=20')
      await axis.first().waitFor()
      await plot.scrollIntoViewIfNeeded()
      const ticks=await axis.allTextContents()
      assert(ticks.length>=2&&new Set(ticks).size===ticks.length)
      assert(ticks.every(t=>/^-?\d\.\d\d$/.test(t)&&t!=='-0.00'),JSON.stringify(ticks))
      await snap('rolling')
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({digest,width,invalid:true,calendar:true,defaultCase:true,similar:true,selected,restored:true,initialTicks,ticks}))
    }finally{await page.close()}
  }
}finally{await browser.close()}

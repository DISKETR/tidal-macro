// Independent browser recipe, not part of the non-browser npm test command.
// All publications and outages here are local fixtures, not live Pages events.
import assert from 'node:assert/strict'
import http from 'node:http'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {evidenceHref,issueRecord,linkedMetric,reportLinks} from '../ui/evidence.js'
import {storeFixture} from './storeFixture.mjs'

const origins=process.env.TIDAL_REPORT_ORIGINS
assert(origins,'point TIDAL_REPORT_ORIGINS at the verified 136/137 replay evidence, not live data')
const file=await readFile('public/index.html')
const [A,B]=await Promise.all(['136','137'].map(async id=>JSON.parse(await readFile('content/report-editions/'+id+'.json'))))
const C={...B,created:'2026-12-16T02:56:53.307Z',lead:B.lead+'〔仅浏览器隔离测试，非实际日报〕'}
const initial=await Promise.all(['136','137'].map(async (id,i)=>{
  const parts=['market','news','calendar','report']
  const raw=Object.fromEntries(await Promise.all(parts.map(async part=>[part,await readFile(join(origins,id,part+'.json'))])))
  assert.deepEqual(JSON.parse(raw.report).reports[0],[A,B][i])
  return raw
}))
const day=A.day
const trail='days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const selection={days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0}
const full=issue=>evidenceHref('report',day,selection,issueRecord(issue))
const old='#report/2026-12-16?'+trail+'&issued=2026-12-16T02%3A11%3A53.536Z&hash=23838133cbf2e463ecfbfd7c5909d30e5f6c6f26478a1e3b33c8eafd00c964b9'
assert.equal(full(A),old)
const formerly=JSON.parse(initial[1].report).reports.filter(x=>x.day<day)
const serve=http.createServer((req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname
  if (path==='/tidal-macro/' || path==='/tidal-macro/index.html') {
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(file)
  } else res.writeHead(404).end()
})
let browser
try{
  await new Promise(ok=>serve.listen(0,'127.0.0.1',ok))
  const base='http://127.0.0.1:'+serve.address().port+'/tidal-macro/'
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
  for(const width of [1440,390]){
    const mobile=width===390
    const transport=[]
    let phase='',use429=false,fixture
    const issue=(raw,key)=>{
      phase=key
      const built=new Date(Date.parse(raw.created)+2000).toISOString()
      fixture=storeFixture({raw:initial[key==='A'?0:1],meta:{built}})
      // A/B use exact reconstructed original four pieces. We only generate
      // stronger test markers; the original historical markers are unavailable.
      if(key==='C')fixture.set('report',{reports:[raw,...formerly]})
    }
    issue(A,'A')
    async function setup(page){
      await page.clock.setFixedTime(new Date('2026-12-16T03:15:00Z'))
      await page.route('https://**/*',r=>r.abort())
      await page.route('**/store/*.json*',r=>{
        const name=/\/([^.\/]+)\.json$/.exec(new URL(r.request().url()).pathname)?.[1]
        transport.push([phase,name,r.request().url()])
        if(use429 && name==='report') return r.fulfill({status:429,headers:{'Retry-After':'30',Date:fixture.date()}})
        return fixture.fulfill(r,name)
      })
    }
    const page=await browser.newPage({viewport:{width,height:870},deviceScaleFactor:1,
      hasTouch:mobile,isMobile:mobile,acceptDownloads:true})
    page.setDefaultTimeout(11000)
    const click=element=>mobile?element.tap():element.click()
    const retained=target=>page.locator('[data-report-retained="'+issueRecord(target).hash+'"]')
    const note=page.locator('#report-link-scope')
    const originalFile=page.getByRole('button',{name:'下载签发原稿',exact:true})
    const readingFile=page.getByRole('button',{name:'导出 Markdown',exact:true})
    async function download(loc,original,raw){
      const pending=page.waitForEvent('download')
      await click(loc)
      const result=await pending
      assert.equal(await result.failure(),null)
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await readFile(await result.path()))
      assert(text.includes(issueRecord(raw).hash))
      if(original) {
        assert.match(text,/签发原稿（按原存档渲染）/)
        const checked=JSON.parse(text.split('\n~~~json\n')[1].split('\n~~~\n')[0])
        assert.deepEqual(checked,raw)
        assert.deepEqual(issueRecord(checked),issueRecord(raw))
      } else assert.match(text,/阅读版，可能含展示勘误/)
      return text
    }
    try{
      await setup(page)
      await page.goto(base+'#home?'+trail)
      await page.locator('header.top').waitFor()
      const menu=page.getByRole('button',{name:'打开菜单'})
      if(await menu.isVisible()) await click(menu)
      await click(page.locator('.side').getByRole('button',{name:'每日研报',exact:true}))
      const link=page.getByRole('link',{name:/本期链接 · 2026-12-16/})
      await link.waitFor()
      assert.equal(await link.getAttribute('href'),old)
      await click(link)
      await page.waitForURL(url=>url.hash===old)

      issue(B,'B')
      const sync=page.getByRole('button',{name:'同步缓存',exact:true})
      await click(sync)
      const focusAfterClick=await sync.evaluate(n=>n===document.activeElement)
      await retained(A).waitFor()
      assert.equal(new URL(page.url()).hash,old)
      if(focusAfterClick) assert(await sync.evaluate(n=>n===document.activeElement))
      await page.reload()
      await retained(A).waitFor()
      const oldRaw=await download(originalFile,true,A)
      const oldRead=await download(readingFile,false,A)
      assert.match(oldRaw,/历史保留版/)
      assert.match(oldRead,/历史保留版/)
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))

      issue(C,'C')
      const cReceipt=page.waitForResponse(r=>r.url().includes('/store/report.json'))
      await click(sync)
      await cReceipt
      const order={}
      for(const [i,raw] of [A,B].entries()){
        if(i){
          const switchEdition=page.locator('[aria-label="同日版本"] a').filter({
            has:page.locator('time[datetime="'+raw.created+'"]')})
          await click(switchEdition)
          await page.waitForURL(url=>url.hash===full(raw))
        }
        await retained(raw).waitFor()
        const {quotes}=reportLinks(raw)
        const records=[...raw.metrics.map((m,i)=>['quote-'+i,m])]
        raw.sections.forEach((section,i)=>section.rows.forEach((r,j)=>r.links.forEach((link,k)=>{
          const metric=linkedMetric(raw,r,link)
          if(metric) records.push(['ref-'+i+'-'+j+'-'+k,metric])
        })))
        assert.equal(records.length,15)
        for(const [i,[sourceId,metric]] of records.entries()) {
          const indicator=page.locator('#'+sourceId)
          await click(indicator)
          await page.waitForURL(url=>url.hash===evidenceHref('report',day,selection,quotes.get(metric.key)))
          const back=page.getByRole('link',{name:/返回 2026-12-16 日报/})
          await back.waitFor()
          assert.equal(await back.getAttribute('href'),full(raw))
          if(i%2===0) await click(back)
          else await page.goBack()
          await page.waitForURL(url=>url.hash===full(raw))
          if(!mobile) await page.waitForFunction(id=>document.activeElement?.id===id,sourceId)
        }
        order[raw.created]={metricCards:8,referenceInstances:7}
      }
      assert.match(await download(originalFile,true,B),/历史保留版/)
      await click(page.getByRole('link',{name:/查看该日日报当前版/}))
      await page.waitForURL(url=>url.hash==='#report/'+day+'?'+trail)
      await click(page.locator('.rp-edition summary'))
      await page.locator('#report-link-scope').waitFor()
      assert.match(await note.innerText(),/日期索引每天仅保留当前一版，普通固定链接更新后可能失效/)
      assert.equal(await link.getAttribute('href'),full(C))
      await page.goto(base+old.replace(issueRecord(A).hash,'0'.repeat(64)))
      await page.getByText('这条日报存档不可用',{exact:true}).waitFor()
      assert.equal(await originalFile.count(),0)
      assert.match(await page.locator('.evidence').innerText(),/不会以其他版本替代/)

      use429=true
      const cold=await browser.newPage({viewport:{width,height:870},hasTouch:mobile,isMobile:mobile})
      try{
        await setup(cold)
        await cold.goto(base+old)
        await cold.locator('[data-report-retained="'+issueRecord(A).hash+'"]').waitFor()
        assert.match(await cold.locator('.rp-notice').first().innerText(),/刷新失败|读取失败/)
        assert.equal(new URL(cold.url()).hash,old)
      } finally {await cold.close()}
      assert(transport.every(([,name,url])=>name&&url.startsWith(base+'store/')))
      console.log(JSON.stringify({width,editionEvidence:order,transport:'isolated A→B→C with synthetic exact markers',
        saved:true,cold429:true,oldHash:issueRecord(A).hash}))
    } finally {await page.close()}
  }
} finally {if(browser)await browser.close();await new Promise(ok=>serve.close(ok))}

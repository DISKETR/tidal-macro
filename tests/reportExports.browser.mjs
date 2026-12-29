// Local isolated actual download test. Optional TIDAL_V03_STORE points at
// the five files of an already verified public Pages artifact, not live URLs.
import assert from 'node:assert/strict'
import http from 'node:http'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {issueRecord} from '../ui/evidence.js'
import {reviewArchive} from '../lib/news.js'
import {publicationAt,storeFixture,storedPublication} from './storeFixture.mjs'

const publication=process.env.TIDAL_V03_STORE?publicationAt(process.env.TIDAL_V03_STORE):storedPublication()
const archive=JSON.parse(publication.raw.report)
const embedded=JSON.parse(storedPublication().raw.report).reports[0]
const selected=archive.reports.find(r=>r.day==='2026-12-14') || archive.reports[0]
const compared=reviewArchive(selected,[])
const originalPin=issueRecord(selected)
assert(originalPin)
const html=await readFile('public/index.html')
const clock=Date.parse(publication.meta.built)+60_000
assert(Number.isFinite(clock))
const selector='days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const server=http.createServer(async(req,res)=>{
  const route=new URL(req.url,'http://localhost').pathname
  if (route==='/tidal-macro/' || route==='/tidal-macro/index.html') {
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html)
    return
  }
  res.writeHead(404).end()
})
let browser
try {
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  const base='http://127.0.0.1:'+server.address().port+'/tidal-macro/'
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
  for(const width of [1440,390]) {
    const mobile=width===390
    const tab=await browser.newPage({viewport:{width,height:844},isMobile:mobile,hasTouch:mobile,acceptDownloads:true})
    const operations=[]
    const click=locator=>mobile?locator.tap():locator.click()
    const receipt=storeFixture(publication)
    const weak=JSON.parse(receipt.body('version'))
    delete weak.reportHash
    delete weak.files
    let transport='paired'
    const copyAction=tab.getByRole('button',{name:'下载存档副本',exact:true})
    const data=text=>JSON.parse(text.split('\n~~~json\n').at(-1).split('\n~~~\n',1)[0])
    const marker=()=>'#report/'+selected.day+'?'+selector+'&'+new URLSearchParams(originalPin)
    const fits=()=>tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)
    const reportAction=tab.getByRole('button',{name:'下载签发原稿',exact:true})
    async function save(label) {
      const wanted=tab.waitForEvent('download')
      await click(tab.getByRole('button',{name:label,exact:true}))
      const download=await wanted
      assert.equal(await download.failure(),null)
      const bytes=await readFile(await download.path())
      operations.push('download:'+label)
      return {file:download.suggestedFilename(),body:new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
    }
    try {
      await tab.clock.setFixedTime(new Date(clock))
      await tab.route('https://**/*',route=>route.abort())
      await tab.route('**/store/*.json*',route=>{
        const name=/\/([^.\/]+)\.json$/.exec(new URL(route.request().url()).pathname)?.[1]
        if ((transport==='warm-error' && name==='report') || (transport==='cold-error' && name==='version'))
          return route.fulfill({status:503,body:'local controlled failure'})
        if (transport==='weak' && name==='version')
          return route.fulfill({json:weak,headers:{Date:receipt.date()}})
        return receipt.fulfill(route,name)
      })
      await tab.goto(base+'#home?'+selector)
      await tab.locator('header.top').waitFor()
      operations.push('audit.home')
      const menu=tab.getByRole('button',{name:'打开菜单'})
      if (await menu.isVisible()) await click(menu)
      await click(tab.locator('.side').getByRole('button',{name:'每日研报',exact:true}))
      const days=tab.getByRole('combobox',{name:'历史日报'})
      await days.locator('option[value="'+selected.day+'"]').waitFor({state:'attached'})
      await days.selectOption(selected.day)
      operations.push('date-selector')
      await reportAction.waitFor()
      const link=tab.locator('.rp-asof a')
      assert((await link.getAttribute('href')).includes(originalPin.hash))
      const invited=tab.locator('#report-link-scope')
      await click(tab.locator('.rp-edition summary'))
      await tab.locator('#report-link-scope').waitFor()
      assert.match(await invited.innerText(),/旧版若不在现有目录，不能用新版替代/)
      assert(await fits())
      const draft=await save('下载签发原稿')
      const reading=await save('导出 Markdown')
      assert.match(draft.file,/-签发原稿\.md$/)
      assert.match(reading.file,/市场日报-\d{4}-\d{2}-\d{2}\.md$/)
      assert(draft.body.includes(originalPin.hash) && reading.body.includes(originalPin.hash))
      assert.match(reading.body,/阅读版，可能含展示勘误/)
      assert.match(draft.body,/此文件不含网页展示勘误/)
      assert.match(draft.body,/所读日报目录文件与站点版本标记中的 SHA-256 相符/)
      assert.match(draft.body,/服务器时刻均与标记中的构建时间相容/)
      assert.match(draft.body,/不证明部署已完成、外部来源真实或历史完整/)
      const original=data(draft.body)
      assert.deepEqual(original,selected)
      assert.deepEqual(issueRecord(original),originalPin)
      if (compared.sections[1].rows[0]?.body!==selected.sections[1].rows[0]?.body) {
        const [row]=compared.sections[1].rows
        assert(reading.body.includes(row.body) && draft.body.includes(selected.sections[1].rows[0].body))
        operations.push('actual-edition-correction-differential')
      }
      await click(link)
      await tab.getByText('正在查看固定签发版。',{exact:true}).waitFor()
      operations.push('click exact issue')
      await tab.reload()
      await reportAction.waitFor()
      assert.equal((await save('下载签发原稿')).body,draft.body)
      operations.push('reload exact issue')
      await tab.goto(base+marker().replace(originalPin.hash,'0'.repeat(64)))
      await tab.getByText('这条日报存档不可用',{exact:true}).waitFor()
      assert.match(await tab.locator('.evidence').innerText(),/不能据此判断原版已删除或过期/)
      assert.equal(await reportAction.count(),0)
      assert.equal(await copyAction.count(),0)
      assert.equal(await tab.getByRole('button',{name:'导出 Markdown',exact:true}).count(),0)
      operations.push('reject same-day wrong hash')
      await tab.goto(base+marker())
      await reportAction.waitFor()
      assert(await fits())
      operations.push('recover exact original link')
      assert.match(await tab.locator('.rp-time').innerText(),/当前为阅读版/)

      transport='warm-error'
      await click(tab.getByRole('button',{name:'同步缓存',exact:true}))
      await tab.locator('.rp-notice').filter({hasText:'保留上次读取的存档'}).waitFor()
      const saved=await save('下载签发原稿')
      const held='本次下载保留上次读到的记录，最近一次在线刷新未能核对新文件。'
      assert(saved.body.includes(held) && !draft.body.includes(held))
      assert.equal(saved.body.replace(held,''),draft.body)
      assert.equal(saved.file,draft.file)
      operations.push('warm failure preserves old pin and file scope')

      transport='weak'
      await tab.reload() // A fresh reader may still read an old marker without treating it as certified.
      await copyAction.waitFor()
      assert.equal(await reportAction.count(),0)
      const old=await save('下载存档副本')
      assert.match(old.file,/-存档副本\.md$/)
      assert.match(old.body,/旧版发布未提供日报文件摘要.*未核对在线文件摘要或服务器时刻/)
      assert.doesNotMatch(old.body,/签发原稿（按原存档渲染）|所读日报目录文件 SHA-256（版本标记）/)
      assert.deepEqual(data(old.body),selected)
      assert.deepEqual(issueRecord(data(old.body)),originalPin)
      assert.match((await save('导出 Markdown')).body,/旧版发布未提供日报文件摘要/)
      operations.push('weak receipt does not acquire a verified original claim')

      transport='cold-error'
      await tab.goto(base+'?scope-fixture=cold#report?'+selector)
      await copyAction.waitFor()
      assert.equal(await reportAction.count(),0)
      assert.match(await tab.locator('.rp-notice').first().innerText(),/仅显示内嵌存档/)
      const cold=await save('下载存档副本')
      assert.match(cold.file,/-存档副本\.md$/)
      assert.match(cold.body,/本地内嵌存档，没有对照在线日报文件/)
      assert.deepEqual(data(cold.body),embedded)
      assert.deepEqual(issueRecord(data(cold.body)),issueRecord(embedded))
      assert(await fits())
      operations.push('cold fallback identifies the actual embedded original fields')
      console.log(JSON.stringify({width,fixture:process.env.TIDAL_V03_STORE?'frozen public bytes; test-generated exact marker':'tracked fixture',
        day:selected.day,operations,original:originalPin.hash}))
    } finally {await tab.close()}
  }
} finally {
  if (browser) await browser.close()
  await new Promise((ok,bad)=>server.close(error=>error?bad(error):ok()))
}

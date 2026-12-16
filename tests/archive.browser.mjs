import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {appendIssue} from '../lib/restoreReports.js'
import {reportLinks} from '../ui/evidence.js'
import {bjTime} from '../ui/freshness.js'
import known from '../content/recovered-reports.json' with {type:'json'}
import seed from '../public/store/report.json' with {type:'json'}

const [a,b]=known
const source=Object.fromEntries(['market','news','calendar'].map(k=>[k,readFileSync('public/store/'+k+'.json')]))
const sha=raw=>createHash('sha256').update(raw).digest('hex')
const base='http://127.0.0.1:37665/tidal-macro/'
const args='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const exact=base+'#report/2026-12-16'+args+'&issued=2026-12-16T02%3A11%3A53.536Z&hash=23838133cbf2e463ecfbfd7c5909d30e5f6c6f26478a1e3b33c8eafd00c964b9'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
const smoke=process.argv.includes('--smoke')
try {
  for (const width of smoke?[390]:[1440,390]) {
    const mobile=width===390
    const page=await browser.newPage({viewport:{width,height:860},hasTouch:mobile,isMobile:mobile})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(8000)
    let archive=appendIssue(seed,a)
    await page.clock.install({time:new Date(b.created)})
    await page.route('**/*',route=>{
      const url=route.request().url()
      if (url===base) return route.fulfill({contentType:'text/html; charset=utf-8',path:'public/index.html'})
      if (url===base+'store/report.json' || url===base+'store/version.json') {
        const report=Buffer.from(JSON.stringify(archive))
        if (url.endsWith('/report.json')) return route.fulfill({contentType:'application/json',body:report})
        return route.fulfill({json:{
          hash:sha(Buffer.concat([...Object.values(source),report])),reportHash:sha(report),built:archive.reports[0].created,
          files:Object.fromEntries(Object.entries(source).map(([key,raw])=>[key,sha(raw)]))
        }})
      }
      if (url.startsWith(base+'store/') && /\/(market|news|calendar|version)\.json$/.test(url))
        return route.fulfill({contentType:'application/json',path:'public/'+url.slice(base.length)})
      return route.abort()
    })
    const click=locator=>mobile ? locator.tap() : locator.press('Enter')
    const version=page.getByLabel('同日版本')
    const links=page.locator('.rp-quotes a')
    const back=page.locator('.evidence a[href^="#report/"]')
    const follow=page.locator('.rp-asof a')
    const checkLayout=async()=>{
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow')
      assert.deepEqual(errors,[])
    }
    await page.goto(base+'#home'+args)
    await page.locator('header.top').waitFor()
    const menu=page.getByRole('button',{name:'打开菜单'})
    if (await menu.isVisible()) await click(menu)
    await click(page.locator('.side').getByRole('button',{name:'每日研报',exact:true}))
    await click(follow)
    await page.waitForURL(exact)
    await page.getByRole('status').filter({hasText:'固定版本'}).waitFor()
    assert.equal(await links.count(),8)
    archive=appendIssue(archive,b)
    await page.clock.fastForward(301000)
    await page.locator('.rp-versions').filter({hasText:'当日已更新至 10:26:53'}).waitFor()
    assert.equal(page.url(),exact)
    await click(page.locator('.rp-versions summary'))
    await page.locator('.rp-versions details p').first().waitFor()
    const diff=await page.locator('.rp-versions details').innerText()
    for (const ts of [a.asOf,b.asOf,a.newsAsOf,b.newsAsOf]) assert(diff.includes(bjTime(ts)))
    assert(diff.includes('仅签发或批次时间有变'))
    await checkLayout()
    await page.reload()
    await version.waitFor()
    for (let i=0;i<(smoke?1:8);i++) {
      const metric=a.metrics[i]
      await click(links.nth(i))
      await back.waitFor()
      const actual=new URLSearchParams(new URL(page.url()).hash.split('?')[1])
      for (const [k,v] of Object.entries(reportLinks(a).quotes.get(metric.key))) assert.equal(actual.get(k),v)
      assert((await page.locator('.evidence').innerText()).includes(metric.value))
      await click(back)
      await page.waitForURL(exact)
      await links.first().waitFor()
    }
    for (const issue of [a,b]) {
      if (issue===b) await version.selectOption('day')
      await page.locator('.rp-asof a[href*="'+reportLinks(issue).issue.hash+'"]').waitFor()
      const pending=page.waitForEvent('download')
      await click(page.getByRole('button',{name:'导出 Markdown'}))
      const download=await pending
      assert(download.suggestedFilename().includes(reportLinks(issue).issue.hash.slice(0,12)))
      const md=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(await download.path()))
      for (const expected of [issue.created,issue.asOf,issue.newsAsOf,issue.theme,reportLinks(issue).issue.hash]) assert(md.includes(expected))
      for (const m of issue.metrics) for (const v of [m.value,m.date,m.asOf,m.url,reportLinks(issue).quotes.get(m.key).hash]) assert(md.includes(v),v)
      assert.equal((md.match(/^## /gm)||[]).length,7)
      await checkLayout()
    }
    await version.selectOption('1')
    await page.waitForURL(exact)
    await page.reload()
    await page.locator('.rp-asof a[href*="23838133"]').waitFor()
    await page.goto(exact+'&issued='+a.created)
    await page.getByText('这条日报存档不可用').waitFor()
    assert.equal(await links.count(),0)
    await checkLayout()
    console.log(width+'px · A→B, pinned A reload, '+(smoke?1:8)+' evidence returns, two UTF-8 exports, switch, duplicate pin')
    await page.close()
  }
} finally {await browser.close()}

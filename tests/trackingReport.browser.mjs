// node --experimental-strip-types tests/trackingReport.browser.mjs
// Optional TIDAL_V03_STORE is a verified public snapshot directory.
// A second, synthetic BTC observation only exists in this offline browser.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {publicationAt,storedPublication,storeFixture} from './storeFixture.mjs'
import {issueRecord} from '../ui/evidence.js'
import {trackingTime} from '../ui/tracking.js'

const pub=process.env.TIDAL_V03_STORE ? publicationAt(process.env.TIDAL_V03_STORE) : storedPublication()
const report=JSON.parse(pub.raw.report).reports[0]
const built=Date.parse(pub.meta.built),due=Math.ceil(built/60000)*60000+60000
const html=readFileSync('public/index.html'),root='https://example.test/tidal-macro/'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
const now=t=>new Date(t).toISOString()
const marker='LOCAL-REPORT-TEST'
async function run(width) {
  const fixture=storeFixture(pub),errors=[]
  // The original bundled publication was built after BTC had already aged
  // out. Supply a labelled synthetic baseline there, leaving the external
  // verified publication byte-for-byte intact until the second observation.
  if (!process.env.TIDAL_V03_STORE) {
    const sample=JSON.parse(pub.raw.market),btc=sample.series.btc
    btc.asOf=now(built-3000)
    btc.retrievedAt=now(built-2000)
    sample.asOf=now(built-1000)
    btc.points[btc.points.length-1]=[btc.asOf.slice(0,10),100]
    fixture.set('market',sample)
  }
  const touch=width<600
  const page=await browser.newPage({viewport:{width,height:844},isMobile:touch,hasTouch:touch,
    timezoneId:'America/Los_Angeles',serviceWorkers:'block'})
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.clock.setFixedTime(new Date(built))
  await page.route('**/*',route=>{
    const req=route.request(),url=req.url()
    if (JSON.stringify([url,req.headers(),req.postData()]).includes(marker)) errors.push('private request')
    if (url===root) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
    const name=url.startsWith(root) && /\/store\/(market|news|calendar|report|version)\.json/.exec(url)?.[1]
    return name ? fixture.fulfill(route,name) : route.abort()
  })
  const dialog=page.locator('dialog.trackingEditor[open]'),detail=page.locator('.trackingDetail')
  const click=loc=>touch ? loc.tap() : loc.click()
  const action=name=>click(page.getByRole('button',{name,exact:true}))
  const fits=async()=>assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(
    'html,.tracking,.trackingRecap,.trackingEditor[open],.trackingProof,.trackingReceipt,.trackingDetail'
  )].filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+1).map(el=>el.className||el.tagName)),[])
  try {
    await page.goto(root+'#report/'+report.day)
    const button=page.locator('.rp-reading button[data-return="tracking:report:0"]')
    await button.waitFor()
    assert.equal(await page.locator('.rp-reading button').count(),5)
    await click(button)
    await dialog.waitFor()
    await action('取消')
    await button.waitFor()
    await click(button)
    await dialog.waitFor()
    assert(await dialog.getByLabel('观察信号').inputValue())
    assert(await dialog.getByLabel('失效条件').inputValue())
    assert.equal(await dialog.getByRole('textbox',{name:'判断',exact:true}).inputValue(),'')
    await dialog.getByLabel('自动核对指标').selectOption('btc')
    await dialog.locator('.trackingReceipt').waitFor()
    const before=await dialog.locator('.trackingReceipt b').innerText()
    await dialog.getByRole('textbox',{name:'判断',exact:true}).fill(marker+' · 测试下跌假设')
    await dialog.getByLabel('比较基准').fill('BTC · 仅比较两个采样点')
    await dialog.getByLabel('复查时间（北京时间）').fill(trackingTime(due))
    await fits()
    await action('保存判断')
    await detail.waitFor()
    assert.equal(await detail.locator('.trackingReceipt b').innerText(),before)
    // QA-136-01. Resume while editing on a phone, and submit without
    // waiting for a minute tick on the other two widths.
    await page.clock.setFixedTime(new Date(due-8000))
    await action('追加复查')
    const verdict=dialog.getByLabel('到期自评'),conclusion=dialog.getByLabel('复查结论')
    const draft=marker+' 截止前已写的复查草稿'
    assert.equal(await verdict.count(),0)
    await conclusion.fill(draft)
    await action('结案')
    await page.clock.setFixedTime(new Date(due+1000))
    if (width===390) {
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
      await verdict.waitFor()
    }
    await action('保存复查')
    await verdict.waitFor()
    assert(await verdict.evaluate(el=>el.required))
    assert.equal(await conclusion.inputValue(),draft)
    assert.equal(await dialog.getByRole('button',{name:'结案',exact:true}).getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('.trackingRow [data-status="closed"]').count(),0)
    await fits()
    await verdict.selectOption('unclear')
    await action('继续跟踪')
    await dialog.getByLabel('下次复查时间（北京时间）').fill(trackingTime(due+60000))
    await action('保存复查')
    await dialog.waitFor({state:'hidden'})
    await detail.getByText(draft,{exact:true}).waitFor()
    await page.locator('.trackingRecap').getByText(/证据不足 1/).waitFor()
    console.log(width,'QA-136-01 open −8s → submit +1s → unscored closure blocked → draft retained → scored continuation')
    await page.clock.setFixedTime(new Date(due+60000))
    await page.reload()
    await action('查看推荐记录 →')
    await detail.waitFor()
    assert.equal(await detail.locator('.trackingReceipt').count(),1)
    await action('追加复查')
    await dialog.getByLabel('到期自评').selectOption('missed')
    assert(await dialog.getByLabel('手工核对证据').evaluate(el=>el.required))
    await action('取消')

    const market=JSON.parse(fixture.body('market')),btc=market.series.btc
    const point=btc.points.at(-1),value=point[1]*1.02,at=due+60000
    btc.asOf=now(at)
    btc.retrievedAt=now(at+1000)
    market.asOf=now(at+2000)
    if (point[0]===btc.asOf.slice(0,10)) point[1]=value
    else btc.points.push([btc.asOf.slice(0,10),value])
    fixture.set('market',market)
    fixture.setBuilt(now(at+3000))
    await page.clock.setFixedTime(new Date(at+4000))
    await page.reload()
    await action('查看推荐记录 →')
    await detail.getByText(/较事前 \+2.00%/).waitFor()
    await action('追加复查')
    await dialog.getByLabel('到期自评').selectOption('missed')
    await dialog.getByLabel('误判环节').selectOption('timing')
    await dialog.getByLabel('复查结论').fill('离线测试 · 模拟观测变化，记录时间窗口错误')
    await action('结案')
    await fits()
    await action('保存复查')
    await detail.waitFor()
    await page.reload()
    const stats=page.locator('.trackingRecap')
    await stats.getByText(/误判环节.*时间窗口 1/).waitFor()
    await action('查看推荐记录 →')
    await detail.getByText(/较事前 \+2.00%/).waitFor()
    assert.equal(await detail.locator('.trackingReceipt b').first().innerText(),before)
    assert((await detail.innerText()).includes(marker))
    const pin=await detail.locator('.trackingIssue').getAttribute('href')
    assert.equal(pin,'#report/'+report.day+'?'+new URLSearchParams(issueRecord(report)))
    await fits()
    await action('重新练习')
    assert.equal(await dialog.getByRole('textbox',{name:'判断',exact:true}).inputValue(),'')
    assert.equal(await dialog.getByLabel('事前证据').inputValue(),'')
    assert.equal(await dialog.getByLabel('复查时间（北京时间）').inputValue(),'')
    await action('取消')
    assert(!await page.evaluate(key=>JSON.stringify([location.href,history.state,localStorage,sessionStorage]).includes(key),marker))
    await click(detail.locator('.trackingIssue'))
    await button.waitFor()
    assert.equal(new URL(page.url()).hash,pin)
    assert.deepEqual(errors,[])
    console.log(width,report.day,'5 prompts → cancel/return → baseline → missing → synthetic +2% → saved review → re-open → retry')
  } catch (error) {
    console.log(page.url(),(await page.locator('body').innerText()).slice(-620),errors)
    throw error
  } finally {await page.close()}
}
try { for (const width of [390,320,1440]) await run(width) } finally {await browser.close()}

import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {appendIssue} from '../lib/restoreReports.js'
import {reportLinks} from '../ui/evidence.js'
import published from '../content/recovered-reports.json' with {type:'json'}
import seed from '../public/store/report.json' with {type:'json'}

const [a,b]=published
const c={...b,created:'2026-12-16T02:28:53.307Z'}
const selection='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const pin=issue=>reportLinks(issue).issue.hash
const sha=raw=>createHash('sha256').update(raw).digest('hex')
const slices=Object.fromEntries(['market','news','calendar'].map(k=>[k,readFileSync('public/store/'+k+'.json')]))
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
const failed=[]
try {
  for (const width of [1440,390]) {
    const phone=width===390
    const base=phone?'http://tidal-preview.invalid/tidal-macro/':'http://127.0.0.1:37693/tidal-macro/'
    const page=await browser.newPage({viewport:{width,height:860},isMobile:phone,hasTouch:phone})
    page.setDefaultTimeout(12000)
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    let data=appendIssue(seed,a), validData=data,legacy=false,extraBytes=false
    try {
      await page.clock.install({time:new Date(phone?'2040-11-01T00:00:00Z':'2000-11-01T00:00:00Z')})
      await page.route('**/*',route=>{
        const url=route.request().url()
        if (url===base) return route.fulfill({contentType:'text/html; charset=utf-8',path:'public/index.html'})
        const key=new RegExp('^'+base.replaceAll('.','\\.')+'store/(report|version|market|news|calendar)\\.json$').exec(url)?.[1]
        if (!key) return route.abort()
        const report=Buffer.from(JSON.stringify(data))
        const version={
          hash:sha(Buffer.concat([...Object.values(slices),report])),
          files:Object.fromEntries(Object.entries(slices).map(([k,v])=>[k,sha(v)])),
          reportHash:sha(report),built:validData.reports[0].created
        }
        if (legacy) delete version.reportHash
        const actual=extraBytes?Buffer.concat([report,Buffer.from('\n')]):report
        return route.fulfill({contentType:'application/json; charset=utf-8',
          headers:{Date:'Wed, 16 Dec 2026 03:00:00 GMT'},
          body:key==='report'?actual:key==='version'?JSON.stringify(version):slices[key]})
      })
      const click=target=>phone?target.tap():target.press('Enter')
      const links=page.locator('.rp-asof a')
      const toc=page.getByRole('navigation',{name:'日报目录'})
      const chapter=toc.getByRole('button').nth(1)
      const heading=page.locator('#rp-block-1 h3')
      const focused=target=>target.evaluate(node=>document.activeElement===node)
      const picker=page.getByLabel('同日版本')
      const poll=async next=>{
        data=next
        const read=page.waitForResponse(r=>r.url()===base+'store/report.json' && r.status()===200)
        await page.clock.fastForward(301000)
        await (await read).finished()
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      }
      await page.goto(base+'#home'+selection)
      const menu=page.getByRole('button',{name:'打开菜单'})
      if (await menu.isVisible()) await click(menu)
      await click(page.locator('.side').getByRole('button',{name:'每日研报',exact:true}))
      await links.filter({hasText:a.day}).waitFor()
      assert((await links.getAttribute('href')).includes(pin(a)))
      await click(chapter)
      assert(await focused(heading))
      assert.equal(await chapter.getAttribute('aria-current'),'location')
      const result={}
      validData=appendIssue(validData,b)
      await poll(validData)
      await page.locator('.rp-asof a[href*="'+pin(b)+'"]').waitFor()
      result.sameDayFocus=await focused(heading)
      result.sameDaySection=(await chapter.getAttribute('aria-current'))==='location'
      const search=page.getByRole('button',{name:'搜索',exact:true})
      await search.focus()
      validData=appendIssue(validData,c)
      await poll(validData)
      await page.locator('.rp-asof a[href*="'+pin(c)+'"]').waitFor()
      result.leftFocusAlone=await focused(search)
      await picker.selectOption({label:'固定 10:11:53'})
      await page.waitForURL(new RegExp('hash='+pin(a)))
      await page.locator('.rp-asof a[href*="'+pin(a)+'"]').waitFor()
      result.pinnedSwitchIsolated=(await chapter.getAttribute('aria-current'))!=='location'
      const originalUrl=page.url()
      const corrupt={...validData,reports:[{...c,sections:[]},seed.reports[0]]}
      await poll(corrupt)
      result.retainsPinnedA=await links.count()===1 && (await links.getAttribute('href')).includes(pin(a)) &&
        await page.getByRole('button',{name:'导出 Markdown'}).count()===1
      result.visibleFailureNotice=await page.getByRole('status').filter({hasText:/存档校验失败.*保留上次/}).count()===1
      result.pinnedUrlUnchanged=page.url()===originalUrl
      await poll(validData)
      await page.locator('.rp-asof a[href*="'+pin(a)+'"]').waitFor()
      result.warningClearsAfterRecovery=await page.getByRole('status').filter({hasText:/存档校验失败/}).count()===0
      const warned=()=>page.getByRole('status').filter({hasText:/存档校验失败/}).count()
      const dates=page.getByLabel('历史日报').locator('option')
      result.noCryptoContext=await page.evaluate(()=>Boolean(globalThis.crypto?.subtle))===!phone
      const future={...c,day:'2099-12-16',created:'2099-12-16T03:00:00Z'}
      await poll({...validData,reports:[future,...validData.reports]})
      result.futureRejected=(await warned())===1 && await dates.filter({hasText:future.day}).count()===0
      await poll(validData)
      result.futureDoesNotPoison=await dates.filter({hasText:future.day}).count()===0 && (await warned())===0
      await page.reload()
      await page.locator('.rp-asof a[href*="'+pin(a)+'"]').waitFor()
      extraBytes=true
      await poll(validData)
      result.rejectsUnboundBytes=(await warned())===1 && (await links.getAttribute('href')).includes(pin(a))
      extraBytes=false
      await poll(validData)
      result.recoversExactBytes=(await warned())===0
      data=corrupt
      await page.reload()
      await page.getByText('这条日报存档不可用',{exact:true}).waitFor()
      result.coldRejectsWithoutMixing=await page.getByRole('status')
        .filter({hasText:/存档校验失败.*仅显示内嵌存档/}).count()===1 && await links.count()===0
      legacy=true
      data=seed
      await page.goto(base+'#report'+selection)
      await page.reload()
      const old=seed.reports[0]
      await page.locator('.rp-asof a[href*="'+pin(old)+'"]').waitFor()
      result.legacyColdRead=(await warned())===0
      legacy=false
      await poll({...validData,reports:[c]})
      result.legacyUpgradeKeepsHead=(await warned())===1 && await dates.filter({hasText:old.day}).count()===1
      await poll(validData)
      await page.locator('.rp-asof a[href*="'+pin(c)+'"]').waitFor()
      await poll({...validData,reports:[c,{...old,lead:'受控同一时刻替换旧日终稿'}]})
      result.closedHeadCannotChange=(await warned())===1
      result.fits=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)
      result.noPageErrors=errors.length===0
      console.log(JSON.stringify({width,interaction:phone?'touch':'keyboard',...result}))
      for (const [label,value] of Object.entries(result)) if (!value) failed.push(width+'px '+label)
    } catch (error) {
      console.log(JSON.stringify({width,error:String(error)}))
      failed.push(width+'px '+String(error))
    } finally {await page.close()}
  }
} finally {await browser.close()}
assert.deepEqual(failed,[])

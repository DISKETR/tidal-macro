// Run with a versioned, locally archived public store. No external requests.
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {diagnose} from '../lib/research.ts'
import {readMarketSeries} from '../ui/market.js'
import {btcEvidenceIssue} from '../ui/freshness.js'
import {sourceStatus} from '../ui/sourceStatus.js'

const dir=process.env.TIDAL_NAV_STORE||'public/store'
const base='http://127.0.0.1/tidal-macro/'
const read=name=>JSON.parse(readFileSync(join(dir,name+'.json')))
const raw=read('market'),m=readMarketSeries(raw),time=Date.parse(read('version').built)
const diagnosis=diagnose(m,time,btcEvidenceIssue)
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
try {
  for (const width of [390,1440,320]) {
    const page=await browser.newPage({viewport:{width,height:844},hasTouch:width<500,isMobile:width<500})
    const errors=[]
    page.setDefaultTimeout(10000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.clock.setFixedTime(new Date(time))
    await page.route('**/*',route=>{
      const url=route.request().url().split(/[?#]/)[0]
      if(url===base)return route.fulfill({path:'public/index.html',contentType:'text/html; charset=utf-8'})
      const file=url.slice((base+'store/').length)
      if(url.startsWith(base+'store/')&&/^(version|market|news|calendar|report)\.json$/.test(file))
        return route.fulfill({path:join(dir,file),contentType:'application/json'})
      return route.abort()
    })
    const visit=async path=>{
      await page.goto(base+'#'+path)
      await page.locator('header.top .status[data-state=synced]').waitFor()
    }
    const layout=async()=>page.evaluate(()=>[document.documentElement.scrollHeight,
      document.documentElement.scrollWidth-document.documentElement.clientWidth])
    await visit('sources')
    const rows=page.locator('.srcRow'),search=page.getByRole('textbox',{name:'筛选行情与指标'})
    const date=page.getByLabel('最后观测日',{exact:true}),status=page.getByLabel('数据状态',{exact:true})
    await search.waitFor()
    assert.equal(await rows.count(),Object.keys(m).length)
    const initial=await layout()
    assert.equal(initial[1],0)
    await search.fill('纳指')
    assert.equal(await rows.count(),2)
    await search.fill('')
    for (const state of ['cached','delayed','unknown']) {
      await status.selectOption(state)
      assert.equal(await rows.count(),Object.keys(m).filter(k=>sourceStatus(k,m[k],time)[state]).length)
    }
    await status.selectOption('')
    const last=m.etf.points.at(-1)[0]
    await date.selectOption(last)
    assert.equal(await rows.count(),Object.values(m).filter(s=>s.points.at(-1)[0]===last).length)
    await search.fill('ETF')
    const row=page.locator('.srcRow[data-series=etf]')
    await row.locator('summary').click()
    assert.match(await row.locator('.sourceMetadata').innerText(),/采集标记/)
    assert.equal(await row.locator('time').getAttribute('datetime'),last)
    assert.equal((await layout())[1],0)
    await row.locator('button').click()
    await page.waitForURL(/#asset\/etf/)
    await page.goBack()
    await search.waitFor()
    assert.equal(await search.inputValue(),'ETF')
    assert.equal(await date.inputValue(),last)
    await page.getByRole('button',{name:'清空筛选'}).click()
    assert.equal(await rows.count(),Object.keys(m).length)
    await page.locator('.sourceExpand').click()
    const full=await layout()
    assert(full[0]>initial[0]&&full[1]===0)
    await page.getByRole('button',{name:/新闻与日历/}).click()
    assert.match(await page.locator(':focus').innerText(),/新闻订阅/)
    await visit('btc')
    await page.locator('.btcScore').waitFor()
    assert.equal((await layout())[1],0)
    for(const g of diagnosis.evidence) {
      const group=page.locator('[data-btc-group="'+g.id+'"]')
      await page.locator('[data-score="'+g.id+'"]').click()
      assert(await group.locator('h2').evaluate(el=>el===document.activeElement))
      const text=await group.innerText()
      assert(text.includes('本批上限 '+g.ceiling)&&text.includes('满分 '+g.maximum))
      assert(text.includes('复查')&&text.includes('反证'))
      assert.equal(await group.locator('[data-evidence="basis"]').count(),g.used.length)
      for(const item of g.inputs) if(item.issue)
        assert((await group.locator('[data-return="btc-card:'+g.id+':'+item.id+'"]').innerText()).includes(item.issue))
    }
    if(Math.max(...diagnosis.evidence.map(g=>g.ceiling))<diagnosis.threshold&&!diagnosis.btcIssue)
      assert.match(await page.locator('.btcScore').innerText(),/达不到门槛/)
    assert.deepEqual(errors,[])
    console.log(width,'px · directory, expanded, BTC (height and overflow)',initial,full,await layout())
    await page.close()
  }
} finally {await browser.close()}

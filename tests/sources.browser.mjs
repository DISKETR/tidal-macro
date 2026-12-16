import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {marketSource,fedOfficial,fedMirror,oiDocs} from '../lib/sourceRecords.js'
import {reviewStory} from '../lib/news.js'
import {reportLinks} from '../ui/evidence.js'
import seed from '../public/store/report.json' with {type:'json'}

const keys=['mvrv','addresses','btcSupply','exchange','issuance','transactions','fees','inflow','outflow','netflow']
const selection='days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'

export async function checkSources(browser,base,{market,report,news,clock}) {
  for(const width of [1440,390]) {
    const mobile=width===390
    const page=await browser.newPage({viewport:{width,height:844},hasTouch:mobile,isMobile:mobile,acceptDownloads:true})
    const errors=[]
    page.setDefaultTimeout(8000)
    page.on('pageerror',e=>errors.push(e.message))
    const click=loc=>mobile?loc.tap():loc.click()
    const goto=hash=>page.goto(base+'#'+hash+(hash.includes('?')?'&':'?')+selection)
    const nav=async name=>{
      const menu=page.getByRole('button',{name:'打开菜单'})
      if(await menu.isVisible()) await click(menu)
      await click(page.locator('.side').getByRole('button',{name,exact:true}))
    }
    async function fits() {
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    }
    try {
      await page.clock.setFixedTime(new Date(clock))
      await page.context().route('https://**/*',r=>r.request().url()===fedMirror
        ? r.fulfill({status:522,contentType:'text/html',body:'<h1>522 Connection timed out (test fixture)</h1>'})
        : r.abort())
      let askedForCopy=false
      // The page's copy action itself is exercised on desktop and mobile;
      // denial is synthetic on mobile and must leave a clearly selectable URL.
      await page.exposeFunction('captureSourceCopy',url=>{askedForCopy=url})
      await page.addInitScript(mobile=>Object.defineProperty(Navigator.prototype,'clipboard',{configurable:true,
        get(){return {writeText:async url=>{
          await window.captureSourceCopy(url)
          if (mobile) throw new DOMException('Denied by test fixture','NotAllowedError')
        }}}}),mobile)
      await goto('home')
      await page.locator('header.top').waitFor()
      await nav('数据与来源')
      const sources=page.locator('.sourceTiles')
      await sources.first().getByText(/原始 RSS \/ XML/).first().waitFor()
      assert.equal(await sources.nth(1).getByText(/日历订阅 · .ics/).count(),1)
      const btcSupply=page.getByRole('button',{name:/^比特币供应量.*期$/})
      for(const key of keys) {
        const guide=marketSource(key,market.series[key])
        assert(guide?.raw,key)
        const card=page.locator('.srcRow [data-source-key="'+key+'"]')
        await card.waitFor()
        assert.match(await card.innerText(),new RegExp(guide.raw[0]+' UTC|UTC 观测日 '+guide.raw[0]))
        assert((await card.innerText()).includes(guide.raw[1]+' '+guide.unit),key)
        assert.equal(await card.getByRole('link',{name:/指标定义 · JSON/}).getAttribute('href'),guide.url)
        await click(card.locator('summary'))
        assert.match(await card.innerText(),/采集标记|计算标记/)
        assert.match(await card.innerText(),/可能需登录/)
        if (key==='netflow') assert.match(await card.innerText(),/同日原值|当前快照的同日输入、采集时点或净额比对未通过核验/)
        await click(card.locator('summary'))
      }
      await fits()
      await click(btcSupply)
      await page.waitForURL(new RegExp('#asset/btcSupply(?:[?]|$)'))
      await click(page.locator('[data-source-key="btcSupply"] summary'))
      assert.match(await page.locator('[data-source-key="btcSupply"]').innerText(),/SplyCur.*BTC/s)
      await fits()

      await nav('美联储政策')
      const watch=market.fedwatch
      const chart=page.locator('.watchEvidence')
      await chart.getByRole('link',{name:/CME FedWatch · 官方当前窗口/}).waitFor()
      assert.equal(await chart.getByRole('link',{name:/官方当前窗口/}).getAttribute('href'),fedOfficial)
      if (watch?.meetings?.length) {
        const options=page.getByRole('combobox',{name:'会议日期'})
        const rates=chart.getByRole('list',{name:'目标区间分档概率'})
        await click(chart.locator('summary'))
        for (const selected of [watch.meetings[0],watch.meetings.at(-1)]) {
          await options.selectOption(selected.meeting)
          const displayed=await chart.innerText()
          for(const token of [watch.date,selected.meeting,selected.cut+'%',selected.hold+'%',selected.hike+'%','采集标记'])
            assert(displayed.includes(token),token)
          if (selected.dist?.length) {
            assert.deepEqual(await rates.getByRole('listitem').allTextContents(),
              selected.dist.map(([bp,p])=>(bp/100).toFixed(2)+'% 至 '+((bp+25)/100).toFixed(2)+'% · '+p+'%'))
            assert.match(displayed,/相对交易日政策区间/)
          }
        }
        const before=await chart.innerText()
        const popup=page.waitForEvent('popup')
        await click(chart.getByRole('link',{name:/第三方同步来源/}))
        const detail=await popup
        try {await detail.getByRole('heading',{name:/522 Connection timed out/}).waitFor()}
        finally {await detail.close()}
        assert.equal(await chart.innerText(),before)
      }
      await fits()

      await nav('财经新闻')
      const item=news.items.find(x=>x.source==='CoinDesk' && /^https?:/.test(x.url))
      assert(item,'fixture needs public news')
      const headline=reviewStory(item)
      const row=page.locator('.newsline').filter({hasText:headline.title}).first()
      await click(row)
      const story=page.locator('[data-story-source]')
      await story.waitFor()
      assert.equal(await story.getByRole('link',{name:/原文/}).getAttribute('href'),item.url)
      assert.equal(await story.locator('time').getAttribute('datetime'),item.iso)
      await click(story.getByRole('button',{name:'复制原文地址'}))
      if(mobile) {
        const fallback=story.getByRole('textbox')
        await fallback.waitFor()
        assert.equal(await fallback.inputValue(),item.url)
        assert(await fallback.evaluate(el=>el.readOnly && el===document.activeElement))
      } else {
        const status=story.getByRole('status')
        await status.waitFor()
        assert.equal(await status.innerText(),'已复制原文地址')
      }
      assert.equal(askedForCopy,item.url)
      await fits()

      await nav('每日研报')
      const oi=page.locator('#rp-block-3 .rp-source').filter({hasText:'OKX · BTC 合约未平仓额口径'}).first()
      await click(oi.locator('summary'))
      assert.equal(await oi.getByRole('link',{name:/OKX · BTC 合约未平仓额口径/}).getAttribute('href'),oiDocs)
      assert.match(await oi.innerText(),/交割合约与永续合约合计，不含期权或现货/)
      const text=await oi.innerText()
      const proof=report.sections[3].rows.flatMap(x=>x.links).find(x=>x.proof?.kind==='oi')?.proof
      if (proof) for(const point of proof.points) assert(text.includes(point[0]+' UTC：'+point[1]))
      if (proof) assert.match(text,/本期固化证据/)
      const downloading=page.waitForEvent('download')
      await click(page.getByRole('button',{name:'导出 Markdown'}))
      const file=await downloading
      const contents=new TextDecoder('utf-8',{fatal:true}).decode(await readFile(await file.path()))
      assert((contents.includes(oiDocs) && contents.includes(fedOfficial) && contents.includes(report.asOf)))
      assert(contents.includes(reportLinks(report).issue.hash))
      if(proof) for(const point of proof.points) assert(contents.includes(String(point[1])))
      await fits()

      const old=seed.reports[0]
      const pin=reportLinks(old).issue
      await goto('report/'+old.day+'?'+new URLSearchParams(pin))
      await click(oi.locator('summary'))
      assert.match(await oi.innerText(),/请以本期原文为准/)
      assert.doesNotMatch(await oi.innerText(),/最新源端时刻/)
      assert.equal(await oi.getByRole('link',{name:/签发原链接/}).getAttribute('href'),'https://www.okx.com/markets/trading-data')
      await fits()
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  }
}

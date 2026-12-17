import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {marketSource,fedOfficial,fedMirror,oiDocs,sourceIsoUTC,sourceStamp,validSourceProof} from '../lib/sourceRecords.js'
import {reviewStory} from '../lib/news.js'
import {reportLinks} from '../ui/evidence.js'
import seed from '../public/store/report.json' with {type:'json'}

const keys=['mvrv','addresses','btcSupply','exchange','issuance','transactions','fees','inflow','outflow','netflow']
const selection='days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'

const unseenOI=/987[ ,\u00A0\u2009\u202F]?654[ ,\u00A0\u2009\u202F]?321\.25|本期固化证据/u

function detachedOI(report) {
  const reading=structuredClone(report)
  const link=reading.sections[3].rows.flatMap(x=>x.links).find(x=>x.url===oiDocs || x.name==='OKX')
  assert(link)
  const batch=sourceStamp(report.asOf),issued=sourceStamp(report.created)
  assert(Number.isFinite(batch) && Number.isFinite(issued) && batch<=issued)
  const day=ms=>new Date(ms).toISOString().slice(0,10)
  link.name='OKX · BTC 合约未平仓额口径'
  link.url=oiDocs
  link.proof={kind:'oi',asOf:report.asOf,retrievedAt:report.asOf,cached:false,
    points:[[day(batch-86400000),111],[day(batch),987654321.25]]}
  assert(validSourceProof(link,issued,3,batch),
    'the detached proof is structurally valid; a dated body/transport checksum cannot grant editorial authority')
  return reading
}

const flowNames={inflow:'流入',outflow:'流出'}
async function assertFlowCard(card,market,{cached=null,invalid=false}={}) {
  const {netflow,inflow,outflow}=market.series, [day,value]=netflow.points.at(-1)
  const source=await card.innerText()
  assert(source.includes('UTC 观测日 '+day))
  assert(source.includes('快照原值 '+value+' BTC'))
  assert.equal(await card.locator('time[data-flow-clock="netflow"]').getAttribute('datetime'),sourceIsoUTC(netflow.retrievedAt))
  const reused=Object.keys({inflow,outflow}).filter(key=>market.series[key]?.cached===true)
  if (cached) assert.deepEqual(reused,[cached])
  assert.equal(source.includes('使用缓存输入计算'),reused.length>0 && !invalid)
  if (invalid) {
    assert.match(source,/未通过核验，未重算/)
    assert.doesNotMatch(source,/按已公布小数重算/)
    assert.equal(await card.locator('[data-flow-leg]').count(),0)
    return
  }
  for (const [key,leg] of Object.entries({inflow,outflow})) {
    const row=card.locator('[data-flow-leg="'+key+'"]'), text=await row.innerText()
    assert(text.includes(flowNames[key]+'采集标记'))
    assert.equal(await row.locator('time').getAttribute('datetime'),sourceIsoUTC(leg.retrievedAt))
    assert.equal(text.includes('沿用缓存'),reused.includes(key))
  }
  assert.match(source,/按已公布小数重算/)
}

// This interaction uses the suite's existing ephemeral local site only.
// Keep original observations, match every delivered byte to the fixture
// marker, and do not rely on a weak marker if the tested UI requires SHA.
async function checkFlowControls(page,base,market,click,goto,fits) {
  assert(['127.0.0.1','localhost','[::1]'].includes(new URL(base).hostname))
  const url=key=>new URL('store/'+key+'.json',base).href
  const names=['market','news','calendar','report','version']
  const original={}
  for(const key of names) {
    const response=await page.request.get(url(key))
    assert(response.ok(),key)
    original[key]=await response.body()
  }
  assert.deepEqual(JSON.parse(original.market),market)
  const baseMarker=JSON.parse(original.version)
  const servedAt=new Date(baseMarker.built).toUTCString()
  assert.notEqual(servedAt,'Invalid Date')
  const sha=async bytes=>Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex')
  let body,marker
  const send=(route,bytes)=>route.fulfill({contentType:'application/json; charset=utf-8',headers:{Date:servedAt},body:bytes})
  const readMarket=route=>send(route,body),readMarker=route=>send(route,marker)
  await page.route(url('market'),readMarket)
  await page.route(url('version'),readMarker)
  try {
    for(const cached of ['inflow','outflow','unverified']) {
      const fixture=structuredClone(market)
      for(const [key,amount] of [['inflow',1375],['outflow',2375]]) {
        const leg=fixture.series[key]
        leg.cached=cached===key
        leg.retrievedAt=new Date(Date.parse(leg.retrievedAt)-amount).toISOString()
      }
      if(cached==='unverified') fixture.series.outflow.retrievedAt='2026-12-12T17:23:16'
      body=Buffer.from(JSON.stringify(fixture))
      marker=JSON.stringify({...baseMarker,
        hash:await sha(Buffer.concat([body,original.news,original.calendar,original.report])),
        marketAt:fixture.asOf,
        files:{market:await sha(body),news:await sha(original.news),calendar:await sha(original.calendar)},
        reportHash:await sha(original.report)})
      await goto('btc')
      await page.reload()
      const evidence=page.locator('.statGrid').getByRole('button',{name:new RegExp('^'+fixture.series.netflow.name)})
      await click(evidence)
      await page.waitForURL(new RegExp('#asset/netflow(?:[?]|$)'))
      const card=page.locator('[data-source-key="netflow"]')
      await card.getByText(cached==='unverified'?'同日净额待核验':'使用缓存输入计算',{exact:false}).waitFor()
      await click(card.locator('summary'))
      await assertFlowCard(card,fixture,{cached:cached==='unverified'?null:cached,invalid:cached==='unverified'})
      await fits()
    }
  } finally {
    await page.unroute(url('market'),readMarket)
    await page.unroute(url('version'),readMarker)
  }
}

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
        if (key==='netflow') {
          assert.match(await card.innerText(),/同日原值|当前快照的同日输入、采集时点或净额比对未通过核验/)
          await assertFlowCard(card,market)
        }
        await click(card.locator('summary'))
      }
      await fits()
      await click(btcSupply)
      await page.waitForURL(new RegExp('#asset/btcSupply(?:[?]|$)'))
      await click(page.locator('[data-source-key="btcSupply"] summary'))
      assert.match(await page.locator('[data-source-key="btcSupply"]').innerText(),/SplyCur.*BTC/s)
      await fits()

      await checkFlowControls(page,base,market,click,goto,fits)
      // Drop the controlled packet before resuming the original source and
      // report assertions, including all historical provenance checks.
      await page.reload()
      await nav('美联储政策')
      const watch=market.fedwatch
      const watchHeading=page.getByRole('heading',{name:'FedWatch 市场定价',exact:true})
      await watchHeading.waitFor()
      assert.equal(await page.getByRole('heading',{name:'下一次利率路径',exact:true}).count(),0)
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
        const stored=watch.meetings[0]
        assert.equal(stored.meeting,'2027-01-27','real cold and frozen #139 fixtures carry the same first meeting')
        for(const [time,phase] of [['2027-01-28T01:00:00Z','today'],['2027-01-28T05:00:00Z','historical']]) {
          await page.clock.setFixedTime(new Date(time))
          await page.reload()
          await watchHeading.waitFor()
          await options.selectOption(stored.meeting)
          await chart.locator('[data-watch-horizon="'+phase+'"]').waitFor()
          await click(chart.locator('summary'))
          const report=await chart.innerText()
          for(const token of [watch.date,stored.meeting,stored.cut+'%',stored.hold+'%',stored.hike+'%'])
            assert(report.includes(token),token)
          assert.match(report,phase==='today'?/美国东部今日会期/:/已过会期 · 历史预期/)
          assert.doesNotMatch(report,/下一次|实时预期/)
          assert.equal(await options.inputValue(),stored.meeting)
          assert.equal(await chart.getByRole('link',{name:/官方当前窗口/}).getAttribute('href'),fedOfficial)
          await fits()
        }
        await page.clock.setFixedTime(new Date(clock))
        await page.reload()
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
      assert.match(await oi.innerText(),/行情批次（UTC）/)
      const doDownload=async ()=>{
        const downloading=page.waitForEvent('download')
        const action=page.getByRole('button',{name:'导出 Markdown'})
        assert.equal(await action.getAttribute('aria-describedby'),'report-reading-edition')
        await click(action)
        const file=await downloading
        assert.match(file.suggestedFilename(),/^市场日报-\d{4}-\d{2}-\d{2}\.md$/)
        return new TextDecoder('utf-8',{fatal:true}).decode(await readFile(await file.path()))
      }
      const contents=await doDownload()
      for(const token of [oiDocs,fedOfficial,fedMirror,sourceIsoUTC(report.asOf),reportLinks(report).issue.hash,
        '阅读版，可能含展示勘误','仅标识原始存档，不校验本导出文件']) assert(contents.includes(token),token)
      await fits()

      // The ordinary date index itself does not authenticate independently
      // embedded proof. Use production-shaped local bytes with a visible
      // sentinel so we can prove neither the view nor the actual Blob trusts it.
      const archiveResponse=await page.request.get(new URL('store/report.json',base).href)
      assert(archiveResponse.ok())
      const original=await archiveResponse.json()
      assert.deepEqual(original.reports.filter(row=>row.day===report.day),[report])
      assert.equal(new Set(original.reports.map(row=>row.day)).size,original.reports.length)
      const untrusted=detachedOI(report)
      const replaced={...original,reports:original.reports.map(row=>row.day===untrusted.day?untrusted:row)}
      assert.deepEqual(replaced.reports.map(row=>row.day),original.reports.map(row=>row.day))
      assert.equal(replaced.reports.filter(row=>row===untrusted).length,1)
      let body=replaced,servedReplacement=0,servedDuplicate=0
      const inject=r=>{
        if(body===replaced) servedReplacement++
        else servedDuplicate++
        return r.fulfill({json:body})
      }
      await page.route('**/store/report.json',inject)
      try {
        await goto('report/'+untrusted.day)
        await page.reload()
        await click(oi.locator('summary'))
        assert.match(await oi.innerText(),/来源凭据未通过核验/)
        assert.doesNotMatch(await oi.innerText(),unseenOI)
        const reading=await doDownload()
        assert(reading.includes(reportLinks(untrusted).issue.hash))
        assert.match(reading,/来源凭据未通过核验/)
        assert.doesNotMatch(reading,unseenOI)
        assert(servedReplacement>0,'the same-date replacement reached the real reader')

        // A separate packet duplicates an otherwise intact genuine issue.
        // That exercises date uniqueness, not the fake proof guard above.
        body={...original,reports:[...original.reports,report]}
        assert.equal(body.reports.filter(row=>row.day===report.day).length,2)
        await goto('report/'+report.day)
        await page.reload()
        await page.getByRole('heading',{name:'这条日报存档不可用',exact:true}).waitFor()
        assert(servedDuplicate>0,'the duplicate date reached the real reader')
        assert.equal(await page.getByRole('button',{name:'导出 Markdown',exact:true}).count(),0)
        assert.equal(await oi.count(),0)
      } finally {await page.unroute('**/store/report.json',inject)}
      await fits()

      const old=seed.reports[0]
      const pin=reportLinks(old).issue
      await goto('report/'+old.day+'?'+new URLSearchParams(pin))
      await page.reload()
      await page.locator('.rp-asof a[href*="hash='+pin.hash+'"]').waitFor()
      await click(oi.locator('summary'))
      assert.match(await oi.innerText(),/请以本期原文为准/)
      assert.doesNotMatch(await oi.innerText(),/最新源端时刻/)
      assert.equal(await oi.getByRole('link',{name:/签发原链接/}).getAttribute('href'),'https://www.okx.com/markets/trading-data')
      await fits()
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  }
}

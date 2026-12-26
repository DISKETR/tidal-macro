import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {marketSource,fedOfficial,fedMirror,oiDocs,sourceIsoUTC,sourceStamp,validSourceProof} from '../lib/sourceRecords.js'
import {reviewStory} from '../lib/news.js'
import {reportLinks} from '../ui/evidence.js'
import seed from '../public/store/report.json' with {type:'json'}
import {storeFixture} from './storeFixture.mjs'

const keys=['mvrv','addresses','btcSupply','exchange','issuance','transactions','fees','inflow','outflow','netflow']
const selection='days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')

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

// Keep the older warm duplicate check intact. These cases need new documents:
// the report reader's in-memory "last known good" is the thing under test.
const coldTrialTitle='受控重复日目录正文（不应由重复目录显示）'
const coldFallbackTitle='受控重复日备用正文（不应替代内嵌原稿）'

export function coldDuplicateReportPackets(publication) {
  const source=JSON.parse(publication.raw.report)
  assert(Array.isArray(source.reports))
  assert.equal(new Set(source.reports.map(row=>row.day)).size,source.reports.length)
  const inline=seed.reports[0], embeddedPins=seed.reports.map(row=>reportLinks(row).issue)
  assert(embeddedPins.every(Boolean))
  const inlinePin=reportLinks(inline).issue
  // The stock browser suite supplies a locally built date outside the seed.
  // An archived #139 naturally supplies 12/14 (not the later V26 A/B day).
  // The raw cold-only runner instead gets an explicitly labelled trial of the
  // one genuine embedded issue, with a different exact pin, no numbers changed.
  const external=source.reports.filter(row=>!seed.reports.some(embedded=>embedded.day===row.day))
  const genuine=external.find(row=>row.day==='2026-12-14') || external[0]
  const selected=genuine || {...inline,theme:coldTrialTitle}
  const selectedPin=reportLinks(selected).issue
  assert(selectedPin && !embeddedPins.some(pin=>pin.hash===selectedPin.hash && pin.issued===selectedPin.issued))
  const alternative={...inline,theme:coldFallbackTitle}
  const alternativePin=reportLinks(alternative).issue
  assert(alternativePin && alternativePin.hash!==inlinePin.hash)
  const makePacket=(row,dupes)=>{
    const layout=source.reports.filter(x=>x.day!==row.day)
    const fixture=storeFixture(publication)
    const reports=[...layout,row,...(dupes?[row]:[])]
    const published=sourceStamp(publication.meta.built)
    assert(Number.isFinite(published), 'rely on a real fixture publication clock')
    for(const issue of reports)assert(Number.isFinite(sourceStamp(issue.created)) && sourceStamp(issue.created)<=published,
      'a real, admissibly signed issue is needed to isolate date duplication')
    fixture.set('report',{...source,reports})
    assert.deepEqual(JSON.parse(fixture.body('report')).reports.filter(x=>x.day===row.day),dupes?[row,row]:[row])
    for(const key of ['market','news','calendar'])assert.deepEqual(fixture.body(key),publication.raw[key])
    const signature=digest(fixture.body('report')), marker=JSON.parse(fixture.body('version'))
    assert.equal(marker.reportHash,signature)
    assert(Number.isFinite(Date.parse(fixture.date())) && published-Date.parse(fixture.date())<=999,
      'the same valid HTTP Date accompanies marker and body')
    assert.equal(marker.hash,digest(Buffer.concat(['market','news','calendar','report'].map(key=>fixture.body(key)))))
    return {fixture,signature,date:fixture.date()}
  }
  const positive=makePacket(selected,false), conflicting=makePacket(selected,true)
  const inlineConflict=makePacket(alternative,true)
  assert.equal(positive.date,conflicting.date)
  assert.equal(positive.date,inlineConflict.date)
  assert.notEqual(positive.signature,conflicting.signature)
  assert.notEqual(inlineConflict.signature,digest(publication.raw.report))
  const selectionKind=!genuine?'controlled-theme-only-trial':
    selected.day==='2026-12-14' && selectedPin.hash==='ebe4ec5a235ebd23c1e7124d53ff3348b389166c06702ef0934c98833edb9cc9'?
      'frozen-139-exact-public-issue':'portable-publication-fixture-issue'
  return {selected,selectedPin,selectionKind,inline,inlinePin,alternative,alternativePin,positive,conflicting,inlineConflict}
}

export async function checkColdDuplicateReports(browser,base,{clock,publication,width}) {
  assert(['127.0.0.1','localhost','[::1]'].includes(new URL(base).hostname),
    'cold duplicate controls are local browser fixtures only')
  assert([1440,390].includes(width))
  const mobile=width===390
  const {selected,selectedPin,selectionKind,inline,inlinePin,alternative,alternativePin,positive,
    conflicting,inlineConflict}=coldDuplicateReportPackets(publication)
  const version=new URL('store/version.json',base).href,reportURL=new URL('store/report.json',base).href
  const checks=[]
  const noFile=page=>page.locator('.rp-tools button')
  const unavailable=page=>page.getByRole('heading',{name:'这条日报存档不可用',exact:true})
  const coldNotice=page=>page.locator('.rp-notice').filter({hasText:/在线存档校验失败，.*仅显示内嵌存档/})
  const oi=page=>page.locator('#rp-block-3 .rp-source').filter({hasText:'OKX · BTC 合约未平仓额口径'})
  const waitPin=async (page,pin)=>{
    const issued=page.locator('.rp-asof a[href*="hash='+pin.hash+'"]')
    await issued.waitFor()
    const href=new URL(await issued.getAttribute('href'),base)
    const query=new URLSearchParams(href.hash.split('?')[1])
    assert.equal(query.get('hash'),pin.hash)
    assert.equal(query.get('issued'),pin.issued)
  }
  const open=async ({name,issue,pin,packet,twice,verify})=>{
    const page=await browser.newPage({viewport:{width,height:844},hasTouch:mobile,isMobile:mobile,acceptDownloads:true})
    const failures=[],requests=[],documents=[]
    let downloads=0
    page.setDefaultTimeout(8000)
    page.on('pageerror',e=>failures.push(e.message))
    page.on('download',()=>downloads++)
    page.on('response',response=>{
      const request=response.request()
      if(request.isNavigationRequest()&&request.resourceType()==='document')
        documents.push({url:response.url(),status:response.status(),method:request.method()})
    })
    const deliver=key=>route=>{
      requests.push({key,url:route.request().url(),date:packet.fixture.date(),
        reportHash:key==='version'?JSON.parse(packet.fixture.body(key)).reportHash:digest(packet.fixture.body(key))})
      return packet.fixture.fulfill(route,key)
    }
    const url=base+'#report/'+issue.day+'?'+selection+'&'+new URLSearchParams(pin)
    // Neither earlier CLI steps nor the warm report page can seed this context.
    await page.context().route('https://**/*',route=>route.abort())
    await page.route(version,deliver('version'))
    await page.route(reportURL,deliver('report'))
    await page.clock.setFixedTime(new Date(clock))
    await page.addInitScript(()=>Object.defineProperty(window,'__coldReportTestDocument',{value:crypto.randomUUID()}))
    let previousDocument
    try {
      for (const entry of twice?['new document','cold reload']:['new document']) {
        const seen=requests.length,countBefore=downloads,priorDocuments=documents.length
        if(entry==='new document')await page.goto(url)
        else await page.reload()
        const detail=await verify(page)
        assert.equal(page.url(),url)
        const documentProof=await page.evaluate(()=>({id:window.__coldReportTestDocument,
          type:performance.getEntriesByType('navigation')[0]?.type,hash:location.hash}))
        assert(documentProof.id)
        assert.equal(documentProof.hash,new URL(url).hash)
        // The controlled clock can mask performance navigation timing.
        // Require a real new document response and its fresh JS epoch.
        assert.deepEqual(documents.slice(priorDocuments),[{url:base,status:200,method:'GET'}])
        if(previousDocument)assert.notEqual(documentProof.id,previousDocument,'reload must create a fresh app, not a route remount')
        previousDocument=documentProof.id
        const response=requests.slice(seen)
        assert(response.some(x=>x.key==='version'&&x.url===version&&x.reportHash===packet.signature),entry+' saw the matching marker')
        assert(response.some(x=>x.key==='report'&&x.url===reportURL&&x.reportHash===packet.signature),entry+' requested the exact response bytes')
        assert(response.every(x=>x.reportHash===packet.signature && x.date===packet.date), 'another marker or body may not satisfy this navigation')
        assert.equal(downloads-countBefore,detail.downloads)
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
        assert.deepEqual(failures,[])
        checks.push({name,entry,url,documentProof,documentResponse:documents.at(-1),signature:packet.signature,response,...detail})
      }
    } finally {await page.close()}
  }
  await open({name:'same bytes with one date entry',issue:selected,pin:selectedPin,packet:positive,twice:false,
    verify:async page=>{
      await waitPin(page,selectedPin)
      await page.getByRole('heading',{name:selected.theme,exact:true}).waitFor()
      assert.equal(await unavailable(page).count(),0)
      assert.equal(await coldNotice(page).count(),0)
      assert.equal(await page.locator('[data-report-retained]').count(),0)
      assert.equal(await page.getByRole('button',{name:'导出 Markdown',exact:true}).count(),1)
      return {downloads:0}
    }})
  await open({name:'matching checksum, duplicate date, no eligible embedded pin',issue:selected,pin:selectedPin,packet:conflicting,twice:true,
    verify:async page=>{
      await coldNotice(page).waitFor()
      await unavailable(page).waitFor()
      assert.equal(await noFile(page).count(),0)
      assert.equal(await page.locator('#rp-block-3').count(),0)
      assert.equal(await oi(page).count(),0)
      assert.equal(await page.locator('.rp-asof a').count(),0)
      assert.equal(await page.getByRole('heading',{name:selected.theme,exact:true}).count(),0)
      return {downloads:0}
    }})
  await open({name:'matching checksum, duplicate alternative same-day report, original embedded pin only',issue:inline,pin:inlinePin,
    packet:inlineConflict,twice:true,verify:async page=>{
      await coldNotice(page).waitFor()
      await waitPin(page,inlinePin)
      await page.getByRole('heading',{name:inline.theme,exact:true}).waitFor()
      assert.equal(await unavailable(page).count(),0)
      assert.equal(await page.locator('.rp-asof a[href*="hash='+alternativePin.hash+'"]').count(),0)
      assert.equal(await page.getByRole('heading',{name:alternative.theme,exact:true}).count(),0)
      const source=oi(page).first()
      await (mobile?source.locator('summary').tap():source.locator('summary').click())
      assert.match(await source.innerText(),/请以本期原文为准/)
      assert.doesNotMatch(await source.innerText(),/最新源端时刻/)
      assert.equal(await source.getByRole('link',{name:/签发原链接/}).getAttribute('href'),'https://www.okx.com/markets/trading-data')
      const waiting=page.waitForEvent('download'), action=page.getByRole('button',{name:'导出 Markdown',exact:true})
      assert.equal(await action.getAttribute('aria-describedby'),'report-reading-edition')
      await (mobile?action.tap():action.click())
      const file=await waiting
      assert.equal(file.suggestedFilename(),'市场日报-'+inline.day+'.md')
      const bytes=await readFile(await file.path())
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
      assert(text.includes(inlinePin.hash) && text.includes('https://www.okx.com/markets/trading-data'))
      assert(!text.includes(alternativePin.hash) && !text.includes(alternative.theme))
      return {downloads:1,exportSHA256:digest(bytes),issue:inlinePin.hash}
    }})
  return {width,selectionKind,selected:selectedPin,inline:inlinePin,checks}
}

export async function checkSources(browser,base,{market,report,news,clock,publication}) {
  const coldChecks=[]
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
      const batch=page.locator('[data-market-batch]')
      await batch.locator('time').waitFor()
      assert.equal(await batch.locator('time').getAttribute('datetime'),sourceIsoUTC(market.asOf))
      assert.match(await batch.innerText(),/这不是单个指标的观测日或现货报价时间/)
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
      const filter=page.getByRole('textbox',{name:'筛选行情与指标'})
      const observed=page.getByRole('combobox',{name:'最后观测日'})
      const sourceRow=page.locator('.srcRow[data-series="btcSupply"]')
      const day=market.series.btcSupply.points.at(-1)[0]
      await filter.fill('比特币供应量')
      await observed.selectOption(day)
      await click(sourceRow.locator('.sourceDate summary'))
      await click(sourceRow.locator('.sourceProof summary'))
      assert.equal(await sourceRow.locator('details[open]').count(),2)
      await click(btcSupply)
      await page.waitForURL(new RegExp('#asset/btcSupply(?:[?]|$)'))
      await click(page.locator('[data-source-key="btcSupply"] summary'))
      assert.match(await page.locator('[data-source-key="btcSupply"]').innerText(),/SplyCur.*BTC/s)
      await fits()
      await click(page.locator('.contextReturn'))
      await btcSupply.waitFor()
      await page.waitForFunction(()=>document.activeElement?.dataset.return==='source:btcSupply')
      assert.equal(await filter.inputValue(),'比特币供应量')
      assert.equal(await observed.inputValue(),day)
      assert.equal(await sourceRow.locator('details[open]').count(),2)
      assert.match(await sourceRow.locator('.sourceMetadata').innerText(),/采集标记/)
      assert.match(await sourceRow.locator('.sourceProof').innerText(),/可能需登录/)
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

      assert(publication,'the original site artifacts remain available')
      const originalArchive=JSON.parse(publication.raw.report)
      assert.deepEqual(originalArchive.reports.filter(row=>row.day===report.day),[report])
      assert.equal(new Set(originalArchive.reports.map(row=>row.day)).size,originalArchive.reports.length)
      const originalPin=reportLinks(report).issue
      const untrusted=detachedOI(report)
      const untrustedPin=reportLinks(untrusted).issue
      assert.equal(originalArchive.reports.filter(r=>r.day===untrusted.day).length,1)
      assert.notEqual(untrustedPin.hash,originalPin.hash)
      const original=storeFixture(publication),injected=storeFixture(publication)
      const replaced={...originalArchive,reports:originalArchive.reports.map(row=>row.day===untrusted.day?untrusted:row)}
      assert.deepEqual(replaced.reports.map(row=>row.day),originalArchive.reports.map(row=>row.day))
      assert.equal(replaced.reports.filter(row=>row===untrusted).length,1)
      injected.set('report',replaced)
      const originalHash=digest(original.body('report')), falseHash=digest(injected.body('report'))
      assert.notEqual(originalHash,falseHash)
      assert.equal(JSON.parse(original.body('version')).reportHash,originalHash)
      assert.equal(JSON.parse(injected.body('version')).reportHash,falseHash)

      // Keep the date and the fake proof constant. Only change whether
      // the marker authenticates these exact response bytes.
      let markerFixture=original,bodyFixture=original,phase='original'
      const seen=[]
      const servedBody=r=>{
        seen.push([phase,'body',digest(bodyFixture.body('report'))])
        return bodyFixture.fulfill(r,'report')
      }
      const servedMarker=r=>{
        seen.push([phase,'marker',JSON.parse(markerFixture.body('version')).reportHash])
        return markerFixture.fulfill(r,'version')
      }
      await page.route('**/store/report.json',servedBody)
      await page.route('**/store/version.json',servedMarker)
      const assertPair=(name,receipt,body)=>{
        assert(seen.some(([p,part,hash])=>p===name && part==='marker' && hash===receipt),name+' marker was not served')
        assert(seen.some(([p,part,hash])=>p===name && part==='body' && hash===body),name+' body was not served')
      }
      const oi=page.locator('#rp-block-3 .rp-source').filter({hasText:'OKX · BTC 合约未平仓额口径'}).first()
      const notice=page.locator('.rp-notice')
      const sync=()=>click(page.getByRole('button',{name:'同步缓存',exact:true}))
      const originalLink=page.locator('.rp-asof a')
      const showPin=async pin=>{
        const shown=page.locator('.rp-asof a[href*="hash='+pin.hash+'"]')
        await shown.waitFor()
        const href=await shown.getAttribute('href')
        const query=new URLSearchParams(href.split('?')[1])
        assert.equal(query.get('issued'),pin.issued)
        assert.equal(query.get('hash'),pin.hash)
        return href
      }
      const openSource=async()=>{
        const details=oi.locator('details')
        if(!await details.evaluate(el=>el.open)) await click(oi.locator('summary'))
      }
      const doDownload=async ()=>{
        const downloading=page.waitForEvent('download')
        const action=page.getByRole('button',{name:'导出 Markdown'})
        assert.equal(await action.getAttribute('aria-describedby'),'report-reading-edition')
        await click(action)
        const file=await downloading
        assert.match(file.suggestedFilename(),/^市场日报-\d{4}-\d{2}-\d{2}\.md$/)
        return new TextDecoder('utf-8',{fatal:true}).decode(await readFile(await file.path()))
      }
      const heldDownloadNote='本次下载保留上次读到的记录，最近一次在线刷新未能核对新文件。'
      const scopeEnd='这只核对文件一致性，不证明部署已完成、外部来源真实或历史完整。'
      const assertHeldReading=(actual,original,...rejectedHashes)=>{
        const lines=original.split('\n')
        // The only accepted difference is one exact sentence at the end of
        // the verified-file scope, in the reading edition's fourth line.
        assert.match(lines[3],/阅读版，可能含展示勘误/)
        assert.equal(original.split(scopeEnd).length,2)
        assert(lines[3].includes(scopeEnd) && !original.includes(heldDownloadNote))
        lines[3]=lines[3].replace(scopeEnd,scopeEnd+heldDownloadNote)
        assert.equal(actual.split(heldDownloadNote).length,2)
        assert.equal(actual,lines.join('\n'))
        for(const hash of rejectedHashes) assert(!actual.includes(hash),'rejected hash in held export: '+hash)
        assert.doesNotMatch(actual,unseenOI)
      }

      try {
        await nav('每日研报')
        await openSource()
        assert.equal(await oi.getByRole('link',{name:/OKX · BTC 合约未平仓额口径/}).getAttribute('href'),oiDocs)
        assert.match(await oi.innerText(),/交割合约与永续合约合计，不含期权或现货/)
        assert.match(await oi.innerText(),/行情批次（UTC）/)
        const contents=await doDownload()
        assert(!contents.includes(heldDownloadNote))
        for(const token of [oiDocs,fedOfficial,fedMirror,sourceIsoUTC(report.asOf),originalPin.hash,
          '阅读版，可能含展示勘误','仅标识原始存档，不校验本导出文件']) assert(contents.includes(token),token)
        await fits()
        assertPair('original',originalHash,originalHash)
        const pinHref=await showPin(originalPin)
        await click(originalLink)
        await page.waitForURL(url=>url.hash===pinHref)
        const held=page.url()

        // Receipt binds the previous original bytes, not this valid JSON
        // body. Use the actual same-document control; a reload would lose
        // the previous report and could accidentally just test cold fallback.
        bodyFixture=injected
        phase='mismatch'
        await sync()
        await notice.filter({hasText:/在线存档校验失败.*保留上次读取的存档/}).waitFor()
        assertPair('mismatch',originalHash,falseHash)
        assert.equal(page.url(),held)
        assert.equal(await showPin(originalPin),pinHref)
        assertHeldReading(await doDownload(),contents,falseHash,untrustedPin.hash)
        assert.doesNotMatch(await oi.innerText(),unseenOI)
        assert.equal(await page.getByText('这条日报存档不可用',{exact:true}).count(),0)
        await fits()

        // Accept that exact body after the outer checksum matches, but do
        // not grant its attached proof authority inside a legacy date index.
        markerFixture=injected
        phase='matching'
        await goto('report/'+untrusted.day)
        await sync()
        await showPin(untrustedPin)
        assertPair('matching',falseHash,falseHash)
        await page.reload()
        await showPin(untrustedPin)
        await openSource()
        assert.match(await oi.innerText(),/来源凭据未通过核验/)
        assert.doesNotMatch(await oi.innerText(),unseenOI)
        const reading=await doDownload()
        assert(reading.includes(untrustedPin.hash))
        assert(!reading.includes(originalPin.hash))
        assert.match(reading,/来源凭据未通过核验/)
        assert.doesNotMatch(reading,unseenOI)
        await fits()

        markerFixture=bodyFixture=original
        phase='restored'
        await sync()
        assert.equal(await showPin(originalPin),pinHref)
        assertPair('restored',originalHash,originalHash)
        assert.equal(await doDownload(),contents)

        // Keep the same authentic day and a correct hash, but duplicate the
        // genuine issue independently of the false inner proof. This must
        // reject the directory without giving up the previously verified pin.
        const duplicates=storeFixture(publication)
        const duplicate={...originalArchive,reports:[...originalArchive.reports,report]}
        assert.equal(duplicate.reports.filter(row=>row.day===report.day).length,2)
        duplicates.set('report',duplicate)
        const duplicateHash=digest(duplicates.body('report'))
        assert.notEqual(duplicateHash,originalHash)
        assert.equal(JSON.parse(duplicates.body('version')).reportHash,duplicateHash)
        await click(originalLink)
        await page.waitForURL(url=>url.hash===pinHref)
        const duplicateHeld=page.url()
        markerFixture=bodyFixture=duplicates
        phase='duplicate-day'
        await sync()
        await notice.filter({hasText:/在线存档校验失败.*保留上次读取的存档/}).waitFor()
        assertPair('duplicate-day',duplicateHash,duplicateHash)
        assert.equal(page.url(),duplicateHeld)
        assert.equal(await showPin(originalPin),pinHref)
        assertHeldReading(await doDownload(),contents,duplicateHash,untrustedPin.hash)

        markerFixture=bodyFixture=original
        phase='restored-after-duplicate'
        await sync()
        await notice.filter({hasText:'保留上次读取的存档'}).waitFor({state:'hidden'})
        assertPair('restored-after-duplicate',originalHash,originalHash)
        assert.equal(page.url(),duplicateHeld)
        assert.equal(await showPin(originalPin),pinHref)
        assert.equal(await doDownload(),contents)
      } finally {
        await page.unroute('**/store/version.json',servedMarker)
        await page.unroute('**/store/report.json',servedBody)
      }

      const old=seed.reports[0]
      const pin=reportLinks(old).issue
      await goto('report/'+old.day+'?'+new URLSearchParams(pin))
      await page.reload()
      await showPin(pin)
      await openSource()
      assert.match(await oi.innerText(),/请以本期原文为准/)
      assert.doesNotMatch(await oi.innerText(),/最新源端时刻/)
      assert.equal(await oi.getByRole('link',{name:/签发原链接/}).getAttribute('href'),'https://www.okx.com/markets/trading-data')
      await fits()
      assert.deepEqual(errors,[])
    } finally {await page.close()}
    coldChecks.push(await checkColdDuplicateReports(browser,base,{clock,publication,width}))
  }
  return coldChecks
}

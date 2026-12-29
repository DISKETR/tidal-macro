import {showGraphTopics} from './graphTopic.mjs'
// node --experimental-strip-types tests/navigation.browser.mjs [N01 ... N07]
// Optional TIDAL_NAV_STORE is a directory of archived public JSON responses.
// Keep the HTML under test local; never modify or refresh a production feed.
import assert from 'node:assert/strict'
import {openNewsRow} from './newsBatch.mjs'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {publicationAt,storeFixture} from './storeFixture.mjs'
import {bj,events} from '../lib/events.ts'

const store=process.env.TIDAL_NAV_STORE || 'public/store'
const market=JSON.parse(readFileSync(join(store,'market.json')))
const originalVersion=JSON.parse(readFileSync(join(store,'version.json')))
const originalNews=JSON.parse(readFileSync(join(store,'news.json')))
const originalCalendarBytes=readFileSync(join(store,'calendar.json'))
const originalCalendar=JSON.parse(originalCalendarBytes)
// Original dynamic API rows retained for isolated replay when the caller's
// calendar changes. Captured calendar SHA256:
// 64455533f99fc79546e7707cc9608c7b114ea2edaa84d60d9646fa04d2c0b7e8.
// Keep the target first and enough authentic future rows for real wheel/touch
// movement after withdrawing it. This is not a static catalog or live claim.
const capturedBeaFocusCase=Object.freeze([
  {"id":"auto-pce-2026-12-23","iso":"2026-12-23T13:30Z","topic":"pce","title":"美国 2026 年 11 月个人收入与 PCE","score":5,"before":"分开看核心 PCE 月率与实际支出，判断需求和物价是否同步降温。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-gdp-2026-12-23","iso":"2026-12-23T13:30Z","topic":"gdp","title":"美国 2026 年第 3 季度 GDP 第三次估算","score":4,"before":"对照消费、投资与库存变化，判断增长是否来自持续需求。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-trade-2027-01-07","iso":"2027-01-07T13:30Z","topic":"trade","title":"美国 2026 年 11 月商品与服务贸易","score":3,"before":"区分进口和出口变化，核对商品价格与实际贸易量。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-fed-2027-01-27","iso":"2027-01-27T19:00Z","topic":"fed","title":"美联储 1 月利率决议（暂定）","score":5,"before":"日期可能调整，发布时间按美东 14:00 惯例暂估。以联储通知为准。对照会前期货定价与政策声明。","source":"美联储","url":"https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"},
  {"id":"auto-gdp-2027-01-28","iso":"2027-01-28T13:30Z","topic":"gdp","title":"美国 2026 年第 4 季度 GDP 初值","score":5,"before":"对照消费、投资与库存变化，判断增长是否来自持续需求。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-pce-2027-01-28","iso":"2027-01-28T13:30Z","topic":"pce","title":"美国 2026 年 12 月个人收入与 PCE","score":5,"before":"分开看核心 PCE 月率与实际支出，判断需求和物价是否同步降温。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-trade-2027-02-04","iso":"2027-02-04T13:30Z","topic":"trade","title":"美国 2026 年 12 月商品与服务贸易","score":3,"before":"区分进口和出口变化，核对商品价格与实际贸易量。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-gdp-2027-02-25","iso":"2027-02-25T13:30Z","topic":"gdp","title":"美国 2026 年第 4 季度 GDP 第二次估算","score":4,"before":"对照消费、投资与库存变化，判断增长是否来自持续需求。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-pce-2027-02-25","iso":"2027-02-25T13:30Z","topic":"pce","title":"美国 2027 年 1 月个人收入与 PCE","score":5,"before":"分开看核心 PCE 月率与实际支出，判断需求和物价是否同步降温。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-trade-2027-03-09","iso":"2027-03-09T13:30Z","topic":"trade","title":"美国 2027 年 1 月商品与服务贸易","score":3,"before":"区分进口和出口变化，核对商品价格与实际贸易量。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-fed-2027-03-17","iso":"2027-03-17T18:00Z","topic":"fed","title":"美联储 3 月利率决议及经济预测（暂定）","score":5,"before":"日期可能调整，发布时间按美东 14:00 惯例暂估。以联储通知为准。对照会前期货定价与政策声明。","source":"美联储","url":"https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"},
  {"id":"auto-gdp-2027-03-31","iso":"2027-03-31T12:30Z","topic":"gdp","title":"美国 2026 年第 4 季度 GDP 第三次估算","score":4,"before":"对照消费、投资与库存变化，判断增长是否来自持续需求。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-pce-2027-03-31","iso":"2027-03-31T12:30Z","topic":"pce","title":"美国 2027 年 2 月个人收入与 PCE","score":5,"before":"分开看核心 PCE 月率与实际支出，判断需求和物价是否同步降温。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-trade-2027-04-06","iso":"2027-04-06T12:30Z","topic":"trade","title":"美国 2027 年 2 月商品与服务贸易","score":3,"before":"区分进口和出口变化，核对商品价格与实际贸易量。","source":"BEA","url":"https://www.bea.gov/news/schedule"},
  {"id":"auto-fed-2027-04-28","iso":"2027-04-28T18:00Z","topic":"fed","title":"美联储 4 月利率决议（暂定）","score":5,"before":"日期可能调整，发布时间按美东 14:00 惯例暂估。以联储通知为准。对照会前期货定价与政策声明。","source":"美联储","url":"https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"}
])
const entry='http://127.0.0.1/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const wanted=process.argv.slice(2)
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
const widths=[1440,390]
const failures=[]
try {
  for (const width of widths) await check(width)
} finally {await browser.close()}
if (failures.length) throw new AggregateError(failures,'Navigation regressions')

async function check(width) {
  const touch=width===390
  const page=await browser.newPage({viewport:{width,height:touch?844:936},hasTouch:touch,isMobile:touch,
    locale:'zh-CN',timezoneId:'Asia/Shanghai'})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))
  let servedNews, servedMarket, servedCalendar, servedVersion, holdNews, holdMarket, revision=0
  const publication=publicationAt(store)
  function fixtureForState() {
    const fixture=storeFixture({...publication,meta:servedVersion || publication.meta})
    for (const [k,v] of Object.entries({news:servedNews,market:servedMarket,calendar:servedCalendar}))
      if (v) fixture.set(k,v)
    return fixture
  }
  await page.route('**/*',async r=>{
    const url=r.request().url().split('?')[0].split('#')[0]
    if (url===entry) return r.fulfill({path:'public/index.html',contentType:'text/html; charset=utf-8'})
    const name=url.startsWith(entry+'store/') && /^(version|market|calendar|news|report)\.json$/.exec(url.slice(entry.length+'store/'.length))?.[1]
    if (!name) return r.abort()
    const fixture=fixtureForState()
    const body=name==='version' && servedVersion?.files ? Buffer.from(JSON.stringify(servedVersion)):fixture.body(name)
    const date=fixture.date()
    // Snapshot the original response bytes before releasing the controlled
    // stale lane. Do not transparently answer with a later fixture.
    const gate=name==='news'?holdNews:name==='market'?holdMarket:null
    if (gate) await gate
    return r.fulfill({body,headers:{Date:date},contentType:'application/json'})

  })
  let actions=0, traversals=0
  const loc=selector=>page.locator(selector)
  const button=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
  const fire=async link=>{++actions; if (touch) await link.tap(); else await link.click()}
  const select=async (picker,value)=>{++actions;await picker.selectOption(value)}
  const nav=async name=>{
    if (touch) await fire(button('打开菜单'))
    await fire(button(name,loc('.side')))
  }
  const ready=()=>loc('.status:not([data-state=pending])').first().waitFor()
  const go=async()=>{
    servedNews=servedMarket=servedCalendar=servedVersion=holdNews=holdMarket=undefined
    await page.goto('about:blank')
    await page.goto(entry+'#home'+query)
    await ready()
    assert.equal(page.url(),entry+'#home'+query)
  }
  const focus=async target=>{
    await target.waitFor()
    assert.deepEqual(await target.evaluate(async el=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
      const b=el.getBoundingClientRect()
      const bar=document.querySelector('header.top').getBoundingClientRect()
      const hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)
      return {focused:document.activeElement===el,visible:b.top>=bar.bottom-1 && b.bottom<=innerHeight+1,
        hit:el.contains(hit),fits:document.documentElement.scrollWidth<=innerWidth+1}
    }),{focused:true,visible:true,hit:true,fits:true},String(target))
  }
  const chosen=async key=>assert.equal(await key.getAttribute('aria-pressed'),'true',String(key))
  async function roundTrip(trigger,arrived,checkBack,back=loc('.contextReturn')) {
    await fire(trigger)
    await arrived()
    await page.goBack()
    await checkBack()
    await page.goForward()
    await arrived()
    await fire(back)
    await checkBack()
    traversals++
  }
  async function group(id,run) {
    if (wanted.length && !wanted.includes(id)) return
    const n=traversals,a=actions
    try {
      await go()
      await run()
      assert.deepEqual(errors,[])
    } catch (error) {
      failures.push(error)
      console.error(width+'px '+id+' failed at '+page.url(),error,errors.splice(0))
      return
    }
    console.log(width+'px '+id+' · '+(traversals-n)+' round trips via Back + Forward + in-page return · '+(actions-a)+' activations/selections')
  }
  try {
    await group('N03',async()=>{
      await nav('财经新闻')
      const term=loc('.filters input'),source=page.getByLabel('选择来源'),rank=page.getByLabel('筛选等级')
      await term.fill('CPI')
      await select(source,'BLS')
      await select(rank,'5')
      await fire(button('重要'))
      assert.equal(await loc('.newsline').count(),3)
      const link=loc('.newsline').filter({hasText:'美国 8 月 CPI 同比'})
      assert.match(await link.locator('time').innerText(),/2022\s+09-13/)
      await roundTrip(link,async()=>{
        await loc('.viewport h1').filter({hasText:'美国 8 月 CPI 同比'}).waitFor()
        assert.match(page.url(),/cpi_09132022/)
      },async()=>{
        await focus(link)
        assert.equal(await term.inputValue(),'CPI')
        assert.equal(await source.inputValue(),'BLS')
        assert.equal(await rank.inputValue(),'5')
        await chosen(button('重要'))
        assert.equal(await loc('.newsline').count(),3)
        assert.equal(page.url(),entry+'#news'+query)
      },button(/← 返回财经新闻/))
      await page.reload()
      await ready()
      await focus(link)
    })

    await group('N03-dynamic',async()=>{
      const url='https://fixture.invalid/article-a', other='https://fixture.invalid/article-b'
      const source='审计本地夹具', iso='2026-10-01T13:30:00Z'
      const raw='审计回链 · 样本甲', sibling='审计回链 · 样本乙'
      const a={url,source,iso,title:raw,raw,topic:'other',score:5}
      const b={...a,url:other,iso:'2026-09-30T13:30:00Z',title:sibling,raw:sibling}
      const revised={...a,iso:'2026-09-29T13:30:00Z',title:raw+' 修订',raw:raw+' 修订'}
      const filtered={...revised,title:'更新待核实',raw:'更新待核实',score:1,source:'审计其他来源'}
      const viewport=loc('.viewport')
      const heading=viewport.getByRole('heading',{name:'新闻列表'})
      const term=loc('.filters input'), sourcePicker=page.getByLabel('选择来源')
      const rank=page.getByLabel('筛选等级'), note=viewport.locator('.returnStatus')
      const link=loc('.newsline[data-return="'+url+'"]')
      const both=[revised,b]
      const prepare=items=>servedNews={...originalNews,
        checked:new Date(Date.parse(market.asOf)+60000+1000*++revision).toISOString(),
        items:[...items,...originalNews.items]}
      const refresh=async items=>{
        const {checked}=prepare(items)
        const changed=page.waitForResponse(async r=>r.url().startsWith(entry+'store/news.json')
          && (await r.json()).checked===checked)
        await fire(button('同步缓存'))
        await changed
      }
      const kept=async()=>{
        assert.equal(await term.inputValue(),'审计回链')
        assert.equal(await sourcePicker.inputValue(),source)
        assert.equal(await rank.inputValue(),'5')
        await chosen(button('重要'))
        assert.equal(page.url(),entry+'#news'+query)
      }
      const unavailable=async reason=>{
        await note.filter({hasText:reason}).waitFor()
        await focus(heading)
        await kept()
      }
      const reloadHeld=async takeFocus=>{
        prepare(both)
        let release
        holdNews=new Promise(resolve=>{release=resolve})
        try {
          await page.reload({waitUntil:'domcontentloaded'})
          await loc('.status[data-state=pending]').waitFor()
          assert.equal(await note.count(),0,'waiting for the snapshot is not a confirmed missing record')
          if (takeFocus) await fire(term)
        } finally {holdNews=undefined;release()}
        await link.waitFor()
        assert.equal(await note.count(),0)
        await kept()
        await focus(takeFocus?term:link)
      }

      await nav('财经新闻')
      await refresh([a,b])
      await sourcePicker.locator('option').filter({hasText:source}).waitFor({state:'attached'})
      await term.fill('审计回链')
      await select(sourcePicker,source)
      await select(rank,'5')
      await fire(button('重要'))
      assert.equal(await loc('.newsline').first().getAttribute('data-return'),url)
      await fire(link)
      await viewport.getByRole('heading',{name:raw,exact:true}).waitFor()
      await refresh(both)
      await viewport.getByRole('heading',{name:revised.title,exact:true}).waitFor()
      await page.goBack()
      await focus(link)
      assert.equal(await loc('.newsline').nth(1).getAttribute('data-return'),url)
      await kept()

      await page.goForward()
      await refresh([filtered,b])
      await viewport.getByRole('heading',{name:filtered.title,exact:true}).waitFor()
      await fire(button(/← 返回财经新闻/))
      await unavailable('已不符合当前筛选')
      assert.equal(await loc('.newsline').count(),1)
      await page.goForward()
      await refresh([])
      await viewport.getByText('本地缓存未收录这条报道。',{exact:false}).waitFor()
      await fire(button('返回财经新闻'))
      await unavailable('已不在当前快照中')
      assert.equal(await loc('.newsline').count(),0)
      await page.keyboard.press('Tab')
      assert.equal(await button('最新').evaluate(el=>document.activeElement===el),true)
      await reloadHeld(false)

      await fire(link)
      await refresh([])
      await viewport.getByText('本地缓存未收录这条报道。',{exact:false}).waitFor()
      await page.goBack()
      await unavailable('已不在当前快照中')
      await reloadHeld(true)
      await fire(link)
      await viewport.getByRole('heading',{name:revised.title,exact:true}).waitFor()
      await page.goBack()
      await focus(link)
      console.log('N03 dynamic: moved, filtered, removed with last source, Tab, restored after reload, no focus theft')
    })

    await group('N04',async()=>{
      await nav('美联储政策')
      const chooser=page.getByLabel('美元流动性指标'),meeting=page.getByLabel('会议日期')
      await select(meeting,{index:(await meeting.locator('option').count())-1})
      const date=await meeting.locator('option:checked').textContent()
      for(const id of ['liquidity','walcl','rrp','tga','m2','globalm2']) {
        await select(chooser,id)
        const note=await loc('.liquidityNote').textContent(),item=market.series[id]
        for(const text of [item.name,item.unit,item.frequency]) assert(note.includes(text))
        assert.equal(note.includes('净流动性代理 ='),id==='liquidity')
        assert.equal(await loc('section:has(.liquidityNote) a.source').getAttribute('href'),item.url)
      }
      const fed=button(/宽松信号如何传导/)
      await roundTrip(fed,async()=>loc('.graphTitle b').filter({hasText:'宽松'}).waitFor(),async()=>{
        await focus(fed)
        assert.equal(await meeting.locator('option:checked').textContent(),date)
        assert.equal(await chooser.inputValue(),'globalm2')
      })
      await nav('数据与来源')
      const row=loc('.srcRow button').filter({hasText:'美国 M2'})
      assert.equal(await row.getAttribute('data-return'),'source:m2')
      await fire(row)
      // A short series groups equal requests. Move first so that choosing
      // the largest group actually changes the requested period from 30 to 1800.
      const count=market.series.m2.points.length
      const periods=loc('.historyPeriods')
      const short=button('30 期',periods)
      await fire(short)
      await chosen(short)
      const longest=periods.locator('button[data-history-periods$="1800"]')
      await fire(longest)
      const checkPeriod=async()=>{
        await chosen(longest)
        assert.match(await longest.innerText(),/1800 期/)
        const span=await loc('.historySpan').innerText()
        assert(span.includes('实际 '+Math.min(count,1800)+' 期'),span)
        if (count<1800) assert(span.includes('请求 1800 期'),span)
      }
      await checkPeriod()
      await page.reload()
      await ready()
      await checkPeriod()
      const interpret=button(/指标解读/)
      await roundTrip(interpret,async()=>loc('.atlas h2').filter({hasText:'美国广义货币 M2'}).waitFor(),async()=>{
        await focus(interpret)
        await checkPeriod()
      })
      await fire(loc('.contextReturn'))
      await focus(row)
      await nav('比特币分析')
      const trends=button(/Google 搜索趋势/)
      await roundTrip(trends,async()=>loc('.atlas h2').filter({hasText:'Google 搜索趋势'}).waitFor(),()=>focus(trends))
    })

    await group('N04-focus',async()=>{
      await nav('美联储政策')
      const fed=button(/宽松信号如何传导/), meeting=page.getByLabel('会议日期')
      await fire(fed)
      await loc('.graphTitle b').filter({hasText:'宽松'}).waitFor()
      await page.goBack()
      await focus(fed)
      for (const interaction of ['none','focus','pointer','keyboard']) {
        let release
        holdMarket=new Promise(resolve=>{release=resolve})
        try {
          await page.reload({waitUntil:'domcontentloaded'})
          await loc('.status[data-state=pending]').waitFor()
          await meeting.waitFor()
          assert.equal(await page.evaluate(()=>history.state.tidalSpot.key),'fed','a real saved anchor is pending')
          if (interaction==='focus') await meeting.focus()
          if (interaction==='pointer') await fire(loc('.liquidityNote'))
          if (interaction==='keyboard') await page.keyboard.press('Escape')
        } finally {holdMarket=undefined;release()}
        await ready()
        if (interaction==='none') await focus(fed)
        else if (interaction==='focus') await focus(meeting)
        else assert.equal(await fed.evaluate(el=>document.activeElement!==el),true,interaction)
      }
      console.log('Fed delayed sync: untouched restores; another focus, pointer, and key each prevent late takeover')
    })

    await group('N04-meeting',async()=>{
      await nav('美联储政策')
      const meeting=page.getByLabel('会议日期'), widget=loc('.prob').filter({has:meeting})
      const original=market.fedwatch
      const choice=original.meetings.at(-1), first=original.meetings[0]
      assert(original.meetings.length>1 && first.meeting!==choice.meeting)
      const rest=original.meetings.filter(row=>row.meeting!==choice.meeting)
      const refresh=async rows=>{
        const changed=structuredClone(market)
        changed.asOf=new Date(Date.parse(market.asOf)+1000*++revision).toISOString()
        changed.fedwatch.meetings=rows
        servedMarket=changed
        // snapshotWatch rejects a batch newer than the viewing clock. Advance
        // both the publication and the reader, keeping the FedWatch source
        // clocks and the real per-file receipt checks intact.
        const fixture=storeFixture(publication)
        fixture.set('market',changed)
        const built=Math.max(Date.parse(originalVersion.built),Date.parse(market.asOf))+1000*revision
        fixture.setBuilt(new Date(built).toISOString())
        servedVersion=JSON.parse(fixture.body('version'))
        await page.clock.setFixedTime(new Date(built+1000))
        const response=page.waitForResponse(async r=>r.url().startsWith(entry+'store/market.json') &&
          (await r.json()).asOf===changed.asOf)
        await fire(button('同步缓存'))
        await response
      }
      const quote=async item=>{
        const value=item.hike.toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1})
        await widget.getByText('加息 '+value+'%',{exact:true}).waitFor()
        assert.equal(await meeting.inputValue(),item.meeting)
      }
      const missing=async()=>{
        await widget.getByRole('status').filter({hasText:'会议未收录于本批快照'}).waitFor()
        assert.equal(await meeting.inputValue(),choice.meeting)
        assert.match(await meeting.locator('option:checked').innerText(),/本批缺测/)
        assert.equal(await widget.locator('.probbar').count(),0)
        assert.doesNotMatch(await widget.innerText(),/加息\s*[0-9]/)
      }
      try {
        await select(meeting,choice.meeting)
        await quote(choice)
        await refresh(rest)
        await missing()
        await refresh([...original.meetings].reverse())
        await quote(choice)
        await refresh(rest)
        await missing()
        await select(meeting,first.meeting)
        await quote(first)
      } finally {await page.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))}
      console.log('Fed meeting: removed '+choice.meeting+', no substituted probabilities; restored by identity; explicit reselection works')
    })

    await group('N05',async()=>{
      await nav('跨市场联动')
      const sector=button(/美股行业对照/,loc('.compare')),mainUrl=page.url()
      await fire(sector)
      await fire(button('快照区间'))
      await fire(button('5年'))
      await fire(button('2026-11-10 CPI'))
      await page.reload()
      await ready()
      assert.match(page.url(),/days=7.*sectorDays=1825/)
      const check=async()=>{
        await focus(sector)
        await chosen(button('7日',loc('.compare')))
        assert.equal(page.url(),mainUrl)
      }
      await page.goBack();await check()
      await page.goForward()
      await fire(button(/返回多资产联动/))
      await check();traversals++
    })

    await group('N02',async()=>{
      await nav('历史复盘')
      const picker=page.getByLabel('选择历史事件')
      const ids=await picker.locator('option').evaluateAll(opts=>opts.map(o=>o.value))
      assert.equal(ids.length,8)
      const span=button('7 天'),show=loc('.caseHeader .actions .primary')
      for(const id of ids) {
        await select(picker,id)
        await fire(span)
        await fire(show)
        const date=bj(events.find(e=>e.id===id).iso).slice(0,10)
        const prev=page.url(),trigger=button(/历史相似行情/),back=button(/返回事件回放/)
        await roundTrip(trigger,async()=>{
          assert((await back.innerText()).includes(date))
          assert.equal(page.url(),entry+'#replay/similar'+query)
        },async()=>{
          await focus(trigger)
          await chosen(span)
          assert.equal(await picker.inputValue(),id)
          assert.equal(await show.getAttribute('aria-expanded'),'true')
          assert.equal(await loc('.outcome').count(),1)
          assert.equal(page.url(),prev)
        },back)
      }
      await fire(show)
      await fire(button(/历史相似行情/))
      await page.reload();await ready()
      await fire(button(/返回事件回放/))
      await picker.waitFor()
      assert.equal(await picker.inputValue(),ids.at(-1))
      assert.equal(await show.getAttribute('aria-expanded'),'false')
      await page.goto('about:blank')
      await page.goto(entry+'#replay/similar'+query)
      await fire(button(/返回事件回放/))
      assert.equal(await picker.inputValue(),'cpi26')
    })

    await group('N07',async()=>{
      await nav('历史复盘')
      await fire(button(/历史相似行情/))
      const rows=loc('.matchRow')
      for(const name of ['BTC 与美股','仅 BTC','相对强弱']) {
        const mode=button(name,loc('.matchFilters'))
        await fire(mode)
        if (!await rows.count()) {
          await loc('.matchFilters [type=date]').fill('2026-10-30')
          await fire(button('按此日匹配'))
        }
        const dates=await rows.evaluateAll(all=>all.map(el=>el.dataset.date))
        assert(dates.length>0,name)
        const date=await loc('.matchFilters [type=date]').inputValue()
        for (const candidate of dates) {
          const row=loc('.matchRow[data-date="'+candidate+'"]')
          await fire(row.locator('summary'))
          const trigger=row.getByRole('button')
          await roundTrip(trigger,async()=>loc('.cutoff').filter({hasText:candidate}).waitFor(),async()=>{
            await focus(trigger)
            await chosen(mode)
            assert.equal(await loc('.matchFilters [type=date]').inputValue(),date)
            assert.equal(await row.evaluate(el=>el.open),true)
          })
          await fire(row.locator('summary'))
        }
        console.log(name,dates.length)
      }
    })

    await group('N07-dynamic',async()=>{
      await nav('历史复盘')
      await fire(button(/历史相似行情/))
      const mode=button('仅 BTC',loc('.matchFilters'))
      await fire(mode)
      const date=await loc('.matchFilters [type=date]').inputValue()
      const row=loc('.matchRow').first()
      const candidate=await row.getAttribute('data-date')
      assert(candidate)
      await fire(row.locator('summary'))
      await fire(row.getByRole('button'))
      await loc('.cutoff').filter({hasText:candidate}).waitFor()

      // Remove an archived daily observation in the test response only.
      // The revised data must not make an adjacent ranked case the return target.
      const snapshot=structuredClone(market)
      snapshot.asOf=new Date(Date.parse(market.asOf)+1000).toISOString()
      const btc=snapshot.series.btc
      assert(btc.points.some(([stamp])=>stamp===candidate))
      btc.points=btc.points.filter(([stamp])=>stamp!==candidate)
      servedMarket=snapshot
      await fire(button('同步缓存'))
      await loc('.toast').filter({hasText:'已读取最新可用快照'}).waitFor()
      await page.goBack()
      await loc('.matches .returnStatus').filter({hasText:'未出现在当前匹配结果中'}).waitFor()
      await focus(loc('.matches').getByRole('heading',{name:'历史相似行情',exact:true}))
      assert.equal(await loc('.matchRow[data-date="'+candidate+'"]').count(),0)
      assert.equal(await loc('.matchFilters [type=date]').inputValue(),date)
      await chosen(mode)
      console.log('N07 dynamic: removed candidate, date and mode intact, focus to match query heading')
    })

    await group('N06',async()=>{
      await nav('每日研报')
      await page.waitForURL(entry+'#report'+query)
      const picker=page.getByLabel('历史日报')
      // The route precedes the archive read. evaluateAll does not wait for a match.
      await picker.waitFor()
      await picker.locator('option:enabled').first().waitFor({state:'attached'})
      const dates=await picker.locator('option').evaluateAll(all=>all.map(el=>el.value))
      assert(dates.length>0)
      const releaseLinks=[]
      for(const day of dates) {
        await select(picker,day)
        await page.waitForURL(entry+'#report/'+day+query)
        await loc('.rp-asof a[href^="#report/'+day+'?"]').waitFor()
        const refs=await loc('.rp-links a[href^="#report/"]').evaluateAll(links=>links.map(el=>[el.id,el.hash]))
        assert(refs.length>0)
        for(const [id,hash] of refs) {
          const link=loc('#'+id)
          const label=(await link.innerText()).split(' · ')[1]
          await roundTrip(link,async()=>{
            await loc('.evidence h2').filter({hasText:label}).waitFor()
            assert.equal(page.url(),entry+hash)
            assert((await loc('.evidence dl').innerText()).includes('存档读数'))
          },async()=>{
            await focus(link)
            assert.equal(await picker.inputValue(),day)
            assert.equal(await loc('.rp-layout nav button').nth(+id.split('-')[1]).getAttribute('aria-current'),'location')
          },loc('.evidence a[href^="#report/"]'))
        }
        const independent=await loc('.rp-links a[href^="#replay/"]').evaluateAll(
          links=>links.map(el=>[el.id,el.hash]))
        for (const [id,hash] of independent) {
          const section=+id.split('-')[1]
          const chapter=loc('.rp-layout nav button').nth(section)
          const link=loc('#'+id)
          const origin=await loc('.rp-asof a').getAttribute('href')
          const eventId=hash.split('/')[1].split('?')[0]
          const event=events.find(e=>e.id===eventId)
          assert(event)
          assert(origin && new URLSearchParams(origin.split('?')[1]).has('hash'))
          assert.match(await link.innerText(),/独立复盘/)
          await fire(chapter)
          await focus(loc('#rp-block-'+section+' h3'))
          const container=loc('.caseHeader')
          const back=container.getByRole('link',{name:/返回原日报引用/})
          await roundTrip(link,async()=>{
            await page.waitForURL(entry+hash)
            await container.getByRole('heading',{name:'事件回放 · '+event.title}).waitFor()
            assert.match(await container.innerText(),new RegExp(bj(event.iso)+' 北京时间'))
            assert.equal(await container.getByLabel('选择历史事件').inputValue(),eventId)
            assert.equal(await back.getAttribute('href'),origin)
            const box=await back.boundingBox()
            assert(box && box.width>=44 && box.height>=44,'report return is a full touch target')
            assert.equal(await container.getByRole('button',{name:/返回日历/}).count(),0,'one contextual return')
          },async()=>{
            await focus(link)
            assert.equal(page.url(),entry+origin,'restore the original pinned edition instead of the latest issue')
            assert.equal(await picker.inputValue(),day)
            assert.equal(await chapter.getAttribute('aria-current'),'location')
          },back)
          releaseLinks.push({day,id,eventId})
        }
        console.log(day,refs.length+' archived metrics, '+independent.length+' independent replays')
      }
      assert.deepEqual(releaseLinks.filter(link=>link.day==='2026-12-13'),[
        {day:'2026-12-13',id:'ref-2-0-0',eventId:'dec26'},
        {day:'2026-12-13',id:'ref-2-0-1',eventId:'nov26'},
      ])
      await page.goto('about:blank')
      await page.goto(entry+'#replay/nov26'+query)
      const direct=loc('.caseHeader')
      await direct.getByRole('button',{name:/返回日历/}).waitFor()
      assert.equal(await direct.getByRole('link',{name:/返回原日报引用/}).count(),0)
    })

    await group('N01',async()=>{
      await nav('事件传导图')
      const root=loc('.viewport > .graph')
      const choices=root.locator('.pills button'),nodes=root.locator('.nodes button')
      const drill=root.locator('.nodeValue button')
      assert.equal(await choices.count(),12)
      let total=0
      for(let i=0;i<12;i++) {
        await showGraphTopics(root,fire)
        const scene=choices.nth(i)
        await fire(scene)
        const count=await nodes.count()
        for(let j=0;j<count;j++) {
          const node=nodes.nth(j)
          await fire(node)
          const before=page.url()
          const title=(await drill.innerText()).replace(/^查看| ↗$/g,'')
          await roundTrip(drill,async()=>{
            await loc('.atlas h2').filter({hasText:title}).waitFor()
          },async()=>{
            await focus(node)
            for(const pressed of [scene,node,button('传导路径',root)]) await chosen(pressed)
            assert.equal(page.url(),before)
          })
          total++
        }
        await fire(button('反向情景',root))
        assert.equal(await nodes.count(),4)
        for(let j=0;j<4;j++) {await fire(nodes.nth(j));await chosen(nodes.nth(j))}
        if (i===1) {
          await page.reload()
          await ready()
          await chosen(scene)
          await chosen(nodes.nth(3))
          await chosen(button('反向情景',root))
        }
        console.log('graph',i+1,count,total)
      }
      assert.equal(total,64)
    })

    await group('N01-cpi',async()=>{
      const root=loc('.viewport > .graph')
      const audit=loc('.viewport .historical').filter({
        has:page.getByRole('heading',{name:'CPI 历史核验',exact:true})
      })
      const picker=audit.getByLabel('核验 CPI 事件')
      const verify=(scope,id)=>scope.locator('option:checked[value="'+id+'"]').waitFor({state:'attached'})
      const picked=id=>verify(picker,id)
      const checkTarget=async(pageName,id)=>{
        const routeId=pageName==='graph'?'cpi:'+id:id
        await page.waitForURL(entry+'#'+pageName+'/'+encodeURIComponent(routeId)+query)
        const target=loc('.caseHeader')
        const event=events.find(e=>e.id===id)
        assert(event)
        await verify(target.getByLabel(pageName==='graph'?'核验 CPI 事件':'选择历史事件'),id)
        assert((await target.innerText()).includes(bj(event.iso)+' 北京时间'))
      }
      async function inspect(pageName,id) {
        const trigger=button(pageName==='graph'?'进入历史传导图 →':'在历史 K 线上验证 →',audit)
        const original=page.url()
        await select(picker,id)
        await picked(id)
        assert.equal(page.url(),original,'a sample does not change the public URL')
        await roundTrip(trigger,()=>checkTarget(pageName,id),async()=>{
          await picked(id)
          assert.equal(page.url(),original)
          await focus(trigger)
        },loc('.contextReturn').filter({hasText:/返回传导图|返回原指标|返回新闻详情/}))
        await page.reload()
        await ready()
        await picked(id)
        assert.equal(page.url(),original)
        await focus(trigger)
      }

      await nav('事件传导图')
      await picked('us22')
      await inspect('graph','nov26')
      await inspect('replay','cpi26')
      await showGraphTopics(root,fire)
      await fire(button('联储释放宽松信号',root))
      await audit.waitFor({state:'hidden'})
      await showGraphTopics(root,fire)
      await fire(button('美国 CPI 超预期',root))
      await picked('cpi26')
      await fire(button('反向情景',root))
      await audit.waitFor({state:'hidden'})
      await fire(button('传导路径',root))
      await picked('cpi26')

      // The default graph and explicit CPI graph share a rendered component,
      // but are different history entries (also reachable through search).
      const scenario=page.url()
      const other=entry+'#graph'+query
      assert.notEqual(scenario,other)
      await page.goto(other)
      await picked('us22')
      await select(picker,'nov26')
      await page.goBack()
      await page.waitForURL(scenario)
      await picked('cpi26')
      await page.goForward()
      await page.waitForURL(other)
      await picked('nov26')
      // Two entries with exactly the same address also retain distinct
      // choices. Use native traversal (not a synthetic popstate).
      await page.evaluate(()=>history.pushState(null,'',location.href))
      await page.goBack()
      await picked('nov26')
      await page.goForward()
      assert.equal(page.url(),other)
      await picked('us22')
      await select(picker,'cpi26')
      await page.goBack()
      assert.equal(page.url(),other)
      await picked('nov26')
      await page.goForward()
      await picked('cpi26')

      await page.goto('about:blank')
      await page.goto(scenario)
      await ready()
      await picked('us22')
      await page.evaluate(()=>history.replaceState({...history.state,
        tidalView:{...history.state?.tidalView,graphAuditSample:'retired-fixture-case'}},''))
      await page.reload()
      await ready()
      await picked('us22')
      await audit.getByText('原选案例未收录，以下为可查阅的示例，可另选日期。').waitFor()
      await select(picker,'nov26')
      await picked('nov26')

      // The indicator catalog and news each have their own history entries;
      // comparison examples must not replace a curated CPI article's event.
      await nav('宏观指标库')
      await picked('us22')
      await inspect('replay','nov26')
      const enterStory=async id=>{
        const story=events.find(event=>event.id===id)
        assert(story)
        await page.goto(entry+'#story/'+encodeURIComponent(story.url)+query)
      }
      await enterStory('dec26')
      await showGraphTopics(loc('.viewport .graph'),fire)
      await fire(button('美国 CPI 超预期',loc('.viewport .graph')))
      await picked('us22')
      await inspect('replay','nov26')
      await enterStory('cpi26')
      await picked('cpi26')
      assert.match(await audit.innerText(),/本篇报道/)

      // Each real control belongs to this article visit, even when two
      // different controls open the exact same public replay address.
      const article=loc('.viewport')
      const largeReplay=button(/^事件复盘/,article)
      const contextReplay=button('在历史 K 线上验证 →',audit)
      const contextGraph=button('进入历史传导图 →',audit)
      const relatedAsset=page.getByLabel('相关资产',{exact:true})
      const storyAddress=page.url()
      const storyBack=loc('.contextReturn').filter({hasText:'返回新闻详情'})
      async function articleControl(trigger,pageName,id,asset) {
        await roundTrip(trigger,()=>checkTarget(pageName,id),async()=>{
          await picked(id)
          assert.equal(page.url(),storyAddress)
          assert.equal(await relatedAsset.inputValue(),asset)
          await focus(trigger)
        },storyBack)
      }
      await articleControl(largeReplay,'replay','cpi26','btc')
      await articleControl(contextReplay,'replay','cpi26','btc')
      await articleControl(contextGraph,'graph','cpi26','btc')
      await select(picker,'nov26')
      await select(relatedAsset,'gold')
      await articleControl(contextGraph,'graph','nov26','gold')
      await page.reload()
      await ready()
      await picked('nov26')
      assert.equal(await relatedAsset.inputValue(),'gold')
      assert.equal(page.url(),storyAddress)
      await focus(contextGraph)
    })

    await group('N-entry',async()=>{
      const jump=delta=>page.evaluate(delta=>new Promise(resolve=>{
        window.addEventListener('popstate',()=>resolve(),{once:true})
        history.go(delta)
      }),delta)
      const news=events.find(e=>e.id==='cpi26')
      assert(news)
      const story=entry+'#story/'+encodeURIComponent(news.url)+query
      const openSearch=async()=>{
        await fire(button('搜索'))
        const popup=page.getByRole('dialog',{name:'站内搜索'})
        await popup.waitFor()
        return popup
      }
      const pickStory=async()=>{
        const popup=await openSearch()
        await popup.getByRole('textbox').fill(news.title)
        await fire(popup.getByRole('button',{name:'新闻 '+news.title,exact:true}))
        await popup.waitFor({state:'hidden'})
        await page.waitForURL(story)
      }
      const asset=page.getByLabel('相关资产')
      const sample=loc('.viewport .historical').getByLabel('核验 CPI 事件')
      const selections=async (marketId,caseId)=>{
        await asset.locator('option:checked[value="'+marketId+'"]').waitFor({state:'attached'})
        await sample.locator('option:checked[value="'+caseId+'"]').waitFor({state:'attached'})
      }
      await nav('财经新闻')
      await openNewsRow(page,loc('.newsline').filter({hasText:news.title}),fire)
      await page.waitForURL(story)
      const trigger=button('事件复盘 →')
      await select(asset,'gold')
      await select(sample,'nov26')
      await selections('gold','nov26')
      await fire(trigger)
      await page.waitForURL(entry+'#replay/cpi26'+query)
      await pickStory()
      await selections('btc','cpi26')
      await select(asset,'eth')
      await select(sample,'us22')
      const popup=await openSearch()
      await jump(-2)
      assert.equal(page.url(),story)
      await popup.waitFor({state:'hidden'})
      await selections('gold','nov26')
      await focus(trigger)
      await jump(2)
      assert.equal(page.url(),story)
      await selections('eth','us22')
      assert(await page.evaluate(()=>{
        const active=document.activeElement, box=active.getBoundingClientRect()
        const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)
        return active!==document.body && !active.closest('dialog') && active.contains(hit)
      }), 'same-address traversal leaves visible non-modal focus')
      await page.reload()
      await ready()
      await selections('eth','us22')

      await fire(trigger)
      await page.waitForURL(entry+'#replay/cpi26'+query)
      const back=button(/返回新闻详情/)
      await back.evaluate(control=>new Promise(resolve=>{
        window.addEventListener('popstate',()=>resolve(),{once:true})
        control.click()
        queueMicrotask(()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true})))
      }))
      await page.waitForURL(story)
      const raced=page.getByRole('dialog',{name:'站内搜索'})
      await raced.waitFor()
      await selections('eth','us22')
      await raced.getByRole('textbox').press('Escape')
      await raced.waitFor({state:'hidden'})

      const atlas=entry+'#atlas/gold'+query
      const term=loc('.atlas aside input')
      await page.goto(atlas)
      await term.fill('通胀')
      await nav('经济日历')
      await page.goto(atlas)
      await term.fill('黄金')
      await jump(-2)
      await page.waitForFunction(()=>document.querySelector('.atlas aside input')?.value==='通胀')
      await jump(2)
      await page.waitForFunction(()=>document.querySelector('.atlas aside input')?.value==='黄金')
      // The same shared modal also dismisses while Atlas reuses its DOM.
      const saved=await openSearch()
      await saved.getByRole('textbox').fill('CPI')
      await jump(-2)
      await saved.waitFor({state:'hidden'})
      assert.equal(await term.inputValue(),'通胀')
    })

    await group('N-entry-panels',async()=>{
      await nav('历史复盘')
      await fire(button(/历史相似行情/))
      await fire(button('仅 BTC',loc('.matchFilters')))
      await fire(button('按此日匹配'))
      const source=page.url()
      assert.match(source,/date=/,'freeze the same comparison date in both entries')
      const rows=loc('.matchRow')
      const dates=await rows.evaluateAll(all=>all.slice(0,2).map(row=>row.dataset.date))
      assert.equal(dates.length,2)
      const row=date=>loc('.matchRow[data-date="'+date+'"]')
      const inspect=async date=>{
        await fire(row(date).locator('summary'))
        await fire(row(date).getByRole('button'))
        await loc('.cutoff').filter({hasText:date}).waitFor()
      }
      const check=async date=>{
        await row(date).locator('button').waitFor()
        assert.deepEqual(await loc('.matchRow[open]').evaluateAll(all=>all.map(el=>el.dataset.date)),[date])
        await focus(row(date).getByRole('button'))
      }
      const jump=delta=>page.evaluate(delta=>new Promise(resolve=>{
        window.addEventListener('popstate',()=>resolve(),{once:true})
        history.go(delta)
      }),delta)
      await inspect(dates[0])
      await page.goto(source)
      await inspect(dates[1])
      await page.goBack()
      await check(dates[1])
      await jump(-2)
      assert.equal(page.url(),source)
      await check(dates[0])
      await jump(2)
      assert.equal(page.url(),source)
      await check(dates[1])
    })

    // Scope the controlled changes to this local Playwright origin. Q07's
    // release guards still verify the actual response bytes for this batch.
    const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
    async function nextMarket(key,shape) {
      const batch=structuredClone(market)
      batch.asOf=new Date(Date.parse(market.asOf)+500*++revision).toISOString()
      for(const id of (Array.isArray(key)?key:[key])) {
        if (shape==='absent') delete batch.series[id]
        if (shape==='empty') batch.series[id].points=[]
        if (shape==='invalid-unit') batch.series[id].unit=' '+batch.series[id].unit
      }
      const bytes=JSON.stringify(batch)
      servedMarket=batch
      servedVersion={
        hash:hash(bytes), marketAt:batch.asOf, newsAt:originalNews.checked,
        built:new Date((Date.parse(originalVersion.built) || Date.parse(market.asOf))+1000*revision).toISOString(),
        files:{market:hash(bytes),news:hash(readFileSync(join(store,'news.json'))),
          calendar:hash(readFileSync(join(store,'calendar.json')))},
        reportHash:hash(readFileSync(join(store,'report.json')))
      }
      await page.clock.setFixedTime(new Date(Date.parse(batch.asOf)+1000))
      return batch
    }

    async function requestBatch(batch,action) {
      const response=page.waitForResponse(async r=>r.url().startsWith(entry+'store/market.json') &&
        r.ok() && (await r.json()).asOf===batch.asOf)
      await action()
      await response
    }

    await group('N04-liquidity-unavailable',async()=>{
      await nav('美联储政策')
      const chooser=page.getByLabel('美元流动性指标')
      const section=loc('section.panel:has(.liquidityNote)')
      const note=section.locator('.liquidityNote')
      const rate=loc('section.panel').filter({has:page.getByRole('heading',{name:'联邦基金目标区间'})})
      const chart=section.getByRole('img',{name:/走势$/})
      const sync=async(keys,shape)=>{
        await requestBatch(await nextMarket(keys,shape),()=>fire(button('同步缓存')))
        await loc('.toast').filter({hasText:'已读取最新可用快照'}).waitFor()
      }
      const checkMissing=async(r,declared=false)=>{
        const status=section.getByRole('status').filter({hasText:r})
        await status.waitFor()
        assert.equal(await chooser.inputValue(),'globalm2')
        assert.equal(await chooser.locator('option').count(),6)
        assert.match(await chooser.locator('option:checked').textContent(),/全球 M2 估算.*缺测|全球 M2 估算.*口径待核实/)
        assert.equal((await status.textContent()).includes('快照标注单位：'),declared)
        assert.doesNotMatch(await status.textContent(),/净流动性代理 =/)
        assert.equal(await chart.count(),0)
        assert.equal(await section.locator('a.source').count(),0)
      }
      const readyMetric=async id=>{
        const item=market.series[id]
        await section.getByRole('img',{name:item.name+' 走势'}).waitFor()
        assert.equal(await chooser.inputValue(),id)
        for(const word of [item.name,item.unit,item.frequency]) assert((await note.textContent()).includes(word))
        assert.equal(await section.locator('a.source').getAttribute('href'),item.url)
      }
      assert.equal(await chooser.inputValue(),'liquidity')
      await select(chooser,'globalm2')
      await readyMetric('globalm2')
      await sync('globalm2','absent')
      await checkMissing(/全球 M2 估算.*本批缺测.*保留/)
      const trigger=button(/宽松信号如何传导/)
      await roundTrip(trigger,()=>loc('.graphTitle b').filter({hasText:'宽松'}).waitFor(),
        async()=>{await focus(trigger);await checkMissing(/全球 M2 估算.*本批缺测.*保留/)})
      await page.reload()
      await ready()
      await checkMissing(/全球 M2 估算.*本批缺测.*保留/)
      await sync('globalm2','empty')
      await checkMissing(/全球 M2 估算.*本批缺测.*保留/,true)
      await sync('globalm2','invalid-unit')
      await checkMissing(/全球 M2 估算.*口径待核实.*保留/)
      await sync(['globalm2','liquidity','fed','fedlow','effr'],'absent')
      await checkMissing(/全球 M2 估算.*本批缺测.*保留/)
      await rate.getByRole('status').filter({hasText:/缺少可核验.*暂停绘图/}).waitFor()
      assert.match(await rate.locator('.big').textContent(),/^目标区间缺测$/)
      assert.match(await rate.getByText(/有效利率 EFFR/).textContent(),/缺测$/)
      assert.equal(await rate.getByRole('img',{name:/走势$/}).count(),0)
      assert.equal(await rate.locator('a.source').count(),0)
      await sync('globalm2','restored')
      await readyMetric('globalm2')
      await rate.getByRole('img',{name:'区间上限 走势'}).waitFor()
      assert.match(await rate.locator('.big').textContent(),/%.*–.*%/)
      await sync('globalm2','absent')
      await checkMissing(/全球 M2 估算.*本批缺测.*保留/)
      await select(chooser,'m2')
      await readyMetric('m2')
      await sync('globalm2','restored')
      await readyMetric('m2')
      assert(!/globalm2|liquidity|m2/.test(new URL(page.url()).hash),'selection remains entry-local, not in the shared URL')
    })

    await group('N-market',async()=>{
      const original=entry+'#home'+query
      const gold=()=>button(/^黄金/,loc('.compare .legend'))
      const notice=loc('.compare .trustNote')
      const plotCount=()=>loc('.compare .chartBasis').innerText()
      const detail=loc('.viewport'), goldRoute=entry+'#asset/gold?days=7&assets=gold'
      const goldRecord=market.series.gold, [actualDay,actualValue]=goldRecord.points.at(-1)
      assert.equal(goldRecord.name,'黄金期货')
      assert.equal(goldRecord.unit,'USD/盎司')
      assert.equal(goldRecord.source,'Yahoo Finance · GC=F')
      const sourceURL='https://finance.yahoo.com/quote/GC=F/'
      assert.equal(goldRecord.url,sourceURL)
      assert(/^\d{4}-\d{2}-\d{2}$/.test(actualDay)&&Number.isFinite(actualValue)&&actualValue>0)
      // Derive the exact public snapshot reading independently, not from DOM,
      // the app's numeric formatter, or a later adapter's focus attributes.
      const amount=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}).format(actualValue)
      const missingHeading=detail.getByRole('heading',{name:'黄金期货 · 快照暂缺',exact:true,level:2})
      const missingReading=detail.getByText(/暂无可核对的读数或变化/)
      const heading=detail.getByRole('heading',{name:goldRecord.name,exact:true,level:2})
      const reading=detail.locator('.assetReading[data-observation="gold"]')
      await page.goto(original)
      await ready()
      const baseline=await plotCount()
      assert.match(baseline,/[2-9] 个共同观测日/)
      await fire(gold())
      const hidden=page.url()
      assert.equal(new URLSearchParams(hidden.split('?')[1]).get('hidden'),'gold')
      for (const shape of ['absent','empty']) {
        await requestBatch(await nextMarket('gold',shape),()=>fire(button('同步缓存')))
        await loc('.toast').filter({hasText:'已读取最新可用快照'}).waitFor()
        assert.equal(page.url(),hidden,'valid data must not rewrite selection or hide state')
        assert.equal(await gold().getAttribute('aria-pressed'),'false')
        await fire(gold())
        assert.equal(page.url(),original)
        await notice.filter({hasText:/GC|黄金/}).filter({hasText:/快照暂缺|缺测/}).waitFor()
        assert.match(await plotCount(),/0 个共同观测日/)
        await page.goto(entry+'#cross/gold?days=7&assets=gold')
        await page.reload()
        await ready()
        assert.equal(await loc('.compare .legend .inline').count(),1)
        await chosen(gold())
        assert.equal(await gold().isDisabled(),true,'a sole displayed leg cannot disappear via toggle')
        assert.match(await plotCount(),/0 个共同观测日/)
        await page.goto(goldRoute)
        await missingHeading.waitFor()
        await missingReading.waitFor()
        assert.equal(await reading.count(),0,'a missing observation cannot render a stale price')
        assert.equal(await detail.locator('a.source').count(),0,'a missing observation has no replacement source')
        assert.equal(page.url(),goldRoute)
        await requestBatch(await nextMarket('gold','restored'),()=>fire(button('重新同步行情')))
        // A successful response is not enough: wait for the same view to
        // replace the missing state, then check its real reading and source.
        await missingHeading.waitFor({state:'detached'})
        await missingReading.waitFor({state:'detached'})
        await ready()
        await heading.waitFor()
        assert.equal(await heading.count(),1)
        await reading.waitFor()
        assert.equal(await reading.count(),1)
        assert.equal((await reading.locator('.quoteCondition > span').textContent()).trim(),'观测 · '+actualDay)
        assert.equal((await reading.locator('.big').textContent()).trim(),amount+' '+goldRecord.unit)
        const source=detail.locator('section.panel:has(.assetReading[data-observation="gold"]) a.source')
        await source.waitFor()
        assert.equal(await source.count(),1)
        assert.equal(await source.getAttribute('href'),sourceURL)
        assert((await source.textContent()).includes(goldRecord.source))
        assert.equal(page.url(),goldRoute,'restoring observations must not change the selected instrument or URL')
        console.log('N-market gold truth',JSON.stringify({width,prior:shape,day:actualDay,amount,unit:goldRecord.unit,source:sourceURL}))
        await page.goto(original)
        await ready()
        assert.equal(await plotCount(),baseline)
        await fire(gold())
        assert.equal(page.url(),hidden)
      }
      await page.goto(entry+'#cross/?days=7&assets=ZZZNOASSET%2Cgold%2Cconstructor%2Cprototype%2C__proto__')
      assert.equal(await loc('.compare .legend .inline').count(),1)
      await chosen(gold())
    })

    let evidencePollInstalled=false
    async function installEvidencePoll() {
      if (evidencePollInstalled) return
      evidencePollInstalled=true
      // Use the app's real minute poll without dispatching user input.
      await page.addInitScript(()=>{
        const set=window.setInterval.bind(window)
        window.setInterval=(callback,delay,...args)=>{
          if (delay===60000 && typeof callback==='function')
            window.addEventListener('tidal:test-market-poll',()=>callback(...args))
          return set(callback,delay,...args)
        }
      })
    }
    const poll=()=>page.evaluate(()=>window.dispatchEvent(new Event('tidal:test-market-poll')))

    await group('N-calendar-late-focus',async()=>{
      const [archived]=capturedBeaFocusCase, id=archived.id
      assert(archived.source==='BEA' && archived.score===5 && !events.some(event=>event.id===id))
      // Prefer byte-identified complete archived data. For a future store, feed
      // a controlled calendar made of authentic archived records, not today's
      // events or a dependency on the caller's current time.
      const archivedFull=new Set(['a71972c3d8802a304d7ab6f9326a4ead4378686bed51837e9ae72e6efdb92cb8',
        '64455533f99fc79546e7707cc9608c7b114ea2edaa84d60d9646fa04d2c0b7e8']).has(hash(originalCalendarBytes))
      const frozen=archivedFull?originalCalendar:{
        checked:new Date(Math.max(Date.parse('2026-12-15T16:02:57Z'),
          Date.parse(originalCalendar.checked)||0,Date.parse(market.asOf)||0)+1000).toISOString(),
        items:capturedBeaFocusCase,
      }
      assert.deepEqual(frozen.items.find(item=>item.id===id),archived)
      const sentinel={id:'auto-fed-2027-04-28',before:'2027-04-28T18:00Z',after:'2027-04-28T18:00:00Z'}
      assert.equal(frozen.items.find(item=>item.id===sentinel.id)?.iso,sentinel.before)
      assert.equal(Date.parse(sentinel.before),Date.parse(sentinel.after),'the controlled ISO formatting is the same UTC instant')
      assert(frozen.items.filter(item=>item.id!==id && Date.parse(item.iso)>Date.parse('2026-12-23T12:15:00Z')).length>=10,
        'this controlled calendar must still offer enough real rows to scroll after withdrawal')
      console.log('Calendar replay fixture',JSON.stringify({width,mode:archivedFull?'whole frozen calendar':'captured archived rows',
        sourceSha256:hash(originalCalendarBytes),selectedRows:frozen.items.length}))
      const home=entry+'#home'+query, calendar=entry+'#calendar/'+id+query
      const lead=loc('#schedule-'+id)
      const selected=loc('.agenda [data-event="'+id+'"] button.wide')
      const missing=loc('.agenda').getByRole('status').filter({hasText:/当前日历未收录指定事件/})
      const chooser=page.getByRole('combobox',{name:'重要程度'})
      const entryId=()=>page.evaluate(()=>history.state?.tidalEntry)
      const scrollY=()=>page.evaluate(()=>scrollY)
      const active=()=>page.evaluateHandle(()=>document.activeElement)
      const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      await installEvidencePoll()
      function serveCalendar(base) {
        // Calendar updates change the release digest. freshAt remains the
        // earlier of the market and news clocks, regardless of the event.
        const fixture=storeFixture(publication)
        fixture.set('calendar',base)
        const built=Math.max(Date.parse(originalVersion.built),Date.parse(base.checked))+revision*1000
        fixture.setBuilt(new Date(built).toISOString())
        servedVersion=JSON.parse(fixture.body('version'))
        servedVersion.snapshot=servedVersion.hash.slice(0,40)
        servedVersion.calendarAt=base.checked
        servedCalendar=base
      }
      async function publish(withdrawn,action,formatSentinel=false) {
        const base=structuredClone(frozen)
        base.checked=new Date(Date.parse(frozen.checked)+60000*++revision).toISOString()
        if(withdrawn)base.items=base.items.filter(item=>item.id!==id)
        if(formatSentinel){
          const source=base.items.find(item=>item.id===sentinel.id)
          assert.equal(source.iso,sentinel.before)
          source.iso=sentinel.after
        }
        serveCalendar(base)
        const identity={checked:base.checked,hash:servedVersion.hash,containsEvent:base.items.some(item=>item.id===id)}
        const response=page.waitForResponse(async r=>r.url().startsWith(entry+'store/calendar.json') &&
          r.ok() && (await r.json()).checked===base.checked)
        await action()
        await response
        return identity
      }
      async function wheelOrSwipe() {
        const before=await scrollY()
        await page.evaluate(start=>{
          const state={start,last:start,quiet:0,moved:false,ended:false,supportsEnd:'onscrollend' in document}
          const root=event=>event.target===document || event.target===window || event.target===document.documentElement
          const onScroll=event=>{
            if(!root(event))return
            state.moved ||= Math.abs(scrollY-start)>100
          }
          const onEnd=event=>{
            if(!root(event))return
            state.moved ||= Math.abs(scrollY-start)>100
            if(state.moved){state.ended=true;state.nativeEndY=scrollY}
          }
          document.addEventListener('scroll',onScroll,{capture:true,passive:true})
          document.addEventListener('scrollend',onEnd,true)
          window.addEventListener('scrollend',onEnd,true)
          window.calendarGestureProbe={state,stop(){
            document.removeEventListener('scroll',onScroll,true)
            document.removeEventListener('scrollend',onEnd,true)
            window.removeEventListener('scrollend',onEnd,true)
          }}
        },before)
        try {
          if(!touch){
            await page.mouse.move(950,450)
            await page.mouse.wheel(0,350)
          }else{
            const client=await page.context().newCDPSession(page)
            try {
              let y=718
              await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:282,y}]})
              // Keep the original 320px physical swipe, but pace it like a
              // reader's hand: eight real steps decelerate before release.
              for(const distance of [72,66,60,50,36,22,10,4]){
                await frame()
                y-=distance
                await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:282,y}]})
              }
              await frame()
              await frame()
              await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
            } finally {await client.detach()}
          }
          // Real mobile momentum can run for more than a fixed frame count.
          // Wait for the browser's native completion and several equal frames;
          // polling is bounded by the normal test timeout, not a fixed sleep.
          const settled=await page.waitForFunction(()=>{
            const s=window.calendarGestureProbe.state, y=scrollY
            s.quiet=y===s.last?s.quiet+1:0
            s.last=y
            // A native end can arrive before the next layout sample. Later
            // motion resets the four-frame counter, not the observed event.
            if(s.moved && s.quiet>=4 && (!s.supportsEnd || s.ended))
              return {start:s.start,end:y,nativeScrollEnd:s.ended,nativeEndY:s.nativeEndY}
          },undefined,{polling:'raf'})
          console.log('Calendar real gesture settled',JSON.stringify(await settled.jsonValue()))
          await settled.dispose()
        } finally {
          await page.evaluate(()=>{window.calendarGestureProbe.stop();delete window.calendarGestureProbe})
        }
      }
      async function observeReadingPosition() {
        return page.evaluateHandle(target=>{
          const agenda=document.querySelector('.agenda')
          const rows=[...agenda.querySelectorAll('article[data-event]')]
          function visible(row){
            const box=row.getBoundingClientRect()
            const header=document.querySelector('header.top')?.getBoundingClientRect().bottom??0
            const viewport=window.visualViewport, viewTop=viewport?.offsetTop??0
            const x=(Math.max(0,box.left)+Math.min(innerWidth,box.right))/2
            const top=Math.max(header,box.top,viewTop)
            const bottom=Math.min(viewTop+(viewport?.height??innerHeight),box.bottom)
            return bottom-top>=16 && row.contains(document.elementFromPoint(x,(top+bottom)/2))
          }
          // Pin the reader's first actually visible existing row, never a
          // replacement selected after the refresh. Sticky-covered rows fail.
          const anchor=rows.find(visible)
          if(!anchor)throw Error('No visible agenda row to anchor the real reader')
          const calls=[]
          const actual={focus:HTMLElement.prototype.focus,into:Element.prototype.scrollIntoView,
            by:window.scrollBy,to:window.scrollTo}
          const listener=e=>calls.push(['focusin',e.target?.tagName,e.target?.closest?.('article')?.dataset.event])
          HTMLElement.prototype.focus=function(...args){
            calls.push(['focus()',this.tagName,this.closest?.('article')?.dataset.event])
            return actual.focus.apply(this,args)
          }
          Element.prototype.scrollIntoView=function(...args){
            calls.push(['scrollIntoView()',this.tagName,this.closest?.('article')?.dataset.event])
            return actual.into.apply(this,args)
          }
          window.scrollBy=function(...args){calls.push(['scrollBy()',...args]);return actual.by.apply(this,args)}
          window.scrollTo=function(...args){calls.push(['scrollTo()',...args]);return actual.to.apply(this,args)}
          document.addEventListener('focusin',listener,true)
          return {
            sample(){
              const anchorBox=anchor.getBoundingClientRect()
              const candidate=agenda.querySelector('[data-event="'+target+'"]')
              // The calendar's separate coverage notice remains visible
              // whether or not this particular publication is present.
              const missing=[...agenda.querySelectorAll('[role=status]')]
                .find(node=>node.textContent.includes('当前日历未收录指定事件'))
              const current=agenda.querySelector('[data-event="'+anchor.dataset.event+'"]')
              return {id:anchor.dataset.event,existing:current===anchor&&anchor.isConnected,
                visible:visible(anchor),top:anchorBox.top,bottom:anchorBox.bottom,y:scrollY,
                height:document.documentElement.scrollHeight,active:document.activeElement?.tagName,
                eventHeight:candidate?.getBoundingClientRect().height??0,
                missingHeight:missing?.getBoundingClientRect().height??0,calls:[...calls]}
            },
            stop(){
              document.removeEventListener('focusin',listener,true)
              HTMLElement.prototype.focus=actual.focus
              Element.prototype.scrollIntoView=actual.into
              window.scrollBy=actual.by
              window.scrollTo=actual.to
            },
          }
        },id)
      }
      await page.clock.setFixedTime(new Date('2026-12-23T12:15:00Z'))
      try {
      for(const interaction of ['untouched','Tab','Enter','pointer','scroll-no-insertion','scroll']){
        await page.goto('about:blank')
        serveCalendar(frozen)
        await page.goto(home)
        await ready()
        // Two genuine clicks on the focused live schedule card, with Home
        // between them, and native traversal (no history writes from the test).
        await lead.waitFor()
        // GDP and PCE share a visible timestamp. The group carries one
        // machine-readable instant, referenced by both event controls.
        const slot=loc('.nextEvent .scheduleGroup').filter({has:lead})
        const caption=slot.locator('.slotHead small')
        const stampId=await caption.getAttribute('id')
        assert(stampId)
        assert.equal(await lead.getAttribute('aria-describedby'),stampId)
        assert.equal(await slot.locator('#schedule-auto-gdp-2026-12-23').getAttribute('aria-describedby'),stampId)
        assert.equal(await caption.innerText(),bj(archived.iso)+' 北京时间 · 同时公布 2 项')
        assert.equal(await slot.locator('time').getAttribute('datetime'),archived.iso)
        await fire(lead)
        await focus(selected)
        assert.equal(page.url(),calendar)
        const first=await entryId()
        await nav('市场总览')
        assert.equal(page.url(),home)
        await fire(lead)
        await focus(selected)
        assert.equal(page.url(),calendar)
        const later=await entryId()
        assert(first && later && first!==later)
        const withdrawn=await publish(true,poll)
        await missing.waitFor()
        await page.evaluate(()=>new Promise(resolve=>{
          window.addEventListener('popstate',resolve,{once:true})
          history.go(-2)
        }))
        assert.equal(page.url(),calendar)
        assert.equal(await entryId(),first)
        await missing.waitFor()
        // Native traversal may use an interim heading, but that is not a requirement.
        if(interaction==='Tab'){
          for(let i=0;i<50 && !(await chooser.evaluate(el=>el===document.activeElement));i++)
            await page.keyboard.press('Tab')
          await focus(chooser)
        }else if(interaction==='Enter'){
          await page.keyboard.press('Enter')
          assert.equal(page.url(),calendar)
        }else if(interaction==='pointer'){
          await fire(loc('.agenda > .row small').first())
        }else if(interaction.startsWith('scroll')){
          await wheelOrSwipe()
        }
        const previous=await active(), y=await scrollY()
        const noInsertion=interaction==='scroll-no-insertion'
        const observer=interaction.startsWith('scroll')?await observeReadingPosition():null
        const marker=loc('.agenda [data-event="'+sentinel.id+'"] time')
        let beforeRead, afterRead, latest, sentinelTime, visibleTime
        try {
          if(observer)beforeRead=await observer.evaluate(value=>value.sample())
          if(noInsertion){
            assert.equal(await marker.getAttribute('datetime'),sentinel.before)
            sentinelTime=await marker.elementHandle()
            visibleTime=await marker.textContent()
            assert(await marker.evaluate(el=>el.getBoundingClientRect().top>=innerHeight),
              'the commit sentinel has to be below the current viewport')
          }
          latest=await publish(noInsertion,poll,noInsertion)
          if(noInsertion){
            // The old missing notice alone cannot prove that the app applied
            // this response. Wait for the same instant rendered as a new ISO.
            await page.waitForFunction(({id,after})=>document.querySelector('.agenda [data-event="'+id+'"] time')
              ?.getAttribute('datetime')===after,sentinel)
            assert(await marker.evaluate((el,before)=>el===before && el.isConnected,sentinelTime))
            assert.equal(await marker.textContent(),visibleTime,'equivalent ISO syntax cannot alter the time shown')
            await missing.waitFor()
          }else await selected.waitFor({state:'attached'})
          await frame()
          if(observer)afterRead=await observer.evaluate(value=>value.sample())
        } finally {
          await sentinelTime?.dispose()
          if(observer) {
            await observer.evaluate(value=>value.stop())
            await observer.dispose()
          }
        }
        assert.equal(await entryId(),first)
        assert.equal(page.url(),calendar)
        if(interaction==='untouched'){
          await focus(selected)
          await fire(loc('.agenda').getByRole('button',{name:'历史回放',exact:true}))
          const relocate=loc('.agenda').getByRole('button',{name:'恢复并定位',exact:true})
          await relocate.waitFor()
          await fire(relocate)
          await focus(selected)
        }else{
          assert(await page.evaluate(el=>el===document.activeElement,previous),interaction+' retained reader focus')
          if(observer){
            console.log('Calendar reading position',JSON.stringify({width,interaction,before:beforeRead,after:afterRead,
              publications:[withdrawn,latest],sentinel:noInsertion?{...sentinel,rendered:await marker.getAttribute('datetime'),
                timeText:visibleTime,sameNode:true}:null,
              absoluteDelta:afterRead.y-beforeRead.y,documentHeightDelta:afterRead.height-beforeRead.height}))
            assert(beforeRead.existing && beforeRead.visible && !beforeRead.eventHeight && beforeRead.missingHeight>0,
              'assert on a real existing visible row while the selected event is absent')
            assert.equal(afterRead.id,beforeRead.id)
            assert(afterRead.existing && afterRead.visible,'the same actual DOM reader row stays visible')
            assert.equal(afterRead.active,beforeRead.active)
            assert.deepEqual(afterRead.calls,[],'no browser-focus call, focusin, or programmatic document/target scroll')
            assert(Math.abs(afterRead.top-beforeRead.top)<=1 && Math.abs(afterRead.bottom-beforeRead.bottom)<=1,
              'the pinned visible row cannot slip when the reader has already scrolled')
            if(noInsertion){
              assert(!afterRead.eventHeight && afterRead.missingHeight>0 && !latest.containsEvent,
                'the newly applied no-insertion control is still missing the target')
              assert.notEqual(withdrawn.checked,latest.checked)
              assert.notEqual(withdrawn.hash,latest.hash)
              assert.equal(afterRead.height,beforeRead.height,'equivalent syntax cannot alter document height')
              assert(Math.abs(afterRead.y-beforeRead.y)<=1,'no insertion still requires absolute scrollY')
            }else{
              assert(afterRead.eventHeight>0 && !afterRead.missingHeight && afterRead.height!==beforeRead.height,
                'the actual PCE row has to alter document content before using viewport geometry')
            }
          }else {
            assert(Math.abs((await scrollY())-y)<=1,interaction+' did not recenter the page')
          }
        }
        await previous.dispose()
      }
      } finally {await page.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))}
    })

    await group('N-evidence-refresh',async()=>{
      await installEvidencePoll()
      const anchor=loc('#brief-nasdaq[data-evidence]')
      for (const interacted of [false,true]) {
        await go() // Reload to install the polling driver before the app starts.
        await anchor.waitFor()
        await fire(anchor)
        await page.waitForURL('**/#asset/nasdaq?*')
        await requestBatch(await nextMarket('nasdaq','absent'),()=>fire(button('同步缓存')))
        await loc('.toast').filter({hasText:'已读取最新可用快照'}).waitFor()
        await page.goBack()
        await page.waitForURL(entry+'#home'+query)
        await anchor.waitFor({state:'detached'})
        assert.equal(await loc('.facts [data-series=nasdaq]').count(),1,'the no-data card is still present')
        if (interacted) await page.keyboard.press('Tab')
        const previous=await page.evaluate(()=>document.activeElement?.id || document.activeElement?.className)
        await requestBatch(await nextMarket('nasdaq','restored'),poll)
        await anchor.waitFor()
        if (interacted) {
          assert.equal(await anchor.evaluate(el=>el===document.activeElement),false)
          assert.equal(await page.evaluate(()=>document.activeElement?.id || document.activeElement?.className),previous)
        } else await focus(anchor)
        traversals++
      }
    })

    const evidenceRace=(inPage=false)=>async()=>{
      await installEvidencePoll()
      const anchor=loc('#brief-nasdaq[data-evidence]')
      const fallback=loc('#unavailable-brief-nasdaq[data-evidence-fallback="brief-nasdaq"]')
      const back=async(keyboard)=>{
        if (!inPage) await page.goBack()
        else {
          const link=loc('.evidence').getByRole('link',{name:/返回首页研判/})
          assert.equal(await link.getAttribute('href'),'#home'+query)
          if (keyboard) {
            for(let i=0;i<24 && !await link.evaluate(el=>el===document.activeElement);i++){
              await page.keyboard.press('Tab')
              actions++
            }
            assert(await link.evaluate(el=>el===document.activeElement))
            await page.keyboard.press('Enter')
            actions++
          } else await fire(link)
        }
        await page.waitForURL(entry+'#home'+query)
      }
      const restored=async()=>{
        const batch=await nextMarket('nasdaq','restored')
        await requestBatch(batch,poll)
        await page.waitForFunction(stamp=>{
          const focused=document.querySelector('#brief-nasdaq[data-evidence]')
          return focused && new URLSearchParams(focused.hash.split('?')[1]).get('snapshot')===stamp
        },batch.asOf)
      }
      const cases=inPage
        ? [[false,false],[false,false,true,true],[true,false],[true,true]]
        : [[false,false],[true,false],[true,true]]
      for (const [held,interacted,ack,keyboard] of cases) {
        await go()
        await anchor.waitFor()
        await fire(anchor)
        await page.waitForURL('**/#asset/nasdaq?*')
        const missing=await nextMarket('nasdaq','absent')
        const sync=()=>fire(button('同步缓存'))
        let earlyNode
        if (held) {
          // Force the observed A→missing B ordering, without changing any
          // response bytes or the application's release validation.
          let release
          holdMarket=new Promise(resolve=>{release=resolve})
          const requested=page.waitForRequest(r=>r.url().startsWith(entry+'store/market.json'))
          const settled=requestBatch(missing,sync).then(()=>null,error=>error)
          try {
            await requested
            await back()
            await focus(anchor)
            earlyNode=await anchor.elementHandle()
          } finally {holdMarket=undefined;release()}
          const failure=await settled
          if (failure) throw failure
        } else {
          // The original race: do not await the application's commit notice.
          await requestBatch(missing,sync)
          if (ack) await loc('.evidence h2').filter({hasText:'这条快照依据不可用'}).waitFor()
          await back(keyboard)
        }
        await anchor.waitFor({state:'detached'})
        await fallback.waitFor()
        assert.equal(await loc('#brief-nasdaq').count(),0,'unavailable records never expose the evidence ID')
        assert.equal(await fallback.getAttribute('href'),null)
        assert.equal(await fallback.getAttribute('tabindex'),'-1')
        assert.equal(await loc('.facts').getByRole('link',{name:/纳指/}).count(),0)
        assert.match(await fallback.innerText(),/缺测/)
        await focus(fallback)
        if (earlyNode) assert(await earlyNode.evaluate(el=>el.isConnected &&
          el===document.getElementById('unavailable-brief-nasdaq')),'withdrawal keeps the restored anchor DOM')
        if (interacted) await page.keyboard.press('Tab')
        const previous=await page.evaluate(()=>document.activeElement?.id || document.activeElement?.className)
        await restored()
        if (earlyNode) assert(await earlyNode.evaluate(el=>el===document.getElementById('brief-nasdaq')),'recovery keeps the same DOM')
        if (interacted) {
          assert.notEqual(previous,'brief-nasdaq')
          assert.equal(await page.evaluate(()=>document.activeElement?.id || document.activeElement?.className),previous)
        } else {
          await focus(anchor)
          const initial=await page.evaluate(()=>{
            window.__tidalEvidenceRefocus=0
            document.addEventListener('focusin',e=>{
              if(e.target?.id==='brief-nasdaq') window.__tidalEvidenceRefocus++
            },{capture:true})
            return scrollY
          })
          await restored()
          await focus(anchor)
          const steady=await page.evaluate(()=>[window.__tidalEvidenceRefocus,scrollY])
          assert.deepEqual(steady,[0,initial],'a subsequent normal batch never refocuses or repositions the card')
        }
        traversals++
      }
    }
    await group('N-evidence-race',evidenceRace())
    await group('N-evidence-inpage',evidenceRace(true))

  } finally {await page.close()}
}

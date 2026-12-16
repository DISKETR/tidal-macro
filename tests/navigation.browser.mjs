// node --experimental-strip-types tests/navigation.browser.mjs [N01 ... N07]
// Optional TIDAL_NAV_STORE is a directory of archived public JSON responses.
// Keep the HTML under test local; never modify or refresh a production feed.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {bj,events} from '../lib/events.ts'

const store=process.env.TIDAL_NAV_STORE || 'public/store'
const market=JSON.parse(readFileSync(join(store,'market.json')))
const originalVersion=JSON.parse(readFileSync(join(store,'version.json')))
const originalNews=JSON.parse(readFileSync(join(store,'news.json')))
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
  let servedNews, servedMarket, servedVersion, holdNews, holdMarket, revision=0
  await page.route('**/*',async r=>{
    const url=r.request().url().split('?')[0].split('#')[0]
    if (url===entry) return r.fulfill({path:'public/index.html',contentType:'text/html; charset=utf-8'})
    const file=url.slice(entry.length+'store/'.length)
    if (url===entry+'store/version.json' && servedVersion) return r.fulfill({json:servedVersion})
    if (url===entry+'store/news.json' && servedNews) {
      const payload=servedNews, gate=holdNews
      if (gate) await gate
      return r.fulfill({json:payload})
    }
    if (url===entry+'store/market.json') {
      const payload=servedMarket, gate=holdMarket
      if (gate) await gate
      if (payload) return r.fulfill({body:JSON.stringify(payload),contentType:'application/json'})
    }
    if (url.startsWith(entry+'store/') && /^(version|market|calendar|news|report)\.json$/.test(file))
      return r.fulfill({path:join(store,file),contentType:'application/json'})
    return r.abort()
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
    servedNews=servedMarket=servedVersion=holdNews=holdMarket=undefined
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
      },button(/← 新闻中心/))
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
      const heading=viewport.getByRole('heading',{name:'全球财经快讯'})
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
      await fire(button(/← 新闻中心/))
      await unavailable('已不符合当前筛选')
      assert.equal(await loc('.newsline').count(),1)
      await page.goForward()
      await refresh([])
      await viewport.getByText('本地缓存未收录这条报道。',{exact:false}).waitFor()
      await fire(button('返回新闻中心'))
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
      await fire(row)
      await fire(button('1800 期'))
      const interpret=button(/指标解读/)
      await roundTrip(interpret,async()=>loc('.atlas h2').filter({hasText:'美国广义货币 M2'}).waitFor(),async()=>{
        await focus(interpret)
        await chosen(button('1800 期'))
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
      const picker=page.getByLabel('历史日报')
      const dates=await picker.locator('option').evaluateAll(all=>all.map(el=>el.value))
      assert(dates.length>0)
      const releaseLinks=[]
      for(const day of dates) {
        await select(picker,day)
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
      await fire(button('联储释放宽松信号',root))
      await audit.waitFor({state:'hidden'})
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
      await fire(button('美国 CPI 超预期',loc('.viewport .graph')))
      await picked('us22')
      await inspect('replay','nov26')
      await enterStory('cpi26')
      await picked('cpi26')
      assert.match(await audit.innerText(),/本篇报道/)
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
      await fire(loc('.newsline').filter({hasText:news.title}))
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
        await page.goto(entry+'#asset/gold?days=7&assets=gold')
        await loc('.viewport h2').filter({hasText:'黄金期货 · 快照暂缺'}).waitFor()
        await loc('.viewport').getByText(/暂无可核对的读数或变化/).waitFor()
        await requestBatch(await nextMarket('gold','restored'),()=>fire(button('重新同步行情')))
        await loc('.viewport [data-page-title]').filter({hasText:/黄金/}).waitFor()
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

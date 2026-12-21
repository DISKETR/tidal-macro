import assert from 'node:assert/strict'
import {branch,sampleArchive} from './fullHistoryFixture.mjs'

export function historyServer(){
  const files=sampleArchive(),calls=[]
  let corrupt=false
  return {
    async handle(route){
      const req=route.request(),url=req.url()
      if(!files.has(url))return false
      const headers=await req.allHeaders()
      assert.equal(req.method(),'GET')
      assert(!headers.cookie&&!headers.authorization&&!headers.referer&&!req.postData())
      calls.push(url)
      const body=files.get(url)+(corrupt&&url.endsWith('.'+corrupt+'.json')?' ':'')
      await route.fulfill({contentType:'text/plain; charset=utf-8',headers:{'access-control-allow-origin':'*'},body})
      return true
    },
    async verify({p,root,chart,svg,press,grain,action,shown,width}){
      const quote=await root.locator('.iex-price strong').innerText()
      const entry=root.locator('[data-full-history]')
      const swipe=async direction=>{
        await svg.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
        const box=await svg.boundingBox()
        const point=i=>({x:box.x+box.width*(.5+direction*(i-3)/10),y:box.y+box.height*.42})
        if(width<650){
          const cdp=await p.context().newCDPSession(p)
          const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints})
          await touch('touchStart',point(0))
          for(let i=1;i<=6;i++)await touch('touchMove',point(i))
          await touch('touchEnd')
          await cdp.detach()
        }else{
          await p.mouse.move(point(0).x,point(0).y)
          await p.mouse.down()
          await p.mouse.move(point(6).x,point(6).y,{steps:6})
          await p.mouse.up()
          await p.mouse.move(0,0)
        }
      }
      const ready=async(mode,window,bars)=>{
        await p.locator('[data-full-state="ready"][data-full-window="'+window+'"][data-iex-mode="'+mode+'"]').waitFor()
        await shown('all',bars)
        assert.equal(await root.locator('.iex-price strong').innerText(),quote)
      }
      assert.equal(calls.length,0)
      assert.match(await entry.innerText(),/最长5年.*5分/)
      await press(entry)
      await ready('5Min','2026-10',6*288)
      assert.deepEqual(calls,[branch+'NVDA.json',branch+'NVDA.2026-10.json'])
      // The rolling feed supersedes the overlapping Dec 18 archive day.
      await svg.press('End')
      assert.equal(await chart.locator('[data-picked=true] dd').nth(3).innerText(),'162.40')
      await svg.press('Escape')
      await press(grain('15Min'))
      await ready('15Min','2026-10',6*96)
      await press(grain('4Hour'))
      await ready('4Hour','2026-10',6*6)
      await press(grain('1Hour'))
      await ready('1Hour','2026-10',6*24)
      if(process.env.TIDAL_HISTORY_SCREENSHOTS)await root.screenshot({path:'history-hour-'+width+'.png'})
      assert.equal(calls.length,2)
      await press(root.locator('[data-full-earliest]'))
      await ready('1Hour','2021-10',112)
      const directCapacity=await chart.getAttribute('data-watch-capacity')
      await root.locator('[aria-label="全时段跳转季度"]').selectOption('2026-10')
      await ready('1Hour','2026-10',144)
      corrupt='2021-10'
      await press(root.locator('[data-full-earliest]'))
      await p.locator('[data-full-state="error"]').waitFor()
      await shown('all',6*24)
      corrupt=false
      await press(action('重试历史'))
      await ready('1Hour','2021-10',112)
      assert.match(await root.locator('[data-full-source]').innerText(),/仅 SIP/)
      assert.equal(await chart.locator('[data-latest-price]').count(),0)
      assert.equal(await chart.getAttribute('data-watch-first'),'2021-12-01T09:00:00.000Z')
      // The earliest quarter has more than a screen of trades. A retry
      // must restore the requested edge, including the zoom capacity.
      assert.equal(await chart.getAttribute('data-watch-window'),'history')
      assert.equal(await chart.getAttribute('data-watch-capacity'),directCapacity)
      await press(action('下一季'))
      await ready('1Hour','2024-07',120)
      await press(action('放大图表'))
      const capacity=await chart.getAttribute('data-watch-capacity')
      const failSwipe=async(direction,quarter)=>{
        corrupt=quarter
        await swipe(direction)
        await p.locator('[data-full-state="error"]').waitFor()
        corrupt=false
      }
      await failSwipe(-1,'2026-10')
      await press(action('重试历史'))
      await ready('1Hour','2026-10',144)
      assert.equal(await chart.getAttribute('data-watch-first'),'2026-12-11T01:00:00.000Z')
      assert.equal(await chart.getAttribute('data-watch-capacity'),capacity)
      await failSwipe(1,'2024-07')
      await press(action('重试历史'))
      await ready('1Hour','2024-07',120)
      assert.equal(await chart.getAttribute('data-watch-last'),'2024-09-20T23:00:00.000Z')
      assert.equal(await chart.getAttribute('data-watch-capacity'),capacity)
      await failSwipe(-1,'2026-10')
      await press(action('放大图表'))
      assert.equal(await action('重试历史').count(),0)
      assert.match(await root.locator('[data-full-source]').innerText(),/BOATS/)
      await press(action('下一季'))
      await ready('1Hour','2026-10',144)
      assert.equal(await chart.getAttribute('data-watch-window'),'latest')
      await press(action('上一季'))
      await ready('1Hour','2024-07',120)
      await root.locator('[aria-label="全时段跳转季度"]').selectOption('2021-10')
      await ready('1Hour','2021-10',112)
      if(process.env.TIDAL_HISTORY_SCREENSHOTS)await root.screenshot({path:'history-first-'+width+'.png'})
      await press(action('返回近5日'))
      await shown('all',120)
      assert.equal(await root.getAttribute('data-full-window'),null)
      await press(chart.locator('[data-watch-oldest]'))
      await swipe(1)
      await ready('1Hour','2026-10',144)
      assert.equal(await chart.getAttribute('data-watch-window'),'history')
      await press(grain('1Day'))
      await ready('1Day','daily',18)
      assert.equal(await chart.locator('[data-market-candle]').count(),18)
      assert.equal(await chart.locator('[data-latest-price]').count(),1)
      if(process.env.TIDAL_HISTORY_SCREENSHOTS)await root.screenshot({path:'history-day-'+width+'.png'})
      await press(action('返回近5日'))
      await shown('all',5)
      await press(grain('intraday'))
      await shown('all',1440)
    }
  }
}

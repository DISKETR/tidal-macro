// Playwright regression from the real public URL, intercepted locally against
// the exact candidate HTML and an archived published store, with no live writes.
// TIDAL_NAV_STORE=... CHROMIUM_PATH=... node --experimental-strip-types tests/atlasViewport.browser.mjs
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {publicationAt,storeFixture} from './storeFixture.mjs'
import {chromium} from 'playwright'

const base='https://disketr.github.io/tidal-macro/'
const query='?days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const home=base+'#home'+query
const atlas=base+'#atlas/boj'+query
const store=process.env.TIDAL_NAV_STORE || 'public/store'
const html=readFileSync('public/index.html')
const release=Object.fromEntries(['version','market','news','calendar','report']
  .map(file=>[file+'.json',readFileSync(join(store,file+'.json'))]))
const receipt=storeFixture(publicationAt(store))
const market=JSON.parse(release['market.json'])
const goldUrl=JSON.parse(release['news.json']).items.find(item=>item.url?.includes('australia-sold-half-its-gold'))?.url
assert(goldUrl,'set TIDAL_NAV_STORE to the audited December 16 store containing the original gold news')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined})
const profiles=[{width:1440,height:936},{width:1440,height:1024},{width:1440,height:768},{width:390,height:844}]

async function fit(page,expected,phase,narrow) {
  const row=page.locator('.atlas .ilist button[aria-pressed=true]')
  await row.waitFor()
  assert.equal(await row.count(),1)
  assert.equal(await row.evaluate(el=>el.firstChild.nodeValue.trim()),expected,phase)
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const info=await row.evaluate(el=>{
    const list=el.closest('.ilist'), heading=document.querySelector('#metric-heading')
    const topbar=document.querySelector('header.top').getBoundingClientRect()
    const vv=window.visualViewport
    const top=Math.max(topbar.bottom,vv?.offsetTop ?? 0)
    const left=vv?.offsetLeft ?? 0
    const bottom=(vv?.offsetTop ?? 0)+(vv?.height ?? innerHeight)
    const right=left+(vv?.width ?? innerWidth)
    const listBox=list.getBoundingClientRect(), row=el.getBoundingClientRect(), title=heading.getBoundingClientRect()
    const portTop=listBox.top+list.clientTop, portLeft=listBox.left+list.clientLeft
    const port={top:portTop,bottom:portTop+list.clientHeight,left:portLeft,right:portLeft+list.clientWidth}
    const within=(b,c)=>b.top>=c.top-1 && b.left>=c.left-1 && b.bottom<=c.bottom+1 && b.right<=c.right+1
    const hit=(b,n)=>[b.top+2,b.bottom-2].every(y=>n.contains(document.elementFromPoint((b.left+b.right)/2,y)))
    return {title:heading.textContent, fullRow:within(row,port)&&within(row,{top,bottom,left,right}),
      fullHeading:within(title,{top,bottom,left,right}), rowUncovered:hit(row,el), headingUncovered:hit(title,heading),
      portInView:port.bottom<=bottom+1, pageFits:document.documentElement.scrollWidth<=innerWidth+1,
      scrollTop:list.scrollTop, scrollLeft:list.scrollLeft, documentScrollY:scrollY,
      physical:{row:row.toJSON(),heading:title.toJSON(),port,viewport:{top,bottom,left,right}}}
  })
  assert.equal(info.title,expected,phase)
  for (const check of ['fullRow','fullHeading','rowUncovered','headingUncovered','pageFits'])
    assert(info[check],phase+' '+check+': '+JSON.stringify(info.physical))
  if (!narrow) assert(info.portInView,phase+' actual left scroller extends beyond viewport: '+JSON.stringify(info.physical))
  console.log(phase,JSON.stringify({row:info.physical.row,heading:info.physical.heading,port:info.physical.port,
    viewport:info.physical.viewport,scroll:[info.scrollTop,info.scrollLeft,info.documentScrollY]}))
  return info
}

async function check(viewport) {
  const touch=viewport.width===390
  const context=await browser.newContext({viewport,hasTouch:touch,isMobile:touch,locale:'zh-CN',timezoneId:'Asia/Shanghai'})
  await context.route('**/*',r=>{
    const url=new URL(r.request().url()), front=new URL(base)
    if (url.origin===front.origin&&url.pathname===front.pathname)
      return r.fulfill({body:html,contentType:'text/html; charset=utf-8'})
    if (url.origin===front.origin&&url.pathname.startsWith(front.pathname+'store/')) {
      const file=url.pathname.slice((front.pathname+'store/').length)
      if (Object.hasOwn(release,file)) return receipt.fulfill(r,file.slice(0,-5))
    }
    return r.abort()
  })
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))
  const phase=viewport.width+'x'+viewport.height
  const launcher=page.getByRole('button',{name:'搜索',exact:true})
  const modal=page.getByRole('dialog',{name:'站内搜索'})
  const field=modal.getByRole('textbox',{name:'搜索资产、指标、新闻'})
  const list=page.locator('.atlas .ilist')
  const key=name=>page.keyboard.press(name)
  const fire=el=>touch ? el.tap() : el.click()
  const active=async el=>page.waitForFunction(n=>document.activeElement===n,await el.elementHandle())
  const ready=p=>p.locator('.status:not([data-state=pending])').first().waitFor()
  const begin=async term=>{
    await fire(launcher)
    await active(field)
    await field.fill(term)
  }
  const result=id=>modal.locator('[data-search-target="'+id+'"]')
  const wheel=async delta=>{
    const b=await list.boundingBox()
    await page.mouse.move(b.x+b.width/2,b.y+Math.min(b.height/2,80))
    await page.mouse.wheel(0,delta)
  }
  try {
    await page.goto(home)
    await ready(page)
    await begin('QQQ')
    await fire(result('asset/qqq'))
    await page.waitForURL(base+'#asset/qqq'+query)
    assert.match(await page.locator('.viewport [data-page-title]').innerText(),/纳指\s*100\s*ETF|QQQ/)

    await begin('日本央行 BOJ')
    await fire(result('atlas/boj'))
    await page.waitForURL(atlas)
    await active(page.locator('#metric-heading'))
    const opened=await fit(page,'日本央行 BOJ',phase+' QQQ→BOJ',touch)
    assert(touch ? opened.scrollLeft>0 : opened.scrollTop>0)
    if(touch) assert.equal(opened.documentScrollY,0,'horizontal selection does not pull the phone page')

    await begin('黄金')
    const goldStory=result('story/'+goldUrl)
    await goldStory.waitFor()
    assert.match(await goldStory.innerText(),/澳大利亚央行.*黄金/)
    await fire(goldStory)
    await page.waitForURL(base+'#story/'+encodeURIComponent(goldUrl)+query)
    assert.match(await page.locator('.viewport h1').innerText(),/澳大利亚央行.*黄金/)
    await page.goBack()
    await page.waitForURL(atlas)
    await active(launcher)
    await fit(page,'日本央行 BOJ',phase+' 黄金新闻→Back',touch)

    const direct=await context.newPage()
    try {
      await direct.clock.setFixedTime(new Date(Date.parse(market.asOf)+1000))
      await direct.goto(atlas)
      await ready(direct)
      await fit(direct,'日本央行 BOJ',phase+' fresh deep link',touch)
      assert.equal(await direct.getByRole('textbox',{name:'筛选指标'}).inputValue(),'')
    } finally {await direct.close()}

    const row=list.getByRole('button')
    assert(await row.count()>10,'first and last are drawn from the real directory')
    const filter=page.getByRole('textbox',{name:'筛选指标'})
    const name=el=>el.evaluate(n=>n.firstChild.nodeValue.trim())
    const first=await name(row.first()), last=await name(row.last())
    if (!touch) {
      await fire(filter)
      await key('Tab')
      await active(page.getByLabel('指标类别'))
      await key('Tab')
      await active(row.first())
      await key('Enter')
    } else {
      await list.evaluate(el=>{el.scrollLeft=0})
      await fire(row.first())
    }
    await fit(page,first,phase+' first metric',touch)
    await active(row.first())

    if(touch) await list.evaluate(el=>{el.scrollLeft=el.scrollWidth})
    else {
      await wheel(6000)
      await page.waitForFunction(el=>el.scrollTop>=el.scrollHeight-el.clientHeight-1,await list.elementHandle())
    }
    const beforeLast=await page.evaluate(()=>scrollY)
    await fire(row.last())
    await fit(page,last,phase+' last metric at scroll boundary',touch)
    await active(row.last())
    assert.equal(await page.evaluate(()=>scrollY),beforeLast,'choosing a visible row must not scroll the page')

    if (!touch) {
      // A manual scroll may intentionally leave the selected row out of view.
      // A later geometry update must not undo it, including on resize.
      await fire(filter)
      const limit=await list.evaluate(el=>el.style.getPropertyValue('--atlas-list-limit'))
      const settled=await list.evaluate(el=>el.scrollTop)
      await wheel(-260)
      await page.waitForFunction(({el,from})=>el.scrollTop<from-100,{el:await list.elementHandle(),from:settled})
      const manual=await list.evaluate(el=>el.scrollTop)
      await page.setViewportSize({...viewport,height:viewport.height+42})
      await page.waitForFunction(({el,old})=>!!el.style.getPropertyValue('--atlas-list-limit') &&
        el.style.getPropertyValue('--atlas-list-limit')!==old,{el:await list.elementHandle(),old:limit})
      await active(filter)
      assert(Math.abs(await list.evaluate(el=>el.scrollTop)-manual)<=1,'resize must not undo the manual scroll')
      await page.setViewportSize({...viewport,width:920})
      await page.waitForFunction(el=>el.style.getPropertyValue('--atlas-list-limit')==='',await list.elementHandle())
    } else {
      assert.equal(await list.evaluate(el=>el.style.getPropertyValue('--atlas-list-limit')),'')
    }
    assert.deepEqual(errors,[])
  } finally {await context.close()}
}

try {for (const size of profiles) await check(size)}
finally {await browser.close()}
